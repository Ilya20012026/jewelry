// Uses only the local gateway and synthetic employees.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH);
const gateway = 'http://127.0.0.1:18424';
const key = process.env.RUSICH_STAGE_PUBLISHABLE_KEY;
const password = process.env.RUSICH_STAGE_PASSWORD;
const root = path.resolve(__dirname,'..');
const title = 'Офлайн-проверка ' + Date.now();
assert.ok(key && password,'Use the local staging credentials');

const scripts = [
  'src/vendor/supabase-2.120.1/supabase.js','db.js',
  'src/features/offline-drafts.js','src/features/offline-workspace.js',
].map(file=>'<script src="/'+file+'"></script>').join('');
const fixture = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<link rel="stylesheet" href="/src/workspace.css">'+scripts+'<script>'+
  'const SUPABASE_URL=location.origin,RUSICH_PROJECT_ORIGIN=location.origin,SUPABASE_KEY='+JSON.stringify(key)+';'+
  `let user=null, client;
  const getCurrentUser=()=>user;
  const tabAllowed=key=>['products','chat','calendar'].includes(key);
  const initCloud=async()=>client??=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
  const showToast=message=>document.body.dataset.toast=message;
  const clearAuthSession=()=>{};
  const afterLogin=async session=>{
    user={id:'test-first',name:'Тестовый сотрудник',role:'master',authUserId:session.user.id};
    await offlineWorkspace.remember({products:[{article:'К-001',name:'Контрольное изделие'}],
      materials:[{name:'Закрытый тестовый остаток'}],chats:[{id:'secret',type:'custom',title:'Закрытый чат'}],
      messages:[{chat_id:'secret',text:'Закрытое сообщение'}]},user);
    await offlineDrafts.sync();
  };
  window.stageLogin=async password=>{
    const sb=await initCloud();
    const {data:auth,error}=await sb.functions.invoke('rusich-app-login',{body:{username:'stage-first',password}});
    if(error) throw error;
    const {data,error:err}=await sb.auth.setSession(auth);
    if(err)throw err;
    await afterLogin(data.session);
    document.body.dataset.ready='true';
  };
  navigator.serviceWorker.register('/sw.js');
  (async()=>{
    if(await offlineWorkspace.beforeInit())return;
    const {data}=await (await initCloud()).auth.getSession();
    if(data.session)await afterLogin(data.session);
    document.body.dataset.ready='true';
  })();
  </script>`;

let dropReply = false, didDrop = false;
const server = http.createServer(async (req,res)=>{
  try {
    const url=new URL(req.url,'http://127.0.0.1');
    if (/^\/(auth|rest|functions)\/v1\//.test(url.pathname)) {
      const body=await new Promise((resolve,reject)=>{
        const parts=[]; req.on('data',part=>parts.push(part)); req.on('end',()=>resolve(Buffer.concat(parts))); req.on('error',reject);
      });
      const headers={origin:'http://127.0.0.1:8765'};
      for (const name of ['apikey','authorization','content-type','prefer']) {
        if(req.headers[name])headers[name]=req.headers[name];
      }
      const result=await fetch(gateway+url.pathname+url.search,{method:req.method,headers,body:body.length?body:undefined});
      const returned=await result.text();
      if (dropReply&&!didDrop&&url.pathname.endsWith('/rusich_offline_drafts')&&result.ok&&
          JSON.parse(body.toString()).op==='apply') {
        didDrop=true;
        res.writeHead(502,{'Content-Type':'application/json'}).end('{}');
        return;
      }
      res.writeHead(result.status,{'Content-Type':result.headers.get('content-type')||'application/json'}).end(returned);
      return;
    }
    if (['/','/index.html'].includes(url.pathname)) {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(fixture);
      return;
    }
    const asset=path.resolve(root,'.'+url.pathname);
    assert.ok(asset.startsWith(root+path.sep));
    const content=await fs.readFile(asset);
    const type=asset.endsWith('.js')?'text/javascript':asset.endsWith('.css')?'text/css':'application/octet-stream';
    res.writeHead(200,{'Content-Type':type}).end(content);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await context.newPage();
    await page.goto(address);
    await page.waitForFunction(()=>document.body.dataset.ready==='true'&&navigator.serviceWorker.controller);
    await page.evaluate(password=>window.stageLogin(password),password);
    await context.setOffline(true);
    await page.getByRole('heading',{name:'РУСИЧЪ офлайн'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Материалы',exact:true}).count(),0);
    await page.getByRole('button',{name:'Изделия',exact:true}).click();
    await page.getByText('К-001',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Сообщения',exact:true}).click();
    assert.equal(await page.getByText('Закрытое сообщение').count(),0);
    await page.getByRole('button',{name:'Черновики',exact:true}).click();
    await page.getByRole('button',{name:'Новый черновик'}).click();
    await page.getByLabel('Название').fill(title);
    await page.getByLabel('Текст').fill('Сохранено на устройстве');
    await page.getByRole('button',{name:'Сохранить черновик'}).click();
    await page.getByText('Заметка · Ожидает синхронизации').waitFor();
    await page.reload();
    await page.getByRole('heading',{name:'РУСИЧЪ офлайн'}).waitFor();
    await page.getByRole('button',{name:title,exact:true}).waitFor();
    dropReply=true;
    await context.setOffline(false);
    await page.waitForFunction(()=>document.body.dataset.ready==='true');
    assert.equal(didDrop,true);
    await page.waitForFunction(async title=>{
      const row=Object.values(await offlineDrafts.read(getCurrentUser().authUserId))
        .find(item=>item.title===title);
      return row?.pending.length===0;
    },title,{timeout:27000});
    const result=await page.evaluate(async title=>{
      const sb=await initCloud();
      const {data}=await sb.rpc('rusich_offline_drafts',{op:'list'});
      return data.filter(row=>row.title===title);
    },title);
    assert.equal(result.length,1);
    assert.equal(result[0].version,1);
    assert.equal(result[0].body,'Сохранено на устройстве');
    console.log('Offline restart, scoped data, draft persistence, automatic reconnect and lost-response deduplication passed.');
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>server.close());
