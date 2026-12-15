// Push subscriptions belong to this browser installation and the selected employee.
const RUSICH_PUSH_URL = 'https://kjiybjmisztrwymkwwsg.supabase.co/functions/v1/rusich-push';
const RUSICH_PUSH_LOCAL = 'rusich_push_employee_v1';
async function rusichPushRequest(payload) {
  const response = await fetch(RUSICH_PUSH_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(response.status === 429 ? 'Слишком много попыток. Повторите позже.' : response.status === 403 ? 'Неверный PIN сотрудника.' : 'Сервис push недоступен.');
  return response.json();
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
function toggleRusichPush() {
  const panel = document.getElementById('rusich_push_panel');
  if (!panel) return;
  if (!panel.hidden) return closeRusichPushPanel();
  panel.hidden = false;
  document.getElementById('chat_notifications_button')?.setAttribute('aria-expanded', 'true');
  const submit = document.getElementById('rusich_push_submit');
  const enabled = isRusichPushEnabled();
  submit.textContent = enabled ? 'Отключить уведомления' : 'Включить уведомления';
  submit.disabled = false;
  if (!getCurrentUser()) {
    rusichPushStatus('Войдите под своей учётной записью.', 'error'); submit.disabled = true;
  } else if (!rusichPushSupported()) {
    rusichPushStatus('Push недоступен в этом браузере. На iPhone добавьте РУСИЧЪ на экран «Домой» и откройте оттуда.', 'error');
    submit.disabled = true;
  } else if (!enabled && Notification.permission === 'denied') {
    rusichPushStatus('Уведомления заблокированы. Разрешите их в настройках сайта или устройства, затем откройте панель снова.', 'error');
    submit.disabled = true;
  } else {
    rusichPushStatus(enabled ? 'Уведомления подключены.' : 'Введите PIN и нажмите «Включить уведомления».', '');
  }
}
function closeRusichPushPanel() {
  const panel = document.getElementById('rusich_push_panel');
  if (panel) panel.hidden = true;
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
  const enabled = isRusichPushEnabled();
  submit.disabled = true;
  rusichPushStatus('Подключаем уведомления…', 'busy');
  try {
    if (!enabled) {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках сайта или устройства.');
    }
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Сервис приложения не запустился. Обновите страницу и повторите.')), 10000))
    ]);
    let subscription = await registration.pushManager.getSubscription();
    if (enabled) {
      if (subscription) {
        await rusichPushRequest({ action: 'unsubscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
        await subscription.unsubscribe();
      }
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      rusichPushStatus('Уведомления отключены.', 'success');
    } else {
      const { publicKey } = await rusichPushRequest({ action: 'key' });
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(publicKey) });
      await rusichPushRequest({ action: 'subscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
      localStorage.setItem(RUSICH_PUSH_LOCAL, String(user.id));
      rusichPushStatus('Уведомления включены на этом устройстве.', 'success');
    }
    pinInput.value = '';
    submit.textContent = isRusichPushEnabled() ? 'Отключить уведомления' : 'Включить уведомления';
    refreshRusichPushButton();
  } catch (error) {
    rusichPushStatus(error.message || 'Не удалось настроить уведомления. Повторите попытку.', 'error');
  } finally { submit.disabled = false; }
}
function refreshRusichPushButton() {
  const button = document.getElementById('chat_notifications_button');
  if (!button) return;
  button.textContent = isRusichPushEnabled() ? '🔔 Push включены' : '🔔 Push';
  button.title = isRusichPushEnabled() ? 'Отключить push на этом устройстве' : 'Включить push на этом устройстве';
}
function openRusichPushLink(link) {
  if (typeof link !== 'string') return;
  const [type, id] = link.split(':');
  if (!id) return;
  if (type === 'chat') openChat(id);
  else if (type === 'task') {
    const task = (data.tasks || []).find(t => String(t.id) === id);
    if (task) { showMain('company'); showCompanyTab('calendar'); selectDay(task.date_start); }
  } else if (type === 'board') {
    const task = (data.board_tasks || []).find(t => String(t.id) === id);
    if (task) { showMain('company'); showCompanyTab('boards'); openTaskModal(id); }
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
    if (type !== 'calendar' && (!collection || !collection.some(item => String(item.id) === id))) return;
    url.searchParams.delete('rusichPush');
    history.replaceState(null, '', url);
    openRusichPushLink(link);
  }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'open-rusich-push' && getCurrentUser()) openRusichPushLink(event.data.link);
});
