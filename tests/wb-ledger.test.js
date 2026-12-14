const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({
  Date,
});
vm.runInContext(fs.readFileSync(require.resolve('../src/domain/wb-ledger.js'), 'utf8'), context);

test('WB sale and return become distinct archive events with stable IDs', () => {
  const products = [{ id: 'p-1', article: 'K-15', name: 'Крестик' }];
  const sale = context.mapWbFinanceRowToArchive({
    rrd_id: '9007199254740993', report_id: '55', nm_id: '123', vendor_code: 'k-15', title: 'WB title',
    document_type: 'Продажа', quantity: 1, retail_amount: 4000, for_pay: 3200, sale_date: '2026-12-03',
  }, products);
  const ret = context.mapWbFinanceRowToArchive({
    rrd_id: '9007199254740994', report_id: '55', vendor_code: 'K-15', document_type: 'Возврат',
    quantity: 1, retail_amount: '4000', for_pay: '3200', sale_date: '2026-12-04',
  }, products);

  assert.equal(sale.id, 'wb_finance_9007199254740993');
  assert.equal(sale.channel, 'Поставщик WB');
  assert.equal(sale.productId, 'p-1');
  assert.equal(sale.wbPayout, 3200);
  assert.equal(sale.costKnown, false);
  assert.equal(ret.channel, 'Возврат WB');
  assert.equal(ret.qty, 1);
  assert.equal(ret.sum, -4000);
  assert.equal(ret.wbPayout, -3200);
});

test('WB article matching normalizes look-alike alphabets and dash variants safely', () => {
  const product = { id: 'p-2', article: 'К-015', name: 'Крест' };
  assert.equal(context.findProductByWbArticle([product], 'K – 015').id, 'p-2');
  assert.equal(context.findProductByWbArticle([product, { ...product, id: 'p-3' }], 'K-015'), null);
  assert.equal(context.findProductByWbArticle([{ id: 'p-4', article: 'K-01' }], 'K-001'), null);
});

test('WB ledger merge is idempotent and ignores non-sale finance adjustments', () => {
  const appData = { products: [], archive: [{ id: 'manual-1', channel: 'Авито' }] };
  const rows = [
    { rrd_id: '10', report_id: '1', document_type: 'Продажа', quantity: 1, retail_amount: 100 },
    { rrd_id: '11', report_id: '1', document_type: 'Услуга доставки', quantity: 1, retail_amount: 10 },
  ];
  const first = context.mergeWbFinanceIntoArchive(appData, rows);
  const second = context.mergeWbFinanceIntoArchive(appData, rows);

  assert.deepEqual(JSON.parse(JSON.stringify(first)), { inserted: 1, updated: 0, total: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(second)), { inserted: 0, updated: 1, total: 1 });
  assert.equal(appData.archive.length, 2);
  assert.equal(appData.archive[0].id, 'manual-1');
});
