const financeFields = ['net_revenue', 'cost_of_sales', 'marketplace_cost', 'shipping_cost', 'operating_cost'];
let financeLoadVersion = 0;
let financePeriodRow;

function financeAccess() {
  const user = getCurrentUser();
  return user && (user.role === 'admin' || user.accessRole === 'owner') && tabAllowed('finance') ? user : null;
}

function renderFinanceShipments(month) {
  const target = document.getElementById('finance_shipments');
  const shipments = (data.supplies || []).filter(row => row.fulfillment === 'fbo' &&
    row.shippedAt && localDateKey(new Date(row.shippedAt)).slice(0, 7) === month);
  if (!shipments.length) {
    target.textContent = 'Отгрузок ФБО за этот месяц нет.';
    return;
  }
  target.innerHTML = shipments.map(row => {
    const quantity = (row.items || []).reduce((total, item) => total + Number(item.qty), 0);
    const freight = row.transport_cost == null ? '—' : supplyMoney(row.transport_cost);
    return `<div class="card"><strong>${escapeHtml(row.title)}</strong> · ${quantity} шт.
      <p>Изделия ${supplyMoney(row.goods_cost)} · доставка ${freight}</p>
      <button class="action" data-id="${escapeHtml(String(row.id))}">Открыть поставку</button>
    </div>`;
  }).join('');
  target.onclick = event => {
    const id = event.target.closest('button')?.dataset.id;
    if (!id || !tabAllowed('supplies')) return;
    showMain('production');
    showTab('supplies');
    const supply = data.supplies.find(row => String(row.id) === id);
    if (supply?.status === 'done') openArchivedSupply(id);
    else Array.from(document.querySelectorAll('[data-supply-id]')).find(el => el.dataset.supplyId === id)?.scrollIntoView();
  };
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
      .select('report_id,date_from,date_to,retail_amount_sum,bank_payment_sum')
      .eq('report_type', 1).lte('date_from', lastDay).gte('date_to', firstDay).order('report_id'));
    if (!active()) return;
    const audit = RusichAccounting.reconcileWbReports(reports, firstDay, lastDay);
    if (audit.overlap) {
      status.textContent = 'Периоды отчётов пересекаются. Сверьте номера отчётов WB перед суммированием.';
      return;
    }
    status.textContent = 'Полностью внутри месяца: ' + audit.reports + ' отч. · охват ' +
      audit.coveredDays + ' из ' + audit.days + ' дн.' +
      (audit.crossBoundary ? ' Отчёты на границе месяца: ' + audit.crossBoundary + '. Для них требуется сверка по операциям.' : '');
    if (audit.coveredDays < audit.days) status.textContent += ' Итоги ниже относятся к покрытым отчётами дням.';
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
  const active = () => version === financeLoadVersion && financeAccess()?.id === user.id;
  financePeriodRow = undefined;
  form.reset();
  button.disabled = true;
  if (!/^\d{4}-\d{2}$/.test(month)) {
    status.textContent = 'Выберите месяц.';
    return;
  }
  renderFinanceShipments(month);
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
    status.textContent = 'Отчёт сохранён.';
  } catch {
    if (version === financeLoadVersion) status.textContent = 'Не удалось сохранить отчёт. Проверьте подключение.';
  } finally {
    if (version === financeLoadVersion && financeAccess()?.id === user.id) button.disabled = false;
  }
}
