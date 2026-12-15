const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('src/features/mobile-push.js', 'utf8');
function setup(permission = 'default', supported = true) {
  const elements = Object.fromEntries(['rusich_push_panel','rusich_push_status','rusich_push_submit',
    'rusich_push_pin','chat_notifications_button'].map(id => [id, {
      hidden: id === 'rusich_push_panel', dataset: {}, value: '', setAttribute() {}, focus() {}
    }]));
  const notification = { permission, requestPermission: async () => 'granted' };
  const navigator = supported ? { serviceWorker: { addEventListener() {} } } : {};
  const window = { isSecureContext: true, ...(supported ? { PushManager: {}, Notification: notification } : {}) };
  const context = vm.createContext({ window, navigator, Notification: notification,
    document: { getElementById: id => elements[id] },
    localStorage: { getItem: () => null }, getCurrentUser: () => ({ id: 'employee' }), console });
  vm.runInContext(source, context);
  return { context, elements };
}
test('bell immediately opens settings and closing clears PIN', () => {
  const { context, elements } = setup();
  context.toggleRusichPush();
  assert.equal(elements.rusich_push_panel.hidden, false);
  assert.ok(elements.rusich_push_status.textContent);
  elements.rusich_push_pin.value = '1234';
  context.closeRusichPushPanel();
  assert.equal(elements.rusich_push_panel.hidden, true);
  assert.equal(elements.rusich_push_pin.value, '');
});
test('blocked and unsupported push show an actionable explanation', () => {
  for (const { context, elements } of [setup('denied'), setup('default', false)]) {
    context.toggleRusichPush();
    assert.equal(elements.rusich_push_status.dataset.state, 'error');
    assert.equal(elements.rusich_push_submit.disabled, true);
  }
});
test('invalid PIN is shown inline before requesting permission', async () => {
  const { context, elements } = setup();
  context.toggleRusichPush();
  elements.rusich_push_pin.value = '12';
  await context.saveRusichPush();
  assert.equal(elements.rusich_push_status.dataset.state, 'error');
});
