function renderPrivateKpis(element, items) {
  if (!element) return;
  element.innerHTML = items.map(item => '<div class="box"><div class="label">' + escapeHtml(item[0]) + '</div><div class="value">' + escapeHtml(item[1]) + '</div>' + (item[2] ? '<div class="hint">' + escapeHtml(item[2]) + '</div>' : '') + '</div>').join('');
}

async function renderPrivateWbFinance(sb, fromDate, toDate) {
  const status = document.getElementById('wb_finance_access_status');
  const summary = document.getElementById('wb_finance_summary');
  const detailTable = document.getElementById('wb_finance_details_table');
  const adsStatus = document.getElementById('wb_ads_access_status');
  const adsSummary = document.getElementById('wb_ads_summary');
  const penaltyTable = document.getElementById('finance-penalties-table');
  const adsTable = document.getElementById('finance-ads-table');
  const money = value => (Number(value) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₽';

  try {
    const [reports, details] = await Promise.all([
      selectAllRows(sb.from('wb_finance_reports').select('report_id,report_type,date_from,date_to,retail_amount_sum,for_pay_sum,delivery_service_sum,paid_storage_sum,paid_acceptance_sum,penalty_sum,deduction_sum,additional_payment_sum,bank_payment_sum').gte('date_from', fromDate).lte('date_to', toDate).eq('report_type', 1)),
      selectAllRows(sb.from('wb_finance_details').select('rrd_id,report_id,nm_id,vendor_code,title,document_type,quantity,retail_amount,for_pay,acquiring_fee,delivery_service,penalty,additional_payment,paid_storage,deduction,paid_acceptance,sale_date').gte('sale_date', fromDate).lte('sale_date', toDate).order('sale_date', { ascending: false })),
    ]);
    const sum = field => reports.reduce((total, row) => total + (Number(row[field]) || 0), 0);
    if (reports.length) {
      if (status) status.textContent = 'Сводки WB: ' + reports.length + ' общих отчётов типа 1. Отчёт по покупкам не суммируется повторно.';
      renderPrivateKpis(summary, [
        ['Фактически к перечислению', money(sum('bank_payment_sum')), 'bankPaymentSum из общих финансовых сводок WB'],
        ['Оборот продаж и возвратов', money(sum('retail_amount_sum')), 'Официальная сумма по финансовым отчётам'],
        ['Логистика WB', money(sum('delivery_service_sum'))],
        ['Штрафы, хранение и удержания', money(sum('penalty_sum') + sum('deduction_sum') + sum('paid_storage_sum') + sum('paid_acceptance_sum'))],
        ['Дополнительные начисления', money(sum('additional_payment_sum'))],
      ]);
      if (detailTable) detailTable.innerHTML = details.length ? details.slice(0, 500).map(row => '<tr><td>' + escapeHtml(row.sale_date || '—') + '</td><td>' + escapeHtml(row.vendor_code || row.nm_id || '—') + '</td><td>' + escapeHtml(row.document_type || '—') + '</td><td>' + (Number(row.quantity) || 0) + '</td><td>' + money(row.retail_amount) + '</td><td>' + money(row.for_pay) + '</td><td>' + money(row.acquiring_fee) + '</td><td>' + money(row.delivery_service) + '</td><td>' + money(row.penalty) + '</td><td>' + money(row.paid_storage) + '</td><td>' + money((Number(row.deduction) || 0) + (Number(row.paid_acceptance) || 0) + (Number(row.additional_payment) || 0)) + '</td></tr>').join('') : '<tr><td colspan="11" class="hint">Нет детализации за выбранный период.</td></tr>';
      const holdRows = [];
      details.forEach(row => {
        [['Штраф', row.penalty], ['Прочее удержание', row.deduction], ['Хранение', row.paid_storage], ['Приёмка', row.paid_acceptance], ['Эквайринг', row.acquiring_fee], ['Логистика', row.delivery_service]].forEach(pair => {
          if (Number(pair[1])) holdRows.push('<tr><td>' + escapeHtml(pair[0]) + '</td><td>' + money(pair[1]) + '</td><td>' + escapeHtml(row.vendor_code || row.title || 'Строка отчёта WB') + '</td><td>' + escapeHtml(row.sale_date || '—') + '</td></tr>');
        });
      });
      if (penaltyTable) penaltyTable.innerHTML = holdRows.length ? holdRows.slice(0, 1000).join('') : '<tr><td colspan="4" class="hint">Удержаний и расходов WB за период не найдено.</td></tr>';
    } else {
      if (status) status.textContent = 'Для выбранного периода пока нет загруженных финансовых отчётов WB.';
      renderPrivateKpis(summary, [['Финансовые данные', 'Нет данных', 'Синхронизация отчётов WB ещё не завершена.']]);
      if (detailTable) detailTable.innerHTML = '<tr><td colspan="11" class="hint">Нет финансовых строк за выбранный период.</td></tr>';
      if (penaltyTable) penaltyTable.innerHTML = '<tr><td colspan="4" class="hint">Нет финансовых строк за выбранный период.</td></tr>';
    }
  } catch (error) {
    if (status) status.textContent = 'Финансовые данные защищены отдельной политикой доступа и не публикуются клиентским ключом.';
    renderPrivateKpis(summary, [['Ожидает защищённого входа', 'Финансы WB', 'Открытый ключ не получает доступ к выплатам и удержаниям.']]);
    if (detailTable) detailTable.innerHTML = '<tr><td colspan="11" class="hint">Детализация скрыта до подключения серверной авторизации.</td></tr>';
    if (penaltyTable) penaltyTable.innerHTML = '<tr><td colspan="4" class="hint">Детализация удержаний закрыта до подключения серверной авторизации.</td></tr>';
    console.info('WB finance data is private:', error && error.message);
  }

  try {
    const ads = await selectAllRows(sb.from('wb_advertising_metrics').select('advert_id,nm_id,date,placement,conversion_type,views,clicks,spend,orders,attributed_sales').gte('date', fromDate).lte('date', toDate).order('date', { ascending: false }));
    const direct = ads.filter(row => row.conversion_type === 'direct');
    const total = field => direct.reduce((value, row) => value + (Number(row[field]) || 0), 0);
    const spend = total('spend');
    const sales = total('attributed_sales');
    const drr = sales > 0 ? (spend / sales * 100).toFixed(2) + ' %' : '—';
    if (ads.length) {
      if (adsStatus) adsStatus.textContent = 'KPI используют только прямую атрибуцию; ассоциированные переходы видны отдельно в сохранённых исходных данных.';
      renderPrivateKpis(adsSummary, [
        ['Расход на рекламу', money(spend)], ['Прямой оборот из рекламы', money(sales)],
        ['ДРР по прямой атрибуции', drr, 'Расход / рекламный оборот · не прибыльность'],
        ['Прямые заказы', total('orders').toLocaleString('ru-RU')],
        ['Показы / клики', total('views').toLocaleString('ru-RU') + ' / ' + total('clicks').toLocaleString('ru-RU')],
      ]);
      if (adsTable) adsTable.innerHTML = ads.slice(0, 1000).map(row => {
        const rowSpend = Number(row.spend) || 0;
        const rowSales = Number(row.attributed_sales) || 0;
        const rowDrr = rowSales > 0 ? (rowSpend / rowSales * 100).toFixed(2) + ' %' : '—';
        return '<tr><td>' + escapeHtml(String(row.advert_id) + ' · ' + (row.placement || '—') + ' · ' + (row.conversion_type || '—')) + '</td><td>' + escapeHtml(row.date || '—') + '</td><td>' + money(rowSpend) + '</td><td>' + (Number(row.orders) || 0) + '</td><td>' + money(rowSales) + '</td><td>' + rowDrr + '</td></tr>';
      }).join('');
    } else {
      if (adsStatus) adsStatus.textContent = 'Рекламная статистика WB пока не загружена.';
      renderPrivateKpis(adsSummary, [['Реклама WB', 'Нет данных', 'После синхронизации появятся расходы, показы, заказы и ДРР.']]);
      if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Нет рекламных данных за период.</td></tr>';
    }
  } catch (error) {
    if (adsStatus) adsStatus.textContent = 'Рекламные расходы закрыты от анонимного доступа до настройки серверной авторизации.';
    renderPrivateKpis(adsSummary, [['Ожидает защищённого входа', 'Реклама WB', 'Расходы не отдаются публичному ключу.']]);
    if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Рекламная статистика закрыта до подключения серверной авторизации.</td></tr>';
    console.info('WB advertising data is private:', error && error.message);
  }
}
