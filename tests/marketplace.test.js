const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../src/features/marketplace.js'), 'utf8'), context);

test('analytics pagination reads every row across PostgREST page limits', async () => {
  const allRows = Array.from({ length: 2050 }, (_, id) => ({ id }));
  const query = {
    range(start, end) {
      return Promise.resolve({ data: allRows.slice(start, end + 1), error: null });
    },
  };

  const rows = await context.selectAllRows(query, 1000);

  assert.equal(rows.length, 2050);
  assert.equal(rows[0].id, 0);
  assert.equal(rows.at(-1).id, 2049);
});

test('analytics pagination propagates a failed page instead of returning partial data', async () => {
  const query = {
    range() {
      return Promise.resolve({ data: null, error: new Error('schema unavailable') });
    },
  };

  await assert.rejects(context.selectAllRows(query, 1000), /schema unavailable/);
});

test('SpreadsheetML keeps long WB identifiers as text and escapes cell markup', () => {
  const sheet = context.spreadsheetMlSheet('Финансы', '2026-12', ['ID', 'Название'], [['9007199254740993', 'Крест & <подвеска>']], [100, 200]);
  assert.match(sheet, /ss:Type="String">9007199254740993<\/Data>/);
  assert.match(sheet, /Крест &amp; &lt;подвеска&gt;/);
  assert.doesNotMatch(sheet, /ss:Type="Number">9007199254740993/);
});

test('WB export labels protected finance as unavailable instead of reporting zero', () => {
  assert.equal(context.wbReportPrivateValue(false, 0), 'Закрыто · нужен защищённый вход');
  assert.equal(context.wbReportPrivateValue(true, 0), 0);
});
