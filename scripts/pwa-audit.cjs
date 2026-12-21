// Verify the real service worker installs and its cached app shell opens offline.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
  fs.readFile(file, (error, body) => error ? res.writeHead(404).end() :
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(body));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH, headless: true });
  try {
    // Real bundled auth SDK, local fixtures only. No external traffic.
    const capture=async (p,name)=>{
      if(!process.env.LOGIN_PREVIEW)return;
      await p.waitForSelector('#login_screen',{state:'visible'});
      await p.waitForFunction(()=>!document.querySelector('#splash_screen'));
      await p.screenshot({path:path.join(process.env.LOGIN_PREVIEW,name+'.png')});
    };
    for(const mode of ['invite','recovery','expired']){
      const isolated=await browser.newContext({serviceWorkers:'block',isMobile:true,viewport:{width:360,height:720}});
      const local='http://127.0.0.1:'+server.address().port+'/';
      const p=await isolated.newPage();
      const user={id:'fixture',email:'fixture@example.invalid',aud:'authenticated'};
      let saved=false;
      await isolated.route('**/*',route=>{
        const u=new URL(route.request().url());
        if(u.href.startsWith(local))return route.continue();
        if(!u.host.endsWith('.supabase.co'))return route.abort();
        const json=u.pathname==='/auth/v1/user'?user:u.pathname==='/rest/v1/rusich_app_access'?
          [{active:true,access_role:'employee',user_id:user.id,username:null}]:{ok:true};
        if(u.pathname.endsWith('/rusich_app_set_username'))saved=true;
        return route.fulfill({json,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}});
      });
      const link=mode==='expired'?'error=access_denied&error_code=otp_expired':'access_token=local-fixture&refresh_token=local-refresh&expires_in=3600&token_type=bearer&type='+mode;
      await p.goto(local+'#'+link);
      if(mode==='expired'){
        await p.waitForFunction(()=>document.querySelector('#login_error').textContent.includes('устарела'),null,{timeout:6000});
      }else{
        await p.locator('#setup_username').waitFor({state:'visible',timeout:7000}).catch(async e=>{throw Error(mode+' '+await p.locator('#login_error').textContent()+' '+e.message)});
        if(mode==='invite')await capture(p,'setup');
        if(await p.locator('#login_password').isVisible())throw Error('Login visible during setup');
        await p.fill('#setup_username','fixture');
        for(const id of ['#setup_password','#setup_password_confirm'])await p.fill(id,'LocalOnly-test42!');
        await Promise.all([p.waitForResponse(r=>r.ok() && r.url().endsWith('/rusich_app_set_username'),{timeout:5000}),p.click('#login_submit')]);
        if(!saved)throw Error('Username not submitted');
      }
      if(mode==='expired')await capture(p,'expired');
      await isolated.close();
      console.log('Mobile setup',mode,'passed');
    }
    const context = await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:320,height:680}});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await capture(page,'login');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // Exercise the real push event and notification handler without messaging an employee.
    const diagnostic=await context.newPage();
    await diagnostic.setViewportSize({width:320,height:720});
    await diagnostic.goto(url+'push-check.html');
    await diagnostic.waitForFunction(()=>!document.getElementById('retry').disabled);
    assert.deepEqual(await diagnostic.locator('#facts div').evaluateAll(nodes=>nodes.filter(n=>n.textContent.includes('PushManager')).map(n=>n.lastChild.textContent)),['Есть','Есть']);
    assert.ok(await diagnostic.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const [reply,expected] of [['default','P13'],['denied','P12'],['granted','Разрешение получено']]){
      await diagnostic.evaluate(value=>{
        const api={permission:'default',requestPermission:async()=>{
          if(!navigator.userActivation.isActive)throw Error('Missing activation');
          if(value==='granted')api.permission=value;
          return value;
        }};
        Object.defineProperty(window,'Notification',{value:api,configurable:true});
        Object.defineProperty(PushManager.prototype,'permissionState',{value:async()=>'prompt',configurable:true});
      },reply);
      await diagnostic.locator('#retry').click();
      await diagnostic.locator('#ask').click({timeout:4000});
      await diagnostic.waitForFunction(()=>!document.getElementById('retry').disabled);
      assert.ok((await diagnostic.locator('#answer').textContent()).startsWith(expected));
      assert.ok(await diagnostic.locator('#ask').isHidden());
      assert.equal(await diagnostic.evaluate(async()=>!!await (await navigator.serviceWorker.ready).pushManager.getSubscription()),false);
    }
    await diagnostic.evaluate(()=>Object.defineProperty(ServiceWorkerRegistration.prototype,'pushManager',{get:()=>undefined}));
    await diagnostic.locator('#retry').click();
    await diagnostic.waitForFunction(()=>document.getElementById('result').textContent.includes('Фоновая служба видит push'),null,{timeout:5000});
    await diagnostic.close();
    console.log('Push diagnostics passed');
    await context.grantPermissions(['notifications'], {origin:url});
    const protocol = await context.newCDPSession(page);
    let registrationId;
    protocol.on('ServiceWorker.workerRegistrationUpdated', ({registrations}) => {
      registrationId ||= registrations.find(r => r.scopeURL === url)?.registrationId;
    });
    await protocol.send('ServiceWorker.enable');
    for (let n=0; n<50 && !registrationId; n++) await new Promise(resolve=>setTimeout(resolve,50));
    if (!registrationId) throw Error('No local service worker');
    await page.evaluate(()=>navigator.serviceWorker.addEventListener('message',e=>{
      if(e.data?.type==='rusich-push-test')window.receipt=e.data;
    }));
    await protocol.send('ServiceWorker.deliverPushMessage', {
      origin:new URL(url).origin, registrationId, data:JSON.stringify({title:'РУСИЧЪ · тест',link:'chat:audit',testId:'device-test'})
    });
    await page.waitForFunction(()=>window.receipt?.id==='device-test' && window.receipt.shown,null,{timeout:5000});
    await page.waitForFunction(async () => {
      const list = await (await navigator.serviceWorker.ready).getNotifications();
      const notification = list.find(n=>n.title==='РУСИЧЪ · тест' && n.data.link==='chat:audit');
      notification?.close();
      return !!notification;
    }, null, {timeout:5000});
    console.log('Local service worker push received');
    const cache = await page.evaluate(async () => {
      const current = (await caches.keys()).find(key => key.startsWith('jewelry-v'));
      const store = await caches.open(current);
      return { current, mobile: !!await store.match('src/features/mobile-push.js'), cloud: !!await store.match('cloud.js') };
    });
    await page.evaluate(async key=>{
      const store=await caches.open(key);
      await store.put('./index.html?login=72',new Response('<input id="login_pin" maxlength="6">',{headers:{'Content-Type':'text/html'}}));
    },cache.current);
    await context.setOffline(true);
    await page.goto(url+'index.html?login=72');
    await page.waitForFunction(()=>typeof requestRusichLogin==='function');
    await page.locator('#login_username').fill('qa-local',{timeout:8000});
    const field=page.locator('#login_password');
    await field.evaluate(e=>{e.setAttribute('maxlength','6');e.inputMode='numeric';});
    await field.pressSequentially('123456TestOverSix!');
    if(!await field.evaluate(e=>e.value.length===18 && e.maxLength===-1 && e.inputMode==='text' &&
      document.getElementById('login_password_count').textContent.endsWith('18'))) throw Error('Mobile login input constrained');
    const sample=' Я!9'.repeat(32);
    await page.evaluate(expected=>{
      window.submissions=[];
      window.initCloud=async()=>({functions:{invoke:async(slug,{body})=>{
        window.submissions.push(slug==='rusich-app-login' && body.password===expected);
        return {error:{status:401}};
      }}});
    },sample);
    await field.fill(sample);
    await field.press('Enter');
    await page.waitForFunction(()=>window.submissions.length===1,null,{timeout:3000});
    await field.fill(sample+'!');
    await field.press('Enter');
    await page.waitForFunction(()=>document.getElementById('login_error').textContent.includes('128'),null,{timeout:3000});
    if(!await page.evaluate(()=>window.submissions.length===1 && window.submissions[0])) throw Error('Password changed or truncated');
    console.log('Mobile login passed at 18, 128 and 129 characters');
    await page.reload();
    await page.waitForFunction(() => typeof toggleRusichPush === 'function' && typeof showWbTab === 'function');
    if (!cache.mobile || !cache.cloud || errors.length) throw new Error(JSON.stringify({ cache, errors }));
    console.log(JSON.stringify({ cache, offline: true, errors }));
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
