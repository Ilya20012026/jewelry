const test = require('node:test');
const assert = require('node:assert/strict');
const accounting = require('../src/domain/accounting.js');

test('WB audit preserves long report IDs and flags a payout that the visible columns do not explain', () => {
  const amounts = { retail_amount_sum: 0, for_pay_sum: 0, delivery_service_sum: 0, paid_storage_sum: 0.19,
    paid_acceptance_sum: 0, penalty_sum: 0, deduction_sum: 0 };
  const rows = [
    { ...amounts, report_id: '9007199254740992', date_from: '2026-08-24', date_to: '2026-08-24',
      additional_payment_sum: 10, bank_payment_sum: -10.19 },
    { ...amounts, report_id: '9007199254740993', date_from: '2026-08-25', date_to: '2026-08-25',
      additional_payment_sum: 25, bank_payment_sum: -25.19 },
  ];
  assert.equal(Number(rows[0].report_id), Number(rows[1].report_id));
  const result = accounting.reconcileWbReports(rows, '2026-08-01', '2026-08-31');
  assert.equal(result.payment, -35.38);
  assert.deepEqual(result.payoutGaps.map(row => row.reportId), rows.map(row => row.report_id));
});

test('WB matches FBS orders and FBO deliveries, includes later returns and skips duplicates', () => {
  const base = { report_id: '101', wb_report_type: 1, wb_currency: 'RUB', document_type: 'Продажа',
    wb_operation: 'Продажа', quantity: 1, retail_amount: '120', for_pay: '100',
    wb_reward: 12, wb_reward_vat: 2, acquiring_fee: 5 };
  const fbo = { ...base, rrd_id: '9007199254740993', wb_order_key: 'fbo-order', wb_gi_id: '501' };
  const results = accounting.matchWbShipmentRows([
    fbo, fbo,
    { ...base, rrd_id: '2', wb_order_key: 'fbo-order', report_id: '102', document_type: 'Возврат', wb_operation: 'Возврат' },
    { ...base, rrd_id: '3', wb_order_key: 'fbo-order', document_type: '', wb_operation: 'Логистика',
      quantity: 0, retail_amount: 0, for_pay: 0, delivery_service: '17.50' },
    { ...base, rrd_id: '4', wb_order_key: 'fbs-order' },
    { ...base, rrd_id: '5', wb_order_key: 'other', wb_gi_id: '502' },
    { ...base, rrd_id: '6', wb_assembly_id: '6644', wb_report_type: 2 },
    { ...base, rrd_id: '8', wb_order_key: 'fbs-order', wb_operation: 'Компенсация',
      quantity: 0, retail_amount: 0, for_pay: 0 },
  ], new Map([['fbs-order', 'fbs']]), new Map([['501', 'fbo']]), new Map([['6644', 'fbs']]));
  assert.equal(results.size, 2);
  const fboResult = accounting.summarizeWbShipment(results.get('fbo'));
  assert.deepEqual(fboResult, { reports: ['101', '102'], incomplete: 0, reward: 0, acquiring: 0, payoutAdjustments: 0, settlement: {
    sold: 1, returned: 1, sales: 120, refunds: 120, commissions: 0, services: 17.5, restock_cost: 0 } });
  const fbs = accounting.summarizeWbShipment(results.get('fbs'));
  assert.equal(fbs.settlement.commissions, 40);
  assert.equal(fbs.reward, 28);
  assert.equal(fbs.incomplete, 0);
  assert.equal(accounting.summarizeWbShipment([{ ...fbo, for_pay: null }]).incomplete, 1);
  const conflict = accounting.matchWbShipmentRows([fbo, { ...fbo, rrd_id: '7', wb_gi_id: '502' }],
    new Map(), new Map([['501', 'fbo']])).get('fbo');
  assert.equal(accounting.summarizeWbShipment(conflict).incomplete, 2);
});

test('EBITDA requires all actual categories, including explicit zeros', () => {
  const month = { net_revenue: 4000, cost_of_sales: 1600, marketplace_cost: 590, shipping_cost: 300, operating_cost: 0 };
  assert.equal(accounting.operatingEbitda(month), 1510);
  assert.equal(accounting.operatingEbitda({ ...month, operating_cost: null }), null);
});

test('finance closes a mixed FBO shipment and nets a returned FBS unit without hiding losses', () => {
  const fbo = { sold: 6, returned: 1, sales: 600, refunds: 100, commissions: 50, services: 20, restock_cost: 0 };
  const costs = { quantity: 5, goods: 97, freight: 30.01 };
  assert.deepEqual(accounting.shipmentMargin(fbo, costs),
    { revenue: 500, margin: 302.99, units: 5, perUnit: 60.6, percent: 60.6 });
  assert.equal(accounting.shipmentMargin(fbo, { ...costs, freight: null }), null);
  assert.equal(accounting.shipmentMargin({ ...fbo, returned: 0 }, costs), null);
  const fbs = { sold: 1, returned: 1, sales: 100, refunds: 100, commissions: 0, services: 23, restock_cost: 35 };
  assert.deepEqual(accounting.shipmentMargin(fbs, { quantity: 1, goods: 35, freight: 0 }),
    { revenue: 0, margin: -23, units: 0, perUnit: null, percent: null });
  const month = { net_revenue: 500, cost_of_sales: 97, marketplace_cost: 93, shipping_cost: 30.01, operating_cost: 10 };
  const december = { ...month, month: '2026-12-01' };
  assert.deepEqual(accounting.periodEbitda([december], '2026-12', '2027-01'),
    { amount: null, missing: ['2027-01'] });
  assert.deepEqual(accounting.periodEbitda([december, { ...month, month: '2027-01-01' }], '2026-12', '2027-01'),
    { amount: 539.98, missing: [] });
  assert.equal(accounting.periodEbitda([], '2027-13', '2027-12'), null);
});

test('WB month reconciliation exposes partial coverage and refuses overlapping totals', () => {
  const report = { date_from:'2026-12-01', date_to:'2026-12-07', retail_amount_sum:1000, bank_payment_sum:670 };
  const crossing = { ...report,date_from:'2026-12-28',date_to:'2027-01-03' };
  const audit = reports => accounting.reconcileWbReports(reports,'2026-12-01','2026-12-31');
  assert.deepEqual(audit([report,crossing]), {
    reports:1, coveredDays:7, days:31, overlap:false, crossBoundary:1, revenue:1000, payment:670, payoutGaps:[]
  });
  assert.equal(audit([report,{...report,date_to:'2026-12-14'}]).revenue,null);
});

test('allocates delivery by quantity and preserves the total to the kopeck', () => {
  const allocate = accounting.allocateCostByQuantity;
  assert.deepEqual(allocate(3000, [10, 10]), [1500, 1500]);
  assert.deepEqual(allocate(0.01, [1, 0, 1, 1]), [0, 0, 0.01, 0]);
  assert.deepEqual(allocate(0, [2, 1]), [0, 0]);
  assert.equal(allocate(null, [1]), null);
  assert.equal(allocate(10, [0]), null);
  assert.equal(allocate(10, [-1, 2]), null);
});

test('rounds positive and negative currency halves away from zero', () => {
  assert.equal(accounting.roundMoney(1.005), 1.01);
  assert.equal(accounting.roundMoney(-1.005), -1.01);
});

test('material cost is rounded to kopecks and rejects invalid inputs', () => {
  assert.equal(accounting.materialCost(2.5, 12.345), 30.86);
  assert.equal(accounting.materialCost(-1, 10), null);
  assert.equal(accounting.materialCost(1, -10), null);
  assert.equal(accounting.materialCost(1, Number.NaN), null);
  assert.equal(accounting.materialCost(1, null), null);
  assert.equal(accounting.materialCost('', 10), null);
  assert.equal(accounting.materialCost(1, false), null);
});

test('weighted average uses the incoming batch total before per-unit rounding', () => {
  assert.equal(accounting.weightedAverageUnitCost(0, 0, 3, 1), 0.333333);
  assert.equal(accounting.weightedAverageUnitCost(2, 10, 3, 1), 4.2);
  assert.equal(accounting.weightedAverageUnitCost(0, 0, 0, 0), 0);
  assert.equal(accounting.weightedAverageUnitCost(1, 2, 1, -1), null);
});

test('inventory issue allocates cents across partial withdrawals and clears final value exactly', () => {
  const first = accounting.allocateInventoryCost(3, 1, 1);
  const second = accounting.allocateInventoryCost(2, 1 - first, 1);
  const final = accounting.allocateInventoryCost(1, 1 - first - second, 1);
  assert.deepEqual([first, second, final], [0.33, 0.34, 0.33]);
  assert.equal(first + second + final, 1);
  assert.equal(accounting.allocateInventoryCost(3, 1, 3), 1);
});

test('inventory receipt tracks exact batch value and weighted unit cost', () => {
  assert.deepEqual(accounting.receiveInventory(0, 0, null, 3, 1), {
    remaining: 3,
    remainingValue: 1,
    costPerUnit: 0.333333,
  });
  assert.deepEqual(accounting.receiveInventory(2, 10, null, 3, 1), {
    remaining: 5,
    remainingValue: 21,
    costPerUnit: 4.2,
  });
});

test('transaction totals round revenue and cost before deriving gross profit', () => {
  assert.deepEqual(accounting.transactionTotals(3, 10.005, 2.335), {
    revenue: 30.02,
    cost: 7.01,
    profit: 23.01,
    marginPercent: (23.01 / 30.02) * 100,
  });
  assert.equal(accounting.transactionTotals(1, 0, 3).marginPercent, null);
  assert.equal(accounting.transactionTotals(0, 10, 3), null);
});

test('sums already-rounded transaction amounts without binary floating drift', () => {
  assert.equal(accounting.sumMoney([0.1, 0.2, 0.3]), 0.6);
  assert.equal(accounting.sumMoney([0.1, -0.2]), -0.1);
  assert.equal(accounting.sumMoney([1, Number.NaN]), null);
});

test('known sales result includes signed returns and excludes missing costs', () => {
  const result = accounting.knownSalesResult(
    [{ sum: 100, cost: 40 }, { sum: 80, cost: null }],
    [{ sum: -25, cost: -10 }, { sum: 20, costKnown: false, cost: 5 }]
  );
  assert.deepEqual(result, { count: 2, result: 45 });
});

test('finished-product lot warning uses 30 percent of its last receipt', () => {
  assert.equal(accounting.isLowRelativeToBaseline(3, 10), true);
  assert.equal(accounting.isLowRelativeToBaseline(3.01, 10), false);
  assert.equal(accounting.isLowRelativeToBaseline(0, 10), true);
  assert.equal(accounting.isLowRelativeToBaseline(0, null), false);
  assert.equal(accounting.isLowRelativeToBaseline(-1, 10), false);
});

test('material warning compares stock with that material minimum amount', () => {
  assert.equal(accounting.isAtOrBelowMinimumStock(2, 2), true);
  assert.equal(accounting.isAtOrBelowMinimumStock(1.999, 2), true);
  assert.equal(accounting.isAtOrBelowMinimumStock(2.001, 2), false);
  assert.equal(accounting.isAtOrBelowMinimumStock(0, 0), false);
  assert.equal(accounting.isAtOrBelowMinimumStock(-1, 2), false);
  assert.equal(accounting.isAtOrBelowMinimumStock('bad', 2), false);
});
