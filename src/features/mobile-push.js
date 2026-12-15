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
async function toggleRusichPush() {
  const user = getCurrentUser();
  if (!user) return;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return showToast('На iPhone добавьте РУСИЧЪ на экран «Домой» и откройте его оттуда. Нужен браузер с поддержкой push.', 'warn');
  }
  try {
    const enabled = isRusichPushEnabled();
    if (!enabled) {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') return showToast('Разрешите уведомления в настройках устройства.', 'warn');
    }
    const pin = prompt('Введите свой действующий PIN сотрудника для подключения или отключения push');
    if (!pin) return;
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (enabled) {
      if (subscription) {
        await rusichPushRequest({ action: 'unsubscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
        await subscription.unsubscribe();
      }
      localStorage.removeItem(RUSICH_PUSH_LOCAL);
      showToast('Push на этом устройстве отключены', 'info');
    } else {
      const { publicKey } = await rusichPushRequest({ action: 'key' });
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(publicKey) });
      await rusichPushRequest({ action: 'subscribe', employeeId: user.id, pin, subscription: subscription.toJSON() });
      localStorage.setItem(RUSICH_PUSH_LOCAL, String(user.id));
      showToast('Push включены на этом устройстве', 'success');
    }
    refreshRusichPushButton();
  } catch (error) { showToast(error.message || 'Не удалось настроить push', 'error'); }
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
