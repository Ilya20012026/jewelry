const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeClassList() {
  const classes = new Set();
  return {
    add(name) { classes.add(name); },
    remove(name) { classes.delete(name); },
    contains(name) { return classes.has(name); },
  };
}

test('opening Messages restores the conversation window hidden by main navigation', () => {
  const chatWindow = { style: { display: 'none' } };
  const activeView = { style: { display: 'none' } };
  const emptyState = { style: { display: 'none' } };
  const chatTab = { classList: makeClassList(), style: { display: 'none' } };
  const companyTabButtons = { querySelectorAll: () => [] };
  const mainCompany = {
    querySelectorAll(selector) {
      assert.equal(selector, ':scope > .tab');
      return [chatTab];
    },
  };
  const companyChat = chatTab;
  const elements = new Map([
    ['main-company', mainCompany],
    ['company-tabs', companyTabButtons],
    ['company-chat', companyChat],
    ['chat_window', chatWindow],
    ['chat_active_view', activeView],
    ['chat_empty_state', emptyState],
  ]);
  const chatButton = { classList: makeClassList() };
  const context = {
    _currentChatId: null,
    getCurrentUser: () => ({ id: 1, role: 'admin' }),
    renderChats() {},
    document: {
      getElementById: id => elements.get(id) || null,
    },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'section-navigation.js'), 'utf8'), context);

  context.showCompanyTab('chat', chatButton);

  assert.equal(chatWindow.style.display, '');
  assert.equal(companyChat.classList.contains('active'), true);
  assert.equal(chatButton.classList.contains('active'), true);
  assert.equal(emptyState.style.display, 'flex');
  assert.equal(companyChat.classList.contains('has-active-chat'), false);
});
