const test = require('node:test');
const assert = require('node:assert/strict');
const accounting = require('../src/domain/accounting.js');

test('EBITDA requires all actual categories, including explicit zeros', () => {
  const month = { net_revenue: 4000, cost_of_sales: 1600, marketplace_cost: 590, shipping_cost: 300, operating_cost: 0 };
  assert.equal(accounting.operatingEbitda(month), 1510);
  assert.equal(accounting.operatingEbitda({ ...month, operating_cost: null }), null);
});

test('WB month reconciliation exposes partial coverage and refuses overlapping totals', () => {
  const report = { date_from:'2026-12-01', date_to:'2026-12-07', retail_amount_sum:1000, bank_payment_sum:670 };
  const crossing = { ...report,date_from:'2026-12-28',date_to:'2027-01-03' };
  const audit = reports => accounting.reconcileWbReports(reports,'2026-12-01','2026-12-31');
  assert.deepEqual(audit([report,crossing]), {
    reports:1, coveredDays:7, days:31, overlap:false, crossBoundary:1, revenue:1000, payment:670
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
