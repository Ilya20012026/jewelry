const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('src/features/mobile-push.js', 'utf8');
function setup(permission = 'default', supported = true) {
  const elements = Object.fromEntries(['rusich_push_panel','rusich_push_status','rusich_push_submit',
    'rusich_push_test','rusich_push_pin','chat_notifications_button'].map(id => [id, {
      hidden: id === 'rusich_push_panel', dataset: {}, value: '', setAttribute() {}, focus() {}
    }]));
  const notification = { permission, requestPermission: async () => 'granted' };
  const navigator = supported ? { serviceWorker: { addEventListener() {} } } : {};
  const window = { isSecureContext: true, ...(supported ? { PushManager: {}, Notification: notification } : {}) };
  const context = vm.createContext({ window, navigator, Notification: notification,
    document: { getElementById: id => elements[id] },
    localStorage: { getItem: () => null }, getCurrentUser: () => ({ id: 'employee' }), console });
  vm.runInContext(source, context);
  return { context, elements };
}
test('bell immediately opens settings and closing clears PIN', () => {
  const { context, elements } = setup();
  context.toggleRusichPush();
  assert.equal(elements.rusich_push_panel.hidden, false);
  assert.ok(elements.rusich_push_status.textContent);
  elements.rusich_push_pin.value = '1234';
  context.closeRusichPushPanel();
  assert.equal(elements.rusich_push_panel.hidden, true);
  assert.equal(elements.rusich_push_pin.value, '');
});
test('blocked and unsupported push show an actionable explanation', () => {
  for (const { context, elements } of [setup('denied'), setup('default', false)]) {
    context.toggleRusichPush();
    assert.equal(elements.rusich_push_status.dataset.state, 'error');
    assert.equal(elements.rusich_push_submit.disabled, true);
  }
});
function browser(permission='granted') {
  const {context,elements} = setup(permission);
  const calls = [], values = new Map(), responses = [];
  let subscription = null;
  const manager = {
    getSubscription: async () => subscription,
    subscribe: async () => (subscription = { toJSON: () => ({endpoint:'demo'}), unsubscribe:async()=>{subscription=null;} })
  };
  context.navigator.serviceWorker.ready = Promise.resolve({pushManager:manager});
  context.navigator.serviceWorker.getRegistration = () => context.navigator.serviceWorker.ready;
  context.Notification.requestPermission = async () => context.Notification.permission = 'granted';
  Object.assign(context, {setTimeout,clearTimeout,AbortController,atob,
    localStorage: {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    initCloud:async()=>({auth:{getSession:async()=>({data:{session:{access_token:'session'}}})}}),
    fetch: async (_url,opts)=>{
      const body = JSON.parse(opts.body);
      assert.equal(opts.headers.Authorization,'Bearer session');
      assert.ok(!('pin' in body));
      calls.push(body.action);
      if(body.action==='key')return Response.json({publicKey:'dGVzdA'});
      return responses.shift() || Response.json({ok:true});
    }
  });
  return {context,elements,manager,calls,responses};
}
test('background refresh only renews a previously enabled device for its own employee',async()=>{
  const {context,calls,manager}=browser();
  const storage=context.localStorage;
  await manager.subscribe();
  await context.restoreRusichPush();
  storage.setItem('rusich_push_employee_v1','another');
  await context.restoreRusichPush();
  assert.deepEqual(calls,[]);
  storage.setItem('rusich_push_employee_v1','employee');
  await context.restoreRusichPush();
  await context.restoreRusichPush();
  assert.deepEqual(calls,['subscribe']);
});
test('a stalled browser push service times out with a retryable status',async()=>{
  const {context,elements,manager}=browser();
  await context.toggleRusichPush();
  manager.subscribe=()=>new Promise(()=>{});
  context.setTimeout=fn=>setTimeout(fn,1);
  await context.saveRusichPush();
  assert.match(elements.rusich_push_status.textContent,/браузер не выдал подписку/);
  assert.equal(elements.rusich_push_submit.disabled,false);
  assert.equal(context.isRusichPushEnabled(),false);
});
test('permission and registration need only one click, missing server registration is repaired on test',async()=>{
  const {context,elements,calls,responses,manager}=browser('default');
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.equal(context.isRusichPushEnabled(),true);
  responses.push(Response.json({error:'subscription_not_registered'},{status:404}));
  await context.testRusichPush();
  assert.deepEqual(calls,['key','subscribe','test','subscribe','test']);
  assert.equal(elements.rusich_push_status.dataset.state,'success');
  context.getCurrentUser=()=>null;
  await context.detachRusichPushOnLogout('employee');
  assert.equal(await manager.getSubscription(),null);
});
test('failed registration is retryable, expired browser endpoint can be replaced',async()=>{
  const {context,elements,responses,manager}=browser();
  await context.toggleRusichPush();
  responses.push(Response.json({error:'auth_required'},{status:401}));
  await context.saveRusichPush();
  assert.match(elements.rusich_push_status.textContent,/Войдите/);
  assert.equal(context.isRusichPushEnabled(),false);
  await context.saveRusichPush();
  assert.equal(context.isRusichPushEnabled(),true);
  responses.push(Response.json({error:'subscription_expired'},{status:410}));
  await context.testRusichPush();
  assert.equal(await manager.getSubscription(),null);
  assert.equal(context.isRusichPushEnabled(),false);
  await context.saveRusichPush();
  assert.equal(context.isRusichPushEnabled(),true);
  await context.saveRusichPush();
  assert.equal(context.isRusichPushEnabled(),false);
});
