const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');

test('FCM sends a queued chat notification without exposing its contents', async () => {
  const code = stripTypeScriptTypes(fs.readFileSync('supabase/functions/rusich-push/index.ts', 'utf8').replace(/^import .*$/gm, ''));
  const environment = {
    SUPABASE_URL: 'https://db.test',
    RUSICH_FCM_PROJECT_ID: 'rusich-push-pilot',
    RUSICH_FCM_PILOT_EMPLOYEE: 'recipient',
    RUSICH_FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: 'rusich-push-pilot', client_email: 'push@test.invalid', private_key: 'unused in mock',
    }),
  };
  let handle, deleted, sent;
  vm.runInNewContext(code, {
    Response, AbortSignal,
    Deno: {env:{get:key=>environment[key]}, serve:callback=>{handle=callback}},
    GoogleAuth: class { async getAccessToken() { return 'mock-access'; } },
    webpush: {setVapidDetails(){}},
    fetch: async (target, options) => {
      if (target.startsWith('https://fcm.googleapis.com/')) {
        assert.equal(target, 'https://fcm.googleapis.com/v1/projects/rusich-push-pilot/messages:send');
        assert.equal(options.headers.Authorization, 'Bearer mock-access');
        assert.doesNotMatch(options.body, /private chat contents/);
        sent = JSON.parse(options.body).message;
        return Response.json({name:'accepted'});
      }
      if (target.includes('rusich_push_config?')) return Response.json([{dispatch_secret:'test-dispatch'}]);
      if (target.includes('rusich_push_claim')) return Response.json([{
        id:1, employee_id:'recipient', payload:{title:'private chat contents', link:'chat:team-004'},
      }]);
      if (target.includes('rusich_push_subscriptions?')) return Response.json([]);
      if (target.includes('rusich_native_push_recipients')) {
        assert.equal(JSON.parse(options.body).p_employee, 'recipient');
        return Response.json([{id:'device-one',token:'fcm-test-token'}]);
      }
      if (target.includes('rusich_push_queue?id=eq.1')) {
        deleted = options.method === 'DELETE';
        return Response.json([]);
      }
      throw Error('unexpected path');
    },
  });
  const response = await handle(new Request('https://test.local/', {
    method:'POST', headers:{'x-rusich-dispatch':'test-dispatch'}, body:JSON.stringify({action:'dispatch'}),
  }));
  assert.equal(response.status, 200);
  assert.equal(sent.token, 'fcm-test-token');
  assert.equal(sent.data.route, 'chat:team-004');
  assert.equal(sent.data.kind, 'notification');
  assert.equal(sent.notification, undefined);
  assert.equal(deleted, true);
});

test('push validates session and employee before registering, testing or revoking a device', {skip: !stripTypeScriptTypes}, async () => {
  const code = stripTypeScriptTypes(fs.readFileSync('supabase/functions/rusich-push/index.ts', 'utf8').replace(/^import .*$/gm, ''));
  let handle, registered, expired = false, active = true;
  const subscription = {endpoint:'https://fcm.googleapis.com/fcm/send/demo', keys:{p256dh:'p',auth:'a'}};
  const calls = [];
  vm.runInNewContext(code, {
    URL, Response, Deno: {env:{get:k=>k}, serve:f=>{handle=f}},
    createClient:()=>({auth:{getUser:async token=>({data:{user:token==='valid'?{id:'one'}:null}})}}),
    webpush: {setVapidDetails(){}, sendNotification:async (sub,content)=>{
      assert.equal(JSON.parse(content).testId,'af189780-f527-46c5-9168-a3ab08003df4');
      calls.push(sub.endpoint);
      if(expired) throw {statusCode:410};
    }},
    fetch: async (url, opts) => {
      if(url.includes('rusich_push_config?')) return Response.json([{public_key:'key'}]);
      if(url.includes('rusich_app_access?') && url.endsWith('eq.one')) return Response.json([{employee_id:'emp', active}]);
      if(url.includes('rpc/rusich_push_allow_attempt')) return Response.json(true);
      if(!url.includes('rusich_push_subscriptions?')) throw Error('unexpected path');
      if(opts.method==='POST') registered = JSON.parse(opts.body);
      else {
        assert.match(url, /employee_id=eq.emp/);
        if(opts.method==='DELETE') registered = null;
      }
      return Response.json(registered?[registered]:[]);
    },
  });
  const call = async (action, employeeId='emp', token='valid', sub=subscription) =>
    (await handle(new Request('https://test.local/', {method:'POST',
      headers: token?{Authorization:'Bearer '+token}:{}, body:JSON.stringify({action,employeeId,subscription:sub,testId:'af189780-f527-46c5-9168-a3ab08003df4'})}))).status;
  assert.equal(await call('key','',null),200);
  for(const action of ['subscribe','unsubscribe','test']){
    assert.equal(await call(action,'emp',null),401);
    assert.equal(await call(action,'emp','invalid'),401);
    assert.equal(await call(action,'another'),401);
  }
  active=false;
  assert.equal(await call('subscribe'),401);
  active=true;
  assert.equal(await call('subscribe','emp','valid',{...subscription,endpoint:'https://unknown.example/'}),400);
  assert.equal(registered,undefined);
  assert.equal(await call('test'),404);
  const chromium = {...subscription, endpoint:'https://jmt17.google.com/fcm/send/demo:token_123'};
  for (const endpoint of ['https://jmt17.google.com/other','https://jmt17.google.com.invalid/fcm/send/demo',
    'https://jmt17.google.com/fcm/send/demo?route=other','http://jmt17.google.com/fcm/send/demo']) {
    assert.equal(await call('subscribe','emp','valid',{...subscription,endpoint}),400);
  }
  assert.equal(await call('subscribe','emp','valid',chromium),200);
  assert.equal(registered.endpoint,chromium.endpoint);
  assert.equal(await call('unsubscribe','emp','valid',chromium),200);
  assert.equal(await call('subscribe'),200);
  assert.equal(registered.employee_id,'emp');
  assert.equal(await call('test'),200);
  assert.deepEqual(calls,[subscription.endpoint]);
  expired=true;
  assert.equal(await call('test'),410);
  assert.equal(registered,null);
  assert.equal(await call('subscribe'),200);
  assert.equal(await call('unsubscribe'),200);
  assert.equal(registered,null);
});

test('RuStore queue retries only the failed channel and revokes an expired device for its owner', async () => {
  const code = stripTypeScriptTypes(fs.readFileSync('supabase/functions/rusich-push/index.ts', 'utf8').replace(/^import .*$/gm, ''));
  const device = 'af189780-f527-46c5-9168-a3ab08003df4';
  const environment = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'public',
    RUSICH_RUSTORE_PROJECT_ID: 'test-project', RUSICH_RUSTORE_SERVICE_TOKEN: 'test-token' };
  let handle, registered, acknowledged, browserCount = 0, providerCount = 0, phase = 0, removed = 0;
  const browser = { endpoint: 'https://fcm.googleapis.com/fcm/send/demo', keys: {auth:'a',p256dh:'p'} };
  const queue = { id: 1, employee_id: 'emp', attempts: 1, payload: { title:'internal text', link:'chat:team-004' } };
  vm.runInNewContext(code, {
    URL, Response, AbortSignal, Deno: {env:{get:k=>environment[k]}, serve:f=>{handle=f}},
    createClient:()=>({auth:{getUser:async token=>({data:{user:token==='valid'?{id:'one'}:null}})}}),
    webpush: {setVapidDetails(){},sendNotification:async()=>{browserCount++;}},
    fetch: async (target, options) => {
      const url = new URL(target);
      if (url.hostname === 'vkpns.rustore.ru') {
        assert.equal(url.pathname, '/v1/projects/test-project/messages:send');
        assert.equal(options.headers.Authorization, 'Bearer test-token');
        const request = JSON.parse(options.body).message;
        assert.equal(request.token, 'valid-rustore-token');
        assert.equal(request.data.route, phase === 2 ? '' : 'chat:team-004');
        assert.equal(request.notification, undefined);
        assert.doesNotMatch(options.body, /internal text/);
        providerCount++;
        if (phase === 0) return Response.json({}, {status:503});
        if (phase === 2) return Response.json({error:{status:'UNREGISTERED'}},{status:404});
        return Response.json({name:'accepted'});
      }
      if (target.includes('rusich_push_config?')) return Response.json([{public_key:'key',dispatch_secret:'dispatch'}]);
      if (target.includes('rusich_app_access?')) return Response.json([{employee_id:'emp',active:true}]);
      if (target.includes('rusich_push_allow_attempt')) return Response.json(true);
      if (target.includes('rusich_native_push_register')) {
        registered = JSON.parse(options.body);
        return Response.json(true);
      }
      if (target.includes('rusich_native_push_recipients')) return Response.json(registered?[{id:device,token:registered.p_token}]:[]);
      if (target.includes('rusich_native_push_devices?')) {
        assert.equal(url.searchParams.get('id'),'eq.'+device);
        assert.equal(url.searchParams.get('employee_id'),'eq.emp');
        assert.equal(url.searchParams.get('token'),'eq.valid-rustore-token');
        registered = null; removed++;
        return Response.json([]);
      }
      if (target.includes('rusich_push_claim')) return Response.json([queue]);
      if (target.includes('rusich_push_subscriptions?')) return Response.json([{endpoint:browser.endpoint,subscription:browser}]);
      if (target.includes('rusich_push_queue?')) {
        if (options.method === 'PATCH') queue.payload = JSON.parse(options.body).payload;
        else acknowledged = true;
        return Response.json([]);
      }
      throw Error('Unexpected mocked route');
    }
  });
  const call = (action, other={}) => handle(new Request('https://test.local/', {
    method:'POST', headers:{ Authorization:'Bearer valid','x-rusich-dispatch':'dispatch' },
    body:JSON.stringify({action,employeeId:'emp',deviceId:device,token:'valid-rustore-token',...other})
  }));
  assert.equal((await call('native_subscribe',{employeeId:'unknown'})).status,401);
  assert.equal((await call('native_subscribe')).status,200);
  assert.equal(registered.p_employee,'emp');
  assert.equal((await call('dispatch')).status,200);
  assert.deepEqual(queue.payload.delivered,[browser.endpoint]);
  assert.equal(acknowledged,undefined);
  phase++;
  assert.equal((await call('dispatch')).status,200);
  assert.equal(acknowledged,true);
  assert.equal(browserCount,1);
  assert.equal(providerCount,2);
  phase++;
  assert.equal((await call('native_test')).status,410);
  assert.equal(removed,1);
});
