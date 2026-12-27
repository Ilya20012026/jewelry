let _currentChatId = null;
let _pendingChatFile = null;
const chatDrafts = new Map();
let uploadingChatFile = null;

function switchChatDraft(nextId) {
  const input = document.getElementById('chat_input');
  if (!input || String(nextId) === String(_currentChatId)) return;
  if (_currentChatId) {
    if (input.value) chatDrafts.set(String(_currentChatId), input.value);
    else chatDrafts.delete(String(_currentChatId));
  }
  input.value = chatDrafts.get(String(nextId)) || '';
  input.style.height = 'auto';
  uploadingChatFile = null;
  const status = document.getElementById('chat_file_status');
  if (status) status.textContent = '';
  const file = document.getElementById('chat_file');
  if (file) file.value = '';
  if (nextId && _pendingChatFile?.chatId === String(nextId) && status)
    status.textContent = 'Файл готов к отправке: ' + _pendingChatFile.name;
}
let _notificationsPanelVisible = false;
let _chatFilter = 'all';
let _chatSendInFlight = false;
let _chatReplyTo = null;

const CHAT_READ_KEY_PREFIX = 'rusich_chat_reads_v1_';

function getChatReadState(userId = getCurrentUser()?.id) {
  if (userId == null) return {};
  try { return JSON.parse(localStorage.getItem(CHAT_READ_KEY_PREFIX + String(userId)) || '{}') || {}; }
  catch (_) { return {}; }
}

function getCloudChatReadState(userId) {
  return Object.fromEntries((data.chat_reads || [])
    .filter(row => String(row.employee_id) === String(userId))
    .map(row => [String(row.chat_id), row.read_at]));
}

function mergedChatReadState(userId) {
  const state = getChatReadState(userId);
  for (const [chatId, cloudReadAt] of Object.entries(getCloudChatReadState(userId))) {
    if (!state[chatId] || Date.parse(cloudReadAt || 0) > Date.parse(state[chatId] || 0)) state[chatId] = cloudReadAt;
  }
  return state;
}

async function enableBrowserChatNotifications() {
  if (typeof toggleRusichPush === 'function') toggleRusichPush();
}

function notifyIncomingChatMessage(message) {
  const user = getCurrentUser();
  if (typeof isRusichPushEnabled === 'function' && isRusichPushEnabled()) return;
  const desktop = window.chrome?.webview;
  const nativeApp = window.RusichNative?.platform();
  if (!user || !message || String(message.sender_id) === String(user.id)) return;
  if (!desktop && !nativeApp && (!('Notification' in window) || Notification.permission !== 'granted')) return;
  if (!desktop && !nativeApp && String(_currentChatId || '') === String(message.chat_id) && document.visibilityState === 'visible') return;
  const visibleChat = (data.chats || []).find(item => String(item.id) === String(message.chat_id));
  const member = (data.chat_participants || []).some(p => String(p.chat_id) === String(message.chat_id) && String(p.employee_id) === String(user.id));
  if (!visibleChat || (!member && visibleChat.type !== 'general' && visibleChat.type !== 'announcements' && user.role !== 'admin')) return;
  const seenKey = `rusich_chat_notified_${String(user.id)}`;
  let seen = [];
  try { seen = JSON.parse(sessionStorage.getItem(seenKey) || '[]'); } catch (_) {}
  if (seen.includes(String(message.id))) return;
  seen.push(String(message.id));
  try { sessionStorage.setItem(seenKey, JSON.stringify(seen.slice(-200))); } catch (_) {}
  if (desktop) {
    desktop.postMessage('chat:' + message.chat_id);
    return;
  }
  if (nativeApp) {
    window.RusichNative.send('chat:' + message.chat_id);
    return;
  }
  const chat = (data.chats || []).find(item => String(item.id) === String(message.chat_id));
  const options = {
    body: (message.sender_name || 'Сотрудник') + ': ' + String(message.text || 'Отправил(а) вложение').slice(0, 180),
    tag: 'rusich-chat-' + message.chat_id,
    data: { chatId: String(message.chat_id) }
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration().then(registration => {
      if (registration) return registration.showNotification(chat?.title || 'Новое сообщение', options);
    }).catch(error => console.warn('Не удалось показать уведомление:', error));
    return;
  }
  const notification = new Notification(chat?.title || 'Новое сообщение', options);
  notification.onclick = () => { window.focus(); openChat(message.chat_id); notification.close(); };
}

window.chrome?.webview?.addEventListener('message', event => {
  if (typeof event.data === 'string' && /^chat:[a-z\d_:\-]{1,100}$/i.test(event.data) && getCurrentUser())
    openChat(event.data.slice(5));
});

if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'open-rusich-chat' && getCurrentUser()) openChat(event.data.chatId);
});

function markChatRead(chatId, messages = (data.messages || []).filter(message => String(message.chat_id) === String(chatId))) {
  const user = getCurrentUser();
  if (!user || !chatId) return;
  const latest = messages.reduce((newest, message) => !newest || new Date(message.created_at || 0) > new Date(newest.created_at || 0) ? message : newest, null);
  if (!latest) return;
  const readAt = latest.created_at || new Date().toISOString();
  const state = mergedChatReadState(user.id);
  state[String(chatId)] = readAt;
  try { localStorage.setItem(CHAT_READ_KEY_PREFIX + String(user.id), JSON.stringify(state)); } catch (_) {}
  data.chat_reads = data.chat_reads || [];
  const id = `${String(chatId)}:${String(user.id)}`;
  const receipt = { id, chat_id: String(chatId), employee_id: String(user.id), read_at: readAt, updated_at: new Date().toISOString() };
  const existing = data.chat_reads.findIndex(row => String(row.id) === id);
  if (existing < 0 || Date.parse(data.chat_reads[existing].read_at || 0) < Date.parse(readAt)) {
    if (existing < 0) data.chat_reads.push(receipt); else data.chat_reads[existing] = receipt;
    save();
  }
}

function countUnreadChatMessages(chatId, messages, userId, readState) {
  const readAt = readState[String(chatId)] ? new Date(readState[String(chatId)]).getTime() : 0;
  if (!Number.isFinite(readAt)) return messages.filter(message => String(message.sender_id) !== String(userId)).length;
  return messages.filter(message => String(message.sender_id) !== String(userId) && new Date(message.created_at || 0).getTime() > readAt).length;
}

function setChatFilter(filter, button) {
  _chatFilter = ['all', 'unread', 'pinned'].includes(filter) ? filter : 'all';
  document.querySelectorAll('.messenger-filters [data-chat-filter]').forEach(item => item.classList.toggle('active', item === button || item.dataset.chatFilter === _chatFilter));
  renderChats();
}

function formatChatListTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

let _chatListScrollTop = 0;

function renderChats() {
  refreshMentionJump();
  const listEl = document.getElementById("chats_list");
  if (!listEl) return;
  if (listEl.getClientRects().length) _chatListScrollTop = listEl.scrollTop;
  const user = getCurrentUser();
  if (!user) return;
  const isAdmin = user.role === "admin";
  const workspace = chatWorkspaceEnsure();
  renderChatResponsibleFilter(isAdmin);
  const pinnedIds = new Set(workspace?.pins || []);
  const folder = workspace?.folders.find(f => f.id === chatWorkspaceFolder);

  let chats = (data.chats || []).filter(c => !c.archived || systemChatRank(c) < 2);
  if (!isAdmin) {
    const myChatIds = new Set((data.chat_participants || []).filter(p => String(p.employee_id) === String(user.id)).map(p => String(p.chat_id)));
    chats = chats.filter(c => myChatIds.has(String(c.id)) || c.type === "announcements" || c.type === "general");
  }
  const messagesByChat = new Map();
  (data.messages || []).forEach(message => {
    const key = String(message.chat_id);
    if (!messagesByChat.has(key)) messagesByChat.set(key, []);
    messagesByChat.get(key).push(message);
  });
  const participantsByChat = new Map();
  (data.chat_participants || []).forEach(participant => {
    const key = String(participant.chat_id);
    participantsByChat.set(key, (participantsByChat.get(key) || 0) + 1);
  });
  const readState = mergedChatReadState(user.id);
  const search = (document.getElementById('chat_search')?.value || '').trim().toLocaleLowerCase('ru-RU');
  chats.sort((a, b) => {
    const systemOrder = systemChatRank(a) - systemChatRank(b);
    if (systemOrder) return systemOrder;
    if (pinnedIds.has(String(a.id)) !== pinnedIds.has(String(b.id))) return pinnedIds.has(String(a.id)) ? -1 : 1;
    const aLast = (messagesByChat.get(String(a.id)) || []).reduce((last, item) => !last || new Date(item.created_at || 0) > new Date(last.created_at || 0) ? item : last, null);
    const bLast = (messagesByChat.get(String(b.id)) || []).reduce((last, item) => !last || new Date(item.created_at || 0) > new Date(last.created_at || 0) ? item : last, null);
    return new Date(bLast?.created_at || b.updatedAt || 0) - new Date(aLast?.created_at || a.updatedAt || 0);
  });

  const unreadCounts=new Map(chats.map(c=>[String(c.id),countUnreadChatMessages(c.id,messagesByChat.get(String(c.id))||[],user.id,readState)]));
  renderChatFolderTabs(chats,unreadCounts);
  if(folder) chats=chats.filter(c=>folder.chatIds.includes(String(c.id)));
  const unreadTotal = chats.reduce((total, chat) => total + unreadCounts.get(String(chat.id)), 0);
  const summary = document.getElementById('chat_list_summary');
  if (summary) summary.textContent = 'Чатов '+chats.length+' · '+(unreadTotal?'не прочитано '+unreadTotal:'всё прочитано');

  chats = chats.filter(chat => {
    const messages = messagesByChat.get(String(chat.id)) || [];
    const unread = countUnreadChatMessages(chat.id, messages, user.id, readState);
    if (_chatFilter === 'unread' && !unread && !pendingChatMentions(chat.id,user.id).length) return false;
    if (_chatFilter === 'pinned' && systemChatRank(chat)===2 && !pinnedIds.has(String(chat.id))) return false;
    if (isAdmin && chatResponsibleFilter && (chat.type !== 'task' ||
      (chatResponsibleFilter === 'unassigned' ? !!chat.responsible_id : String(chat.responsible_id || '') !== chatResponsibleFilter))) return false;
    if (search) {
      const haystack = [chat.title, ...messages.slice(-40).map(message => message.text || message.file_name || '')].join(' ').toLocaleLowerCase('ru-RU');
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
  const empty = document.getElementById('chats_empty');
  if (empty) {
    empty.style.display = chats.length ? 'none' : 'block';
    empty.textContent=search || chatResponsibleFilter || _chatFilter!=='all' ? 'Совпадений нет. Измените фильтр.' :
      folder?'В этой папке пока нет чатов. Нажмите «Добавить чаты».':'Чатов пока нет.';
  }
  if (!chats.length) { listEl.innerHTML = ''; return; }

  listEl.innerHTML = chats.map(c => {
    const chatMessages = messagesByChat.get(String(c.id)) || [];
    const msgCount = chatMessages.length;
    const latest = chatMessages.reduce((newest, message) => !newest || new Date(message.created_at || 0) > new Date(newest.created_at || 0) ? message : newest, null);
    const preview = latest ? (latest.text || (latest.file_name ? '📎 ' + latest.file_name : 'Вложение')).replace(/\s+/g, ' ').slice(0, 76) : 'Начните переписку';
    const unread = countUnreadChatMessages(c.id, chatMessages, user.id, readState);
    const chatId = escapeHtml(String(c.id));
    const active = String(c.id) === String(_currentChatId);
    const system = systemChatRank(c) < 2;
    const pinned = system || pinnedIds.has(String(c.id));
    const owner = c.responsible_id && (data.employees || []).find(e => String(e.id) === String(c.responsible_id));
    const typeLabel = c.type === 'announcements' ? 'Объявления' : c.type === 'general' ? 'Общий чат' : c.type === 'task' ? (owner ? 'Ответственный: ' + owner.name : 'Обсуждение задачи') : `${participantsByChat.get(String(c.id)) || 0} участников`;
    return `<div class="chat-item ${pinned ? 'pinned' : ''} ${active ? 'active' : ''} ${unread ? 'has-unread' : ''}" role="button" tabindex="0" aria-current="${active ? 'true' : 'false'}" data-chat-id="${chatId}" onclick="openChat(this.dataset.chatId)" onkeydown="if(event.target===this&&(event.key==='Enter'||event.key===' ')){event.preventDefault();openChat(this.dataset.chatId)}">
        <span class="chat-item-avatar" style="--chat-hue:${system?c.type==='announcements'?345:210:160+Array.from(chatId).reduce((n,s)=>n+s.charCodeAt(0),0)%160}" aria-hidden="true">${system?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="'+(c.type==='announcements'?'M3 9h5l12-5v16L8 15H3z M6 15l2 6h3l-2-6':'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5')+'"/></svg>':escapeHtml((c.title||'Чат').trim().split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]).join('').toUpperCase())}</span>
        <span class="chat-item-info">
          <span class="chat-item-heading">${pendingChatMentions(c.id,user.id).length?'<b class="mention-badge" aria-label="Вас упомянули">@</b>':''}<span class="chat-item-title">${escapeHtml(c.title || "Без названия")}</span><time class="chat-item-time">${formatChatListTime(latest?.created_at || c.updatedAt)}</time></span>
          <span class="chat-item-preview">${escapeHtml(preview)}</span>
          <span class="chat-item-meta">${escapeHtml(typeLabel)}${msgCount ? ` · ${msgCount} сообщ.` : ''}</span>
        </span>
        <span class="chat-item-trailing">${unread ? `<span class="chat-unread-badge" aria-label="${unread} непрочитанных">${unread > 99 ? '99+' : unread}</span>` : ''}<span class="chat-item-actions">${system ? '<span class="chat-fixed-pin" title="Закреплено для всех" aria-label="Закреплено для всех">◆</span>' : `<button class="chat-list-action" title="${pinned ? 'Открепить' : 'Закрепить'}" aria-label="${pinned ? 'Открепить чат' : 'Закрепить чат'}" onclick="event.stopPropagation();togglePersonalChatPin(this.closest('.chat-item').dataset.chatId)">${pinned ? '★' : '☆'}</button>`}
          <button type="button" class="chat-list-action chat-more" title="Папки и действия" aria-label="Папки и действия" onclick="event.stopPropagation();openChatActions(this.closest('.chat-item').dataset.chatId)">···</button>
        </span></span>
      </div>`;
  }).join("");
  if (listEl.getClientRects().length) listEl.scrollTop = _chatListScrollTop;
}

function toggleChatPin(chatId) {
  togglePersonalChatPin(chatId);
}

function archiveChat(chatId) {
  const chat = (data.chats || []).find(item => String(item.id) === String(chatId));
  if (!chat || getCurrentUser()?.role !== 'admin' || ['announcements', 'general'].includes(chat.type)) return;
  chat.archived = true;
  chat.updatedAt = new Date().toISOString();
  if (String(_currentChatId) === String(chat.id)) closeChatWindow();
  save(true);
  renderChats();
  showToast('Чат перенесён в архив', 'success');
}
function restoreChat(chatId) {
  const chat = (data.chats || []).find(c => String(c.id) === String(chatId));
  if (!chat || getCurrentUser()?.role !== 'admin' || !chat.archived) return;
  chat.archived = false;
  chat.updatedAt = new Date().toISOString();
  save(true); renderArchivedChats(); renderChats();
  showToast('Чат возвращён из архива', 'success');
}

function toggleChatComposer(force) {
  const form = document.getElementById('chat_new_form');
  if (!form) return;
  const open = typeof force === 'boolean' ? force : form.hidden;
  form.hidden = !open;
  document.querySelector('[aria-controls="chat_new_form"]')?.setAttribute('aria-expanded', String(open));
  if (open) document.getElementById('chat_new_title')?.focus();
}

function createCustomChat() {
  const user = getCurrentUser();
  if (!user || user.role !== "admin") return alert("Только руководитель может создавать чаты");
  const titleInput = document.getElementById('chat_new_title');
  const title = titleInput ? titleInput.value.trim() : prompt("Название чата:");
  if (!title || !title.trim()) { titleInput?.focus(); return; }
  const newChat = { id: "c_" + Date.now() + "_" + Math.floor(Math.random()*1000), type: "custom", title: title.trim(), linked_id: null, linked_type: null, pinned: false, created_by: String(user.id), updatedAt: new Date().toISOString() };
  data.chats = data.chats || []; data.chats.push(newChat);
  if (titleInput) titleInput.value = '';
  toggleChatComposer(false);
  data.chat_participants = data.chat_participants || [];
  data.chat_participants.push({ chat_id: newChat.id, employee_id: String(user.id) });
  if(chatWorkspaceFolder) changeChatFolder(newChat.id,chatWorkspaceFolder,'add');
  save(true); selectChatFolder(chatWorkspaceFolder); openChat(newChat.id); showToast("Чат создан: " + title, "success");
}

document.getElementById('chat_new_title')?.addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); createCustomChat(); }
});

async function openTaskChat(linkedId, title, kind = null) {
  const user = getCurrentUser();
  if (!user) return alert("Войдите заново");
  kind = kind || (String(linkedId).startsWith('batch_') ? 'batch' : 'task');
  linkedId = String(linkedId);
  const table = { task: 'tasks', board: 'board_tasks', batch: 'batches', supply: 'supplies' }[kind];
  if (!table) return;
  const findChat = c => c.linked_type === kind && String(c.linked_id) === linkedId;
  let chat = (data.chats || []).find(findChat);
  const sourceId = kind === 'batch' ? linkedId.replace(/^batch_/, '') : linkedId;
  const source = (data[table] || []).find(row => String(row.id) === sourceId);
  if (!chat && source?.responsible && navigator.onLine) {
    try {
      const sb = await initCloud();
      if (sb) {
        const pushed = await pushAll(data);
        if (!pushed.ok) throw new Error(pushed.error);
        const { data: rows, error } = await sb.from('chats').select('*').eq('linked_type', kind).eq('linked_id', linkedId).order('id').limit(1);
        if (error) throw error;
        if (rows?.[0]) {
          chat = rows[0];
          if (!(data.chats ||= []).some(c=>String(c.id)===String(chat.id))) data.chats.push(chat);
        }
      }
    } catch (error) { console.warn('Не удалось получить обсуждение:', error); }
  }
  if (!chat && source?.responsible) {
    showToast('Обсуждение появится после синхронизации задачи с сервером.', 'warn'); return;
  }

  if (!chat) {
    chat = { id: "c_" + Date.now() + "_" + Math.floor(Math.random()*1000), type: "task", title: title || "Рабочая задача", linked_id: linkedId, linked_type: kind, pinned: false, created_by: String(user.id), updatedAt: new Date().toISOString() };
    data.chats = data.chats || []; data.chats.push(chat);
    data.chat_participants = data.chat_participants || []; data.chat_participants.push({ chat_id: chat.id, employee_id: String(user.id) });
    save(); renderChats(); showToast("✅ Чат для задачи создан", "success");
  }

  openChat(chat.id);
}
function openBoardTaskChat() {
  const task = (data.board_tasks || []).find(t => String(t.id) === String(_currentTaskId));
  if (!task) return;
  closeTaskModal();
  openTaskChat(task.id, task.title, 'board');
}

function deleteCurrentChat() {
  requestChatDestruction('delete');
}

function openChat(chatId) {
  if(typeof tabAllowed==='function'&&!tabAllowed('chat')) return;
  const user = getCurrentUser(); if (!user) return;
  const chat = (data.chats || []).find(c => String(c.id) === String(chatId));
  if (!chat) return alert("Чат не найден");
  if (!canOpenWorkspaceChat(chat, user)) return showToast('Нет доступа к этому чату', 'warn');
  if (String(_currentChatId) !== String(chatId)) {
    cancelChatReply();
    if (typeof cancelVoice==='function') cancelVoice(true);
    document.getElementById('chat_people_dialog')?.close?.();
  }
  const list = document.getElementById('chats_list');
  if (list?.getClientRects().length) _chatListScrollTop = list.scrollTop;
  if (_pendingChatFile?.chatId && String(_pendingChatFile.chatId) !== String(chatId)) {
    _pendingChatFile = null;
    const fileStatus = document.getElementById('chat_file_status');
    if (fileStatus) fileStatus.textContent = '';
    showToast('Незавершённое вложение сброшено при переходе в другой чат.', 'info');
  }

  // 1. Переключаем главный раздел на "Компания"
  const companyBtn = document.querySelector(".main-tabs button[onclick*='company']");
  if (companyBtn && !document.getElementById('main-company')?.classList.contains('active')) showMain("company", companyBtn);

  const companyTabs = document.getElementById('company-tabs');
  const chatBtn = companyTabs && Array.from(companyTabs.querySelectorAll('button')).find(b => b.textContent.includes('Сообщения'));
  if (typeof showCompanyTab === 'function' && !document.getElementById('company-chat')?.classList.contains('active')) showCompanyTab('chat', chatBtn);
  // Main navigation hides the conversation pane. Restore it here as well so
  // opening a chat always works even if the Messages tab was already selected.
  const chatWindow = document.getElementById('chat_window');
  if (chatWindow) chatWindow.style.display = '';
  if (typeof switchChatDraft === 'function') switchChatDraft(chatId);
  _currentChatId = String(chatId);
  if (typeof refreshAssistantHint==='function') refreshAssistantHint();
  if(typeof loadChatAssistantName==='function') void loadChatAssistantName();
  document.getElementById('company-chat')?.classList.add('has-active-chat');
  const emptyState = document.getElementById('chat_empty_state');
  const activeView = document.getElementById('chat_active_view');
  if (emptyState) emptyState.style.display = 'none';
  if (activeView) activeView.style.display = 'flex';
  document.querySelector('.chat-settings')?.removeAttribute('open');
  const title = document.getElementById("chat_title");
  if (title) title.textContent = chat.title || "Без названия";
  const linked = document.getElementById('chat_linked_task');
  if (linked) linked.hidden = !chat.linked_id;
  renderChatParticipants(chatId);
  renderChatMessages(chatId);
  markChatRead(chatId);
  renderChats();
  const input = document.getElementById('chat_input');
  if (input && !input.dataset.enterSendBound) {
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage();
      }
    });
    input.dataset.enterSendBound = 'true';
  }
  // Avoid scrolling the page or the sidebar when selecting a conversation.
  // On touch devices leave focus on the list until the user taps the composer.
  if (input && !window.matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true });
}
function openChatLinkedWork() {
  const chat = (data.chats || []).find(c => String(c.id) === String(_currentChatId));
  if (!chat?.linked_id || typeof openRusichPushLink !== 'function') return;
  const kind = ['batch','supply','board','task'].includes(chat.linked_type) ? chat.linked_type : 'task';
  const id = kind === 'batch' ? String(chat.linked_id).replace(/^batch_/, '') : chat.linked_id;
  openRusichPushLink(kind + ':' + id);
}

function closeChatWindow() {
  if(typeof roomPins!=="undefined") roomPins.reset();
  switchChatDraft(null);
  if(typeof cancelVoice==='function') cancelVoice(true);
  document.getElementById('chat_people_dialog')?.close?.();
  cancelChatReply();
  _currentChatId = null;
  document.getElementById('company-chat')?.classList.remove('has-active-chat');
  const activeView = document.getElementById('chat_active_view');
  const emptyState = document.getElementById('chat_empty_state');
  if (activeView) activeView.style.display = 'none';
  if (emptyState) emptyState.style.display = 'flex';

  // Если мы не в архиве чатов, перерисовываем основной список
  const archivedChatsTab = document.getElementById("service-archive_chats");
  if (!archivedChatsTab || !archivedChatsTab.classList.contains("active")) {
    renderChats();
    const list = document.getElementById('chats_list');
    if (list) list.scrollTop = _chatListScrollTop;
  }
}


function assistantAddress(name) {
  const clean=name.trim().replace(/^@+/,"").trim().replace(/\s+/g," ")||"Помощник";
  const escaped=clean.replace(/[.*+?^\x24{}()|[\]\\]/g,"\\$&").replace(/\s+/g,"\\s+");
  return {name:clean,tag:new RegExp("(?:^|\\s)@"+escaped+"(?=$|[\\s,.:;!?])","iu")};
}
let chatAssistant=assistantAddress("Помощник");
let assistantNameRevision=0;
function setChatAssistantName(name) {
  assistantNameRevision++;
  chatAssistant=assistantAddress(name);
  const input=document.getElementById('chat_input'),btn=document.querySelector('.chat-ai-insert');
  if(input) input.placeholder='Сообщение или @'+chatAssistant.name+'…';
  if(btn) {
    btn.disabled=false;
    btn.title='Отметить сотрудника или позвать @'+chatAssistant.name;
    btn.setAttribute('aria-label',btn.title);
  }
  refreshAssistantHint();
}
async function loadChatAssistantName(){
  if(!window.rusichTeamName) return;
  const rev=++assistantNameRevision;
  try {
    const name=await window.rusichTeamName();
    if(name&&rev===assistantNameRevision) setChatAssistantName(name);
  } catch { /* Sending an ordinary chat message must not depend on AI availability. */ }
}
function mentionPeople(chatId, senderId=getCurrentUser()?.id) {
  const chat=(data.chats||[]).find(c=>String(c.id)===String(chatId));
  if(!chat) return [];
  const members=new Set((data.chat_participants||[]).filter(p=>String(p.chat_id)===String(chatId)).map(p=>String(p.employee_id)));
  const people=(data.employees||[]).filter(e=>e.name?.trim() && (systemChatRank(chat)<2 || members.has(String(e.id))));
  const names=people.map(e=>e.name.trim().replace(/\s+/g,' '));
  const keys=names.map(n=>n.toLowerCase());
  return people.map((e,i)=>{
    const duplicate=keys.indexOf(keys[i])!==keys.lastIndexOf(keys[i]);
    const label=names[i]+(duplicate?' ('+e.id+')':'');
    // A name shared with the bot must not trigger both recipients.
    return {id:e.id,label:chatAssistant.tag.test('@'+label)?'Сотрудник · '+label:label};
  }).filter(e=>String(e.id)!==String(senderId));
}
function mentionTargets(msg) {
  const text=String(msg.text||'').toLowerCase().replace(/\s+/g,' ');
  if(!text.includes('@')) return [];
  const choices=mentionPeople(msg.chat_id,msg.sender_id).sort((a,b)=>b.label.length-a.label.length);
  const targets=new Set();
  for(const match of text.matchAll(/(?:^|\s)@/g)) {
    const tail=text.slice(match.index+match[0].length);
    if(chatAssistant.tag.test('@'+tail)) continue;
    const found=choices.find(({label})=>tail.startsWith(label.toLowerCase())&&/^(?:$|[\s,.:;!?])/u.test(tail.slice(label.length)));
    if(found) targets.add(found.id);
  }
  return [...targets];
}
function pendingChatMentions(chatId,userId) {
  const prefix='chat:'+chatId+':';
  return (data.notifications||[]).filter(n=>n.type==='chat_mention'&&!n.is_read&&String(n.user_id)===String(userId)&&n.link?.startsWith(prefix)&&n.link.lastIndexOf(':')===prefix.length-1&&!(data.deleted?.messages||[]).includes(n.link.slice(prefix.length)))
    .sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));
}
function refreshMentionJump() {
  const button=document.getElementById('chat_mention_jump');
  if(!button) return;
  const pending=pendingChatMentions(_currentChatId,getCurrentUser()?.id);
  button.hidden=!pending.length;
  button.textContent='@  К упоминанию · '+pending.length;
}
function jumpToMention(notification) {
  const user=getCurrentUser();
  const n=notification||pendingChatMentions(_currentChatId,user?.id)[0];
  if(!user||!n||String(n.user_id)!==String(user.id)) return;
  const prefix='chat:'+_currentChatId+':';
  if(!n.link?.startsWith(prefix)) return;
  const id=n.link.slice(prefix.length);
  const pane=document.getElementById('chat_messages');
  const target=Array.from(pane.querySelectorAll('article[data-msg]')).find(el=>el.dataset.msg===id);
  if(!target) {
    if((data.messages||[]).some(m=>String(m.id)===id && String(m.chat_id)===String(_currentChatId))){
      renderChatMessages(_currentChatId);
      if(Array.from(pane.querySelectorAll('article[data-msg]')).some(el=>el.dataset.msg===id)) return jumpToMention(n);
    }
    return showToast('Сообщение ещё не загружено или удалено. Обновите чат.','warn');
  }
  pane.querySelector('.mention-focus')?.classList.remove('mention-focus');
  target.classList.add('mention-focus');
  if(typeof roomPins!=='undefined') roomPins.jumpTo(id);
  else target.scrollIntoView({block:'center',behavior:'instant'});
  if(!n.is_read) markNotificationRead(n.id);
  refreshMentionJump();
  renderChats();
}
function beginChatMention(){
  const input=document.getElementById('chat_input');
  if(!mentionPeople(_currentChatId).length) return insertChatAssistant();
  const start=input.selectionStart;
  input.setRangeText((start&&!/\s$/.test(input.value.slice(0,start))?' ':'')+'@',start,input.selectionEnd,'end');
  input.focus();input.dispatchEvent(new Event('input'));
}
function refreshAssistantHint() {
  const hint=document.getElementById('chat_assistant_hint'),input=document.getElementById('chat_input');
  if(!hint||!input) return;
  const end=input.selectionStart??input.value.length;
  const part=input.value.slice(0,end).match(/(?:^|\s)@([^@\n]*)$/)?.[1];
  const menu=document.getElementById('chat_person_hints');
  hint.hidden=true;
  if(menu){menu.hidden=true;menu.replaceChildren();}
  if(part===undefined||/\s$/.test(part)) return;
  const search=part.toLowerCase();
  hint.hidden=(typeof tabAllowed==='function'&&!tabAllowed('ai'))||!chatAssistant.name.toLowerCase().startsWith(search);
  hint.textContent='@'+chatAssistant.name+' · помощник';
  const choose=name=>{
    input.setRangeText('@'+name+' ',end-part.length-1,end,'end');
    input.focus();input.dispatchEvent(new Event('input'));
  };
  hint.onclick=()=>choose(chatAssistant.name);
  if(!menu) return;
  for(const person of mentionPeople(_currentChatId)){
    if(!person.label.toLowerCase().includes(search)) continue;
    const option=document.createElement('button');
    option.type='button';option.textContent='@'+person.label;
    option.onclick=()=>choose(person.label);
    menu.append(option);
  }
  menu.hidden=!menu.childElementCount;
}
const pendingAssistant=new Set();
function insertChatAssistant() {
  const field=document.getElementById('chat_input');
  if(!chatAssistant.tag.test(field.value)) {
    const part=field.value.match(/(?:^|\s)@([^@\n]*)$/)?.[1];
    const tag='@'+chatAssistant.name+' ';
    field.value=part!==undefined&&chatAssistant.name.toLowerCase().startsWith(part.toLowerCase())?
      field.value.slice(0,-part.length-1)+tag:tag+field.value;
  }
  field.dispatchEvent(new Event('input'));
  field.focus();field.setSelectionRange(field.value.length,field.value.length);
}
async function askChatAssistant(id) {
  if(typeof tabAllowed==='function'&&!tabAllowed('ai')) return;
  const user=getCurrentUser();
  const msg=data.messages?.find(m=>m.id===id);
  if(!user||!msg||String(msg.sender_id)!==String(user.id)||!chatAssistant.tag.test(msg.text)||pendingAssistant.has(id)) return;
  const chatId=String(msg.chat_id);
  const same=()=>String(getCurrentUser()?.id)===String(user.id)&&data.messages?.some(m=>m.id===id&&String(m.chat_id)===chatId);
  pendingAssistant.add(id);
  try {
    if(chatId===String(_currentChatId)) renderChatMessages(chatId);
    const {message}=await window.askRusichChat(id);
    if(!same()||!message||message.id!=='ai_'+id||message.reply_to!==id||String(message.chat_id)!==chatId||message.sender_id!=='rusich_ai') return;
    if(!data.messages.some(m=>m.id===message.id)) {
      data.messages.push(message);
      await saveData(data);
    }
    if(same()) renderChats();
  } catch(e) {
    if(same()) showToast('Нет ответа от @'+chatAssistant.name+'. '+e.message,'warn');
  } finally {
    pendingAssistant.delete(id);
    if(same()&&chatId===String(_currentChatId)) renderChatMessages(chatId);
  }
}
function renderChatMessages(chatId) {
  const el = document.getElementById("chat_messages"); if (!el) return;
  const user = getCurrentUser(); const myId = user ? String(user.id) : null;
  const messages = (data.messages || []).filter(m => String(m.chat_id) === String(chatId)).sort((a, b) => (a.created_at ? new Date(a.created_at).getTime() : 0) - (b.created_at ? new Date(b.created_at).getTime() : 0));
  if(typeof roomPins!=="undefined") void roomPins.sync(chatId);
  refreshMentionJump();
  const keepScroll=el.dataset.room===String(chatId)&&el.scrollHeight-el.clientHeight-el.scrollTop>60;
  const previousTop=el.scrollTop;
  el.dataset.room=String(chatId);
  if (messages.length === 0) { if(typeof roomPins!=='undefined')roomPins.paint(); el.innerHTML = `<p class="hint" style="text-align:center;">Пока нет сообщений. Напишите первым!</p>`; return; }

  let lastDay = '';
  const messageById = new Map(messages.map(message => [String(message.id), message]));
  const playing=new Map(Array.from(el.querySelectorAll('audio[data-voice]'),a=>[a.dataset.voice,a]));
  el.innerHTML = messages.map(m => {
    const isOwn = String(m.sender_id) === myId;
    const messageDate = m.created_at ? new Date(m.created_at) : null;
    const dayKey = messageDate && !Number.isNaN(messageDate.getTime()) ? localDateKey(messageDate) : '';
    const dayLabel = dayKey === localDateKey() ? 'Сегодня' : dayKey === localDateKey(new Date(Date.now() - 86400000)) ? 'Вчера' : messageDate?.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) || '';
    const divider = dayKey && dayKey !== lastDay ? `<div class="chat-day-divider"><span>${escapeHtml(dayLabel)}</span></div>` : '';
    lastDay = dayKey || lastDay;
    const timeStr = messageDate && !Number.isNaN(messageDate.getTime()) ? messageDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
    let fileHtml = "";
    if (m.file_url) {
      const isImage = (m.file_type || "").startsWith("image/") || /\.(jpg|jpeg|png|gif|webp)$/i.test(m.file_name || "");
      if (m.file_url.includes('#voice-v1.')) fileHtml = '<button type="button" class="voice-play" data-id="'+escapeHtml(String(m.id))+'" onclick="playVoice(this)">▶ '+escapeHtml(m.file_name || 'Голосовое')+'</button>';
      else if (isImage) fileHtml = `<div class="chat-message-file"><img src="${escapeHtml(m.file_url)}" onclick="window.open(this.src,'_blank','noopener')" alt="${escapeHtml(m.file_name || 'Изображение')}" loading="lazy"></div>`;
      else fileHtml = `<a class="chat-message-attachment" href="${escapeHtml(m.file_url)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">📎</span><span>${escapeHtml(m.file_name || "Файл")}</span></a>`;
    }
    const senderEmp = (data.employees || []).find(emp => String(emp.id) === String(m.sender_id));
    const avatarHtml = senderEmp ? getAvatarHtml(senderEmp, 28) : getAvatarHtml({id: m.sender_id, name: m.sender_name || "—"}, 28);
    const replied = m.reply_to && messageById.get(String(m.reply_to));
    const quote = replied ? `<button type="button" class="chat-message-quote" data-id="${escapeHtml(String(replied.id))}" onclick="roomPins.jumpTo(this.dataset.id)"><b>${escapeHtml(replied.sender_name || 'Сотрудник')}</b><span>${escapeHtml((replied.text || replied.file_name || 'Вложение').slice(0, 120))}</span></button>` : '';
    const waiting=!m.edit_version&&isOwn&&(typeof tabAllowed!=='function'||tabAllowed('ai'))&&chatAssistant.tag.test(m.text||'')&&!messageById.has('ai_'+m.id);
    const retry=waiting?(pendingAssistant.has(m.id)?'<small class="chat-ai-status">'+escapeHtml(chatAssistant.name)+' готовит ответ…</small>':
      '<button class="chat-message-reply" type="button" data-id="'+escapeHtml(m.id)+'" onclick="askChatAssistant(this.dataset.id)">Повторить вопрос для @'+escapeHtml(chatAssistant.name)+'</button>'):'';
    const bot=m.sender_id==='rusich_ai'&&m.id==='ai_'+m.reply_to;
    return `${divider}<article data-msg="${escapeHtml(String(m.id))}" class="chat-message ${isOwn ? 'own' : bot ? 'chat-ai-answer' : ''}">
        ${retry}
        <div class="chat-message-header">${avatarHtml}<span class="chat-message-sender">${escapeHtml(senderEmp?.job_title?employeeLabel(senderEmp):m.sender_name || "—")}</span><time class="chat-message-time">${m.edit_version?'изменено · ':''}${timeStr}</time>
        ${user&&(isOwn||user.role==='admin')?'<button type="button" class="message-options" data-id="'+escapeHtml(String(m.id))+'" title="Изменить или удалить" aria-label="Изменить или удалить сообщение" onclick="openMessageEditor(this.dataset.id)">•••</button>':''}</div>
        ${quote}${m.text ? `<div class="chat-message-text">${escapeHtml(m.text)}</div>` : ""}${fileHtml}
        <button type="button" class="chat-message-reply pin-toggle" data-id="${escapeHtml(String(m.id))}" onclick="roomPins.sync(_currentChatId,this.dataset.id)">Закрепить</button>
        <button type="button" class="chat-message-reply" data-message-id="${escapeHtml(m.id)}" onclick="startChatReply(this.dataset.messageId)">Ответить</button></article>`;
  }).join("");
  if(typeof roomPins!=="undefined") roomPins.paint();
  if(playing.size) for(const button of el.querySelectorAll('.voice-play')) {
    const audio=playing.get(button.dataset.id);
    if(audio) button.replaceWith(audio);
  }
  el.scrollTop = keepScroll ? previousTop : el.scrollHeight;
  if(typeof roomPins!=="undefined") roomPins.refreshJump();
  if (String(_currentChatId) === String(chatId)) markChatRead(chatId, messages);
}
function startChatReply(id) {
  const message = (data.messages || []).find(m => String(m.id) === String(id) && String(m.chat_id) === String(_currentChatId));
  if (!message) return;
  _chatReplyTo = { id: String(id), chatId: String(_currentChatId) };
  document.getElementById('chat_reply_text').textContent = 'Ответ для ' + (message.sender_name || 'сотрудника') + ' · ' + (message.text || message.file_name || 'Вложение').slice(0, 100);
  document.getElementById('chat_reply_preview').hidden = false;
  document.getElementById('chat_input')?.focus({ preventScroll: true });
}
function cancelChatReply() {
  _chatReplyTo = null;
  const preview = document.getElementById('chat_reply_preview');
  if (preview) preview.hidden = true;
}

async function sendMessage() {
  if (!_currentChatId || _chatSendInFlight) return;
  let user = getCurrentUser();
  if (!user) return alert("Сессия завершена. Войдите по ссылке из письма.");
  const input = document.getElementById("chat_input"); const text = (input.value || "").trim();
  if (uploadingChatFile) return showToast('Дождитесь загрузки файла.', 'info');
  if (_pendingChatFile && _pendingChatFile.chatId !== String(_currentChatId)) _pendingChatFile = null;
  if (!text && !_pendingChatFile) return;
  _chatSendInFlight = true;
  const sendButton = document.getElementById('chat_send_btn');
  if (sendButton) sendButton.disabled = true;
  const msg = { id: "m_" + Date.now() + "_" + Math.floor(Math.random()*1000), chat_id: _currentChatId, sender_id: String(user.id), sender_name: user.job_title?employeeLabel(user):user.name + (user.role === "admin" ? " (админ)" : ""), text: text || null, file_url: _pendingChatFile ? _pendingChatFile.url : null, file_name: _pendingChatFile ? _pendingChatFile.name : null, file_type: _pendingChatFile ? _pendingChatFile.type : null, created_at: new Date().toISOString(), updatedAt: new Date().toISOString() };
  msg.reply_to = _chatReplyTo?.chatId === String(_currentChatId) ? _chatReplyTo.id : null;
  cancelChatReply();
  chatDrafts.delete(String(_currentChatId));
  input.value = "";
  input.style.height = "auto";
  _pendingChatFile = null; document.getElementById("chat_file_status").textContent = "";
  refreshAssistantHint();
  try {
    if(/(?:^|\s)@/.test(text)) await loadChatAssistantName();
    if (await persistChatMessage(msg)) {
      showToast('Сообщение отправлено', 'success');
      if(chatAssistant.tag.test(msg.text||'')) void askChatAssistant(msg.id);
    }
    else showToast('Сообщение сохранено на устройстве и будет отправлено после восстановления связи', 'warn');
  } catch (e) {
    showToast('Не удалось подтвердить сохранение. Проверьте чат перед повтором.', 'error');
  } finally {
    _chatSendInFlight = false;
    if (sendButton) sendButton.disabled = false;
  }
}

async function persistChatMessage(msg) {
  data.messages = data.messages || []; data.messages.push(msg);

  const chat=(data.chats||[]).find(c=>String(c.id)===String(msg.chat_id));
  for(const employeeId of mentionTargets(msg)){
    await addNotification(employeeId,'chat_mention','Вас упомянули в чате',
      (msg.sender_name||'Сотрудник')+' · '+(chat?.title||'Чат')+' · '+msg.text.slice(0,100),
      'chat:'+msg.chat_id+':'+msg.id);
  }
  await saveData(data);
  if (String(_currentChatId) === String(msg.chat_id)) renderChatMessages(msg.chat_id);
  renderChats();
  try {
    const sb = navigator.onLine ? await initCloud() : null;
    if (!sb) throw new Error('Соединение с облаком недоступно');
    const { error } = await sb.from('messages').upsert(msg, {onConflict:'id',ignoreDuplicates:true});
    if (error) throw error;
    return true;
  } catch (e) {
    console.error("Ошибка мгновенной отправки:", e);
    window.__scheduleAutosync?.();
    return false;
  }
}

async function uploadChatFile(input) {
  const file = input.files[0]; if (!file || !_currentChatId) return;
  const chatId = String(_currentChatId);
  _pendingChatFile = null;
  uploadingChatFile = null;
  input.value = '';
  const statusEl = document.getElementById("chat_file_status");
  if (file.size > 20 * 1024 * 1024) { statusEl.textContent = 'Файл превышает лимит 20 МБ'; statusEl.style.color = '#f87171'; input.value = ''; return; }
  const request = uploadingChatFile = {};
  statusEl.textContent = "Загрузка файла: " + file.name + "..."; statusEl.style.color = "#b7791f";
  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента Supabase");
    const ext = file.name.split('.').pop() || 'bin';
    const fileName = "c_" + Date.now() + "_" + Math.floor(Math.random()*1000) + "." + ext;
    const { error: uploadError } = await sb.storage.from('chat-files').upload(fileName, file, { cacheControl: '3600', upsert: false });
    if (uploadError) throw uploadError;
    const { data: urlData } = sb.storage.from('chat-files').getPublicUrl(fileName);
    if (request !== uploadingChatFile || chatId !== String(_currentChatId)) return;
    _pendingChatFile = { url: urlData.publicUrl, name: file.name, type: file.type || "application/octet-stream", chatId };
    statusEl.textContent = "✅ Файл готов к отправке: " + file.name; statusEl.style.color = "#2f855a";
  } catch (e) {
    if (request !== uploadingChatFile) return;
    statusEl.textContent = "❌ Не удалось загрузить файл. Выберите его повторно.";
    statusEl.style.color = "#c53030";
  } finally {
    if (request === uploadingChatFile) uploadingChatFile = null;
  }
}

let changingMember = false;
function openChatPeople() {
  document.getElementById('chat_people_search').value='';
  document.getElementById('chat_people_status').textContent='';
  renderChatParticipants(_currentChatId);
  document.getElementById('chat_people_dialog').showModal();
}
function renderChatParticipants(chatId) {
  const chat = data.chats.find(c=>String(c.id)===String(chatId));
  const user = getCurrentUser();
  if (!canOpenWorkspaceChat(chat,user)) return;
  const system = systemChatRank(chat)<2;
  const manage = !system && user.role==='admin';
  const members = new Set((data.chat_participants||[]).filter(p=>String(p.chat_id)===String(chatId)).map(p=>String(p.employee_id)));
  const list = document.getElementById('chat_participants_list');
  const search = document.getElementById('chat_people_search').value.trim().toLowerCase();
  const select = document.getElementById('chat_add_participant');
  select.replaceChildren(new Option('',''));
  list.replaceChildren();
  document.getElementById('chat_people_title').textContent=chat.title || 'Участники';
  document.getElementById('chat_people_open').textContent=system?'Все сотрудники':'Участники · '+members.size+(manage?' ＋':'');
  if(system) document.getElementById('chat_people_status').textContent='Этот чат доступен всем сотрудникам.';
  const employees = (data.employees||[]).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'ru'));
  for(const present of manage?[false,true]:[true]) {
    const group=employees.filter(e=>(system||members.has(String(e.id)))===present);
    if(!present) for(const e of group) select.add(new Option(e.name,String(e.id)));
    const visible=group.filter(e=>String(e.name).toLowerCase().includes(search));
    if(!visible.length) continue;
    const label=document.createElement('p');
    label.textContent=present?'В чате':'Добавить в чат';
    list.append(label);
    for(const e of visible) {
      const row=document.createElement('div');
      row.className='people-row';
      row.textContent=e.name;
      if(manage && (!present || String(chat.responsible_id)!==String(e.id))) {
        const button=document.createElement('button');
        button.type='button';
        button.disabled=changingMember;
        button.textContent=present?'Убрать':'Добавить';
        button.onclick=()=>present?removeChatParticipant(chatId,e.id):addChatParticipant(e.id);
        row.append(button);
      }
      list.append(row);
    }
  }
  if(!list.children.length) list.textContent='Сотрудники не найдены';
}

async function addChatParticipant(id) {
  const chatId=_currentChatId, user=getCurrentUser();
  const chat=data.chats.find(c=>String(c.id)===String(chatId));
  const empId=String(id??document.getElementById('chat_add_participant').value);
  const emp=data.employees.find(e=>String(e.id)===empId);
  if(changingMember || !emp || !chat || systemChatRank(chat)<2 || user?.role!=='admin') return;
  const key=chatParticipantKey(chatId,empId);
  const exists=()=>data.chat_participants.some(p=>chatParticipantKey(p.chat_id,p.employee_id)===key);
  data.chat_participants ||= [];
  if(exists()) return;
  const status=document.getElementById('chat_people_status');
  changingMember=true;
  renderChatParticipants(chatId);
  status.textContent='Добавляем…';
  try {
    if(typeof syncTail!=='undefined') await syncTail;
    const sb=await initCloud();
    if(!sb || getCurrentUser()?.id!==user.id) throw Error();
    const row={chat_id:chatId,employee_id:empId};
    if(chat.type==='custom') {
      const result=await sb.rpc('rusich_restore_chat_member',{p_chat:String(chatId),p_member:empId});
      if(result.error || !result.data) throw Error();
    } else {
      const result=chat.type==='task'
        ? await sb.rpc('rusich_invite_task_chat_member',{p_chat:String(chatId),p_employee:empId})
        : await sb.from('chat_participants').upsert(row,{onConflict:'chat_id,employee_id'});
      if(result.error || (chat.type==='task' && !result.data?.ok)) throw Error();
      const cleared=await sb.from('deleted').delete().eq('table_name','chat_participants').eq('id',key);
      if(cleared.error) throw Error();
    }
    if(getCurrentUser()?.id!==user.id) return;
    clearDeleted(data,'chat_participants',key);
    if(!exists()) data.chat_participants.push(row);
    if(empId!==String(user.id)) addNotification(emp.id,'chat_added','Вас добавили в чат','Вас добавили в чат «'+chat.title+'»','chat:'+chatId);
    await save();
    if(chatId===_currentChatId) status.textContent='В чат добавлен сотрудник — '+emp.name;
  } catch {
    const message='Сервер не подтвердил добавление. Обновите чат и повторите.';
    if(chatId===_currentChatId) status.textContent=message;
    showToast(message,'error');
  } finally {
    changingMember=false;
    if(_currentChatId) renderChatParticipants(_currentChatId);
  }
}

function removeChatParticipant(chatId, empId) {
  const chat = (data.chats || []).find(c => String(c.id) === String(chatId));
  if (getCurrentUser()?.role !== 'admin' || String(chat?.responsible_id || '') === String(empId)) return;
  if (!confirm("Убрать участника из чата?")) return;
  markDeleted(data, 'chat_participants', chatParticipantKey(chatId, empId));
  document.getElementById('chat_people_status').textContent='';
  save(true); renderChatParticipants(chatId);
}

/* ============================================================
   СИСТЕМА ДОСОК (ТИПО YOUGILE)
   ============================================================ */
