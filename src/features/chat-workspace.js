// Personal pins and project folders. Each employee has an independent workspace.
let chatWorkspaceOwner = null;
let chatWorkspacePrefs = null;
let chatWorkspaceBase = null;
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
// Apply only changes made on this device to the current cloud preferences.
function mergeChatWorkspace(base,local,cloud) {
  const result=chatWorkspaceNormalize(cloud);
  const mergeIds=(before,after,remote)=>[...new Set([
    ...remote.filter(id=>!before.includes(id)||after.includes(id)),
    ...after.filter(id=>!before.includes(id))
  ])];
  result.pins=mergeIds(base.pins,local.pins,result.pins);
  result.folders=result.folders.filter(f=>!base.folders.some(b=>b.id===f.id)||local.folders.some(l=>l.id===f.id));
  for(const item of local.folders) {
    const before=base.folders.find(f=>f.id===item.id);
    const current=result.folders.find(f=>f.id===item.id);
    if(!current) {
      if(!before) result.folders.push({...item,chatIds:[...item.chatIds]});
      else if(JSON.stringify(before)!==JSON.stringify(item)) throw Error('folder_removed');
      continue;
    }
    if(before && before.name!==item.name) current.name=item.name;
    current.chatIds=mergeIds(before?.chatIds||[],item.chatIds,current.chatIds);
  }
  return result;
}
function chatWorkspaceEnsure() {
  const user = getCurrentUser();
  if (!user) return null;
  const owner = String(user.id);
  if (chatWorkspaceOwner !== owner) {
    chatWorkspaceOwner = owner;
    chatWorkspaceFolder = '';
    chatWorkspaceManageFolder = '';
    chatResponsibleFilter = '';
    chatWorkspaceCloudStarted = false;
    chatWorkspaceRevision++;
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('rusich_chat_workspace_' + owner) || 'null'); } catch (_) {}
    chatWorkspacePrefs = chatWorkspaceNormalize(cached || {
      pins: (data.chats || []).filter(c => c.pinned).map(c => c.id), folders: []
    });
    chatWorkspaceBase=chatWorkspaceNormalize(cached);
    try {
      const base=localStorage.getItem('rusich_chat_base_'+owner);
      if(base) chatWorkspaceBase=chatWorkspaceNormalize(JSON.parse(base));
      else if(localStorage.getItem('rusich_chat_pending_'+owner)) chatWorkspaceBase=chatWorkspaceNormalize(null);
    } catch (_) {}
  }
  if (chatWorkspaceCloudStarted || typeof initCloud !== 'function') return chatWorkspacePrefs;
  chatWorkspaceCloudStarted = true;
  const revision = chatWorkspaceRevision;
  (async () => {
    try {
      const sb = await initCloud(); if (!sb || String(getCurrentUser()?.id)!==owner) return;
      if (localStorage.getItem('rusich_chat_pending_' + owner)) {
        if (chatWorkspaceOwner === owner) chatWorkspaceSave();
        return;
      }
      const { data: result, error } = await sb.rpc('rusich_chat_preferences_get');
      if (error || !result?.ok || !result.preferences || chatWorkspaceOwner !== owner || chatWorkspaceRevision !== revision) return;
      chatWorkspacePrefs = chatWorkspaceNormalize(result.preferences);
      chatWorkspaceBase=chatWorkspaceNormalize(result.preferences);
      localStorage.setItem('rusich_chat_base_'+owner,JSON.stringify(chatWorkspaceBase));
      localStorage.setItem('rusich_chat_workspace_' + owner, JSON.stringify(chatWorkspacePrefs));
      renderChats();
      if (document.getElementById('chat_folders_dialog')?.open) renderChatFolderManager();
    } catch (_) { /* Local organization remains available offline. */ }
  })();
  return chatWorkspacePrefs;
}
function chatWorkspaceSave() {
  const user = getCurrentUser();
  if (!user || !chatWorkspacePrefs || chatWorkspaceOwner!==String(user.id)) return;
  chatWorkspaceRevision++;
  const revision = chatWorkspaceRevision;
  const owner = String(user.id);
  const snapshot = JSON.parse(JSON.stringify(chatWorkspacePrefs));
  const pendingId=crypto.randomUUID();
  try {
    localStorage.setItem('rusich_chat_workspace_' + owner, JSON.stringify(snapshot));
    localStorage.setItem('rusich_chat_pending_' + owner, pendingId);
  } catch (_) {}
  if (typeof initCloud !== 'function') return;
  chatWorkspaceSaveChain = chatWorkspaceSaveChain.then(async () => {
    const sb = await initCloud(); if (!sb) throw new Error('offline');
    if (String(getCurrentUser()?.id)!==owner || chatWorkspaceOwner!==owner || revision!==chatWorkspaceRevision) return;
    const remote=await sb.rpc('rusich_chat_preferences_get');
    if(remote.error || !remote.data?.ok || !remote.data.preferences) throw Error('sync');
    if (String(getCurrentUser()?.id)!==owner || chatWorkspaceOwner!==owner || revision!==chatWorkspaceRevision) return;
    const merged=mergeChatWorkspace(chatWorkspaceBase,snapshot,remote.data.preferences);
    const { data: result, error } = await sb.rpc('rusich_chat_preferences_save', { p_preferences: merged });
    if (error || !result?.ok) throw new Error('sync');
    if(chatWorkspaceOwner!==owner || String(getCurrentUser()?.id)!==owner) return;
    // A second local edit may be waiting in the same queue.
    chatWorkspaceBase=chatWorkspaceNormalize(revision===chatWorkspaceRevision?merged:snapshot);
    localStorage.setItem('rusich_chat_base_'+owner,JSON.stringify(chatWorkspaceBase));
    if (localStorage.getItem('rusich_chat_pending_' + owner) === pendingId && revision===chatWorkspaceRevision) {
      localStorage.setItem('rusich_chat_workspace_'+owner,JSON.stringify(merged));
      localStorage.removeItem('rusich_chat_pending_'+owner);
      if(JSON.stringify(merged)!==JSON.stringify(snapshot)) {
        chatWorkspacePrefs=merged;
        renderChats();
      }
    }
  }).catch(() => { showToast('Папки и закрепления сохранены на устройстве. Синхронизация не удалась.', 'warn'); });
}
window.addEventListener('online', () => {
  chatWorkspaceCloudStarted = false;
  chatWorkspaceEnsure();
});
window.addEventListener('focus',()=>{
  if(document.getElementById('company-chat')?.classList.contains('active') && !document.querySelector('dialog[open]')) {
    chatWorkspaceCloudStarted=false;
    chatWorkspaceEnsure();
  }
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
  chatResponsibleFilter = '';
  const search = document.getElementById('chat_search');
  if (search) search.value = '';
  document.getElementById('chats_list').scrollTop=0;
  setChatFilter('all');
}
function renderChatFolderTabs(visibleChats, unreadCounts) {
  const el = document.getElementById('chat_folder_tabs');
  const prefs = chatWorkspaceEnsure();
  if (!el || !prefs) return;
  if (chatWorkspaceFolder && !prefs.folders.some(f => f.id === chatWorkspaceFolder)) chatWorkspaceFolder = '';
  const tools=document.getElementById('chat_folder_tools');
  if (tools) tools.hidden=!chatWorkspaceFolder;
  const selected=prefs.folders.find(f=>f.id===chatWorkspaceFolder);
  const input=document.getElementById('chat_new_title');
  if(input) input.placeholder=selected?'Новый чат в «'+selected.name+'»':'Название нового чата';
  el.replaceChildren();
  for (const folder of [{ id: '', name: 'Все папки' }, ...prefs.folders]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = folder.name;
    button.title=folder.name;
    const members=visibleChats.filter(c=>!folder.id || folder.chatIds.includes(String(c.id)));
    const unread=members.reduce((n,c)=>n+(unreadCounts.get(String(c.id))||0),0);
    if(folder.id) button.append(' · '+members.length);
    if(unread) {
      const badge=document.createElement('span');
      badge.className='chat-unread-badge'; badge.textContent=String(unread);
      button.append(badge);
    }
    button.className = folder.id === chatWorkspaceFolder ? 'active' : '';
    button.setAttribute('aria-pressed', String(folder.id === chatWorkspaceFolder));
    button.onclick = () => selectChatFolder(folder.id);
    el.appendChild(button);
  }
  const active=el.querySelector('.active');
  if(active) {
    const rect=active.getBoundingClientRect(), parent=el.getBoundingClientRect();
    if(rect.left<parent.left || rect.right>parent.right) el.scrollLeft+=rect.left-parent.left;
  }
}

function changeChatFolder(chatId, targetId, action, sourceId=chatWorkspaceFolder) {
  const prefs=chatWorkspaceEnsure(), id=String(chatId);
  const chat=data.chats?.find(c=>String(c.id)===id);
  const target=prefs?.folders.find(f=>f.id===targetId);
  if(!target || !canOpenWorkspaceChat(chat,getCurrentUser()) || chat.archived) return false;
  if(action==='move') {
    for(const f of prefs.folders) {
      if(f!==target && (!sourceId || sourceId===f.id)) f.chatIds=f.chatIds.filter(x=>x!==id);
    }
  }
  target.chatIds=action==='remove'?target.chatIds.filter(x=>x!==id):[...new Set([...target.chatIds,id])];
  chatWorkspaceSave();
  return true;
}

function openChatActions(id) {
  const user=getCurrentUser(), prefs=chatWorkspaceEnsure();
  const chat=data.chats?.find(c=>String(c.id)===String(id));
  if(!prefs || !canOpenWorkspaceChat(chat,user)) return;
  const source=chatWorkspaceFolder;
  const dialog=document.createElement('dialog');
  dialog.className='chat-workspace-dialog chat-move-dialog';
  dialog.setAttribute('aria-label','Папки и действия чата');
  const heading=document.createElement('h3');
  heading.textContent=chat.title; dialog.append(heading);
  function button(label,fn,container=dialog) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=label;
    b.onclick=()=>{
      if(String(getCurrentUser()?.id)!==String(user.id)) return dialog.close();
      if(fn()!==false) dialog.close();
    };
    container.append(b);
  }
  const hint=document.createElement('p');
  hint.textContent=source?'Перенос уберёт чат только из открытой папки.':'Добавьте чат в несколько папок или перенесите в одну.';
  dialog.append(hint);
  const list=document.createElement('div'); list.className='chat-move-list'; dialog.append(list);
  function apply(folder,action) {
    if(!changeChatFolder(id,folder.id,action,source)) return showToast('Папка или чат недоступны','warn');
    renderChats();
    showToast(({move:'Перенесено в ',add:'Добавлено в ',remove:'Убрано из '})[action]+'«'+folder.name+'»','success');
  }
  for(const f of prefs.folders) {
    const row=document.createElement('div'), label=document.createElement('strong');
    const has=f.chatIds.includes(String(id));
    label.textContent=(has?'✓ ':'')+f.name;row.append(label);
    button(has?'Убрать':'Добавить',()=>apply(f,has?'remove':'add'),row);
    if(source!==f.id && (source || prefs.folders.some(x=>x!==f && x.chatIds.includes(String(id))))) {
      button(source?'Перенести':'Только сюда',()=>apply(f,'move'),row);
    }
    list.append(row);
  }
  const form=document.createElement('form'), name=document.createElement('input');
  name.placeholder='Новая папка'; name.maxLength=60; name.required=true;
  form.className='chat-dialog-row';form.append(name);dialog.append(form);
  const add=document.createElement('button');add.textContent='Создать и добавить';form.append(add);
  form.onsubmit=e=>{
    e.preventDefault();
    if(String(getCurrentUser()?.id)!==String(user.id)) return dialog.close();
    const folder=newChatFolder(name.value);
    if(!folder) return;
    apply(folder,'add');dialog.close();
  };
  if(user.role==='admin' && systemChatRank(chat)===2) button('В архив',()=>archiveChat(id));
  button('Закрыть',()=>{});
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);dialog.showModal();
}

function filterFolderMembers(value) {
  const query=value.trim().toLocaleLowerCase('ru');
  document.querySelectorAll('#chat_folder_members label').forEach(label=>{
    label.hidden=!label.textContent.toLocaleLowerCase('ru').includes(query);
  });
}
function openChatFolderManager() {
  const prefs = chatWorkspaceEnsure(); if (!prefs) return;
  const dialog = document.getElementById('chat_folders_dialog');
  chatWorkspaceManageFolder = chatWorkspaceFolder || prefs.folders[0]?.id || '';
  document.getElementById('chat_folder_search').value='';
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
  const chats = (data.chats || []).filter(c => !c.archived && canOpenWorkspaceChat(c,user));
  if (!folder) { list.textContent = 'Создайте папку, чтобы добавить в неё чаты.'; return; }
  for (const chat of chats) {
    const label = document.createElement('label');
    const box = document.createElement('input'); box.type = 'checkbox';
    box.checked = folder.chatIds.includes(String(chat.id));
    box.onchange = () => {
      if(String(getCurrentUser()?.id)!==String(user.id) || !changeChatFolder(chat.id,folder.id,box.checked?'add':'remove')) box.checked=!box.checked;
      renderChats();
    };
    label.append(box, document.createTextNode(chat.title || 'Без названия')); list.appendChild(label);
  }
  filterFolderMembers(document.getElementById('chat_folder_search').value);
}
function newChatFolder(value) {
  const prefs = chatWorkspaceEnsure();
  const name = value.trim().slice(0, 60);
  if (!prefs || !name) return;
  if (prefs.folders.some(f => f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    showToast('Папка с таким названием уже есть', 'warn');return;
  }
  const id = 'folder_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const folder={id,name,chatIds:[]};
  prefs.folders.push(folder);
  return folder;
}
function createChatFolder() {
  const input = document.getElementById('chat_folder_new_name');
  const folder=newChatFolder(input.value);
  if(!folder) return input.focus();
  chatWorkspaceManageFolder=folder.id;
  document.getElementById('chat_folder_search').value='';
  input.value = ''; chatWorkspaceSave(); renderChatFolderManager(); selectChatFolder(folder.id);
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
  document.getElementById('chat_confirm_error').textContent = '';
  dialog.showModal();
}
function closeChatDestruction() {
  document.getElementById('chat_confirm_dialog').close();
  chatDestructiveAction = null;
}
async function confirmChatDestruction() {
  const action = chatDestructiveAction, user = getCurrentUser();
  const errorEl = document.getElementById('chat_confirm_error');
  const button = document.getElementById('chat_confirm_submit');
  if (!action || user?.role !== 'admin') return;
  button.disabled = true; errorEl.textContent = 'Проверяем права руководителя…';
  try {
    const sb = await initCloud(); if (!sb) throw new Error('Нет соединения с сервером.');
    const { data: result, error } = await sb.rpc(action.mode === 'clear' ? 'rusich_clear_chat' : 'rusich_delete_chat',
      { p_chat: action.id });
    if (error) throw new Error('Не удалось выполнить действие на сервере.');
    if (!result?.ok) throw new Error(result?.error === 'protected_or_missing' || result?.error === 'missing_chat'
      ? 'Чат не найден или это системный чат, который нельзя удалить.' : 'Чат недоступен для этого действия.');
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
