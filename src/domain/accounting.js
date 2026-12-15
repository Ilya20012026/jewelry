(function exposeAccounting(root, factory) {
  const accounting = factory();
  root.RusichAccounting = accounting;
  if (typeof module !== 'undefined' && module.exports) module.exports = accounting;
})(globalThis, function createAccounting() {
  function finiteNumber(value) {
    if (value == null || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function roundMoney(value) {
    const number = finiteNumber(value);
    if (number === null) return null;
    const sign = number < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(number) + Number.EPSILON) * 100) / 100;
  }

  function roundQuantity(value, decimals = 3) {
    const number = finiteNumber(value);
    if (number === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 8) return null;
    const scale = 10 ** decimals;
    const sign = number < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(number) + Number.EPSILON) * scale) / scale;
  }

  function materialCost(quantity, unitPrice) {
    const qty = finiteNumber(quantity);
    const price = finiteNumber(unitPrice);
    if (qty === null || price === null || qty < 0 || price < 0) return null;
    return roundMoney(qty * price);
  }

  function weightedAverageUnitCost(currentQty, currentUnitCost, incomingQty, incomingTotalCost) {
    const oldQty = finiteNumber(currentQty);
    const oldUnitCost = finiteNumber(currentUnitCost);
    const addQty = finiteNumber(incomingQty);
    const addTotalCost = finiteNumber(incomingTotalCost);
    if ([oldQty, oldUnitCost, addQty, addTotalCost].some(value => value === null) ||
        oldQty < 0 || oldUnitCost < 0 || addQty < 0 || addTotalCost < 0) return null;
    const totalQty = oldQty + addQty;
    if (totalQty === 0) return 0;
    return Number(((oldQty * oldUnitCost + addTotalCost) / totalQty).toFixed(6));
  }

  function remainingInventoryValue(quantity, unitCost, recordedValue) {
    const qty = finiteNumber(quantity);
    const unit = finiteNumber(unitCost);
    const recorded = recordedValue == null ? null : finiteNumber(recordedValue);
    if (qty === null || unit === null || qty < 0 || unit < 0 || (recordedValue != null && (recorded === null || recorded < 0))) return null;
    return recorded === null ? materialCost(qty, unit) : roundMoney(recorded);
  }

  function allocateInventoryCost(remainingQty, remainingValue, quantity) {
    const availableQty = finiteNumber(remainingQty);
    const value = finiteNumber(remainingValue);
    const qty = finiteNumber(quantity);
    if (availableQty === null || value === null || qty === null || availableQty <= 0 || value < 0 || qty <= 0 || qty > availableQty + 1e-9) return null;
    if (qty >= availableQty - 1e-9) return roundMoney(value);
    return Math.min(roundMoney(value), roundMoney(value * qty / availableQty));
  }

  function receiveInventory(currentQty, currentUnitCost, currentValue, incomingQty, incomingValue) {
    const oldQty = finiteNumber(currentQty);
    const addQty = finiteNumber(incomingQty);
    const addValue = finiteNumber(incomingValue);
    const oldValue = remainingInventoryValue(currentQty, currentUnitCost, currentValue);
    if (oldQty === null || addQty === null || addValue === null || oldQty < 0 || addQty <= 0 || addValue < 0 || oldValue === null) return null;
    const totalQty = roundQuantity(oldQty + addQty, 3);
    const totalValue = roundMoney(oldValue + addValue);
    return {
      remaining: totalQty,
      remainingValue: totalValue,
      costPerUnit: totalQty > 0 ? Number((totalValue / totalQty).toFixed(6)) : 0,
    };
  }

  function transactionTotalsFromCost(quantity, unitPrice, costAmount) {
    const qty = finiteNumber(quantity);
    const price = finiteNumber(unitPrice);
    const directCost = finiteNumber(costAmount);
    if (qty === null || price === null || directCost === null || qty <= 0 || price < 0 || directCost < 0) return null;
    const revenue = roundMoney(qty * price);
    const cost = roundMoney(directCost);
    const profit = roundMoney(revenue - cost);
    return {
      revenue,
      cost,
      profit,
      marginPercent: revenue > 0 ? (profit / revenue) * 100 : null,
    };
  }

  function transactionTotals(quantity, unitPrice, unitCost) {
    const qty = finiteNumber(quantity);
    const costPerUnit = finiteNumber(unitCost);
    if (qty === null || costPerUnit === null || qty <= 0 || costPerUnit < 0) return null;
    const cost = materialCost(qty, costPerUnit);
    return cost === null ? null : transactionTotalsFromCost(qty, unitPrice, cost);
  }

  function sumMoney(values) {
    let cents = 0;
    for (const value of values) {
      const rounded = roundMoney(value);
      if (rounded === null) return null;
      cents += Math.round(Math.abs(rounded) * 100) * (rounded < 0 ? -1 : 1);
    }
    return cents / 100;
  }

  function knownSalesResult(sales, returns) {
    let count = 0;
    const amounts = [];
    for (const [rows, sign] of [[sales, 1], [returns, -1]]) {
      for (const row of rows || []) {
        if (row.costKnown === false || finiteNumber(row.cost) === null || finiteNumber(row.sum) === null) continue;
        const revenue = sign * Math.abs(Number(row.sum));
        const cost = sign * Math.abs(Number(row.cost));
        amounts.push(roundMoney(revenue - cost));
        count++;
      }
    }
    return { count, result: sumMoney(amounts) };
  }

  function isLowRelativeToBaseline(remaining, baseline, threshold = 0.3) {
    const current = finiteNumber(remaining);
    const added = finiteNumber(baseline);
    const limit = finiteNumber(threshold);
    if (current === null || added === null || limit === null || current < 0 || added <= 0 || limit < 0 || limit > 1) return false;
    return current <= added * limit;
  }

  function isAtOrBelowMinimumStock(remaining, minimum) {
    const current = finiteNumber(remaining);
    const limit = finiteNumber(minimum);
    if (current === null || limit === null || current < 0 || limit <= 0) return false;
    return current <= limit;
  }

  return Object.freeze({
    roundMoney,
    roundQuantity,
    materialCost,
    weightedAverageUnitCost,
    remainingInventoryValue,
    allocateInventoryCost,
    receiveInventory,
    transactionTotals,
    transactionTotalsFromCost,
    sumMoney,
    knownSalesResult,
    isLowRelativeToBaseline,
    isAtOrBelowMinimumStock,
  });
});
