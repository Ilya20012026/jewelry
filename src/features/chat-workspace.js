// Personal pins and project folders. Each employee has an independent workspace.
let chatWorkspaceOwner = null;
let chatWorkspacePrefs = null;
let chatWorkspaceRevision = 0;
let chatWorkspaceCloudStarted = false;
let chatWorkspaceSaveChain = Promise.resolve();
let chatWorkspaceFolder = '';
let chatWorkspaceManageFolder = '';
let chatDestructiveAction = null;
function systemChatRank(chat) {
  if (String(chat?.id) === 'announcements' || chat?.type === 'announcements') return 0;
  if (String(chat?.id) === 'general' || chat?.type === 'general') return 1;
  return 2;
}
function canOpenWorkspaceChat(chat, user) {
  if (!chat || !user) return false;
  return user.role === 'admin' || systemChatRank(chat) < 2 ||
    (data.chat_participants || []).some(p => String(p.chat_id) === String(chat.id) && String(p.employee_id) === String(user.id));
}
let chatResponsibleFilter = '';
function setChatResponsibleFilter(value) {
  chatResponsibleFilter = String(value || '');
  renderChats();
}
function renderChatResponsibleFilter(isAdmin) {
  const wrap = document.getElementById('chat_responsible_filter_wrap');
  const select = document.getElementById('chat_responsible_filter');
  if (!wrap || !select) return;
  wrap.hidden = !isAdmin;
  if (!isAdmin) { chatResponsibleFilter = ''; return; }
  const ids = new Set((data.chats || []).filter(c => c.type === 'task' && !c.archived && c.responsible_id)
    .map(c => String(c.responsible_id)));
  if (chatResponsibleFilter && chatResponsibleFilter !== 'unassigned' && !ids.has(chatResponsibleFilter)) chatResponsibleFilter = '';
  select.replaceChildren(new Option('Все чаты', ''));
  for (const employee of (data.employees || []).filter(e => ids.has(String(e.id))).sort((a,b) => a.name.localeCompare(b.name, 'ru'))) {
    select.add(new Option(employee.name, String(employee.id)));
  }
  select.add(new Option('Без ответственного', 'unassigned'));
  select.value = chatResponsibleFilter;
}

function chatWorkspaceNormalize(value) {
  const pins = Array.isArray(value?.pins) ? [...new Set(value.pins.map(String))] : [];
  const folders = (Array.isArray(value?.folders) ? value.folders : [])
    .filter(f => f && f.id && typeof f.name === 'string' && f.name.trim())
    .map(f => ({ id: String(f.id), name: f.name.trim().slice(0, 60),
      chatIds: Array.isArray(f.chatIds) ? [...new Set(f.chatIds.map(String))] : [] }));
  return { pins, folders };
}
function chatWorkspaceEnsure() {
  const user = getCurrentUser();
  if (!user) return null;
  const owner = String(user.id);
  if (chatWorkspaceOwner !== owner) {
    chatWorkspaceOwner = owner;
    chatWorkspaceFolder = '';
    chatWorkspaceCloudStarted = false;
    chatWorkspaceRevision++;
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('rusich_chat_workspace_' + owner) || 'null'); } catch (_) {}
    chatWorkspacePrefs = chatWorkspaceNormalize(cached || {
      pins: (data.chats || []).filter(c => c.pinned).map(c => c.id), folders: []
    });
  }
  if (chatWorkspaceCloudStarted || !user.pin || typeof initCloud !== 'function') return chatWorkspacePrefs;
  chatWorkspaceCloudStarted = true;
  const revision = chatWorkspaceRevision;
  if (user.pin) {
    (async () => {
      try {
        const sb = await initCloud(); if (!sb) return;
        if (localStorage.getItem('rusich_chat_pending_' + owner)) {
          if (chatWorkspaceOwner === owner) chatWorkspaceSave();
          return;
        }
        const { data: result, error } = await sb.rpc('rusich_chat_preferences_get', { p_employee: owner, p_pin: user.pin });
        if (error || !result?.ok || !result.preferences || chatWorkspaceOwner !== owner || chatWorkspaceRevision !== revision) return;
        chatWorkspacePrefs = chatWorkspaceNormalize(result.preferences);
        localStorage.setItem('rusich_chat_workspace_' + owner, JSON.stringify(chatWorkspacePrefs));
        renderChats();
      } catch (_) { /* Local organization remains available offline. */ }
    })();
  }
  return chatWorkspacePrefs;
}
function chatWorkspaceSave() {
  const user = getCurrentUser();
  if (!user || !chatWorkspacePrefs) return;
  chatWorkspaceRevision++;
  const revision = chatWorkspaceRevision;
  const owner = String(user.id);
  const snapshot = JSON.parse(JSON.stringify(chatWorkspacePrefs));
  try {
    localStorage.setItem('rusich_chat_workspace_' + owner, JSON.stringify(snapshot));
    localStorage.setItem('rusich_chat_pending_' + owner, String(revision));
  } catch (_) {}
  if (!user.pin || typeof initCloud !== 'function') return;
  chatWorkspaceSaveChain = chatWorkspaceSaveChain.then(async () => {
    const sb = await initCloud(); if (!sb) throw new Error('offline');
    const { data: result, error } = await sb.rpc('rusich_chat_preferences_save', {
      p_employee: owner, p_pin: user.pin, p_preferences: snapshot
    });
    if (error || !result?.ok) throw new Error('sync');
    if (localStorage.getItem('rusich_chat_pending_' + owner) === String(revision)) localStorage.removeItem('rusich_chat_pending_' + owner);
  }).catch(() => { showToast('Папки и закрепления сохранены на устройстве. Синхронизация не удалась.', 'warn'); });
}
window.addEventListener('online', () => {
  chatWorkspaceCloudStarted = false;
  chatWorkspaceEnsure();
});
function chatWorkspaceIsPinned(id) {
  const chat = (data.chats || []).find(c => String(c.id) === String(id));
  return systemChatRank(chat) < 2 || !!chatWorkspaceEnsure()?.pins.includes(String(id));
}
function togglePersonalChatPin(id) {
  const chat = (data.chats || []).find(c => String(c.id) === String(id));
  if (systemChatRank(chat) < 2) return;
  const prefs = chatWorkspaceEnsure(); if (!prefs) return;
  id = String(id);
  prefs.pins = prefs.pins.includes(id) ? prefs.pins.filter(x => x !== id) : [...prefs.pins, id];
  chatWorkspaceSave(); renderChats();
}
function selectChatFolder(id) {
  chatWorkspaceFolder = String(id || '');
  renderChats();
}
function renderChatFolderTabs() {
  const el = document.getElementById('chat_folder_tabs');
  const prefs = chatWorkspaceEnsure();
  if (!el || !prefs) return;
  if (chatWorkspaceFolder && !prefs.folders.some(f => f.id === chatWorkspaceFolder)) chatWorkspaceFolder = '';
  el.replaceChildren();
  for (const folder of [{ id: '', name: 'Все папки' }, ...prefs.folders]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = folder.name;
    button.className = folder.id === chatWorkspaceFolder ? 'active' : '';
    button.setAttribute('aria-pressed', String(folder.id === chatWorkspaceFolder));
    button.onclick = () => selectChatFolder(folder.id);
    el.appendChild(button);
  }
}
function openChatFolderManager() {
  const prefs = chatWorkspaceEnsure(); if (!prefs) return;
  const dialog = document.getElementById('chat_folders_dialog');
  chatWorkspaceManageFolder = chatWorkspaceFolder || prefs.folders[0]?.id || '';
  renderChatFolderManager();
  dialog.showModal();
}
function renderChatFolderManager() {
  const prefs = chatWorkspaceEnsure(); if (!prefs) return;
  const select = document.getElementById('chat_folder_select');
  const name = document.getElementById('chat_folder_name');
  const list = document.getElementById('chat_folder_members');
  select.replaceChildren();
  for (const f of prefs.folders) select.add(new Option(f.name, f.id));
  select.value = chatWorkspaceManageFolder;
  const folder = prefs.folders.find(f => f.id === chatWorkspaceManageFolder);
  name.value = folder?.name || '';
  document.getElementById('chat_folder_rename').disabled = !folder;
  document.getElementById('chat_folder_delete').disabled = !folder;
  list.replaceChildren();
  const user = getCurrentUser();
  const allowed = new Set((data.chat_participants || []).filter(p => String(p.employee_id) === String(user.id)).map(p => String(p.chat_id)));
  const chats = (data.chats || []).filter(c => !c.archived && systemChatRank(c) === 2 &&
    (user.role === 'admin' || allowed.has(String(c.id)) || ['general','announcements'].includes(c.type)));
  if (!folder) { list.textContent = 'Создайте папку, чтобы добавить в неё чаты.'; return; }
  for (const chat of chats) {
    const label = document.createElement('label');
    const box = document.createElement('input'); box.type = 'checkbox';
    box.checked = folder.chatIds.includes(String(chat.id));
    box.onchange = () => {
      const id = String(chat.id);
      folder.chatIds = box.checked ? [...new Set([...folder.chatIds, id])] : folder.chatIds.filter(x => x !== id);
      chatWorkspaceSave(); renderChatFolderTabs(); renderChats();
    };
    label.append(box, document.createTextNode(chat.title || 'Без названия')); list.appendChild(label);
  }
}
function createChatFolder() {
  const prefs = chatWorkspaceEnsure();
  const input = document.getElementById('chat_folder_new_name');
  const name = input.value.trim().slice(0, 60);
  if (!prefs || !name) { input.focus(); return; }
  if (prefs.folders.some(f => f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return showToast('Папка с таким названием уже есть', 'warn');
  const id = 'folder_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  prefs.folders.push({ id, name, chatIds: [] }); chatWorkspaceManageFolder = id;
  input.value = ''; chatWorkspaceSave(); renderChatFolderManager(); renderChats();
}
function renameChatFolder() {
  const prefs = chatWorkspaceEnsure();
  const folder = prefs?.folders.find(f => f.id === chatWorkspaceManageFolder);
  const name = document.getElementById('chat_folder_name').value.trim().slice(0, 60);
  if (!folder || !name) return;
  if (prefs.folders.some(f => f !== folder && f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return showToast('Папка с таким названием уже есть', 'warn');
  folder.name = name; chatWorkspaceSave(); renderChatFolderManager(); renderChats();
}
function deleteChatFolder() {
  const prefs = chatWorkspaceEnsure();
  if (!prefs?.folders.some(f => f.id === chatWorkspaceManageFolder) || !confirm('Удалить папку? Сами чаты останутся.')) return;
  prefs.folders = prefs.folders.filter(f => f.id !== chatWorkspaceManageFolder);
  if (chatWorkspaceFolder === chatWorkspaceManageFolder) chatWorkspaceFolder = '';
  chatWorkspaceManageFolder = prefs.folders[0]?.id || '';
  chatWorkspaceSave(); renderChatFolderManager(); renderChats();
}
function requestChatDestruction(mode) {
  const user = getCurrentUser();
  const chat = (data.chats || []).find(c => String(c.id) === String(_currentChatId));
  if (!user || user.role !== 'admin' || !chat) return;
  if (mode === 'delete' && ['general','announcements'].includes(chat.type)) return showToast('Системный чат удалить нельзя', 'warn');
  chatDestructiveAction = { mode, id: String(chat.id) };
  const dialog = document.getElementById('chat_confirm_dialog');
  document.getElementById('chat_confirm_title').textContent = mode === 'clear' ? 'Очистить чат' : 'Удалить чат';
  document.getElementById('chat_confirm_description').textContent = mode === 'clear'
    ? 'Все сообщения будут удалены для участников. Чат и участники останутся.'
    : 'Чат и его сообщения будут удалены для всех участников.';
  document.getElementById('chat_confirm_pin').value = '';
  document.getElementById('chat_confirm_error').textContent = '';
  dialog.showModal();
}
function closeChatDestruction() {
  document.getElementById('chat_confirm_dialog').close();
  document.getElementById('chat_confirm_pin').value = '';
  chatDestructiveAction = null;
}
async function confirmChatDestruction() {
  const action = chatDestructiveAction, user = getCurrentUser();
  const pin = document.getElementById('chat_confirm_pin').value.trim();
  const errorEl = document.getElementById('chat_confirm_error');
  const button = document.getElementById('chat_confirm_submit');
  if (!action || user?.role !== 'admin') return;
  if (!/^\d{4,12}$/.test(pin)) { errorEl.textContent = 'Введите действующий PIN руководителя.'; return; }
  button.disabled = true; errorEl.textContent = 'Проверяем PIN…';
  try {
    const sb = await initCloud(); if (!sb) throw new Error('Нет соединения с сервером.');
    const { data: result, error } = await sb.rpc(action.mode === 'clear' ? 'rusich_clear_chat' : 'rusich_delete_chat',
      { p_employee: String(user.id), p_pin: pin, p_chat: action.id });
    if (error) throw new Error('Не удалось выполнить действие на сервере.');
    if (!result?.ok) throw new Error(result?.error === 'invalid_pin_or_limit'
      ? 'Неверный PIN или превышено число попыток. Повторите позже.' : 'Чат недоступен для этого действия.');
    data.messages = (data.messages || []).filter(m => String(m.chat_id) !== action.id);
    data.chat_reads = (data.chat_reads || []).filter(r => String(r.chat_id) !== action.id);
    if (action.mode === 'delete') {
      markDeleted(data, 'chats', action.id);
      data.chat_participants = (data.chat_participants || []).filter(p => String(p.chat_id) !== action.id);
      closeChatWindow();
    } else renderChatMessages(action.id);
    closeChatDestruction(); save(); renderChats();
    showToast(action.mode === 'clear' ? 'Переписка очищена' : 'Чат удалён', 'success');
  } catch (error) { errorEl.textContent = error.message || 'Ошибка соединения.'; }
  finally { button.disabled = false; }
}
