const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');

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
