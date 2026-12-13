function renderPrivateKpis(element, items) {
  if (!element) return;
  element.innerHTML = items.map(item => '<div class="box"><div class="label">' + escapeHtml(item[0]) + '</div><div class="value">' + escapeHtml(item[1]) + '</div>' + (item[2] ? '<div class="hint">' + escapeHtml(item[2]) + '</div>' : '') + '</div>').join('');
}

async function getWbAnalyticsAuthorization(sb) {
  if (!sb?.auth?.getSession) return { authorized: false, reason: 'auth_unavailable' };
  const { data: sessionData, error: sessionError } = await sb.auth.getSession();
  if (sessionError) throw sessionError;
  const session = sessionData?.session;
  if (!session?.user?.id) return { authorized: false, reason: 'sign_in' };
  const { data: grant, error } = await sb.from('wb_analytics_access')
    .select('user_id').eq('user_id', session.user.id).maybeSingle();
  if (error) throw error;
  return grant ? { authorized: true, session } : { authorized: false, reason: 'not_granted', session };
}

function renderWbAnalyticsAuthPanel(auth, message = '') {
  const panel = document.getElementById('wb_analytics_auth_panel');
  if (!panel) return;
  if (auth?.authorized) {
    panel.innerHTML = `<div class="wb-private-auth-state"><span>Приватная аналитика WB подключена: ${escapeHtml(auth.session.user.email || 'учётная запись')}</span><button class="action" type="button" onclick="signOutWbAnalytics()">Выйти из аналитики</button></div>`;
    return;
  }
  const status = message || (auth?.reason === 'not_granted'
    ? 'У этой Supabase-учётной записи пока нет доступа к приватной аналитике.'
    : auth?.reason === 'auth_unavailable'
      ? 'Клиент Supabase Auth не подключён.'
      : 'Войдите в отдельную Supabase-учётную запись владельца. PIN сотрудников остаётся без изменений.');
  panel.innerHTML = `<form class="wb-private-auth-form" onsubmit="signInWbAnalytics(event)">
    <div><b>Защищённая аналитика WB</b><div class="hint">Финансы, реклама и обращения покупателей. Отдельный вход; PIN сотрудников не меняется.</div></div>
    <label>Email <input id="wb_analytics_email" type="email" autocomplete="username" required></label>
    <label>Пароль <input id="wb_analytics_password" type="password" autocomplete="current-password" required></label>
    <button class="action" id="wb_analytics_sign_in" type="submit">Войти</button>
    <p class="hint" id="wb_analytics_auth_status" aria-live="polite">${escapeHtml(status)}</p>
  </form>`;
}

async function signInWbAnalytics(event) {
  event?.preventDefault?.();
  const email = document.getElementById('wb_analytics_email')?.value?.trim();
  const passwordInput = document.getElementById('wb_analytics_password');
  const password = passwordInput?.value || '';
  const status = document.getElementById('wb_analytics_auth_status');
  const button = document.getElementById('wb_analytics_sign_in');
  if (!email || !password) return;
  if (status) status.textContent = 'Проверяем защищённый вход…';
  if (button) button.disabled = true;
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Supabase недоступен');
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (passwordInput) passwordInput.value = '';
    await renderFinanceDashboard();
  } catch (error) {
    if (passwordInput) passwordInput.value = '';
    if (status) status.textContent = error.message || 'Не удалось войти. Проверьте учётную запись и доступ.';
    if (button) button.disabled = false;
  }
}

async function signOutWbAnalytics() {
  try {
    const sb = await initCloud();
    if (sb?.auth) {
      const { error } = await sb.auth.signOut();
      if (error) throw error;
    }
  } catch (error) {
    showToast('Не удалось завершить защищённую сессию: ' + (error.message || 'ошибка'), 'error');
  }
  if (typeof renderFinanceDashboard === 'function') await renderFinanceDashboard();
}

async function renderPrivateWbCustomerInbox(sb, fromDate, toDate) {
  const recordsTable = document.getElementById('wb_customer_records_table');
  const chatsTable = document.getElementById('wb_buyer_chat_messages_table');
  const placeholders = message => {
    if (recordsTable) recordsTable.innerHTML = `<tr><td colspan="6" class="hint">${escapeHtml(message)}</td></tr>`;
    if (chatsTable) chatsTable.innerHTML = `<tr><td colspan="4" class="hint">${escapeHtml(message)}</td></tr>`;
  };
  if (!recordsTable && !chatsTable) return;
  try {
    const [records, messages] = await Promise.all([
      selectAllRows(sb.from('wb_customer_service_records').select('record_type,created_at,nm_id,vendor_code,product_name,rating,is_answered,body,pros,cons').gte('created_at', `${fromDate}T00:00:00+03:00`).lte('created_at', `${toDate}T23:59:59+03:00`).order('created_at', { ascending: false })),
      selectAllRows(sb.from('wb_buyer_chat_event_digests').select('event_date,chat_hash,sender,message_text').gte('event_date', fromDate).lte('event_date', toDate).in('sender', ['client', 'seller']).order('event_date', { ascending: false })),
    ]);
    if (recordsTable) recordsTable.innerHTML = records.length ? records.slice(0, 1000).map(row => {
      const product = [row.vendor_code, row.nm_id, row.product_name].filter(Boolean).join(' · ') || 'Товар не определён';
      const notes = [row.pros ? `Плюсы: ${row.pros}` : '', row.cons ? `Минусы: ${row.cons}` : ''].filter(Boolean).join(' / ') || '—';
      return `<tr><td>${escapeHtml(row.created_at ? new Date(row.created_at).toLocaleDateString('ru-RU') : '—')}</td><td>${row.record_type === 'question' ? 'Вопрос' : 'Отзыв'}${row.is_answered ? ' · отвечен' : ' · ждёт ответа'}</td><td>${escapeHtml(product)}</td><td>${row.rating ? `${escapeHtml(row.rating)} ★` : '—'}</td><td>${escapeHtml(row.body || '—')}</td><td>${escapeHtml(notes)}</td></tr>`;
    }).join('') : '<tr><td colspan="6" class="hint">Неотвеченных вопросов и отзывов за период нет или синхронизация ещё не выполнялась.</td></tr>';
    if (chatsTable) {
      const rows = messages.filter(row => row.message_text);
      chatsTable.innerHTML = rows.length ? rows.slice(0, 500).map(row => `<tr><td>${escapeHtml(row.event_date || '—')}</td><td>${escapeHtml(row.chat_hash || 'чат')}</td><td>${row.sender === 'client' ? 'Покупатель' : 'Продавец'}</td><td>${escapeHtml(row.message_text)}</td></tr>`).join('') : '<tr><td colspan="4" class="hint">Сообщений за выбранный период нет или синхронизация ещё не выполнялась.</td></tr>';
    }
  } catch (error) {
    placeholders('Закрыто до применения приватных миграций WB и входа владельца.');
    console.info('WB customer inbox is private:', error && error.message);
  }
}

async function renderPrivateWbFinance(sb, fromDate, toDate) {
  const status = document.getElementById('wb_finance_access_status');
  const summary = document.getElementById('wb_finance_summary');
  const detailTable = document.getElementById('wb_finance_details_table');
  const adsStatus = document.getElementById('wb_ads_access_status');
  const adsSummary = document.getElementById('wb_ads_summary');
  const penaltyTable = document.getElementById('finance-penalties-table');
  const adsTable = document.getElementById('finance-ads-table');
  const promotionFinanceTable = document.getElementById('wb_promotion_financials_table');
  const money = value => (Number(value) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₽';
  const timestampBounds = typeof wbMoscowTimestampBounds === 'function' ? wbMoscowTimestampBounds(fromDate, toDate) : {
    from: new Date(`${fromDate}T00:00:00+03:00`).toISOString(),
    to: new Date(`${toDate}T23:59:59.999+03:00`).toISOString(),
  };

  try {
    const auth = await getWbAnalyticsAuthorization(sb);
    renderWbAnalyticsAuthPanel(auth);
    if (!auth.authorized) {
      const message = auth.reason === 'not_granted'
        ? 'Вход выполнен, но этой учётной записи не выдан доступ. Данные не запрашивались.'
        : auth.reason === 'auth_unavailable'
          ? 'Защищённый вход пока не настроен.'
          : 'Войдите в защищённую Supabase-учётную запись, чтобы увидеть финансовые суммы и рекламу.';
      if (status) status.textContent = message;
      if (adsStatus) adsStatus.textContent = message;
      renderPrivateKpis(summary, [['WB-финансы', 'Закрыто', 'Нужен Supabase Auth и отдельный допуск владельца.']]);
      renderPrivateKpis(adsSummary, [['WB-реклама', 'Закрыта', 'Нужен Supabase Auth и отдельный допуск владельца.']]);
      if (detailTable) detailTable.innerHTML = '<tr><td colspan="11" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      if (penaltyTable) penaltyTable.innerHTML = '<tr><td colspan="4" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      if (promotionFinanceTable) promotionFinanceTable.innerHTML = '<tr><td colspan="5" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      const recordsTable = document.getElementById('wb_customer_records_table');
      const chatsTable = document.getElementById('wb_buyer_chat_messages_table');
      if (recordsTable) recordsTable.innerHTML = '<tr><td colspan="6" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      if (chatsTable) chatsTable.innerHTML = '<tr><td colspan="4" class="hint">Сначала войдите в защищённую учётную запись.</td></tr>';
      return;
    }
  } catch (error) {
    renderWbAnalyticsAuthPanel({ authorized: false, reason: 'not_granted' }, 'Миграция защищённого доступа ещё не применена или Supabase временно недоступен. Финансовые таблицы остаются закрытыми.');
    if (status) status.textContent = 'Приватная аналитика не запрашивалась: не подтверждён доступ владельца.';
    if (adsStatus) adsStatus.textContent = 'Приватная аналитика не запрашивалась: не подтверждён доступ владельца.';
    renderPrivateKpis(summary, [['WB-финансы', 'Закрыто', 'Нужны миграция и разрешённая учётная запись.']]);
    renderPrivateKpis(adsSummary, [['WB-реклама', 'Закрыта', 'Нужны миграция и разрешённая учётная запись.']]);
    if (detailTable) detailTable.innerHTML = '<tr><td colspan="11" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    if (penaltyTable) penaltyTable.innerHTML = '<tr><td colspan="4" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    if (promotionFinanceTable) promotionFinanceTable.innerHTML = '<tr><td colspan="5" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    const recordsTable = document.getElementById('wb_customer_records_table');
    const chatsTable = document.getElementById('wb_buyer_chat_messages_table');
    if (recordsTable) recordsTable.innerHTML = '<tr><td colspan="6" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    if (chatsTable) chatsTable.innerHTML = '<tr><td colspan="4" class="hint">Доступ не подтверждён; приватные данные не запрашивались.</td></tr>';
    return;
  }

  await renderPrivateWbCustomerInbox(sb, fromDate, toDate);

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
    const [ads, balances, budgets, limits, spendRows, topupRows] = await Promise.all([
      selectAllRows(sb.from('wb_advertising_metrics').select('advert_id,nm_id,date,placement,conversion_type,views,clicks,spend,orders,attributed_sales').gte('date', fromDate).lte('date', toDate).order('date', { ascending: false })),
      selectAllRows(sb.from('wb_promotion_balances').select('snapshot_at,currency,balance,settlement_net,bonus').order('snapshot_at', { ascending: false }).limit(1)),
      selectAllRows(sb.from('wb_promotion_budgets').select('advert_id,currency,budget_total,updated_at')),
      selectAllRows(sb.from('wb_promotion_daily_limits').select('advert_id,enabled,daily_limit_minor,spent_today_minor,currency,valid,required_limit_minor')),
      selectAllRows(sb.from('wb_promotion_spend').select('event_id,event_at,advert_id,campaign_name,amount,payment_type,currency').gte('event_at', timestampBounds.from).lte('event_at', timestampBounds.to).order('event_at', { ascending: false })),
      selectAllRows(sb.from('wb_promotion_topups').select('event_id,event_at,amount,currency,payment_type,status_id,card_status').gte('event_at', timestampBounds.from).lte('event_at', timestampBounds.to).order('event_at', { ascending: false })),
    ]);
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
        ['Баланс кабинета продвижения', balances[0] ? money(balances[0].balance) : 'Нет снимка', balances[0] ? `Обновлён ${new Date(balances[0].snapshot_at).toLocaleString('ru-RU')}` : 'Появится после следующей синхронизации'],
        ['Пополнения за период', money(topupRows.reduce((value, row) => value + (Number(row.amount) || 0), 0)), `${topupRows.length} операций; пополнение не считается рекламным расходом`],
        ['Бюджет активных кампаний', money(budgets.reduce((value, row) => value + (Number(row.budget_total) || 0), 0)), `${budgets.length} кампаний · последняя синхронизация`],
        ['Дневные лимиты', limits.length ? `${limits.filter(row => row.enabled).length} включено` : 'Нет данных', limits.length ? `Потрачено сегодня: ${money(limits.reduce((value, row) => value + (Number(row.spent_today_minor) || 0) / 100, 0))} · WB передаёт поля в копейках` : 'Зависит от типа токена WB'],
      ]);
      if (adsTable) adsTable.innerHTML = ads.slice(0, 1000).map(row => {
        const rowSpend = Number(row.spend) || 0;
        const rowSales = Number(row.attributed_sales) || 0;
        const rowDrr = rowSales > 0 ? (rowSpend / rowSales * 100).toFixed(2) + ' %' : '—';
        return '<tr><td>' + escapeHtml(String(row.advert_id) + ' · ' + (row.placement || '—') + ' · ' + (row.conversion_type || '—')) + '</td><td>' + escapeHtml(row.date || '—') + '</td><td>' + money(rowSpend) + '</td><td>' + (Number(row.orders) || 0) + '</td><td>' + money(rowSales) + '</td><td>' + rowDrr + '</td></tr>';
      }).join('');
      if (promotionFinanceTable) {
        const rows = [
          ...spendRows.map(row => ({date:row.event_at, type:'Списание WB', campaign:row.campaign_name || row.advert_id || 'Кампания', amount:row.amount, currency:row.currency || 'RUB', note:row.payment_type || '—'})),
          ...topupRows.map(row => ({date:row.event_at, type:'Пополнение', campaign:'Баланс продвижения', amount:row.amount, currency:row.currency || 'RUB', note:row.card_status || row.status_id || row.payment_type || '—'})),
        ].sort((a,b) => new Date(b.date || 0) - new Date(a.date || 0));
        promotionFinanceTable.innerHTML = rows.length ? rows.slice(0, 1000).map(row => `<tr><td>${escapeHtml(row.date ? new Date(row.date).toLocaleString('ru-RU') : '—')}</td><td>${escapeHtml(row.type)}</td><td>${escapeHtml(String(row.campaign))}</td><td>${money(row.amount)} ${escapeHtml(row.currency)}</td><td>${escapeHtml(String(row.note))}</td></tr>`).join('') : '<tr><td colspan="5" class="hint">Выгрузка списаний и пополнений за период пуста.</td></tr>';
      }
    } else {
      if (adsStatus) adsStatus.textContent = 'Рекламная статистика WB пока не загружена.';
      renderPrivateKpis(adsSummary, [
        ['Рекламная статистика', 'Нет данных', 'После синхронизации появятся показы, клики, заказы и ДРР.'],
        ['Списания за период', money(spendRows.reduce((value, row) => value + (Number(row.amount) || 0), 0)), `${spendRows.length} операций из истории Promotion API`],
        ['Баланс кабинета продвижения', balances[0] ? money(balances[0].balance) : 'Нет снимка'],
        ['Пополнения за период', money(topupRows.reduce((value, row) => value + (Number(row.amount) || 0), 0)), `${topupRows.length} операций; не расходы`],
        ['Бюджет кампаний', money(budgets.reduce((value, row) => value + (Number(row.budget_total) || 0), 0)), `${budgets.length} кампаний`],
        ['Дневные лимиты', limits.length ? `${limits.filter(row => row.enabled).length} включено` : 'Нет данных', limits.length ? `Потрачено сегодня: ${money(limits.reduce((value, row) => value + (Number(row.spent_today_minor) || 0) / 100, 0))}` : 'Доступность зависит от типа токена'],
      ]);
      if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Нет рекламных данных за период.</td></tr>';
      if (promotionFinanceTable) {
        const rows = [
          ...spendRows.map(row => ({date:row.event_at, type:'Списание WB', campaign:row.campaign_name || row.advert_id || 'Кампания', amount:row.amount, currency:row.currency || 'RUB', note:row.payment_type || '—'})),
          ...topupRows.map(row => ({date:row.event_at, type:'Пополнение', campaign:'Баланс продвижения', amount:row.amount, currency:row.currency || 'RUB', note:row.card_status || row.status_id || row.payment_type || '—'})),
        ].sort((a,b) => new Date(b.date || 0) - new Date(a.date || 0));
        promotionFinanceTable.innerHTML = rows.length ? rows.slice(0, 1000).map(row => `<tr><td>${escapeHtml(row.date ? new Date(row.date).toLocaleString('ru-RU') : '—')}</td><td>${escapeHtml(row.type)}</td><td>${escapeHtml(String(row.campaign))}</td><td>${money(row.amount)} ${escapeHtml(row.currency)}</td><td>${escapeHtml(String(row.note))}</td></tr>`).join('') : '<tr><td colspan="5" class="hint">Выгрузка списаний и пополнений за период пуста.</td></tr>';
      }
    }
  } catch (error) {
    if (adsStatus) adsStatus.textContent = 'Рекламные расходы закрыты от анонимного доступа до настройки серверной авторизации.';
    renderPrivateKpis(adsSummary, [['Ожидает защищённого входа', 'Реклама WB', 'Расходы не отдаются публичному ключу.']]);
    if (adsTable) adsTable.innerHTML = '<tr><td colspan="6" class="hint">Рекламная статистика закрыта до подключения серверной авторизации.</td></tr>';
    console.info('WB advertising data is private:', error && error.message);
  }
}
