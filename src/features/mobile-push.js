// Push subscriptions belong to this browser installation and the selected employee.
const RUSICH_PUSH_URL = 'https://kjiybjmisztrwymkwwsg.supabase.co/functions/v1/rusich-push';
const RUSICH_PUSH_LOCAL = 'rusich_push_employee_v1';
const RUSICH_PUSH_CHECKED = 'rusich_push_checked_v1';
let rusichPushPrepared = null;
async function rusichPushRequest(payload) {
  const sb = await initCloud();
  const { data: sessionData } = await sb?.auth?.getSession?.() || {};
  const accessToken = sessionData?.session?.access_token;
  if (payload.action !== 'key' && !accessToken) throw new Error('Войдите в приложение, чтобы настроить push-уведомления.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(RUSICH_PUSH_URL, {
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
  return !!user && localStorage.getItem(RUSICH_PUSH_LOCAL) === String(user.id);
}
// A browser grant alone is not consent to link this device to a different employee.
async function restoreRusichPush() {
  if (!isRusichPushEnabled() || !rusichPushSupported() || Notification.permission !== 'granted') return;
  const employeeId = getCurrentUser().id;
  const last = Number(localStorage.getItem(RUSICH_PUSH_CHECKED));
  if (last && Date.now() >= last && Date.now() - last < 24 * 3600000) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.pushManager) return;
    const subscription = await registration.pushManager.getSubscription();
    if (getCurrentUser()?.id !== employeeId || !isRusichPushEnabled()) return;
    if (!subscription) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      refreshRusichPushButton();
      return;
    }
    await rusichPushRequest({action:'subscribe', employeeId, subscription:subscription.toJSON()});
    if (getCurrentUser()?.id === employeeId && isRusichPushEnabled()) localStorage.setItem(RUSICH_PUSH_CHECKED,String(Date.now()));
  } catch (error) { console.warn('Не удалось обновить подписку:', rusichPushError(error)); }
}
async function detachRusichPushOnLogout(employeeId) {
  rusichPushPrepared = null;
  closeRusichPushPanel();
  if (!employeeId || localStorage.getItem(RUSICH_PUSH_LOCAL) !== String(employeeId)) return;
  localStorage.removeItem(RUSICH_PUSH_CHECKED);
  localStorage.removeItem(RUSICH_PUSH_LOCAL);
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription && !localStorage.getItem(RUSICH_PUSH_LOCAL)) await subscription.unsubscribe();
  } catch (error) { console.warn('Не удалось отключить push при выходе:', error); }
}
function rusichPushStatus(message, state = '') {
  const status = document.getElementById('rusich_push_status');
  if (status) { status.textContent = message; status.dataset.state = state; }
}
function rusichPushSupported() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
function rusichBrowserHint() {
  if (/YaBrowser/i.test(navigator.userAgent || ''))
    return 'В Яндекс Браузере откройте Настройки → Уведомления → Уведомления от сайтов и разрешите этот сайт. В Android проверьте разрешение уведомлений для Яндекс Браузера.';
  return 'Проверьте разрешение уведомлений для сайта и браузера в настройках устройства.';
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
  const submit = document.getElementById('rusich_push_submit');
  const test = document.getElementById('rusich_push_test');
  const enabled = isRusichPushEnabled();
  if (test) test.disabled = !enabled;
  submit.textContent = enabled ? 'Отключить уведомления' : 'Включить уведомления';
  submit.disabled = false;
  if (!getCurrentUser()) {
    rusichPushStatus('Войдите под своей учётной записью.', 'error'); submit.disabled = true;
  } else if (!rusichPushSupported()) {
    rusichPushStatus('Push недоступен в этом браузере или контексте. ' + rusichBrowserHint() + ' На iPhone откройте РУСИЧЪ с экрана «Домой».', 'error');
    submit.disabled = true;
  } else if (Notification.permission === 'denied') {
    rusichPushPrepared = null;
    rusichPushStatus('Уведомления заблокированы. ' + rusichBrowserHint(), 'error');
    submit.disabled = true;
    if (test) test.disabled = true;
  } else {
    rusichPushStatus('Проверяем настройки браузера…', '');
    return prepareRusichPushBrowser();
  }
}
async function prepareRusichPushBrowser() {
  const employeeId = getCurrentUser()?.id;
  const submit = document.getElementById('rusich_push_submit');
  const retry = document.getElementById('rusich_push_retry');
  if (retry) retry.hidden = true;
  rusichPushPrepared = null;
  submit.disabled = true;
  try {
    let timer;
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Сервис приложения не запустился. Обновите страницу.')), 10000); })
    ]).finally(() => clearTimeout(timer));
    const subscription = await waitForPushBrowser(registration?.pushManager.getSubscription(), 'Не удалось прочитать подписку браузера. Повторите проверку.');
    const key = isRusichPushEnabled() && subscription ? null : (await rusichPushRequest({ action: 'key' })).publicKey;
    if (!employeeId || employeeId !== getCurrentUser()?.id) return;
    rusichPushPrepared = { registration, subscription, key, employeeId };
    const panel = document.getElementById('rusich_push_panel');
    const status = document.getElementById('rusich_push_status');
    if (!panel || panel.hidden) return;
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
    } else rusichPushStatus(isRusichPushEnabled() ? 'Уведомления подключены. Нажмите «Проверить push» для тестовой доставки.' : Notification.permission === 'granted' ? 'Разрешение уже есть. Нажмите «Включить уведомления», чтобы связать устройство с вашей учётной записью.' : 'Нажмите «Включить уведомления». После подключения можно отправить тест.', '');
  } catch (error) {
    const panel = document.getElementById('rusich_push_panel');
    if (panel && !panel.hidden) {
      rusichPushStatus(rusichPushError(error), 'error');
      if (retry) retry.hidden = false;
    }
  }
}
function retryRusichPush() {
  rusichPushStatus('Проверяем настройки браузера…', '');
  prepareRusichPushBrowser();
}
function closeRusichPushPanel() {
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
  const user = getCurrentUser();
  const submit = document.getElementById('rusich_push_submit');
  if (!user || !rusichPushSupported()) return rusichPushStatus('Войдите в приложение в поддерживаемом браузере.', 'error');
  const prepared = rusichPushPrepared;
  if (prepared?.employeeId !== user.id || submit.disabled) return rusichPushStatus('Подождите загрузки настроек push или откройте панель заново.', 'error');
  const enabled = isRusichPushEnabled();
  submit.disabled = true;
  rusichPushStatus('Подключаем уведомления…', 'busy');
  try {
    if (!enabled && Notification.permission === 'default') {
      rusichPushStatus('Разрешите уведомления в запросе браузера.', 'busy');
      const permission = await waitForPushBrowser(Notification.requestPermission(), 'Браузер ждёт разрешения. ' + rusichBrowserHint());
      if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках сайта или устройства.');
    }
    if (!enabled && Notification.permission !== 'granted') throw new Error('Разрешите уведомления в настройках сайта или устройства.');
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
        rusichPushStatus('Разрешение получено. Регистрируем устройство в службе браузера…', 'busy');
        subscription = await waitForPushBrowser(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(key) }),
          'Разрешение есть, но браузер не выдал подписку. Повторите попытку или откройте РУСИЧЪ в отдельном браузере.');
      }
      if (user.id !== getCurrentUser()?.id || prepared !== rusichPushPrepared) return;
      prepared.subscription = subscription;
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
    rusichPushStatus(rusichPushError(error), 'error');
  } finally { submit.disabled = !rusichPushPrepared; }
}
function rusichPushError(error) {
  if (error?.name === 'NotAllowedError') return 'Браузер запретил уведомления. ' + rusichBrowserHint();
  if (error?.name === 'AbortError') return /registration|push service/i.test(error.message || '')
    ? 'Браузер не смог зарегистрировать устройство в своей службе push. Попробуйте другой браузер или сеть.'
    : 'Сервис push не ответил вовремя. Повторите проверку.';
  if (error?.name === 'InvalidStateError')
    return 'Браузер не смог создать push-подписку. Проверьте интернет, разрешения сайта и повторите попытку.';
  if (error?.name === 'TypeError') return 'Не удалось подключиться к сервису push. Проверьте интернет и повторите попытку.';
  return error?.message || 'Не удалось настроить уведомления. Повторите попытку.';
}
async function testRusichPush() {
  const user = getCurrentUser();
  if (!user) { rusichPushStatus('Войдите в приложение и повторите попытку.', 'error'); return; }
  const button = document.getElementById('rusich_push_test');
  button.disabled = true;
  rusichPushStatus('Отправляем тест на это устройство…', 'busy');
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      refreshRusichPushButton();
      const submit = document.getElementById('rusich_push_submit');
      submit.textContent = 'Включить уведомления';
      await prepareRusichPushBrowser();
      throw new Error('В браузере нет подписки. Подключите уведомления заново.');
    }
    const payload = { employeeId: user.id, subscription: subscription.toJSON() };
    try {
      await rusichPushRequest({ action: 'test', ...payload });
    } catch (error) {
      if (error.code !== 'subscription_not_registered' || !isRusichPushEnabled() || getCurrentUser()?.id !== user.id) throw error;
      await rusichPushRequest({ action: 'subscribe', ...payload });
      await rusichPushRequest({ action: 'test', ...payload });
    }
    rusichPushStatus('Служба push приняла тест. Проверьте уведомления на этом устройстве.', 'success');
  } catch (error) {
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
  if (!getCurrentUser()) return;
  const url = new URL(location.href);
  const link = url.searchParams.get('rusichPush');
  if (link) {
    const [type, id] = link.split(':');
    const collection = type === 'chat' ? data.chats : type === 'task' ? data.tasks : type === 'board' ? data.board_tasks :
      type === 'batch' ? data.batches : type === 'supply' ? data.supplies : null;
    if (!['calendar', 'assistant'].includes(type) && (!collection || !collection.some(item => String(item.id) === id))) return;
    url.searchParams.delete('rusichPush');
    history.replaceState(null, '', url);
    openRusichPushLink(link);
  }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'open-rusich-push' && getCurrentUser()) openRusichPushLink(event.data.link);
});
