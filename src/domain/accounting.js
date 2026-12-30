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

  function issueCost(row,qty) {
    const direct=materialCost(qty,row.price);
    if (direct===null || row.infinite) return direct;
    const available=finiteNumber(row.stock);
    if (available===null || available+1e-9<qty) return null;
    return roundMoney(materialCost(available,row.price)-materialCost(Math.max(0,roundQuantity(available-qty,3)),row.price));
  }
  function movement(state, table, row, kind, delta, value, ref='', note='') {
    const qty=roundQuantity(delta,3), amount=roundMoney(value);
    if (qty===null || amount===null || (table==='stock' && !Number.isSafeInteger(qty))) throw Error('Некорректное движение');
    const at=new Date().toISOString();
    row.updatedAt=at;
    const event={id:globalThis.crypto.randomUUID(),at,table,key:String(row.id),kind,delta:qty,value:amount,
      label:row.name || row.productName,unit:table==='stock'?'шт':row.unit,batchId:row.batchId || null,
      infinite:!!row.infinite,ref:String(ref || ''),note:String(note || '').slice(0,500)};
    (state._syncMoves ||= []).push(event);
    return event;
  }
  function countLine(table,row,entered) {
    const qty=finiteNumber(entered), stock=table==='stock';
    const old=finiteNumber(stock?row.remaining:row.stock);
    if (qty===null || qty<0 || old===null || old<0 || row.infinite ||
        (stock?!Number.isSafeInteger(qty):roundQuantity(qty,3)!==qty)) return null;
    const unit=finiteNumber(stock?row.costPerUnit:row.price);
    if (unit===null || unit<0) return null;
    const before=remainingInventoryValue(old,unit,stock?row.remainingValue:null);
    if (before===null) return null;
    const diff=roundQuantity(qty-old,3);
    const change=stock && diff<0 ? -allocateInventoryCost(old,before,-diff) : stock ? roundMoney(diff*unit) : roundMoney(materialCost(qty,unit)-before);
    return {old,qty,diff,change,total:roundMoney(before+change)};
  }

  function allocateCostByQuantity(amount, quantities) {
    const rounded = roundMoney(amount);
    return rounded === null ? null : allocateUnitsByQuantity(rounded, quantities, 2);
  }

  function operatingEbitda(row) {
    const required = ['net_revenue', 'cost_of_sales', 'marketplace_cost', 'shipping_cost', 'operating_cost'];
    const values = required.map(key => roundMoney(row?.[key]));
    if (values.some(value => value === null)) return null;
    const [revenue, ...costs] = values;
    return sumMoney([revenue, ...costs.map(cost => -cost)]);
  }

  function periodEbitda(rows, from, to) {
    const monthIndex = value => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return NaN;
      return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
    };
    const start = monthIndex(from), end = monthIndex(to);
    if (!Number.isInteger(start) || !Number.isInteger(end) || end < start || end - start >= 120) return null;
    const months = new Map(rows.map(row => [row.month, operatingEbitda(row)]));
    const missing = [], totals = [];
    for (let index = start; index <= end; index++) {
      const month = String(Math.floor(index / 12)).padStart(4, '0') + '-' + String(index % 12 + 1).padStart(2, '0');
      const amount = months.get(month + '-01');
      if (amount == null) missing.push(month);
      else totals.push(amount);
    }
    return { amount: missing.length ? null : sumMoney(totals), missing };
  }

  function shipmentMargin(row, costs) {
    const { sold, returned } = row;
    if (!Number.isSafeInteger(sold) || !Number.isSafeInteger(returned) ||
        returned < 0 || sold < returned || sold - returned > costs.quantity) return null;
    const amounts = [row.sales, row.refunds, row.commissions, row.services, row.restock_cost, costs.goods, costs.freight].map(roundMoney);
    if (amounts.some(value => value === null)) return null;
    const [sales, refunds, commissions, services, restock, goods, freight] = amounts;
    if ([sales, refunds, restock, goods, freight].some(value => value < 0) ||
        refunds > sales || restock > goods || (!returned && restock)) return null;
    const revenue = sumMoney([sales, -refunds]);
    const margin = sumMoney([revenue, -commissions, -services, -goods, restock, -freight]);
    const units = sold - returned;
    return { revenue, margin, units, perUnit: units ? roundMoney(margin / units) : null,
      percent: revenue > 0 ? roundMoney(margin / revenue * 100) : null };
  }

  function matchWbShipmentRows(rows, fbsOrders, fboLinks, fbsAssemblies = new Map()) {
    const giByOrder = new Map();
    for (const row of rows) {
      if (!row.wb_order_key || !row.wb_gi_id || row.wb_assembly_id || ![1, 2].includes(Number(row.wb_report_type))) continue;
      const ids = giByOrder.get(row.wb_order_key) || new Set();
      ids.add(row.wb_gi_id);
      giByOrder.set(row.wb_order_key, ids);
    }
    const matches = new Map();
    const add = (id, row) => {
      if (!id) return;
      if (!matches.has(id)) matches.set(id, []);
      matches.get(id).push(row);
    };
    for (const row of rows) {
      const byOrder = fbsOrders.get(row.wb_order_key);
      const byAssembly = fbsAssemblies.get(row.wb_assembly_id);
      if (byOrder && byAssembly && byOrder !== byAssembly) {
        const conflict = { ...row, match_conflict: true };
        add(byOrder, conflict);
        add(byAssembly, conflict);
      } else if (byOrder || byAssembly) {
        add(byOrder || byAssembly, row);
      } else if (row.wb_assembly_id || fbsOrders.has(row.wb_order_key)) {
        continue;
      } else {
        const ids = giByOrder.get(row.wb_order_key);
        if (ids?.size > 1) {
          for (const gi of ids) add(fboLinks.get(gi), { ...row, match_conflict: true });
          continue;
        }
        const gi = row.wb_gi_id || (ids?.size === 1 ? ids.values().next().value : null);
        if (gi) add(fboLinks.get(gi), row);
      }
    }
    return matches;
  }

  function summarizeWbShipment(rows, restockCost = 0) {
    const seen = new Set(), reports = new Set();
    const sales = [], refunds = [], commissions = [], services = [], rewards = [], acquiring = [], adjustments = [];
    let sold = 0, returned = 0, incomplete = 0;
    for (const row of rows) {
      if (row.rrd_id == null || seen.has(String(row.rrd_id))) continue;
      seen.add(String(row.rrd_id));
      if (row.match_conflict || row.wb_currency !== 'RUB' || ![1, 2].includes(Number(row.wb_report_type)) || !row.report_id) {
        incomplete++;
        continue;
      }
      const operation = String(row.wb_operation || '').trim().toLowerCase();
      const document = String(row.document_type || '').trim().toLowerCase();
      const amounts = [row.delivery_service, row.paid_acceptance, row.paid_storage, row.penalty, row.deduction]
        .map(value => value == null ? 0 : roundMoney(value));
      const additional = row.additional_payment == null ? 0 : roundMoney(row.additional_payment);
      if (additional === null || amounts.some(value => value === null)) {
        incomplete++;
        continue;
      }
      amounts.push(-additional);
      if (operation === 'продажа' || operation === 'возврат') {
        const quantity = Number(row.quantity);
        const gross = roundMoney(row.retail_amount);
        const payout = roundMoney(row.for_pay);
        const rewardBase = finiteNumber(row.wb_reward), rewardVat = finiteNumber(row.wb_reward_vat);
        const processing = roundMoney(row.acquiring_fee);
        if (document !== operation ||
            !Number.isSafeInteger(quantity) || quantity <= 0 || gross === null || payout === null ||
            rewardBase === null || rewardVat === null || processing === null || (operation === 'продажа' && gross < 0)) {
          incomplete++;
          continue;
        }
        const isReturn = operation === 'возврат';
        const reward = roundMoney(rewardBase + rewardVat);
        const direction = isReturn && (gross < 0 || (gross === 0 && payout < 0)) ? -1 : 1;
        const effective = isReturn ? sumMoney([direction * payout, -Math.abs(gross)]) : sumMoney([gross, -payout]);
        const signedReward = (isReturn ? -direction : 1) * reward;
        const signedAcquiring = (isReturn ? -direction : 1) * processing;
        rewards.push(signedReward);
        acquiring.push(signedAcquiring);
        adjustments.push(sumMoney([effective, -signedReward, -signedAcquiring]));
        commissions.push(effective);
        if (isReturn) {
          returned += quantity;
          refunds.push(Math.abs(gross));
        } else {
          sold += quantity;
          sales.push(gross);
        }
      } else {
        if (roundMoney(row.for_pay) || roundMoney(row.retail_amount) ||
            (!operation && (document === 'продажа' || document === 'возврат'))) {
          incomplete++;
          continue;
        }
        if (amounts.every(value => value === 0)) continue;
      }
      services.push(...amounts);
      reports.add(String(row.report_id));
    }
    return { reports: [...reports], incomplete, reward: sumMoney(rewards), acquiring: sumMoney(acquiring),
      payoutAdjustments: sumMoney(adjustments), settlement: {
      sold, returned, sales: sumMoney(sales), refunds: sumMoney(refunds),
      commissions: sumMoney(commissions), services: sumMoney(services), restock_cost: restockCost
    } };
  }

  function reconcileWbReports(reports, firstDay, lastDay) {
    const first = Date.parse(firstDay), last = Date.parse(lastDay);
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first || last - first > 31 * 86400000) return null;
    const endToEnd = [];
    let crossBoundary = 0;
    for (const report of reports) {
      const start = Date.parse(report.date_from), end = Date.parse(report.date_to);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || start > last || end < first) continue;
      if (start < first || end > last) { crossBoundary++; continue; }
      endToEnd.push({ report, start, end });
    }
    // Detect duplicate days before adding totals from differently numbered reports.
    const counts = new Map();
    for (const {start, end} of endToEnd) {
      for (let day = start; day <= end; day += 86400000) counts.set(day, (counts.get(day) || 0) + 1);
    }
    const overlap = Array.from(counts.values()).some(count => count > 1);
    const total = field => {
      const values = endToEnd.map(({report}) => finiteNumber(report[field]));
      return values.length && !overlap && values.every(value => value !== null) ? sumMoney(values) : null;
    };
    const payoutGaps = endToEnd.flatMap(({report}) => {
      const fields = ['for_pay_sum', 'delivery_service_sum', 'paid_storage_sum', 'paid_acceptance_sum',
        'penalty_sum', 'deduction_sum', 'additional_payment_sum', 'bank_payment_sum'];
      const values = fields.map(field => roundMoney(report[field]));
      if (values.some(value => value === null)) return [];
      const [goods, logistics, storage, acceptance, penalties, deductions, extras, payout] = values;
      const delta = sumMoney([payout, -goods, logistics, storage, acceptance, penalties, deductions, -extras]);
      return delta ? [{ reportId: String(report.report_id), delta }] : [];
    });
    return {
      reports: endToEnd.length, coveredDays: counts.size, days: (last - first) / 86400000 + 1,
      overlap, crossBoundary, revenue: total('retail_amount_sum'), payment: total('bank_payment_sum'), payoutGaps
    };
  }

  function allocateUnitsByQuantity(amount, quantities, decimals) {
    const scale = 10 ** decimals;
    const units = Math.round(amount * scale);
    if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(units)) return null;
    if (!Array.isArray(quantities) || quantities.some(qty => !Number.isSafeInteger(qty) || qty < 0)) return null;
    const total = quantities.reduce((sum, qty) => sum + BigInt(qty), 0n);
    if (total === 0n) return null;
    // Round cumulative shares so the split preserves the original total.
    let position = 0n;
    let previous = 0n;
    return quantities.map(qty => {
      position += BigInt(qty);
      const current = (2n * BigInt(units) * position + total) / (2n * total);
      const share = Number(current - previous) / scale;
      previous = current;
      return share;
    });
  }

  function lotLabel(data,lot) {
    const stages = (data.batches || []).find(b => String(b.id) === String(lot.batchId))?.stages;
    const casts = [...(stages?.production?.runs || [])
      .filter(run => run.stages?.[8]?.good > 0)
      .map(run => run.stages[4]), stages?.[4]];
    const metals = new Set(casts.map(stage => stage?.metalName || stage?.consumption?.[0]?.name).filter(Boolean));
    return [lot.productName, ...metals].filter(Boolean).join(' · ');
  }
  return Object.freeze({
    lotLabel, issueCost, movement, countLine,
    roundMoney,
    roundQuantity,
    materialCost,
    weightedAverageUnitCost,
    remainingInventoryValue,
    allocateInventoryCost,
    allocateCostByQuantity,
    operatingEbitda,
    periodEbitda,
    shipmentMargin,
    matchWbShipmentRows,
    summarizeWbShipment,
    reconcileWbReports,
    allocateUnitsByQuantity,
    receiveInventory,
    transactionTotals,
    transactionTotalsFromCost,
    sumMoney,
    knownSalesResult,
    isLowRelativeToBaseline,
    isAtOrBelowMinimumStock,
  });
});
