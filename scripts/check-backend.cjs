const fs = require('node:fs');
const expected = fs.readFileSync('cloud.js','utf8');
const key = expected.match(/const SUPABASE_KEY = '([^']+)'/)?.[1];
const base = new URL(process.argv[2] || expected.match(/const RUSICH_PROJECT_ORIGIN = '([^']+)'/)[1]);
if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/') throw Error('Expected a trusted HTTPS origin');

async function check(path, method = 'GET') {
  const res = await fetch(new URL(path,base), { method, headers: {apikey:key}, signal:AbortSignal.timeout(7000) });
  if (!res.ok) throw Error(path + ' · HTTP ' + res.status);
  return path + ' · HTTP ' + res.status;
}

function realtime() {
  return new Promise((resolve,reject) => {
    const url = new URL('/realtime/v1/websocket',base);
    url.protocol = 'wss:';
    url.searchParams.set('apikey',key);
    url.searchParams.set('vsn','1.0.0');
    const ws = new WebSocket(url);
    const timer = setTimeout(()=>finish(Error('Realtime timed out')),7000);
    function finish(error) {
      clearTimeout(timer);
      ws.close();
      if(error) reject(error); else resolve('Realtime · heartbeat reply');
    }
    ws.onopen = () => ws.send(JSON.stringify({topic:'phoenix',event:'heartbeat',payload:{},ref:'probe'}));
    ws.onmessage = event => {
      if (JSON.parse(event.data).ref === 'probe') finish();
    };
    ws.onerror = () => finish(Error('Realtime connection failed'));
  });
}

Promise.allSettled([check('/auth/v1/health'),check('/functions/v1/rusich-app-login','OPTIONS'),realtime()])
  .then(results => {
    for (const result of results) console.log(result.value ?? result.reason.message);
    process.exitCode = results.some(result=>result.status==='rejected') ? 1 : 0;
  });
