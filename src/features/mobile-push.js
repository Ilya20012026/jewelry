// Push subscriptions belong to this browser installation and the selected employee.
const RUSICH_PUSH_LOCAL = 'rusich_push_employee_v1';
const RUSICH_PUSH_CHECKED = 'rusich_push_checked_v1';
let rusichPushPrepared = null;
let pushTestPending = null;
let restoringDevice = false;
const nativePushBinding = 'rusich_native_push_binding_v1';
let nativePushEnrollment = null;
let nativePushTimer;
function readNativePushBinding() {
  try { return JSON.parse(localStorage.getItem(nativePushBinding)); }
  catch { return null; }
}
function startNativePushEnrollment(employeeId, prompt = false) {
  if (nativePushEnrollment) return;
  const enrollment = { employeeId: String(employeeId), requested: false };
  nativePushEnrollment = enrollment;
  nativePushTimer = setTimeout(() => {
    if (nativePushEnrollment !== enrollment) return;
    nativePushEnrollment = null;
    if (String(getCurrentUser()?.id) === enrollment.employeeId) {
      checkPushDevice();
      rusichPushStatus('Не удалось получить подтверждение от Android. Повторите попытку.', 'error');
    }
  }, 25000);
  if (prompt) window.RusichNative.send('request-notifications');
  else requestNativePushToken(enrollment);
}
function requestNativePushToken(enrollment) {
  if (enrollment.requested) return;
  enrollment.requested = true;
  window.RusichNative.send('native-push-register');
}
async function detachNativePush(employeeId) {
  clearTimeout(nativePushTimer);
  const enrollment = nativePushEnrollment;
  nativePushEnrollment = null;
  window.RusichNative?.send('native-push-unlink');
  const binding = readNativePushBinding();
  const owner = String(employeeId);
  if (binding?.employeeId === owner) localStorage.removeItem(nativePushBinding);
  if (enrollment?.employeeId === owner && enrollment.registering) {
    await enrollment.registering.catch(() => {});
  }
  const deviceId = enrollment?.employeeId === owner && enrollment.deviceId ||
    (binding?.employeeId === owner ? binding.deviceId : null);
  if (deviceId) await rusichPushRequest({action:'native_unsubscribe', employeeId, deviceId});
}
async function rusichPushRequest(payload) {
  const sb = await initCloud();
  const { data: sessionData } = await sb?.auth?.getSession?.() || {};
  const accessToken = sessionData?.session?.access_token;
  if (payload.action !== 'key' && !accessToken) throw new Error('Войдите в приложение, чтобы настроить push-уведомления.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(SUPABASE_URL + '/functions/v1/rusich-push', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) }, body: JSON.stringify(payload), signal: controller.signal
    });
  } finally { clearTimeout(timeout); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errors = {
      unsupported_push_service: 'Сервер не поддерживает службу push этого браузера' + (result.host ? ' (' + result.host + ')' : '') + '. Сообщите это имя службы для диагностики.',
      invalid_subscription: 'Браузер вернул некорректную подписку.',
      invalid_employee: 'Не удалось определить сотрудника. Войдите заново.',
      'Invalid credentials': 'Сервер отклонил учётные данные. Обновите приложение и войдите заново.',
      subscription_expired: 'Служба браузера отозвала подписку. Включите уведомления заново.',
      subscription_not_registered: 'Подписка отсутствует на сервере. Подключите уведомления заново.',
      auth_required: 'Войдите в приложение заново и повторите настройку уведомлений.',
      push_delivery_failed: 'Служба push не приняла тест. Код: ' + (result.providerStatus || 'нет ответа') + '.'
    };
    const message = errors[result.error] || (response.status === 429 ? 'Слишком много попыток. Повторите позже.' : response.status === 403 ? 'У учётной записи нет доступа к выбранному сотруднику.' : 'Не удалось выполнить запрос push (HTTP ' + response.status + '). Повторите позже.');
    throw Object.assign(new Error(message), { code: result.error });
  }
  return result;
}
function pushKeyBytes(key) {
  const base64 = (key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}
async function waitForPushBrowser(promise, message) {
  let timer;
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error(message)),25000);
    })]);
  } finally { clearTimeout(timer); }
}
function isRusichPushEnabled() {
  const user = getCurrentUser();
  return !!user && pushPermission()==='granted' && localStorage.getItem(RUSICH_PUSH_LOCAL) === String(user.id);
}
// A browser grant alone is not consent to link this device to a different employee.
async function restoreRusichPush() {
  if (window.RusichNative?.pushProvider?.()) {
    const employeeId = getCurrentUser()?.id;
    if (employeeId && readNativePushBinding()?.employeeId === String(employeeId)
        && window.RusichNative.permission() === 'granted') startNativePushEnrollment(employeeId);
    return;
  }
  if(restoringDevice||!rusichPushSupported())return;
  if(!window.Notification && getCurrentUser()?.id && localStorage.getItem(RUSICH_PUSH_LOCAL)===String(getCurrentUser().id)){
    try{
      const registration=await navigator.serviceWorker.getRegistration();
      if(registration?.pushManager)await readWorkerPermission(registration);
    }catch{return}
  }
  if(restoringDevice||!isRusichPushEnabled())return;
  const employeeId = getCurrentUser().id;
  const last = Number(localStorage.getItem(RUSICH_PUSH_CHECKED));
  const active = () => getCurrentUser()?.id === employeeId && isRusichPushEnabled();
  restoringDevice = true;
  try {
    const registration = await waitForPushBrowser(navigator.serviceWorker.ready, 'Сервис приложения не готов.');
    if (!registration?.pushManager) return;
    let subscription = await waitForPushBrowser(registration.pushManager.getSubscription(), 'Подписка недоступна.');
    if (!active()) return;
    if (subscription && last && Date.now() >= last && Date.now() - last < 24 * 3600000) return;
    if (!subscription) {
      localStorage.removeItem(RUSICH_PUSH_CHECKED);
      const { publicKey } = await rusichPushRequest({action:'key'});
      if (!active()) return;
      subscription = await waitForPushBrowser(registration.pushManager.subscribe({
        userVisibleOnly:true, applicationServerKey:pushKeyBytes(publicKey)
      }), 'Браузер не восстановил подписку.');
      if (!active()) return;
    }
    await rusichPushRequest({action:'subscribe', employeeId, subscription:subscription.toJSON()});
    if (getCurrentUser()?.id === employeeId && isRusichPushEnabled()) localStorage.setItem(RUSICH_PUSH_CHECKED,String(Date.now()));
  } catch (error) {
    console.warn('Не удалось обновить подписку:', rusichPushError(error));
    if (active() && typeof showToast==='function') showToast('Проверьте уведомления на этом устройстве в разделе «Сообщения» через колокольчик.', 'warn');
  } finally { restoringDevice=false; }
}
async function detachRusichPushOnLogout(employeeId) {
  rusichPushPrepared = null;
  closeRusichPushPanel();
  if (!employeeId || localStorage.getItem(RUSICH_PUSH_LOCAL) !== String(employeeId)) return;
  localStorage.removeItem(RUSICH_PUSH_CHECKED);
  localStorage.removeItem(RUSICH_PUSH_LOCAL);
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription && !localStorage.getItem(RUSICH_PUSH_LOCAL)) await subscription.unsubscribe();
  } catch (error) { console.warn('Не удалось отключить push при выходе:', error); }
}
function rusichPushStatus(message, state = '') {
  const status = document.getElementById('rusich_push_status');
  if (status) { status.textContent = message; status.dataset.state = state; }
}
let workerPushPermission;
function pushPermission(){
  return window.Notification?.permission ?? workerPushPermission;
}
function pushSupportProblem(){
  if(!window.isSecureContext)return 'Браузер не считает соединение защищённым. Откройте https://ilya20012026.github.io/jewelry/ напрямую.';
  try{
    if(navigator.serviceWorker)return '';
  }catch{}
  return 'Фоновая служба сайта недоступна (Service Worker). Проверьте, разрешено ли хранение данных сайта. Если оно разрешено, попробуйте другой браузер.';
}
function rusichPushSupported(){
  return !pushSupportProblem();
}
async function readWorkerPermission(registration,key){
  if(window.Notification?.permission!=null)return;
  const manager=registration.pushManager;
  if(typeof registration.showNotification!=='function')
    throw Error('Браузер не предоставляет показ системных уведомлений (Notification и showNotification). Обновите браузер или откройте РУСИЧЪ в другом браузере.');
  if(typeof manager.permissionState!=='function')
    throw Error('Браузер не даёт проверить разрешение на push (permissionState). Попробуйте другой браузер.');
  const state=await waitForPushBrowser(manager.permissionState({userVisibleOnly:true,...(key?{applicationServerKey:pushKeyBytes(key)}:{})}),'Браузер не ответил на проверку разрешения push.');
  workerPushPermission=state==='prompt'?'default':state;
  if(state==='denied')throw Error(pushPermissionProblem());
}
function pushHomeScreenRequired(){
  const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent||'') ||
    (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  return ios && !navigator.standalone && !window.matchMedia?.('(display-mode: standalone)').matches;
}
function pushPermissionProblem() {
  if (pushPermission()==='denied') return 'Браузер сообщает, что уведомления для ilya20012026.github.io заблокированы. '+rusichBrowserHint();
  if (pushPermission()==='granted') return 'Разрешение уже есть. Браузер отклонил регистрацию push. Откройте сайт напрямую в обычной вкладке и повторите подключение.';
  return 'Браузер не подтвердил разрешение. Откройте «Диагностику» и нажмите «Запросить разрешение». Код P01.';
}
function pushDeviceInfo(subscription) {
  const info=document.getElementById('rusich_push_device');
  if(!info) return;
  const state={granted:'разрешено',denied:'заблокировано',default:'нет решения'};
  info.textContent='Уведомления сайта · '+(state[pushPermission()]||'нет данных')+
    (window.Notification?.permission==null?' · Проверка через фоновую службу':'')+
    (subscription===undefined?'':' · Подписка браузера · '+(subscription?'есть':'нет'));
}
function rusichBrowserHint() {
  const ua=navigator.userAgent||'';
  const site=/YaBrowser/i.test(ua)?'Яндекс Браузер → Настройки → Уведомления → Уведомления от сайтов → ilya20012026.github.io.':
    'Откройте настройки сайта у адресной строки и разрешите уведомления для ilya20012026.github.io.';
  return site+(/Android/i.test(ua)?' В Android также проверьте «Настройки → Приложения → ваш браузер → Уведомления».':'');
}
function toggleRusichPush() {
  const panel = document.getElementById('rusich_push_panel');
  if (!panel) return;
  if (!panel.hidden) return closeRusichPushPanel();
  // The assistant may open this dialog while the Messages tab is hidden.
  if (document.body && panel.parentElement !== document.body) document.body.append(panel);
  panel.hidden = false;
  if (typeof panel.showModal === 'function') panel.showModal();
  else panel.setAttribute('open', '');
  document.getElementById('chat_notifications_button')?.setAttribute('aria-expanded', 'true');
  return checkPushDevice();
}
function checkPushDevice() {
  const submit=document.getElementById('rusich_push_submit');
  const test=document.getElementById('rusich_push_test');
  const retry=document.getElementById('rusich_push_retry');
  const platform = window.RusichNative?.platform();
  if (window.RusichNative?.pushProvider?.()) {
    const employeeId = getCurrentUser()?.id;
    const linked = window.RusichNative.permission() === 'granted' &&
      !!employeeId && readNativePushBinding()?.employeeId === String(employeeId);
    if (retry) retry.hidden = true;
    if (test) test.disabled = !linked;
    submit.textContent = linked ? 'Отключить уведомления' : 'Включить уведомления';
    submit.disabled = !employeeId || !!nativePushEnrollment;
    return rusichPushStatus(linked ? 'Системные уведомления включены.' : 'Разрешите уведомления Android для этого устройства.');
  }
  if (platform) {
    const granted = window.RusichNative.permission() === 'granted';
    if (retry) retry.hidden = true;
    if (test) test.disabled = !granted;
    pushDeviceInfo();
    const device = document.getElementById('rusich_push_device');
    if (device) device.textContent = platform + (granted ? ' · разрешено' : ' · нужно разрешение');
    submit.textContent = granted ? 'Настройки уведомлений' : 'Разрешить уведомления';
    submit.disabled = !getCurrentUser() || (granted && platform === 'Apple');
    return rusichPushStatus('Тестовое приложение показывает сообщения, пока его сеанс работает. Для работы после выхода нужен отдельный канал системных уведомлений.');
  }
  if (retry) retry.hidden=true;
  workerPushPermission=undefined;
  pushDeviceInfo();
  const enabled = isRusichPushEnabled();
  if (test) test.disabled = !enabled;
  submit.textContent = enabled ? 'Отключить уведомления' : 'Включить уведомления';
  submit.disabled = false;
  if (!getCurrentUser()) {
    rusichPushStatus('Войдите под своей учётной записью.', 'error'); submit.disabled = true;
  } else if (pushHomeScreenRequired() || (window.top && window.top!==window.self)) {
    rusichPushStatus(pushHomeScreenRequired()?'На iPhone или iPad откройте РУСИЧЪ в Safari, нажмите «Поделиться» → «На экран Домой». Запустите РУСИЧЪ с иконки и включите уведомления там.':'Откройте РУСИЧЪ в отдельной вкладке. Во встроенном окне запрос недоступен.', 'error');
    submit.disabled=true;
    if(test)test.disabled=true;
  } else if (!rusichPushSupported()) {
    rusichPushPrepared=null;
    rusichPushStatus(pushSupportProblem(), 'error');
    if(retry)retry.hidden=false;
    if(test)test.disabled=true;
    submit.disabled = true;
  } else if (pushPermission() === 'denied') {
    rusichPushPrepared = null;
    rusichPushStatus(pushPermissionProblem(), 'error');
    if (retry) retry.hidden=false;
    submit.disabled = true;
    if (test) test.disabled = true;
  } else if(pushPermission()==='default' && typeof window.Notification?.requestPermission==='function'){
    // Ask on the actual tap, before reading a subscription or waiting on the network.
    rusichPushPrepared={employeeId:getCurrentUser().id,needsSetup:true};
    submit.textContent='Включить уведомления';
    if(test)test.disabled=true;
    rusichPushStatus('Нажмите «Включить уведомления» и выберите «Разрешить». Запрос может появиться у адресной строки.');
  } else {
    rusichPushStatus('Проверяем настройки браузера…', '');
    return prepareRusichPushBrowser();
  }
}
async function prepareRusichPushBrowser(connecting=false) {
  const employeeId = getCurrentUser()?.id;
  const submit = document.getElementById('rusich_push_submit');
  const retry = document.getElementById('rusich_push_retry');
  if (retry) retry.hidden = true;
  rusichPushPrepared = null;
  submit.disabled = true;
  try {
    let timer;
    let registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Сервис приложения не запустился. Обновите страницу.')), 10000); })
    ]).finally(() => clearTimeout(timer));
    if(!registration?.pushManager && navigator.serviceWorker.getRegistration){
      // ready can still reference the previous registration after a worker replacement.
      const current=await waitForPushBrowser(navigator.serviceWorker.getRegistration('./'),'Не удалось проверить фоновую службу сайта.');
      if(current?.active && current.scope===registration?.scope)registration=current;
    }
    if (!registration?.pushManager) throw new Error('Служба сайта запущена, но браузер не предоставил PushManager. '+
      (/YaBrowser/i.test(navigator.userAgent||'')?'В Яндекс Браузере проверьте общий переключатель «Настройки → Уведомления → Уведомления от сайтов». ':'')+
      'Нажмите «Диагностика» для сравнения устройств.');
    const subscription = await waitForPushBrowser(registration.pushManager.getSubscription(), 'Не удалось прочитать подписку браузера. Повторите проверку.');
    pushDeviceInfo(subscription);
    const key = isRusichPushEnabled() && subscription ? null : (await rusichPushRequest({ action: 'key' })).publicKey;
    await readWorkerPermission(registration,key);
    pushDeviceInfo(subscription);
    if (!employeeId || employeeId !== getCurrentUser()?.id) return;
    rusichPushPrepared = { registration, subscription, key, employeeId };
    const panel = document.getElementById('rusich_push_panel');
    const status = document.getElementById('rusich_push_status');
    if (!panel || panel.hidden) return;
    if(!connecting){
      submit.textContent=isRusichPushEnabled()?'Отключить уведомления':'Включить уведомления';
      const test=document.getElementById('rusich_push_test');
      if(test)test.disabled=!isRusichPushEnabled();
    }
    if(connecting){
      if(!subscription && isRusichPushEnabled()){
        localStorage.removeItem(RUSICH_PUSH_LOCAL);
        localStorage.removeItem(RUSICH_PUSH_CHECKED);
      }
      return rusichPushPrepared;
    }
    submit.disabled = false;
    if (status?.dataset.state === 'success') return;
    if (isRusichPushEnabled() && !subscription) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      document.getElementById('rusich_push_submit').textContent = 'Включить уведомления';
      document.getElementById('rusich_push_test').disabled = true;
      refreshRusichPushButton();
      rusichPushStatus('Подписка браузера потеряна. Подключите уведомления заново.', 'error');
    } else if (!registration) {
      rusichPushStatus('Сервис приложения не запущен. Обновите страницу по HTTPS и повторите.', 'error');
    } else rusichPushStatus(isRusichPushEnabled() ? 'Уведомления подключены. Нажмите «Проверить push» для тестовой доставки.' : pushPermission() === 'granted' ? 'Разрешение уже есть. Нажмите «Включить уведомления», чтобы связать устройство с вашей учётной записью.' : 'Нажмите «Включить уведомления». После подключения можно отправить тест.', '');
  } catch (error) {
    const panel = document.getElementById('rusich_push_panel');
    if (panel && !panel.hidden) {
      pushDeviceInfo();
      rusichPushStatus(rusichPushError(error), 'error');
      if (retry) retry.hidden = false;
    }
  }
}
function suggestDirectPush(prepared){
  if(!prepared?.direct || prepared.employeeId!==getCurrentUser()?.id || pushPermission()!=='default')return false;
  document.getElementById('rusich_push_submit').textContent='Запросить через службу push';
  const retry=document.getElementById('rusich_push_retry');
  if(retry)retry.hidden=true;
  pushDeviceInfo(prepared.subscription);
  rusichPushStatus('Браузер не сообщил о выборе. Нажмите «Запросить через службу push» ниже и выберите «Разрешить», если появится запрос.');
  return true;
}
function retryRusichPush() {
  if(suggestDirectPush(rusichPushPrepared))return;
  return checkPushDevice();
}
function closeRusichPushPanel() {
  cancelPushTest();
  const legacyPin=document.getElementById('rusich_push_pin');
  if (legacyPin) legacyPin.value='';
  const panel = document.getElementById('rusich_push_panel');
  if (panel) {
    if (typeof panel.close === 'function' && panel.open) panel.close();
    else panel.removeAttribute?.('open');
    panel.hidden = true;
  }
  document.getElementById('chat_notifications_button')?.setAttribute('aria-expanded', 'false');
  document.getElementById('chat_notifications_button')?.focus();
}
async function saveRusichPush() {
  if (window.RusichNative?.pushProvider?.() && getCurrentUser()) {
    const {id} = getCurrentUser();
    if (readNativePushBinding()?.employeeId === String(id) && window.RusichNative.permission() === 'granted') {
      document.getElementById('rusich_push_submit').disabled = true;
      try { await detachNativePush(id); checkPushDevice(); }
      catch {
        checkPushDevice();
        rusichPushStatus('Уведомления отключены на телефоне. Сервер не подтвердил отключение.', 'error');
      }
    } else {
      startNativePushEnrollment(id, window.RusichNative.permission() !== 'granted');
      document.getElementById('rusich_push_submit').disabled = true;
      rusichPushStatus('Подключаем системные уведомления…', 'busy');
    }
    return;
  }
  if (window.RusichNative?.platform() && getCurrentUser()) return window.RusichNative.send('request-notifications');
  cancelPushTest();
  const user = getCurrentUser();
  const submit = document.getElementById('rusich_push_submit');
  if (!user || !rusichPushSupported()) return rusichPushStatus('Войдите в приложение в поддерживаемом браузере.', 'error');
  let prepared = rusichPushPrepared;
  const directAttempt=prepared?.direct===true;
  if (prepared?.employeeId !== user.id || submit.disabled) return rusichPushStatus('Подождите загрузки настроек push или откройте панель заново.', 'error');
  const enabled = !prepared.needsSetup && isRusichPushEnabled();
  const retry=document.getElementById('rusich_push_retry');
  if(retry)retry.hidden=true;
  submit.disabled = true;
  rusichPushStatus('Подключаем уведомления…', 'busy');
  try {
    if (!enabled && !prepared.direct && pushPermission() === 'default' && typeof window.Notification?.requestPermission==='function') {
      rusichPushStatus('Разрешите уведомления в запросе браузера.', 'busy');
      const permission = await waitForPushBrowser(new Promise((resolve,reject)=>{
        const answer=window.Notification.requestPermission(resolve);
        answer?.then?.(resolve,reject);
      }), 'Браузер не ответил. Проверьте значок уведомлений у адресной строки. '+rusichBrowserHint());
      if(user.id!==getCurrentUser()?.id || prepared!==rusichPushPrepared)return;
      if(permission!=='granted' && pushPermission()==='default'){
        // A second, explicit tap can start PushManager directly on browsers with quiet prompts.
        rusichPushStatus('Проверяем возможность подключения через службу браузера…','busy');
        prepared=await prepareRusichPushBrowser(true);
        if(!prepared || prepared!==rusichPushPrepared)return;
        if(!prepared.subscription && pushPermission()==='default'){
          prepared.direct=true;
          if(suggestDirectPush(prepared))return;
        }
        if(pushPermission()!=='granted')throw new Error(pushPermissionProblem());
      }else if (permission !== 'granted' && pushPermission()!=='granted') throw new Error(pushPermissionProblem());
    }
    if (!enabled && pushPermission() === 'denied') throw new Error(pushPermissionProblem());
    if(user.id!==getCurrentUser()?.id || prepared!==rusichPushPrepared)return;
    if(prepared.needsSetup){
      rusichPushStatus('Проверяем подписку устройства…','busy');
      prepared=await prepareRusichPushBrowser(true);
      if(!prepared || prepared!==rusichPushPrepared || user.id!==getCurrentUser()?.id)return;
    }
    const { registration, key } = prepared;
    let subscription = prepared.subscription;
    if (enabled) {
      if (subscription) {
        await rusichPushRequest({ action: 'unsubscribe', employeeId: user.id, subscription: subscription.toJSON() });
        await subscription.unsubscribe();
      }
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      rusichPushStatus('Уведомления отключены.', 'success');
      rusichPushPrepared = null;
      await prepareRusichPushBrowser();
    } else {
      if (!subscription) {
        if(prepared.direct){
          prepared.direct=false;
          submit.textContent='Включить уведомления';
        }
        rusichPushStatus(pushPermission()==='granted'?'Регистрируем устройство в службе браузера…':'Подтвердите подключение в запросе браузера.', 'busy');
        subscription = await waitForPushBrowser(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(key) }),
          'За 25 секунд браузер не выдал подписку. Повторите попытку или откройте РУСИЧЪ в отдельном браузере.');
      }
      if (user.id !== getCurrentUser()?.id || prepared !== rusichPushPrepared) return;
      await readWorkerPermission(registration,key);
      if(user.id!==getCurrentUser()?.id||prepared!==rusichPushPrepared)return;
      if(pushPermission()!=='granted')throw new Error(pushPermissionProblem());
      prepared.subscription = subscription;
      pushDeviceInfo(subscription);
      rusichPushStatus('Подключаем устройство к РУСИЧЪ…', 'busy');
      await rusichPushRequest({ action: 'subscribe', employeeId: user.id, subscription: subscription.toJSON() });
      if (user.id !== getCurrentUser()?.id) {
        if (!localStorage.getItem(RUSICH_PUSH_LOCAL)) await subscription.unsubscribe();
        return;
      }
      localStorage.setItem(RUSICH_PUSH_LOCAL, String(user.id));
      localStorage.setItem(RUSICH_PUSH_CHECKED, String(Date.now()));
      rusichPushStatus('Уведомления включены на этом устройстве.', 'success');
    }
    submit.textContent = isRusichPushEnabled() ? 'Отключить уведомления' : 'Включить уведомления';
    const test = document.getElementById('rusich_push_test');
    if (test) test.disabled = !isRusichPushEnabled();
    refreshRusichPushButton();
  } catch (error) {
    if(directAttempt && pushPermission()==='default' && (error?.name==='NotAllowedError'||prepared?.subscription)){
      if(retry)retry.hidden=false;
      rusichPushStatus('Служба push тоже не подтвердила разрешение. Откройте «Диагностику» и нажмите «Запросить разрешение». Код P02 · '+(error.name==='NotAllowedError'?'NotAllowedError':'Нет решения после подписки')+'.','error');
      return;
    }
    if(retry)retry.hidden=false;
    if(!enabled && pushPermission()==='granted' && !prepared?.subscription)
      submit.textContent='Подключить устройство';
    rusichPushStatus(rusichPushError(error), 'error');
  } finally {
    pushDeviceInfo(rusichPushPrepared?.subscription);
    submit.disabled = !rusichPushPrepared || pushPermission()==='denied';
  }
}
function rusichPushError(error) {
  if (error?.name === 'NotAllowedError') return pushPermissionProblem();
  if (error?.name === 'AbortError') return /registration|push service/i.test(error.message || '')
    ? 'Браузер не смог зарегистрировать устройство в своей службе push. Попробуйте другой браузер или сеть.'
    : 'Сервис push не ответил вовремя. Повторите проверку.';
  if (error?.name === 'InvalidStateError')
    return 'Браузер не смог создать push-подписку. Проверьте интернет, разрешения сайта и повторите попытку.';
  if (error?.name === 'TypeError') return 'Не удалось подключиться к сервису push. Проверьте интернет и повторите попытку.';
  return error?.message || 'Не удалось настроить уведомления. Повторите попытку.';
}
function cancelPushTest() {
  if (pushTestPending) clearTimeout(pushTestPending.timer);
  pushTestPending=null;
}
function pushTestReceipt(message) {
  const pending=pushTestPending;
  if (!pending || message.id!==pending.id || pending.user!==getCurrentUser()?.id) return;
  cancelPushTest();
  const android=/Android/i.test(navigator.userAgent||'');
  if (!message.shown) return rusichPushStatus('Тест дошёл, но браузер не смог показать его. '+rusichBrowserHint(),'error');
  rusichPushStatus('Тест получен этим браузером.'+(android?' Если баннера нет, проверьте уведомления браузера в настройках Android.':''),'success');
}
async function testRusichPush() {
  if (window.RusichNative?.pushProvider?.() && getCurrentUser()) {
    const binding = readNativePushBinding();
    const employeeId = getCurrentUser().id;
    if (binding?.employeeId !== String(employeeId)) return;
    try {
      await rusichPushRequest({action:'native_test', employeeId, deviceId:binding.deviceId});
      rusichPushStatus('Служба push приняла тест. Проверьте системные уведомления на устройстве.', 'success');
    } catch (error) {
      rusichPushStatus(rusichPushError(error), 'error');
    }
    return;
  }
  if (window.RusichNative?.platform() && getCurrentUser()) {
    window.RusichNative.send('test-notification');
    return rusichPushStatus('Отправлен тест системного уведомления.');
  }
  cancelPushTest();
  const user = getCurrentUser();
  if (!user) { rusichPushStatus('Войдите в приложение и повторите попытку.', 'error'); return; }
  const button = document.getElementById('rusich_push_test');
  button.disabled = true;
  rusichPushStatus('Отправляем тест на это устройство…', 'busy');
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      refreshRusichPushButton();
      const submit = document.getElementById('rusich_push_submit');
      submit.textContent = 'Включить уведомления';
      await prepareRusichPushBrowser();
      throw new Error('В браузере нет подписки. Подключите уведомления заново.');
    }
    const testId=window.crypto?.randomUUID?.();
    const payload = { employeeId: user.id, subscription: subscription.toJSON(), testId };
    if (testId) pushTestPending={id:testId,user:user.id};
    try {
      await rusichPushRequest({ action: 'test', ...payload });
    } catch (error) {
      if (error.code !== 'subscription_not_registered' || !isRusichPushEnabled() || getCurrentUser()?.id !== user.id) throw error;
      await rusichPushRequest({ action: 'subscribe', ...payload });
      await rusichPushRequest({ action: 'test', ...payload });
    }
    if (!testId) return rusichPushStatus('Служба push приняла тест. Проверьте уведомления на этом устройстве.', 'success');
    if (pushTestPending?.id!==testId) return;
    rusichPushStatus('Служба приняла тест. Ждём подтверждения от этого браузера…','busy');
    pushTestPending.timer=setTimeout(()=>{
      if (pushTestPending?.id!==testId) return;
      cancelPushTest();
      rusichPushStatus('За 25 секунд браузер не подтвердил получение. Проверьте сеть и фоновую работу браузера. Повторите тест.','error');
    },25000);
  } catch (error) {
    cancelPushTest();
    if (['subscription_expired', 'subscription_not_registered'].includes(error?.code) && getCurrentUser()?.id === user.id) {
      if (error.code === 'subscription_expired') await rusichPushPrepared?.subscription?.unsubscribe().catch(() => {});
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      document.getElementById('rusich_push_submit').textContent = 'Включить уведомления';
      refreshRusichPushButton();
      rusichPushPrepared = null;
      await prepareRusichPushBrowser();
    }
    rusichPushStatus(rusichPushError(error), 'error');
  }
  finally { button.disabled = !isRusichPushEnabled(); }
}
function refreshRusichPushButton() {
  const phone=document.getElementById('android_push_setup');
  if(phone) {
    phone.hidden=!/Android/i.test(navigator.userAgent||'') || !getCurrentUser() || isRusichPushEnabled();
    phone.style.display=phone.hidden?'none':'block';
  }
  const button = document.getElementById('chat_notifications_button');
  if (!button) return;
  button.classList?.toggle('is-enabled', isRusichPushEnabled());
  button.setAttribute('aria-label', isRusichPushEnabled() ? 'Уведомления включены. Настроить' : 'Настроить уведомления');
  button.title = isRusichPushEnabled() ? 'Отключить push на этом устройстве' : 'Включить push на этом устройстве';
}
document.getElementById('rusich_push_panel')?.addEventListener?.('cancel', event => {
  event.preventDefault();
  closeRusichPushPanel();
});
function openRusichPushLink(link) {
  if (typeof link !== 'string') return;
  const [type, id] = link.split(':');
  if (!id) return;
  if (type === 'assistant') window.dispatchEvent(new Event('rusich-open-assistant'));
  else if (type === 'chat') openChat(id);
  else if (type === 'task') {
    const task = (data.tasks || []).find(t => String(t.id) === id);
    if (task) { showMain('company'); showCompanyTab('calendar'); selectDay(task.date_start); }
  } else if (type === 'board') {
    const task = (data.board_tasks || []).find(t => String(t.id) === id);
    if (task) { showMain('company'); showCompanyTab('boards'); openTaskModal(task.id); }
  } else if (type === 'batch') {
    showMain('production'); showTab('batches'); scrollToLinkedRecord('batch', id);
  } else if (type === 'supply') {
    showMain('production'); showTab('supplies'); scrollToLinkedRecord('supply', id);
  } else if (type === 'calendar') {
    showMain('company'); showCompanyTab('calendar'); selectDay(id);
  }
}
function openPendingRusichPush() {
  window.RusichNative?.openPending();
  if (!getCurrentUser()) return;
  const url = new URL(location.href);
  const link = url.searchParams.get('rusichPush');
  if (link) {
    const [type, id] = link.split(':');
    const collection = type === 'chat' ? data.chats : type === 'task' ? data.tasks : type === 'board' ? data.board_tasks :
      type === 'batch' ? data.batches : type === 'supply' ? data.supplies : null;
    if (!['calendar', 'assistant'].includes(type) && (!collection || !collection.some(item => String(item.id) === id))) return;
    url.searchParams.delete('rusichPush');
    history.replaceState(history.state, '', url);
    openRusichPushLink(link);
  }
}
window.addEventListener?.('rusich-native-notification-state', () => {
  if (window.RusichNative?.pushProvider?.()) {
    if (nativePushEnrollment && window.RusichNative.permission() === 'granted') {
      requestNativePushToken(nativePushEnrollment);
    } else if (!nativePushEnrollment) {
      void restoreRusichPush();
    }
  }
  const panel = document.getElementById('rusich_push_panel');
  if (panel && !panel.hidden) checkPushDevice();
});
window.addEventListener?.('rusich-native-push-device', async ({ detail }) => {
  const enrollment = nativePushEnrollment;
  const match = /^native-push-device:([0-9a-f-]{36}):(.+)$/i.exec(detail);
  if (!enrollment || enrollment.registering) return;
  const { employeeId } = enrollment;
  clearTimeout(nativePushTimer);
  if (String(getCurrentUser()?.id) !== employeeId) {
    nativePushEnrollment = null;
    return;
  }
  if (!match) {
    nativePushEnrollment = null;
    checkPushDevice();
    return rusichPushStatus('Android не выдал токен уведомлений. Проверьте подключение и повторите.', 'error');
  }
  try {
    enrollment.deviceId = match[1];
    enrollment.registering = rusichPushRequest({action:'native_subscribe', employeeId, deviceId:match[1], token:match[2]});
    await enrollment.registering;
    if (nativePushEnrollment !== enrollment) return;
    nativePushEnrollment = null;
    if (String(getCurrentUser()?.id) !== employeeId) return;
    localStorage.setItem(nativePushBinding, JSON.stringify({employeeId, deviceId:match[1]}));
    window.RusichNative.send('native-push-linked');
    checkPushDevice();
  } catch (error) {
    if (nativePushEnrollment !== enrollment) return;
    nativePushEnrollment = null;
    checkPushDevice();
    rusichPushStatus(rusichPushError(error), 'error');
  }
});
document.addEventListener?.('visibilitychange',()=>{
  const dialog=document.getElementById('rusich_push_panel');
  if(document.visibilityState==='visible' && dialog && !dialog.hidden && pushPermission()==='granted' && !document.getElementById('rusich_push_submit')?.disabled && !isRusichPushEnabled()) retryRusichPush();
});
if (rusichPushSupported()) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'rusich-push-test') pushTestReceipt(event.data);
  if (event.data?.type === 'open-rusich-push' && getCurrentUser()) openRusichPushLink(event.data.link);
});
