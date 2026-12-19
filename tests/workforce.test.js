const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
function runFeature(context, name) {
  vm.runInContext(fs.readFileSync(path.join(root, 'src', 'features', name), 'utf8'), context, { filename: name });
}

function dateContext(data = {}) {
  const context = {
    data,
    window: { alert() {} },
    document: { getElementById() { return null; } },
    console,
    Date,
    setTimeout,
    requestAnimationFrame() {},
  };
  vm.createContext(context);
  runFeature(context, 'core.js');
  vm.runInContext(`data = ${JSON.stringify(data)}`, context);
  return context;
}

test('business date keys use the local calendar day and reject impossible dates', () => {
  const context = dateContext();
  assert.equal(context.localDateKey(new Date(2027, 0, 1, 0, 30)), '2027-01-01');
  assert.equal(context.parseLocalDateKey('2026-02-30'), null);
  assert.equal(context.parseLocalDateKey('2026-12-07').getDay(), new Date(2026, 11, 7).getDay());
});

test('weekly calendar tasks recur on the same local weekday and respect their start date', () => {
  const context = dateContext({ tasks: [
    { id: 1, title: 'Проверка', date_start: '2026-12-07', repeat: 'weekly' },
    { id: 2, title: 'Слишком рано', date_start: '2026-12-15', repeat: 'weekly' },
  ] });
  runFeature(context, 'calendar.js');
  assert.deepEqual(Array.from(context.getTasksForDay('2026-12-14'), task => task.id), [1]);
  assert.deepEqual(Array.from(context.getTasksForDay('2026-12-15'), task => task.id), [2]);
});

test('closing a shift completes only checked enabled tasks for the shift day', () => {
  const taskCompletions = [];
  const saved = [];
  const elements = new Map();
  const context = {
    data: {
      shifts: [{ id: 1, employee_id: 7, date: '2026-12-04', status: 'active' }],
      settings: [{ checklist: ['Убрать стол'] }],
    },
    Date,
    getCurrentUser: () => ({ id: '7' }),
    localDateKey: () => '2026-12-04',
    toggleTaskDone: (...args) => taskCompletions.push(args),
    save: () => saved.push(true),
    showToast() {},
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { style: {} });
        return elements.get(id);
      },
      querySelectorAll(selector) {
        assert.equal(selector, '#shift_end_tasks input[data-task-id]:checked:not(:disabled)');
        return [{ dataset: { taskId: 'task-1' } }];
      },
    },
    setInterval() {},
  };
  vm.createContext(context);
  runFeature(context, 'shifts.js');
  context.closeWorkDay();

  assert.deepEqual(taskCompletions, [['task-1', '2026-12-04']]);
  assert.equal(context.data.shifts[0].status, 'closed');
  assert.equal(context.data.shifts[0].end_time.length, 5);
  assert.equal(context.data.shifts[0].end_checklist[0].label, 'Убрать стол');
  assert.equal(context.data.shifts[0].end_checklist[0].completed, false);
  assert.equal(saved.length, 1);
});

test('shift checklist completion is snapshotted with timestamp and employee identity', () => {
  const shift = { id: 2, employee_id: '7', date: '2026-12-04', status: 'active' };
  const saves = [];
  const context = {
    data: { shifts: [shift], settings: [{ checklist: ['Убрать стол', 'Проверить инструменты'] }], employees: [] },
    Date,
    getCurrentUser: () => ({ id: 7 }),
    localDateKey: () => '2026-12-04',
    save(immediate) { saves.push(immediate); },
    setInterval() {},
  };
  vm.createContext(context);
  runFeature(context, 'shifts.js');
  context.updateShiftChecklist('0', true);
  assert.equal(shift.end_checklist[0].label, 'Убрать стол');
  assert.equal(shift.end_checklist[0].completed, true);
  assert.equal(shift.end_checklist[0].completed_by, '7');
  assert.ok(Number.isFinite(Date.parse(shift.end_checklist[0].completed_at)));
  assert.deepEqual(saves, [true]);
});

test('a shift marked as visit-only does not reopen the shift prompt on the same day', () => {
  const user = { id: 7, name: 'Илья', shift_settings: { enabled: true } };
  const modal = { style: { display: 'none' } };
  const context = {
    data: { shifts: [{ id: 's-1', employee_id: 7, date: '2026-12-05', status: 'passing' }] },
    Date,
    getCurrentUser: () => user,
    localDateKey: () => '2026-12-05',
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: id => id === 'shift_start_modal' ? modal : null },
    setInterval() {},
  };
  vm.createContext(context);
  runFeature(context, 'shifts.js');

  context.checkShiftStart();
  assert.equal(modal.style.display, 'none');
});

test('shift reminder waits for first cloud sync before deciding whether to show', () => {
  const modal = { style: { display: 'none' } };
  const context = {
    window: { __shiftPromptSyncState: 'pending' },
    data: { shifts: [{ id: 's-2', employee_id: 7, date: '2026-12-05', status: 'active' }] },
    getCurrentUser: () => ({ id: 7, name: 'Илья', shift_settings: { enabled: true } }),
    localDateKey: () => '2026-12-05',
    localStorage: { getItem: () => null },
    document: { getElementById: id => id === 'shift_start_modal' ? modal : null },
    setInterval() {},
  };
  vm.createContext(context);
  runFeature(context, 'shifts.js');

  context.checkShiftStart();
  assert.equal(modal.style.display, 'none');
  context.window.__shiftPromptSyncState = 'ready';
  context.checkShiftStart();
  assert.equal(modal.style.display, 'none');
});

test('dismissing the early shift reminder suppresses it for that user and day', () => {
  const user = { id: 7, name: 'Илья', shift_settings: { enabled: true, work_start: '09:30' } };
  const modal = { style: { display: 'none' } };
  const button = { textContent: '', onclick: null };
  const tasks = { innerHTML: '' };
  const stored = new Map();
  const context = {
    data: { shifts: [], settings: [{}] },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [2026, 11, 5, 8, 0])); } },
    getCurrentUser: () => user,
    localDateKey: () => '2026-12-05',
    localStorage: { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value) },
    getTasksForDay: () => [],
    document: {
      getElementById(id) { return id === 'shift_start_modal' ? modal : id === 'shift_greeting' || id === 'shift_status_text' ? { textContent: '' } : tasks; },
      querySelector(selector) { assert.equal(selector, '#shift_start_modal button'); return button; },
    },
    setInterval() {},
  };
  vm.createContext(context);
  runFeature(context, 'shifts.js');

  context.checkShiftStart();
  assert.equal(modal.style.display, 'flex');
  button.onclick();
  assert.equal(modal.style.display, 'none');
  context.checkShiftStart();
  assert.equal(modal.style.display, 'none');
});

test('backup import validates structure and fills missing built-in collections without dropping WB data', async () => {
  const elements = new Map();
  const alerts = [];
  let confirms = 0;
  const context = {
    data: { products: [{ id: 'existing' }] },
    syncTail: Promise.resolve(),
    async dbSet(key, snapshot) {
      assert.equal(key,'before-import');
      assert.equal(snapshot.products[0].id,'existing');
    },
    async saveData(snapshot) { assert.equal(snapshot.products[0].id,2); },
    EMPTY_DATA: { products: [], materials: [], settings: [{ id: 'main' }], shifts: [] },
    Object,
    JSON,
    FileReader: class {
      readAsText() { this.onload({ target: { result: JSON.stringify({ products: [{ id: 2 }], wb_funnel: [{ id: 3 }] }) } }); }
    },
    confirm() { confirms++; return true; },
    alert(message) { alerts.push(message); },
    save() {},
    renderMaterials() {}, renderAllMaterialSelects() {}, renderProducts() {}, renderBatchProductSelect() {},
    renderBatchResponsibleSelect() {}, renderCycles() {}, renderOpokas() {}, renderBatches() {}, renderStock() {},
    renderArchive() {},
    document: { getElementById(id) { if (!elements.has(id)) elements.set(id, { files: [{ name: 'backup.json' }] }); return elements.get(id); } },
  };
  vm.createContext(context);
  runFeature(context, 'inventory.js');
  context.renderAll = () => {};
  context.importData();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(context.data.products[0].id, 2);
  assert.deepEqual(Array.from(context.data.materials), []);
  assert.equal(context.data.wb_funnel[0].id, 3);
  assert.equal(confirms, 1);
  assert.match(alerts[0],/^Копия загружена на устройство/);
});

test('malformed backup is rejected before asking to replace current data', () => {
  const alerts = [];
  let confirms = 0;
  const context = {
    data: { products: [{ id: 'keep' }] },
    EMPTY_DATA: { products: [], materials: [], settings: [{ id: 'main' }] },
    Object,
    JSON,
    FileReader: class {
      readAsText() { this.onload({ target: { result: JSON.stringify({ products: [], broken: 'not-an-array' }) } }); }
    },
    confirm() { confirms++; return true; },
    alert(message) { alerts.push(message); },
    save() {}, renderAll() {},
    document: { getElementById() { return { files: [{}] }; } },
  };
  vm.createContext(context);
  runFeature(context, 'inventory.js');
  context.importData();
  assert.equal(context.data.products[0].id, 'keep');
  assert.equal(confirms, 0);
  assert.match(alerts[0], /должен быть списком/);
});

test('marking a supply as sent does not depend on attaching photos', async () => {
  const supply = { id: 's-1', status: 'box' };
  const saves = [];
  const toasts = [];
  const context = {
    data: { supplies: [supply] },
    Date,
    confirm() { return false; },
    save(immediate) { saves.push(immediate); },
    renderSupplies() {},
    showToast(message) { toasts.push(message); },
    document: { createElement() { throw new Error('Photo picker should not open'); } },
  };
  vm.createContext(context);
  runFeature(context, 'supplies.js');
  context.renderSupplies = () => {};
  await context.markSupplySent('s-1');
  assert.equal(supply.status, 'sent');
  assert.deepEqual(saves, [true]);
  assert.match(toasts[0], /без фото/);
});

test('notification navigation opens and highlights the referenced completed batch', () => {
  const classes = new Set();
  const target = {
    open: false,
    getAttribute: () => '12',
    matches: selector => selector === 'details',
    scrollIntoView(options) { this.scrollOptions = options; },
    classList: { add(value) { classes.add(value); }, remove(value) { classes.delete(value); } },
  };
  const context = {
    document: {
      addEventListener() {},
      querySelectorAll(selector) { assert.equal(selector, '[data-batch-id]'); return [target]; },
    },
    requestAnimationFrame(callback) { callback(); },
    setTimeout() {},
    showToast() {},
  };
  vm.createContext(context);
  runFeature(context, 'notifications.js');
  context.scrollToLinkedRecord('batch', 12);
  assert.equal(target.open, true);
  assert.equal(target.scrollOptions.behavior, 'smooth');
  assert.equal(target.scrollOptions.block, 'center');
  assert.equal(classes.has('notification-target'), true);
});

test('master-only controls have a role-scoped hide rule', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
  assert.match(css, /\.is-master\s+\.master-hidden\s*\{\s*display:\s*none\s*!important;/);
});

test('cloud upsert reports unsupported fields without mutating the payload', async () => {
  const context = { console: { warn() {}, error() {}, log() {} } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'cloud.js'), 'utf8'), context, { filename: 'cloud.js' });
  const row = { id: 'shift-1' };
  for (let index = 0; index < 8; index++) row[`optional_${index}`] = true;
  let attempts = 0;
  const sb = {
    from() {
      return {
        async upsert(rows) {
          attempts++;
          const missing = Object.keys(rows[0]).find(key => key.startsWith('optional_'));
          return missing
            ? { error: { message: `Could not find the '${missing}' column of 'board_tasks' in the schema cache` } }
            : { error: null };
        },
      };
    },
  };
  const result = await context.safeUpsert(sb, 'board_tasks', [row]);
  assert.equal(result.ok, false);
  assert.match(result.error,/optional_0/);
  assert.equal(Object.keys(row).length,9);
  assert.equal(attempts, 1);
});

test('local reset clears IndexedDB state and logs out without deleting cloud records', async () => {
  const calls = [];
  const context = {
    data: { products: [{ id: 'keep-cloud' }], employees: [{ id: 'employee' }] },
    EMPTY_DATA: { products: [], employees: [], settings: [{ id: 'main' }], shifts: [] },
    KEY: 'jewelry_v2',
    JSON,
    confirm() { calls.push('confirm'); return true; },
    clearData: async () => calls.push('clear-indexeddb'),
    localStorage: { removeItem: key => calls.push(`remove:${key}`) },
    clearAuthSession() { calls.push('logout'); },
    hideApp() { calls.push('hide'); },
    showToast(message) { calls.push(message); },
    renderAll() { calls.push('render'); },
  };
  vm.createContext(context);
  runFeature(context, 'inventory.js');
  context.renderAll = () => calls.push('render');
  await context.clearAll();
  assert.deepEqual(Array.from(context.data.products), []);
  assert.deepEqual(Array.from(context.data.employees), []);
  assert.equal(calls.filter(call => call === 'confirm').length, 2);
  assert.ok(calls.includes('clear-indexeddb'));
  assert.ok(calls.includes('logout'));
  assert.ok(calls.some(call => String(call).includes('Облачные данные не удалялись')));
  assert.equal(calls.some(call => String(call).includes('push')), false);
});
