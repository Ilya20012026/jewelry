const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('item rating UI checks owner allowlist before querying private rating tables', async () => {
  const queriedTables = [];
  const elements = Object.fromEntries(['wb_item_rating_summary', 'wb_item_rating_updated', 'wb_item_rating_table']
    .map(id => [id, { innerHTML: '', textContent: '' }]));
  const context = vm.createContext({
    console,
    document: { getElementById: id => elements[id] || null },
    escapeHtml: value => String(value ?? ''),
    initCloud: async () => ({ from(table) { queriedTables.push(table); throw new Error('must not query before auth'); } }),
    getWbAnalyticsAuthorization: async () => ({ authorized: false, reason: 'not_granted' }),
  });
  vm.runInContext(fs.readFileSync(require.resolve('../src/features/marketplace.js'), 'utf8'), context);

  await context.renderWbItemRatingMetrics();

  assert.deepEqual(queriedTables, []);
  assert.match(elements.wb_item_rating_updated.textContent, /защищённого входа владельца/);
  assert.match(elements.wb_item_rating_table.innerHTML, /Рейтинг ещё не загружен/);
});
