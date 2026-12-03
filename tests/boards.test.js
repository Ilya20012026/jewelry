const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeContext(data) {
  let id = 100;
  let saves = 0;
  const elements = new Map();
  const context = {
    data,
    confirm: () => true,
    prompt: () => null,
    uid: () => ++id,
    save() { saves++; },
    renderBoards() { this.renders = (this.renders || 0) + 1; },
    showToast() {},
    escapeHtml: value => String(value ?? ''),
    localDateKey: () => '2026-12-04',
    markDeleted(target, table, rowId) {
      target.deleted ||= {};
      target.deleted[table] ||= [];
      if (!target.deleted[table].includes(String(rowId))) target.deleted[table].push(String(rowId));
      target[table] = (target[table] || []).filter(row => String(row.id) !== String(rowId));
    },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { value: '', innerHTML: '', textContent: '', style: {} });
        return elements.get(id);
      },
    },
    Date,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'boards.js'), 'utf8'), context);
  context.getSaves = () => saves;
  return context;
}

test('moving a board task changes its stage but never crosses between boards', () => {
  const context = makeContext({
    columns: [{ id: 1, board_id: 10 }, { id: 2, board_id: 10 }, { id: 3, board_id: 20 }],
    board_tasks: [{ id: 7, column_id: 1 }],
  });
  context.moveBoardTaskToColumn(7, 2);
  assert.equal(context.data.board_tasks[0].column_id, 2);
  context.moveBoardTaskToColumn(7, 3);
  assert.equal(context.data.board_tasks[0].column_id, 2);
  assert.equal(context.getSaves(), 1);
});

test('deleting a column tombstones its tasks so cloud sync cannot resurrect them', () => {
  const context = makeContext({
    columns: [{ id: 1, board_id: 10 }, { id: 2, board_id: 10 }],
    board_tasks: [{ id: 7, column_id: 1 }, { id: 8, column_id: 2 }],
  });
  context.deleteColumn(1);
  assert.deepEqual(context.data.board_tasks.map(task => task.id), [8]);
  assert.deepEqual(context.data.columns.map(column => column.id), [2]);
  assert.deepEqual(context.data.deleted.board_tasks, ['7']);
  assert.deepEqual(context.data.deleted.columns, ['1']);
});

test('new boards get the standard production workflow', () => {
  const context = makeContext({ boards: [], columns: [], board_tasks: [] });
  context.document.getElementById('board_title').value = 'Производство';
  context.addBoard();
  assert.equal(context.data.boards[0].title, 'Производство');
  assert.deepEqual(context.data.columns.map(column => column.name), ['К выполнению', 'В работе', 'Готово']);
});

test('filtered empty columns render search feedback without breaking the board', () => {
  const context = makeContext({ columns: [{ id: 1, board_id: 10, name: 'В работе' }], board_tasks: [] });
  context.document.getElementById('board_search').value = 'покрытие';
  const html = context.renderColumns(10, []);
  assert.match(html, /Совпадений нет/);
  assert.doesNotMatch(html, /undefined/);
});
