const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function makeContext({ deleteError = null, tombstoneOk = true, online = true } = {}) {
  const calls = [];
  const toasts = [];
  let scheduled = 0;
  const context = {
    data: { employees: [{ id: 'k', name: 'Каштан' }, { id: 'admin', name: 'Руководитель' }], deleted: { employees: [] } },
    AUTOSYNC_TABLES: ['employees'],
    syncRowKey(table, row) { return String(row.id); },
    navigator: { onLine: online },
    window: { addEventListener() {}, __scheduleAutosync() { scheduled++; } },
    document: { getElementById() { return null; } },
    console,
    Date,
    Set,
    Array,
    String,
    confirm: () => true,
    saveData: async () => {},
    renderEmployees() {},
    showToast(message, type) { toasts.push({ message, type }); },
    initCloud: async () => ({
      from(table) {
        calls.push(['from', table]);
        return {
          delete() {
            calls.push(['delete', table]);
            return { eq(column, value) {
              calls.push(['eq', table, column, value]);
              return { select(columns) {
                calls.push(['select-after-delete', table, columns]);
                return Promise.resolve({ data: deleteError ? null : [{ id: value }], error: deleteError });
              } };
            } };
          },
          select(columns) {
            calls.push(['select', table, columns]);
            return { eq() { return { maybeSingle: async () => ({ data: null, error: null }) }; } };
          },
        };
      },
    }),
    async pushDeleted(deleted) {
      calls.push(['pushDeleted', Array.from(deleted.employees || [])]);
      return tombstoneOk ? { ok: true } : { ok: false, error: 'network' };
    },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'autosync.js'), 'utf8'), context, { filename: 'autosync.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'src', 'features', 'employees.js'), 'utf8'), context, { filename: 'employees.js' });
  context.showToast = (message, type) => toasts.push({ message, type });
  return { context, calls, toasts, get scheduled() { return scheduled; } };
}

test('employee deletion writes cloud tombstone, checks hard delete and never removes tombstone', async () => {
  const harness = makeContext();
  await harness.context.delEmployee('k');
  assert.deepEqual(Array.from(harness.context.data.employees, row => row.id), ['admin']);
  assert.deepEqual(Array.from(harness.context.data.deleted.employees), ['k']);
  assert.ok(harness.calls.some(call => call[0] === 'pushDeleted' && call[1].includes('k')));
  assert.ok(harness.calls.some(call => call[0] === 'delete' && call[1] === 'employees'));
  assert.ok(harness.calls.some(call => call[0] === 'select' && call[1] === 'employees'));
  assert.ok(!harness.calls.some(call => call[0] === 'delete' && call[1] === 'deleted'));
  assert.equal(harness.toasts.at(-1).type, 'success');
});

test('employee cloud-delete failure preserves tombstone and schedules retry instead of reporting success', async () => {
  const harness = makeContext({ deleteError: { message: 'foreign key constraint' } });
  await harness.context.delEmployee('k');
  assert.deepEqual(Array.from(harness.context.data.deleted.employees), ['k']);
  assert.equal(harness.scheduled, 1);
  assert.equal(harness.toasts.at(-1).type, 'warn');
  assert.equal(harness.toasts.some(toast => toast.type === 'success'), false);
});

test('cloud tombstones are not undone by the empty-employee safety fallback', () => {
  const harness = makeContext();
  const merged = { employees: [], deleted: { employees: ['k'] } };
  const local = { employees: [{ id: 'k' }, { id: 'admin' }] };
  harness.context.preserveEmployeesIfCloudEmpty(merged, local);
  assert.deepEqual(Array.from(merged.employees, row => row.id), ['admin']);
});

test('autosync imports remote deletion markers before pushing stale local employees', async () => {
  const harness = makeContext();
  const { context, calls } = harness;
  const sequence = [];
  context.setCloudIndicator = () => {};
  context.showToast = () => {};
  context.cleanupOldTombstones = async () => {};
  context.pullDeleted = async () => {
    sequence.push('pull-deleted');
    return { ok: true, data: { employees: ['k'] } };
  };
  context.pushDeleted = async deleted => {
    sequence.push('push-deleted');
    assert.ok(Array.from(deleted.employees).includes('k'));
    return { ok: true };
  };
  context.deleteTombstonedEmployees = async ids => {
    sequence.push('purge-employees');
    assert.ok(Array.from(ids).includes('k'));
    return { ok: true };
  };
  context.pushAll = async local => {
    sequence.push('push-all');
    assert.deepEqual(Array.from(local.employees, row => row.id), ['admin']);
    return { ok: true };
  };
  context.pullAll = async () => ({ ok: true, data: { employees: [] } });
  context.saveData = async () => {};
  await context.runAutosync(() => context.data, next => { context.data = next; });
  assert.deepEqual(sequence, ['pull-deleted', 'push-deleted', 'purge-employees', 'push-all', 'pull-deleted']);
  assert.deepEqual(Array.from(calls.filter(call => call[0] === 'from'), call => call[1]), []);
  assert.deepEqual(Array.from(context.data.employees, row => row.id), ['admin']);
  assert.deepEqual(Array.from(context.data.deleted.employees), ['k']);
});
