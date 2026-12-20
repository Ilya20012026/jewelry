// Verify the real service worker installs and its cached app shell opens offline.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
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
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // Exercise the real push event and notification handler without messaging an employee.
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
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => typeof toggleRusichPush === 'function' && typeof showWbTab === 'function');
    if (!cache.mobile || !cache.cloud || errors.length) throw new Error(JSON.stringify({ cache, errors }));
    console.log(JSON.stringify({ cache, offline: true, errors }));
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
