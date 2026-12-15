// Push subscriptions belong to this browser installation and the selected employee.
const RUSICH_PUSH_URL = 'https://kjiybjmisztrwymkwwsg.supabase.co/functions/v1/rusich-push';
const RUSICH_PUSH_LOCAL = 'rusich_push_employee_v1';
let rusichPushPrepared = null;
async function rusichPushRequest(payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(RUSICH_PUSH_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal
    });
  } finally { clearTimeout(timeout); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errors = {
      unsupported_push_service: 'Сервер не поддерживает службу push этого браузера' + (result.host ? ' (' + result.host + ')' : '') + '. Сообщите это имя службы для диагностики.',
      invalid_subscription: 'Браузер вернул некорректную подписку.',
      subscription_not_registered: 'Подписка отсутствует на сервере. Подключите уведомления заново.',
      push_delivery_failed: 'Служба push не приняла тест. Код: ' + (result.providerStatus || 'нет ответа') + '.'
    };
    throw new Error(errors[result.error] || (response.status === 429 ? 'Слишком много попыток. Повторите позже.' : response.status === 403 ? 'Неверный PIN сотрудника.' : 'Сервис push недоступен.'));
  }
  return result;
}
function pushKeyBytes(key) {
  const base64 = (key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}
function isRusichPushEnabled() {
  const user = getCurrentUser();
  return !!user && localStorage.getItem(RUSICH_PUSH_LOCAL) === String(user.id);
}
async function detachRusichPushOnLogout() {
  if (!isRusichPushEnabled()) return;
  localStorage.removeItem(RUSICH_PUSH_LOCAL);
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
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
    rusichPushStatus('Уведомления заблокированы. ' + rusichBrowserHint(), 'error');
    submit.disabled = !enabled;
    if (test) test.disabled = true;
  } else {
    rusichPushStatus('Проверяем настройки браузера…', '');
    prepareRusichPushBrowser();
  }
}
async function prepareRusichPushBrowser() {
  const submit = document.getElementById('rusich_push_submit');
  const retry = document.getElementById('rusich_push_retry');
  if (retry) retry.hidden = true;
  rusichPushPrepared = null;
  submit.disabled = true;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Сервис приложения не запустился. Обновите страницу.')), 10000))
    ]);
    const subscription = await registration?.pushManager.getSubscription();
    const key = isRusichPushEnabled() && subscription ? null : (await rusichPushRequest({ action: 'key' })).publicKey;
    rusichPushPrepared = { registration, subscription, key };
    const panel = document.getElementById('rusich_push_panel');
    const status = document.getElementById('rusich_push_status');
    if (!panel || panel.hidden) return;
    submit.disabled = false;
    if (status?.dataset.state) return;
    if (isRusichPushEnabled() && !subscription) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      document.getElementById('rusich_push_submit').textContent = 'Включить уведомления';
      document.getElementById('rusich_push_test').disabled = true;
      refreshRusichPushButton();
      rusichPushStatus('Подписка браузера потеряна. Введите PIN и подключите уведомления заново.', 'error');
    } else if (!registration) {
      rusichPushStatus('Сервис приложения не запущен. Обновите страницу по HTTPS и повторите.', 'error');
    } else rusichPushStatus(isRusichPushEnabled() ? 'Уведомления подключены. Введите PIN и нажмите «Проверить push» для тестовой доставки.' : 'Введите PIN и нажмите «Включить уведомления». После подключения можно отправить тест.', '');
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
  const panel = document.getElementById('rusich_push_panel');
  if (panel) {
    if (typeof panel.close === 'function' && panel.open) panel.close();
    else panel.removeAttribute?.('open');
    panel.hidden = true;
  }
  const pin = document.getElementById('rusich_push_pin');
  if (pin) pin.value = '';
  document.getElementById('chat_notifications_button')?.setAttribute('aria-expanded', 'false');
  document.getElementById('chat_notifications_button')?.focus();
}
async function saveRusichPush() {
  const user = getCurrentUser();
  const pinInput = document.getElementById('rusich_push_pin');
  const submit = document.getElementById('rusich_push_submit');
  const pin = (pinInput?.value || '').trim();
  if (!user || !rusichPushSupported()) return rusichPushStatus('Войдите в приложение в поддерживаемом браузере.', 'error');
  if (!/^\d{4,12}$/.test(pin)) { rusichPushStatus('Введите действующий PIN сотрудника.', 'error'); pinInput?.focus(); return; }
  if (!rusichPushPrepared) return rusichPushStatus('Подождите загрузки настроек push или откройте панель заново.', 'error');
  const enabled = isRusichPushEnabled();
  submit.disabled = true;
  rusichPushStatus('Подключаем уведомления…', 'busy');
  try {
    if (!enabled && Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках сайта или устройства.');
      rusichPushStatus('Разрешение получено. Нажмите «Включить уведомления» ещё раз для подключения.', 'success');
      return;
    }
    if (!enabled && Notification.permission !== 'granted') throw new Error('Разрешите уведомления в настройках сайта или устройства.');
    const { registration, key } = rusichPushPrepared;
    let subscription = rusichPushPrepared.subscription;
    if (enabled) {
      if (subscription) {
        await rusichPushRequest({ action: 'unsubscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
        await subscription.unsubscribe();
      }
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      rusichPushStatus('Уведомления отключены.', 'success');
      rusichPushPrepared = null;
      prepareRusichPushBrowser();
    } else {
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(key) });
      rusichPushPrepared.subscription = subscription;
      await rusichPushRequest({ action: 'subscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
      localStorage.setItem(RUSICH_PUSH_LOCAL, String(user.id));
      rusichPushStatus('Уведомления включены на этом устройстве.', 'success');
    }
    pinInput.value = '';
    submit.textContent = isRusichPushEnabled() ? 'Отключить уведомления' : 'Включить уведомления';
    const test = document.getElementById('rusich_push_test');
    if (test) test.disabled = !isRusichPushEnabled();
    refreshRusichPushButton();
  } catch (error) {
    rusichPushStatus(rusichPushError(error), 'error');
  } finally { submit.disabled = false; }
}
function rusichPushError(error) {
  if (error?.name === 'NotAllowedError') return 'Браузер запретил уведомления. ' + rusichBrowserHint();
  if (error?.name === 'AbortError') return 'Сервис push не ответил вовремя. Повторите проверку.';
  if (error?.name === 'InvalidStateError')
    return 'Браузер не смог создать push-подписку. Проверьте интернет, разрешения сайта и повторите попытку.';
  if (error?.name === 'TypeError') return 'Не удалось подключиться к сервису push. Проверьте интернет и повторите попытку.';
  return error?.message || 'Не удалось настроить уведомления. Повторите попытку.';
}
async function testRusichPush() {
  const user = getCurrentUser();
  const pinInput = document.getElementById('rusich_push_pin');
  const pin = (pinInput?.value || '').trim();
  if (!user || !/^\d{4,12}$/.test(pin)) { rusichPushStatus('Введите действующий PIN сотрудника.', 'error'); pinInput?.focus(); return; }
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
      throw new Error('В браузере нет подписки. Подключите уведомления заново.');
    }
    await rusichPushRequest({ action: 'test', employeeId: user.id, pin, subscription: subscription.toJSON() });
    pinInput.value = '';
    rusichPushStatus('Служба push приняла тест. Проверьте шторку уведомлений Android.', 'success');
  } catch (error) {
    if (error?.message?.includes('Подписка отсутствует на сервере')) {
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      document.getElementById('rusich_push_submit').textContent = 'Включить уведомления';
      refreshRusichPushButton();
      rusichPushPrepared = null;
      prepareRusichPushBrowser();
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
