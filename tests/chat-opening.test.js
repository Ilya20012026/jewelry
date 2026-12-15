const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('opening a chat restores its conversation pane after main navigation hides it', () => {
  const chatWindow = { style: { display: 'none' } };
  const activeView = { style: { display: 'none' } };
  const emptyState = { style: { display: 'flex' } };
  const companyChat = { classList: { add() {}, contains() { return false; } } };
  const title = { textContent: '' };
  const elements = new Map([
    ['chat_window', chatWindow],
    ['chat_active_view', activeView],
    ['chat_empty_state', emptyState],
    ['company-chat', companyChat],
    ['chat_title', title],
  ]);
  const context = {
    _currentChatId: null,
    _pendingChatFile: null,
    data: { chats: [{ id: 'chat-1', title: 'Рабочий чат' }] },
    getCurrentUser: () => ({ id: 'user-1', role: 'admin' }),
    canOpenWorkspaceChat: () => true,
    document: {
      querySelector: () => null,
      getElementById: id => elements.get(id) || null,
    },
    showMain: () => { chatWindow.style.display = 'none'; },
    showCompanyTab() {},
    renderChatParticipants() {},
    renderChatMessages() {},
    markChatRead() {},
    renderChats() {},
    cancelChatReply() {},
    setTimeout() {},
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'chats.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('function openChat('), source.indexOf('\nfunction closeChatWindow(')), context);

  context.openChat('chat-1');

  assert.equal(chatWindow.style.display, '');
  assert.equal(activeView.style.display, 'flex');
  assert.equal(emptyState.style.display, 'none');
  assert.equal(title.textContent, 'Рабочий чат');
});
