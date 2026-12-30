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
  const nativeEvents = new Map();
  const window = { isSecureContext: true, addEventListener: (name, handler) => nativeEvents.set(name, handler),
    ...(supported ? { PushManager: {}, Notification: notification } : {}) };
  const context = vm.createContext({ window, navigator, Notification: notification, SUPABASE_URL: 'https://db.example.test',
    document: { getElementById: id => elements[id] },
    localStorage: { getItem: () => null }, getCurrentUser: () => ({ id: 'employee' }), console });
  vm.runInContext(source, context);
  return { context, elements, nativeEvents };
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
  const {context,elements,nativeEvents} = setup(permission);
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
  return {context,elements,manager,calls,responses,nativeEvents};
}
test('native enrollment ignores duplicate token callbacks and unregisters a pending binding on logout', async () => {
  const { context, nativeEvents } = browser();
  const commands = [];
  const requests = [];
  let acceptRegistration;
  context.window.RusichNative = {
    platform: () => 'Android',
    pushProvider: () => 'fcm',
    permission: () => 'granted',
    send: command => commands.push(command),
  };
  context.rusichPushRequest = async request => {
    requests.push(request.action);
    if (request.action === 'native_subscribe') {
      await new Promise(resolve => { acceptRegistration = resolve; });
    }
  };
  await context.saveRusichPush();
  const device = {detail:'native-push-device:af189780-f527-46c5-9168-a3ab08003df4:token'};
  const receive = nativeEvents.get('rusich-native-push-device');
  const pending = receive(device);
  await receive(device);
  const detach = context.detachNativePush('employee');
  acceptRegistration();
  await Promise.all([pending, detach]);
  assert.deepEqual(requests, ['native_subscribe', 'native_unsubscribe']);
  assert.deepEqual(commands, ['native-push-register', 'native-push-unlink']);
  assert.equal(context.readNativePushBinding(), null);
});
test('a browser without page Notification can ask via worker and verifies grant before linking',async()=>{
  const {context,manager,calls,elements}=browser();
  delete context.Notification;
  delete context.window.Notification;
  const reg=await context.navigator.serviceWorker.ready;
  reg.showNotification=()=>{};
  manager.permissionState=async()=>await manager.getSubscription()?'granted':'prompt';
  await context.toggleRusichPush();
  assert.equal(elements.rusich_push_submit.disabled,false);
  assert.deepEqual(calls,['key']);
  await context.saveRusichPush();
  assert.deepEqual(calls,['key','subscribe']);
  assert.equal(context.isRusichPushEnabled(),true);
  await context.saveRusichPush();
  assert.equal(context.isRusichPushEnabled(),false);
});
test('fallback never links a blocked or unconfirmed device',async()=>{
  for(const state of ['denied','prompt']){
    const {context,manager,calls,elements}=browser();
    delete context.Notification;
    delete context.window.Notification;
    (await context.navigator.serviceWorker.ready).showNotification=()=>{};
    manager.permissionState=async()=>state;
    await context.toggleRusichPush();
    if(state==='prompt')await context.saveRusichPush();
    else assert.equal(elements.rusich_push_submit.disabled,true);
    assert.equal(elements.rusich_push_status.dataset.state,'error');
    assert.deepEqual(calls,['key']);
  }
});
test('diagnoses missing browser capabilities separately from permission denial',async()=>{
  for(const reason of ['Service Worker','HTTPS','PushManager','showNotification']){
    const {context,elements}=browser();
    if(reason==='Service Worker')delete context.navigator.serviceWorker;
    if(reason==='HTTPS')context.window.isSecureContext=false;
    if(reason==='PushManager')context.navigator.serviceWorker.ready=Promise.resolve({});
    if(reason==='showNotification')delete context.window.Notification;
    await context.toggleRusichPush();
    assert.ok(elements.rusich_push_status.textContent.toLowerCase().includes(reason.toLowerCase()));
    assert.equal(elements.rusich_push_submit.disabled,true);
  }
});
test('a replaced registration is rechecked only for the same scope',async()=>{
  for(const scope of ['/jewelry/','/']){
    const {context,elements,manager,calls}=browser();
    context.navigator.serviceWorker.ready=Promise.resolve({scope:'/jewelry/'});
    context.navigator.serviceWorker.getRegistration=async()=>({scope,active:{},pushManager:manager});
    await context.toggleRusichPush();
    assert.equal(elements.rusich_push_submit.disabled,scope==='/');
    assert.deepEqual(calls,scope==='/'?[]:['key']);
  }
});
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
test('Android requests permission directly on tap and distinguishes denied site permission from a rejected subscription',async()=>{
  const {context,elements,manager,calls}=browser('denied');
  context.navigator.userAgent='Android YaBrowser';
  elements.rusich_push_retry={hidden:true};
  elements.rusich_push_device={};
  await context.toggleRusichPush();
  assert.equal(elements.rusich_push_retry.hidden,false);
  assert.match(elements.rusich_push_status.textContent,/ilya20012026.github.io/);
  context.Notification.permission='default';
  let tapped=false;
  context.Notification.requestPermission=()=>{
    assert.equal(tapped,false);
    tapped=true;
    return Promise.resolve(context.Notification.permission='granted');
  };
  await context.retryRusichPush();
  const subscribe=manager.subscribe;
  manager.subscribe=()=>{
    assert.ok(tapped);
    throw new DOMException('Registration refused','NotAllowedError');
  };
  const result=context.saveRusichPush();
  assert.ok(tapped);
  await result;
  assert.match(elements.rusich_push_status.textContent,/Разрешение уже есть/);
  assert.match(elements.rusich_push_device.textContent,/разрешено.*нет/);
  manager.subscribe=subscribe;
  await context.saveRusichPush();
  assert.deepEqual(calls,['key','subscribe']);
  assert.match(elements.rusich_push_device.textContent,/разрешено.*есть/);
});
test('undecided permission never registers device and can be retried with a callback-only browser',async()=>{
  const {context,elements,calls}=browser('default');
  elements.rusich_push_retry={hidden:true};
  context.localStorage.setItem('rusich_push_employee_v1','employee');
  assert.equal(context.isRusichPushEnabled(),false);
  context.Notification.requestPermission=async()=>'default';
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.deepEqual(calls,['key']);
  assert.equal(elements.rusich_push_retry.hidden,true);
  assert.match(elements.rusich_push_status.textContent,/Запросить через службу push/);
  context.closeRusichPushPanel();
  context.Notification.requestPermission=cb=>cb(context.Notification.permission='granted');
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.deepEqual(calls,['key','key','subscribe']);
});
test('quiet prompt offers a separate user gesture without automatic subscription',async()=>{
  const {context,calls,manager,elements}=browser('default');
  context.Notification.requestPermission=async()=>'default';
  await context.toggleRusichPush();
  await context.saveRusichPush();
  await context.retryRusichPush();
  assert.match(elements.rusich_push_submit.textContent,/через службу/);
  assert.equal(await manager.getSubscription(),null);
  const subscribe=manager.subscribe;
  let tapped=false;
  manager.subscribe=()=>{tapped=true;context.Notification.permission='granted';return subscribe()};
  const pending=context.saveRusichPush();
  assert.ok(tapped);
  await pending;
  assert.deepEqual(calls,['key','subscribe']);
});
test('an unsaved refusal offers an explicit fallback without sending a subscription',async()=>{
  const {context,elements,calls}=browser('default');
  context.Notification.requestPermission=async()=>'denied';
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.match(elements.rusich_push_submit.textContent,/через службу/);
  assert.deepEqual(calls,['key']);
});
test('direct push refusal is distinguishable from the first silent prompt',async()=>{
  const {context,elements,manager,calls}=browser('default');
  context.Notification.requestPermission=async()=>'default';
  manager.subscribe=async()=>{throw new DOMException('Refused','NotAllowedError')};
  await context.toggleRusichPush();
  await context.saveRusichPush();
  await context.saveRusichPush();
  assert.match(elements.rusich_push_status.textContent,/P02.*NotAllowedError/);
  assert.deepEqual(calls,['key']);
});
test('iOS tab and embedded browser explain how to open a supported window',async()=>{
  for(const ios of [true,false]){
    const {context,elements,calls}=browser('default');
    if(ios)context.navigator.userAgent='iPhone';
    else context.window.top={};
    await context.toggleRusichPush();
    assert.equal(elements.rusich_push_submit.disabled,true);
    assert.match(elements.rusich_push_status.textContent,ios?/Домой/:/отдельной вкладке/);
    assert.deepEqual(calls,[]);
  }
});
test('a rejected permission stops subscription until site settings change',async()=>{
  const {context,elements,calls}=browser('default');
  context.Notification.requestPermission=async()=>context.Notification.permission='denied';
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.deepEqual(calls,[]);
  assert.equal(elements.rusich_push_submit.disabled,true);
  assert.match(elements.rusich_push_status.textContent,/заблокированы/);
});
test('Android restores lost subscription even when last check was today and verifies the matching receipt',async()=>{
  const {context,elements,calls,manager}=browser();
  context.navigator.userAgent='Android';
  context.window.crypto={randomUUID:()=> 'device-test'};
  elements.android_push_setup={style:{}};
  context.refreshRusichPushButton();
  assert.equal(elements.android_push_setup.hidden,false);
  await context.toggleRusichPush();
  await context.saveRusichPush();
  assert.equal(elements.android_push_setup.hidden,true);
  await (await manager.getSubscription()).unsubscribe();
  await context.restoreRusichPush();
  assert.deepEqual(calls,['key','subscribe','key','subscribe']);
  await context.testRusichPush();
  context.pushTestReceipt({id:'other',shown:true});
  assert.equal(elements.rusich_push_status.dataset.state,'busy');
  context.pushTestReceipt({id:'device-test',shown:true});
  assert.match(elements.rusich_push_status.textContent,/Тест получен/);
  await context.testRusichPush();
  context.pushTestReceipt({id:'device-test',shown:false});
  assert.equal(elements.rusich_push_status.dataset.state,'error');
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
