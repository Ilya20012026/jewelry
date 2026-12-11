const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function makeContext() {
  const context = {
    console,
    Date,
    JSON,
    Map,
    Set,
    String,
    window: { addEventListener() {} },
    setTimeout,
    clearTimeout,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'cloud.js'), 'utf8'), context, { filename: 'cloud.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'autosync.js'), 'utf8'), context, { filename: 'autosync.js' });
  return context;
}

test('chat participants upsert uses the composite database key', async () => {
  const context = makeContext();
  let options;
  let uploadedRows;
  const result = await context.safeUpsert({
    from(table) {
      assert.equal(table, 'chat_participants');
      return { async upsert(rows, receivedOptions) { uploadedRows = rows; options = receivedOptions; return { error: null }; } };
    },
  }, 'chat_participants', [{ id: 'legacy-id', chat_id: 'chat-1', employee_id: 'emp-1' }]);

  assert.equal(result.ok, true);
  assert.equal(options.onConflict, 'chat_id,employee_id');
  assert.equal(JSON.stringify(uploadedRows), JSON.stringify([{ chat_id: 'chat-1', employee_id: 'emp-1' }]));
});

test('chat participants pull orders by both columns in their composite key', async () => {
  const context = makeContext();
  const queries = [];
  context.initCloud = async () => ({
    from(table) {
      const orders = [];
      const query = {
        select() { return this; },
        order(column) { orders.push(column); return this; },
        async range() { queries.push({ table, orders: [...orders] }); return { data: [], error: null }; },
      };
      return query;
    },
  });

  const result = await context.pullAll();
  assert.equal(result.ok, true);
  assert.deepEqual(queries.find(query => query.table === 'chat_participants').orders, ['chat_id', 'employee_id']);
  assert.deepEqual(queries.find(query => query.table === 'employees').orders, ['id']);
});

test('chat participant merging preserves distinct composite-key rows', () => {
  const context = makeContext();
  const merged = context.mergeData(
    { chat_participants: [{ chat_id: 'chat-1', employee_id: 'emp-1' }] },
    { chat_participants: [
      { chat_id: 'chat-1', employee_id: 'emp-1' },
      { chat_id: 'chat-1', employee_id: 'emp-2' },
    ] },
  );

  assert.deepEqual(Array.from(merged.chat_participants, row => row.employee_id), ['emp-1', 'emp-2']);
});

test('participant tombstones remove the correct composite-key row', () => {
  const context = makeContext();
  const removedKey = context.chatParticipantKey('chat-1', 'emp-1');
  const data = {
    chat_participants: [
      { chat_id: 'chat-1', employee_id: 'emp-1' },
      { chat_id: 'chat-1', employee_id: 'emp-2' },
    ],
    deleted: { chat_participants: [] },
  };

  context.markDeleted(data, 'chat_participants', removedKey);
  assert.deepEqual(Array.from(data.chat_participants, row => row.employee_id), ['emp-2']);
  assert.deepEqual(Array.from(data.deleted.chat_participants), [removedKey]);

  const remote = { chat_participants: [{ chat_id: 'chat-1', employee_id: 'emp-1' }] };
  const filtered = context.applyTombstones(remote, { chat_participants: [removedKey] });
  assert.deepEqual(Array.from(filtered.chat_participants), []);
});
