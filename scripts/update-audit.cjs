// Two tabs, an interrupted install, recovery from the old cache and offline startup.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const files=new Map();
for(const name of ['sw.js','index.html','cloud.js','src/pwa.js','src/features/app-auth.js','src/bootstrap.js']){
  files.set(name,require('node:child_process').execFileSync('git',['show','516e867:'+name],{cwd:root}));
}
let release=80, broken=false;
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  const name=u.pathname.slice(1)||'index.html';
  const file=path.resolve(root,name);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return res.writeHead(404).end();
  if(broken && name==='cloud.js' && u.searchParams.has('release'))return res.writeHead(503).end();
  const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
  let body=release===80 && files.has(name)?files.get(name):fs.readFileSync(file);
  if(name==='sw.js' && release!==80)body=body.toString().replace(/jewelry-v\d+/, 'jewelry-v'+release);
  res.writeHead(200,{'Content-Type':mime[path.extname(name)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port+'/';
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try{
    const c=await browser.newContext();
    c.setDefaultTimeout(12000);
    await c.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.href.startsWith(base))return route.continue();
      if(!url.host.endsWith('.supabase.co'))return route.abort();
      const json=url.pathname==='/auth/v1/user'?{id:'fixture',aud:'authenticated'}:
        [{active:true,username:null,access_role:'employee',user_id:'fixture'}];
      return route.fulfill({json,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}});
    });
    const first=await c.newPage();
    await first.goto(base);
    await first.waitForFunction(()=>navigator.serviceWorker.controller && document.querySelector('#login_error').textContent.includes('службе входа'));
    await first.fill('#login_username','draft');
    await first.evaluate(async()=>{
      await dbSet('update-fixture',{pending:[1,2,3]});
      localStorage.setItem('test-draft','draft');
    });
    release=83;
    const link=await c.newPage();
    await link.goto(base+'refresh.html#access_token=local-fixture&refresh_token=local-refresh&expires_in=3600&token_type=bearer&type=recovery');
    await link.waitForSelector('#setup_username');
    await link.fill('#setup_username','unsaved');
    assert.equal(await first.inputValue('#login_username'),'draft');
    console.log('Legacy update, invitation and other tab passed');
    const active=await c.newPage();
    await active.goto(base);
    await active.waitForSelector('#login_screen');
    await active.evaluate(()=>{
      document.getElementById('login_screen').style.display='none';
      document.getElementById('app_main').style.display='block';
      window.unsaved='chat draft';
    });
    const update=()=>active.evaluate(async()=>{
      const reg=await navigator.serviceWorker.getRegistration();
      await reg.update();
      const w=reg.installing||reg.waiting||reg.active;
      return new Promise(resolve=>{
        const ready=()=>{if(['activated','redundant'].includes(w.state))resolve(w.state)};
        w.addEventListener('statechange',ready);ready();
      });
    });
    release=84;broken=true;
    assert.equal(await update(),'redundant');
    assert.ok(await active.evaluate(()=>caches.has('jewelry-v83')));
    broken=false; release=85;
    assert.equal(await update(),'activated');
    await active.waitForFunction(()=>document.querySelector('[data-release-check]').textContent.includes('готово'));
    assert.equal(await active.evaluate(()=>window.unsaved),'chat draft');
    assert.equal(await link.inputValue('#setup_username'),'unsaved');
    assert.equal(await first.inputValue('#login_username'),'draft');
    assert.deepEqual(await active.evaluate(()=>dbGet('update-fixture')),{pending:[1,2,3]});
    assert.equal(await active.evaluate(()=>localStorage.getItem('test-draft')),'draft');
    console.log('Broken install, active workspace, form, IndexedDB and localStorage passed');
    await c.setOffline(true);
    const offline=await c.newPage();
    await offline.goto(base);
    await offline.waitForFunction(()=>typeof requestRusichLogin==='function');
    assert.deepEqual(await offline.evaluate(()=>dbGet('update-fixture')),{pending:[1,2,3]});
    console.log('Offline restart passed');
    const guest=await browser.newContext();
    guest.setDefaultTimeout(12000);
    await guest.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    const clean=await guest.newPage();
    await clean.goto(base);
    await clean.waitForSelector('#login_username');
    await clean.waitForFunction(()=>navigator.serviceWorker.controller);
    await clean.reload();
    await clean.waitForSelector('#login_username');
    await clean.evaluate(()=>window.initialBoot=true);
    release=86;
    await clean.locator('#login_screen [data-release-check]').click();
    await clean.waitForFunction(()=>!window.initialBoot && document.querySelector('[data-release-check]')?.textContent.includes('v86'));
    console.log('Clean login applied update automatically');
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
