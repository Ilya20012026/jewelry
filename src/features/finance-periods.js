const financeFields = ['net_revenue', 'cost_of_sales', 'marketplace_cost', 'shipping_cost', 'operating_cost'];
let financeLoadVersion = 0;
let financePeriodRow;
let financeShipment;
let financeRangeVersion = 0;
const financeShipmentFields = ['sold', 'returned', 'sales', 'refunds', 'commissions', 'services', 'restock_cost'];

function financeAccess() {
  const user = getCurrentUser();
  return user && (user.role === 'admin' || user.accessRole === 'owner') && tabAllowed('finance') ? user : null;
}

function financeShipmentCosts(row) {
  const quantity = (row.items || []).reduce((total, item) => total + Number(item.qty), 0);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return null;
  if (!row.wbOrderId) return { quantity, goods: row.goods_cost, freight: row.transport_cost };
  const entries = (data.archive || []).filter(item => item.channel === 'WB FBS' &&
    String(item.wbOrderId) === String(row.wbOrderId));
  const goods = entries.reduce((sum, item) => sum + Number(item.cost), 0);
  return { quantity, goods: entries.reduce((sum, item) => sum + Number(item.qty), 0) === quantity &&
    entries.every(item => RusichAccounting.roundMoney(item.cost) !== null) ? goods : null, freight: row.transport_cost ?? 0 };
}

function closeFinanceShipment() {
  financeShipment = undefined;
  document.getElementById('finance_supply_form').hidden = true;
  document.getElementById('finance_fbo_link_form').hidden = true;
}

async function loadWbFinanceMatches(sb, shipments, links, returnLinks, active) {
  const fbs = new Map(), assemblies = new Map(), fbo = new Map(links.map(link => [link.wb_gi_id, link.supply_id]));
  for (const row of data.supplies || []) {
    if (!row.wbOrderId) continue;
    assemblies.set(String(row.wbOrderId), String(row.id));
    if (row.wbOrderKey) fbs.set(row.wbOrderKey, fbs.has(row.wbOrderKey) ? null : String(row.id));
  }
  const wanted = new Set(shipments.map(row => String(row.id)));
  const keys = [...fbs].filter(([, id]) => wanted.has(id)).map(([key]) => key);
  const rows = new Map();
  const fields = 'rrd_id:rrd_id::text,report_id:report_id::text,wb_order_key,wb_assembly_id,wb_gi_id,wb_report_type,wb_currency,wb_operation,wb_reward,wb_reward_vat,document_type,quantity,retail_amount,for_pay,acquiring_fee,delivery_service,paid_acceptance,paid_storage,penalty,deduction,additional_payment';
  async function collect(column, ids) {
    for (let offset = 0; offset < ids.length && active(); offset += 40) {
      const page = await selectAllRows(sb.from('wb_finance_details').select(fields)
        .in(column, ids.slice(offset, offset + 40)).order('rrd_id'));
      for (const item of page) rows.set(item.rrd_id, item);
    }
  }
  await collect('wb_gi_id', [...fbo.keys()]);
  await collect('wb_assembly_id', [...assemblies].filter(([, id]) => wanted.has(id)).map(([key]) => key));
  const related = Array.from(rows.values(), row => row.wb_order_key).filter(Boolean);
  await collect('wb_order_key', [...new Set([...keys, ...related])]);
  await collect('rrd_id', returnLinks.map(link => link.rrd_id));
  const assigned = new Map(returnLinks.map(link => [link.rrd_id, link.supply_id]));
  const unverified = [...rows.values()].filter(row => row.wb_operation === 'Возврат' &&
    !row.wb_gi_id && !row.wb_assembly_id && !assigned.has(row.rrd_id));
  for (let offset = 0; offset < unverified.length && active(); offset += 40) {
    const linked = await sb.from('rusich_wb_return_links').select('rrd_id:rrd_id::text,supply_id')
      .in('rrd_id', unverified.slice(offset, offset + 40).map(row => row.rrd_id));
    if (linked.error) throw linked.error;
    for (const row of linked.data) assigned.set(row.rrd_id,row.supply_id);
  }
  const matches = RusichAccounting.matchWbShipmentRows(
    [...rows.values()].filter(row => !assigned.has(row.rrd_id)), fbs, fbo, assemblies);
  for (const [operation, id] of assigned) {
    if (!wanted.has(id)) continue;
    const row = rows.get(operation);
    if (!row) continue;
    if (!matches.has(id)) matches.set(id, []);
    matches.get(id).push(row);
  }
  return matches;
}

async function renderFinanceShipments(month, active) {
  const target = document.getElementById('finance_shipments');
  const shipments = (data.supplies || []).filter(row => (row.fulfillment === 'fbo' || row.wbOrderId) &&
    row.shippedAt && localDateKey(new Date(row.shippedAt)).slice(0, 7) === month);
  target.onclick = null;
  if (!shipments.length) {
    target.textContent = 'Отгрузок WB за этот месяц нет.';
    return;
  }
  target.textContent = 'Загружаем сверки поставок…';
  const financials = new Map(), links = [], returnLinks = [];
  let matches;
  try {
    const sb = await initCloud();
    for (let offset = 0; offset < shipments.length; offset += 100) {
      if (!active()) return;
      const ids = shipments.slice(offset, offset + 100).map(row => String(row.id));
      const response = await sb.from('rusich_supply_finance').select('*').in('supply_id', ids);
      if (response.error) throw response.error;
      for (const row of response.data) financials.set(row.supply_id, row);
      const linked = await sb.from('rusich_wb_fbo_links').select('supply_id,wb_gi_id').in('supply_id', ids);
      if (linked.error) throw linked.error;
      links.push(...linked.data);
      const returns = await selectAllRows(sb.from('rusich_wb_return_links').select('rrd_id:rrd_id::text,supply_id')
        .in('supply_id', ids).order('rrd_id'));
      returnLinks.push(...returns);
    }
    matches = await loadWbFinanceMatches(sb, shipments, links, returnLinks, active);
  } catch {
    if (active()) target.textContent = 'Не удалось загрузить сверки поставок.';
    return;
  }
  if (!active()) return;
  target.innerHTML = shipments.map(row => {
    const costs = financeShipmentCosts(row);
    const stored = financials.get(String(row.id));
    const linked = links.find(link => link.supply_id === String(row.id));
    const operations = matches.get(String(row.id)) || [];
    const imported = RusichAccounting.summarizeWbShipment(operations, Number(stored?.restock_cost ?? 0));
    const auto = imported.reports.length > 0 || imported.incomplete > 0;
    const actual = auto ? imported.settlement : stored;
    const known = costs && [costs.goods, costs.freight].every(value => RusichAccounting.roundMoney(value) !== null);
    const margin = known && actual && !imported.incomplete && RusichAccounting.shipmentMargin(actual, costs);
    const missingSales = auto && (actual.returned > actual.sold || actual.refunds > actual.sales);
    const unavailable = !known ? 'Уточните себестоимость и доставку в учёте.'
      : missingSales ? 'В отчётах есть возвраты, для которых не хватает исходных продаж. Маржа появится после сверки.'
      : actual ? 'Сверка требует уточнения.' : 'Ожидаем данные отчёта WB.';
    const id = escapeHtml(String(row.id));
    return `<div class="card"><strong>${escapeHtml(row.title)}</strong> · ${row.wbOrderId ? 'ФБС' : 'ФБО'} · ${costs?.quantity ?? '—'} шт.
      <p>Изделия ${costs?.goods == null ? '—' : supplyMoney(costs.goods)} · доставка ТК ${costs?.freight == null ? '—' : supplyMoney(costs.freight)}</p>
      <p>${margin ? `Маржа ${supplyMoney(margin.margin)}${margin.percent == null ? '' : ' · ' + margin.percent.toLocaleString('ru-RU') + '%'} · ${margin.perUnit == null ? 'Нет чистых продаж' : supplyMoney(margin.perUnit) + ' / шт.'}`
        : unavailable}</p>
      ${auto ? `<p class="hint">Авто · отчёты WB ${escapeHtml(imported.reports.join(', ') || 'ожидаются')}. ${imported.incomplete ? 'Есть операции, требующие сверки. ' : ''}Комиссия WB ${supplyMoney(imported.reward)} · эквайринг ${supplyMoney(imported.acquiring)} · прочая разница до выплаты ${supplyMoney(imported.payoutAdjustments)} · возвраты ${supplyMoney(actual.refunds)} · услуги ${supplyMoney(actual.services)}.</p>`
        : stored ? `<p class="hint">Ручная сверка · ${escapeHtml(stored.source)}</p>`
        : `<p class="hint">${row.wbOrderId ? 'Ожидаем строки отчёта WB по заказу.' : linked ? 'Ожидаем строки отчёта по номеру поставки.' : 'Укажите номер из столбца «Номер поставки» в детализации WB.'}</p>`}
      ${row.wbOrderId ? '' : `<button type="button" class="action" data-link="${id}">${linked ? 'Номер WB ' + escapeHtml(linked.wb_gi_id) : 'Привязать номер WB'}</button>`}
      <button type="button" class="action" data-return="${id}">Привязать возврат</button>
      ${returnLinks.filter(link => link.supply_id === String(row.id)).map(link =>
        `<button type="button" class="action" data-return="${id}" data-unlink="${escapeHtml(link.rrd_id)}">Отвязать возврат № ${escapeHtml(link.rrd_id)}</button>`).join('')}
      ${!auto || stored?.restock_cost ? `<button type="button" class="action" data-edit="${id}" ${known ? '' : 'disabled'}>${stored ? 'Изменить сверку' : 'Ручная сверка'}</button>` : ''}
      <button type="button" class="action" data-id="${id}">Открыть поставку</button>
    </div>`;
  }).join('');
  target.onclick = event => {
    const button = event.target.closest('button');
    if (button?.dataset.return && active()) {
      const supply = shipments.find(row => String(row.id) === button.dataset.return);
      if (supply) void changeFinanceReturnLink(button, supply, month, active);
      return;
    }
    const linkId = button?.dataset.link;
    if (linkId && active()) {
      closeFinanceShipment();
      const form = document.getElementById('finance_fbo_link_form');
      const previous = links.find(link => link.supply_id === linkId);
      financeShipment = { linkId, previous, month, active };
      form.elements.wb_gi_id.value = previous?.wb_gi_id ?? '';
      form.querySelector('[role=status]').textContent = '';
      form.querySelector('[type=submit]').disabled = false;
      form.hidden = false;
      form.elements.wb_gi_id.focus();
      return;
    }
    const edit = button?.dataset.edit;
    if (edit && active()) {
      closeFinanceShipment();
      const supply = shipments.find(row => String(row.id) === edit);
      const previous = financials.get(edit);
      const form = document.getElementById('finance_supply_form');
      financeShipment = { supply, previous, month, active };
      form.reset();
      form.querySelector('[type=submit]').disabled = false;
      form.elements.source.value = previous?.source ?? '';
      for (const field of financeShipmentFields) form.elements.namedItem(field).value = previous?.[field] ?? '';
      document.getElementById('finance_supply_title').textContent = supply.title;
      document.getElementById('finance_supply_status').textContent = '';
      form.hidden = false;
      form.scrollIntoView({ block: 'nearest' });
      form.elements.source.focus({ preventScroll: true });
      return;
    }
    const id = button?.dataset.id;
    if (!id || !tabAllowed('supplies')) return;
    showMain('production');
    showTab('supplies');
    const supply = data.supplies.find(row => String(row.id) === id);
    if (supply?.status === 'done') openArchivedSupply(id);
    else Array.from(document.querySelectorAll('[data-supply-id]')).find(el => el.dataset.supplyId === id)?.scrollIntoView();
  };
}

async function changeFinanceReturnLink(button, supply, month, active) {
  const removing = Boolean(button.dataset.unlink);
  const operation = button.dataset.unlink || prompt('ID операции возврата из детализации отчёта WB')?.trim();
  if (!operation) return;
  if (!/^[1-9]\d{0,18}$/.test(operation)) {
    showToast('Укажите точный ID операции из отчёта WB.', 'err');
    return;
  }
  if (!confirm((removing ? 'Убрать связь возврата' : 'Привязать сверенный возврат') +
      ' № ' + operation + ' к отгрузке «' + supply.title + '»?')) return;
  button.disabled = true;
  try {
    const sb = await initCloud();
    if (!active()) return;
    const { error } = await sb.rpc('rusich_wb_link_return', {
      p_rrd: operation, p_supply: String(supply.id), p_remove: removing
    });
    if (!active()) return;
    if (error) {
      showToast('Возврат уже привязан, отсутствует в отчёте или содержит номер отгрузки WB.', 'err');
      return;
    }
    await renderFinanceShipments(month, active);
  } catch {
    if (active()) showToast('Не удалось сохранить связь возврата.', 'err');
  } finally { button.disabled = false; }
}

async function saveFinanceFboLink(event) {
  event.preventDefault();
  const selection = financeShipment;
  if (!selection?.linkId || !selection.active()) return;
  const { previous, active, month, linkId } = selection;
  const form = event.currentTarget;
  const status = form.querySelector('[role=status]');
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  const wb_gi_id = form.elements.wb_gi_id.value.trim();
  if (!/^[1-9][0-9]{0,18}$/.test(wb_gi_id)) {
    status.textContent = 'Укажите числовой номер поставки WB.';
    return;
  }
  button.disabled = true;
  try {
    const sb = await initCloud();
    if (!active() || financeShipment !== selection) return;
    const table = sb.from('rusich_wb_fbo_links');
    const write = previous ? table.update({ wb_gi_id }).eq('supply_id', linkId).eq('wb_gi_id', previous.wb_gi_id)
      : table.insert({ supply_id: linkId, wb_gi_id });
    const { data: saved, error } = await write.select('supply_id').maybeSingle();
    if (!active() || financeShipment !== selection) return;
    if (error?.code === '23505' || (!error && !saved)) {
      status.textContent = 'Номер уже используется или привязка изменена. Проверьте номер и заново откройте месяц.';
      return;
    }
    if (error) throw error;
    closeFinanceShipment();
    await renderFinanceShipments(month, active);
  } catch {
    if (active() && financeShipment === selection) status.textContent = 'Не удалось сохранить номер WB.';
  } finally {
    if (active() && financeShipment === selection) button.disabled = false;
  }
}

async function saveFinanceShipment(event) {
  event.preventDefault();
  const selection = financeShipment;
  if (!selection?.active()) return;
  const { supply, previous, month, active } = selection;
  const form = event.currentTarget;
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  const status = document.getElementById('finance_supply_status');
  const row = { supply_id: String(supply.id), source: form.elements.source.value.trim() };
  for (const field of financeShipmentFields) {
    const value = form.elements.namedItem(field).value;
    row[field] = value.trim() ? Number(value) : NaN;
    if (RusichAccounting.roundMoney(row[field]) !== row[field] ||
        Math.abs(row[field]) >= (field === 'sold' || field === 'returned' ? 2147483648 : 1e12)) {
      status.textContent = 'Укажите целое количество и суммы с точностью до копейки.';
      return;
    }
  }
  const costs = financeShipmentCosts(supply);
  if (!row.source || !costs || !RusichAccounting.shipmentMargin(row, costs)) {
    status.textContent = 'Проверьте суммы, количество продаж и возвратов.';
    return;
  }
  button.disabled = true;
  try {
    const sb = await initCloud();
    if (!active() || financeShipment !== selection) return;
    if (previous) row.updated_at = new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString();
    const table = sb.from('rusich_supply_finance');
    const query = previous ? table.update(row).eq('supply_id', row.supply_id).eq('updated_at', previous.updated_at) : table.insert(row);
    const response = await query.select('supply_id').maybeSingle();
    if (!active() || financeShipment !== selection) return;
    if (response.error && response.error.code !== '23505') throw response.error;
    if (!response.data) {
      status.textContent = 'Сверка изменилась на другом устройстве. Переоткройте месяц.';
      return;
    }
    closeFinanceShipment();
    await renderFinanceShipments(month, active);
  } catch {
    if (active() && financeShipment === selection) status.textContent = 'Не удалось сохранить сверку.';
  } finally {
    if (active() && financeShipment === selection) button.disabled = false;
  }
}

async function refreshFinanceRange() {
  const user = financeAccess();
  if (!user) return;
  const version = ++financeRangeVersion;
  const active = () => version === financeRangeVersion && financeAccess()?.id === user.id;
  const from = document.getElementById('finance_from').value;
  const to = document.getElementById('finance_to').value;
  const result = document.getElementById('finance_range_result');
  if (!RusichAccounting.periodEbitda([], from, to)) {
    result.textContent = 'Укажите период до 120 месяцев в порядке от начала к концу.';
    return;
  }
  result.textContent = 'Загружаем EBITDA…';
  try {
    const sb = await initCloud();
    const response = await sb.from('rusich_finance_periods').select('month,' + financeFields.join(','))
      .gte('month', from + '-01').lte('month', to + '-01');
    if (response.error) throw response.error;
    if (!active()) return;
    const total = RusichAccounting.periodEbitda(response.data, from, to);
    result.textContent = total.amount == null ? 'Заполните отчёты за месяцы ' + total.missing.join(', ') : 'EBITDA за период · ' + supplyMoney(total.amount);
  } catch {
    if (active()) result.textContent = 'Не удалось загрузить EBITDA за период.';
  }
}

function renderFinanceEbitda(row) {
  const result = document.getElementById('finance_ebitda');
  if (!row) {
    result.textContent = 'EBITDA появится после заполнения выручки и расходов.';
    return;
  }
  const ebitda = RusichAccounting.operatingEbitda(row);
  result.innerHTML = ebitda === null ? '' : `<div class="box"><div class="label">EBITDA за месяц</div>
    <div class="value">${supplyMoney(ebitda)}</div></div>`;
}

async function loadFinanceWbAudit(month, active) {
  const status = document.getElementById('finance_wb_status');
  const summary = document.getElementById('finance_wb_summary');
  if (!status || !summary) return;
  summary.replaceChildren();
  status.textContent = 'Проверяем отчёты реализации…';
  const firstDay = month + '-01';
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  try {
    const sb = await initCloud();
    const reports = await selectAllRows(sb.from('wb_finance_reports')
      .select('report_id:report_id::text,date_from,date_to,retail_amount_sum,bank_payment_sum,for_pay_sum,delivery_service_sum,paid_storage_sum,paid_acceptance_sum,penalty_sum,deduction_sum,additional_payment_sum')
      .eq('report_type', 1).lte('date_from', lastDay).gte('date_to', firstDay).order('report_id'));
    if (!active()) return;
    const audit = RusichAccounting.reconcileWbReports(reports, firstDay, lastDay);
    if (audit.overlap) {
      status.textContent = 'Периоды отчётов пересекаются. Сверьте номера отчётов WB перед суммированием.';
      return;
    }
    status.textContent = 'Основные отчёты WB внутри месяца · ' + audit.reports + ' отч. · охват ' +
      audit.coveredDays + ' из ' + audit.days + ' дн.' +
      (audit.crossBoundary ? ' Отчёты на границе месяца: ' + audit.crossBoundary + '. Для них требуется сверка по операциям.' : '');
    if (audit.coveredDays < audit.days) status.textContent += ' Итоги ниже относятся к покрытым отчётами дням.';
    if (audit.payoutGaps.length) {
      const numbers = audit.payoutGaps.slice(0, 3).map(row => row.reportId).join(', ');
      status.textContent += ' Расшифровка выплаты расходится со сводкой в ' + audit.payoutGaps.length +
        ' отч. (№ ' + numbers + (audit.payoutGaps.length > 3 ? ' и др.' : '.') + '). Показана выплата из отчёта WB.';
    }
    renderPrivateKpis(summary, [
      ['Оборот по отчётам', audit.revenue == null ? '—' : supplyMoney(audit.revenue)],
      ['К перечислению по отчётам', audit.payment == null ? '—' : supplyMoney(audit.payment)]
    ]);
  } catch {
    if (active()) status.textContent = 'Отчёты WB недоступны. Проверьте доступ и синхронизацию Wildberries.';
  }
}

async function openFinancePeriod() {
  const user = financeAccess();
  if (!user) return;
  const selector = document.getElementById('finance_period');
  const form = document.getElementById('finance_period_form');
  const status = document.getElementById('finance_status');
  const button = form.querySelector('button');
  selector.value ||= localDateKey().slice(0, 7);
  const version = ++financeLoadVersion;
  const month = selector.value;
  closeFinanceShipment();
  const active = () => version === financeLoadVersion && financeAccess()?.id === user.id;
  financePeriodRow = undefined;
  form.reset();
  button.disabled = true;
  if (!/^\d{4}-\d{2}$/.test(month)) {
    status.textContent = 'Выберите месяц.';
    return;
  }
  document.getElementById('finance_from').value ||= month;
  document.getElementById('finance_to').value ||= month;
  void refreshFinanceRange();
  void renderFinanceShipments(month, active);
  void loadFinanceWbAudit(month, active);
  renderFinanceEbitda(null);
  status.textContent = 'Загружаем отчёт…';
  try {
    const sb = await initCloud();
    const response = await sb.from('rusich_finance_periods').select('*').eq('month', month + '-01').maybeSingle();
    if (response.error) throw response.error;
    if (!active()) return;
    financePeriodRow = response.data || null;
    for (const field of financeFields) form.elements.namedItem(field).value = financePeriodRow?.[field] ?? '';
    status.textContent = financePeriodRow ? 'Сохранённый отчёт' : 'За этот месяц отчёта пока нет.';
    renderFinanceEbitda(financePeriodRow);
    button.disabled = false;
  } catch {
    if (active()) status.textContent = 'Не удалось прочитать отчёт. Проверьте подключение и доступ.';
  }
}

async function saveFinancePeriod(event) {
  event.preventDefault();
  const user = financeAccess();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (!user || button.disabled || financePeriodRow === undefined) return;
  const status = document.getElementById('finance_status');
  const version = financeLoadVersion;
  const previous = financePeriodRow;
  const month = document.getElementById('finance_period').value + '-01';
  const row = { month };
  for (const field of financeFields) {
    const value = form.elements.namedItem(field).value;
    const rounded = RusichAccounting.roundMoney(value);
    if (rounded === null || rounded !== Number(value) || Math.abs(rounded) >= 1e12) {
      status.textContent = 'Укажите каждую сумму с точностью до копейки.';
      return;
    }
    row[field] = rounded;
  }
  button.disabled = true;
  try {
    const sb = await initCloud();
    let query;
    if (previous) {
      row.updated_at = new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString();
      query = sb.from('rusich_finance_periods').update(row).eq('month', month).eq('updated_at', previous.updated_at);
    } else query = sb.from('rusich_finance_periods').insert(row);
    const result = await query.select('*').maybeSingle();
    if (version !== financeLoadVersion || financeAccess()?.id !== user.id) return;
    if (result.error || !result.data) {
      status.textContent = !result.error || result.error.code === '23505'
        ? 'Отчёт изменился на другом устройстве. Откройте месяц заново перед сохранением.'
        : 'Не удалось сохранить отчёт. Повторите попытку.';
      return;
    }
    financePeriodRow = result.data;
    renderFinanceEbitda(result.data);
    void refreshFinanceRange();
    status.textContent = 'Отчёт сохранён.';
  } catch {
    if (version === financeLoadVersion) status.textContent = 'Не удалось сохранить отчёт. Проверьте подключение.';
  } finally {
    if (version === financeLoadVersion && financeAccess()?.id === user.id) button.disabled = false;
  }
}
