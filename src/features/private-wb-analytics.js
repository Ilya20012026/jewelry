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
    .select('user_id,email,access_role').eq('user_id', session.user.id).maybeSingle();
  if (error) {
    // Keep the existing protected analytics usable while the access-management
    // migration is pending; unknown role never exposes the manager controls.
    const legacy = await sb.from('wb_analytics_access').select('user_id')
      .eq('user_id', session.user.id).maybeSingle();
    if (legacy.error) throw legacy.error;
    return legacy.data
      ? { authorized: true, session, accessRole: null, accessManagerReady: false }
      : { authorized: false, reason: 'not_granted', session };
  }
  return grant
    ? { authorized: true, session, accessRole: grant.access_role || null, accessManagerReady: true }
    : { authorized: false, reason: 'not_granted', session };
}

function renderWbAnalyticsAuthPanel(auth, message = '') {
  const panel = document.getElementById('wb_analytics_auth_panel');
  if (!panel) return;
  if (isWbAnalyticsInviteCallback()) {
    if (!auth?.session?.user?.id) {
      panel.innerHTML = '<div class="wb-private-auth-state"><span>Подтверждаем приглашение Supabase…</span></div>';
      return;
    }
    panel.innerHTML = `<form class="wb-private-auth-form" onsubmit="completeWbAnalyticsInvite(event)"><div><b>Завершение приглашения</b><div class="hint">Придумайте пароль для защищённой аналитики WB. PIN приложения остаётся прежним.</div></div><label>Новый пароль<input id="wb_invite_password" type="password" autocomplete="new-password" minlength="10" required></label><label>Повторите пароль<input id="wb_invite_password_confirm" type="password" autocomplete="new-password" minlength="10" required></label><button class="action" id="wb_invite_complete_button" type="submit">Сохранить пароль</button><p class="hint" id="wb_invite_status" aria-live="polite">Минимум 10 символов.</p></form>`;
    return;
  }
  if (auth?.authorized) {
    const manager = auth.accessRole === 'owner'
      ? `<details class="wb-access-manager"><summary>Доступ сотрудников к аналитике</summary><p class="hint">Пригласите сотрудника по email или подключите уже зарегистрированную Supabase Auth-учётную запись. Доступ включает только просмотр финансов, рекламы, оценок WB, вопросов и сводки чатов. Для письма на адрес вне команды Supabase нужен настроенный SMTP. PIN приложения не меняется.</p><form class="wb-access-grant-form" onsubmit="grantWbAnalyticsAccess(event)"><label>Email сотрудника<input id="wb_access_email" type="email" autocomplete="email" required></label><button class="action" id="wb_access_grant_button" type="submit">Пригласить и выдать доступ</button></form><p id="wb_access_manager_status" class="hint" aria-live="polite"></p><div id="wb_access_manager_list" class="wb-access-manager-list">Загружаем список…</div></details>`
      : auth.accessRole === 'viewer'
        ? '<span class="hint">Роль: просмотр защищённой аналитики</span>'
        : auth.accessManagerReady === false
          ? '<span class="hint">Управление доступами появится после обновления защищённой схемы Supabase.</span>'
          : '';
    panel.innerHTML = `<div class="wb-private-auth-state"><span>Приватная аналитика WB подключена: ${escapeHtml(auth.session.user.email || 'учётная запись')}</span><button class="action" type="button" onclick="signOutWbAnalytics()">Выйти из аналитики</button></div>${manager}`;
    if (auth.accessRole === 'owner') void loadWbAnalyticsAccessList();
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

async function loadWbAnalyticsAccessList() {
  const list = document.getElementById('wb_access_manager_list');
  if (!list) return;
  list.textContent = 'Загружаем список…';
  try {
    const sb = await initCloud();
    const { data, error } = await sb.rpc('wb_list_analytics_access');
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    list.innerHTML = rows.length ? rows.map(row => `<div class="wb-access-row"><span><b>${escapeHtml(row.email || 'Без email')}</b><small>${row.access_role === 'owner' ? 'Руководитель' : 'Только просмотр'} · с ${escapeHtml(row.granted_at ? new Date(row.granted_at).toLocaleDateString('ru-RU') : '—')}</small></span>${row.access_role === 'viewer' ? `<button class="action secondary" type="button" data-wb-access-email="${escapeHtml(row.email || '')}" onclick="revokeWbAnalyticsAccess(this.dataset.wbAccessEmail)">Отозвать</button>` : '<span class="hint">Основной доступ</span>'}</div>`).join('') : '<p class="hint">Доступы ещё не выданы.</p>';
  } catch (error) {
    list.textContent = 'Не удалось загрузить список. Проверьте применение миграции управления доступами.';
    console.info('WB access list is unavailable:', error && error.message);
  }
}

async function grantWbAnalyticsAccess(event) {
  event?.preventDefault?.();
  const input = document.getElementById('wb_access_email');
  const button = document.getElementById('wb_access_grant_button');
  const status = document.getElementById('wb_access_manager_status');
  const email = input?.value?.trim();
  if (!email) return;
  if (typeof window !== 'undefined' && !window.confirm(`Отправить приглашение на ${email} и предоставить этой Supabase-учётной записи доступ только для чтения к защищённой WB-аналитике?`)) return;
  if (button) button.disabled = true;
  if (status) status.textContent = 'Отправляем приглашение или подключаем существующую учётную запись…';
  try {
    const sb = await initCloud();
    const { data, error } = await sb.functions.invoke('invite-wb-analytics-user', { body: { email } });
    if (error) throw error;
    if (status) status.textContent = data?.status === 'invited'
      ? `Приглашение отправлено на ${email}. Сотрудник задаст пароль по ссылке из письма.`
      : `Существующая Supabase-учётная запись подключена к просмотру: ${email}`;
    if (input) input.value = '';
    await loadWbAnalyticsAccessList();
  } catch (error) {
    let code = error?.code || '';
    try {
      if (error?.context?.json) code = (await error.context.json())?.code || code;
    } catch { /* Keep the safe generic error when no JSON response is available. */ }
    const messages = {
      OWNER_REQUIRED: 'Выдавать доступ может только руководитель.',
      ALREADY_OWNER: 'Эта учётная запись уже имеет роль руководителя.',
      INVITE_SENT_ACCESS_PENDING: 'Письмо отправлено, но право не сохранилось. Повторите добавление этого email — приглашённая учётная запись будет подключена.',
      INVITE_FAILED: 'Supabase не отправил письмо. Проверьте настройки доставки писем Auth.',
      INVALID_EMAIL: 'Проверьте адрес электронной почты.',
      ACCESS_GRANT_FAILED: 'Не удалось подключить существующую учётную запись.',
    };
    if (status) status.textContent = messages[code] || 'Не удалось выдать доступ. Проверьте соединение и настройки Supabase Auth.';
  } finally {
    if (button) button.disabled = false;
  }
}

function isWbAnalyticsInviteCallback() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('wb_analytics_invite') === '1';
}

async function completeWbAnalyticsInvite(event) {
  event?.preventDefault?.();
  const passwordInput = document.getElementById('wb_invite_password');
  const confirmInput = document.getElementById('wb_invite_password_confirm');
  const button = document.getElementById('wb_invite_complete_button');
  const status = document.getElementById('wb_invite_status');
  const password = passwordInput?.value || '';
  if (password.length < 10) {
    if (status) status.textContent = 'Используйте не менее 10 символов.';
    return;
  }
  if (password !== (confirmInput?.value || '')) {
    if (status) status.textContent = 'Пароли не совпадают.';
    return;
  }
  if (button) button.disabled = true;
  if (status) status.textContent = 'Сохраняем пароль…';
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Supabase недоступен');
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw error;
    if (passwordInput) passwordInput.value = '';
    if (confirmInput) confirmInput.value = '';
    if (typeof history !== 'undefined' && typeof location !== 'undefined') history.replaceState(null, '', location.pathname);
    if (status) status.textContent = 'Пароль установлен. Открываем защищённую аналитику…';
    if (typeof renderFinanceDashboard === 'function') await renderFinanceDashboard();
  } catch (error) {
    if (passwordInput) passwordInput.value = '';
    if (confirmInput) confirmInput.value = '';
    if (status) status.textContent = error.message || 'Не удалось сохранить пароль. Откройте ссылку из письма ещё раз.';
    if (button) button.disabled = false;
  }
}

async function revokeWbAnalyticsAccess(email) {
  if (!email) return;
  const status = document.getElementById('wb_access_manager_status');
  try {
    const sb = await initCloud();
    const { error } = await sb.rpc('wb_revoke_analytics_access', { target_email: email });
    if (error) throw error;
    if (status) status.textContent = `Доступ отозван: ${email}`;
    await loadWbAnalyticsAccessList();
  } catch (error) {
    if (status) status.textContent = 'Не удалось отозвать доступ. Убедитесь, что вы вошли как руководитель.';
  }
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

function clearPrivateWbOperations(message) {
  const states = [
    ['wb_stock_history_table', 7, 'wb_stock_history_summary', 'wb_stock_history_status'],
    ['wb_fbw_table', 7, 'wb_fbw_summary', 'wb_fbw_status'],
    ['wb_fbw_items_table', 7, null, null],
    ['wb_return_claims_table', 6, 'wb_return_claims_summary', 'wb_return_claims_status'],
  ];
  states.forEach(([tableId, span, summaryId, statusId]) => {
    const table = document.getElementById(tableId);
    if (table) table.innerHTML = `<tr><td colspan="${span}" class="hint">${escapeHtml(message)}</td></tr>`;
    const summary = summaryId && document.getElementById(summaryId);
    if (summary) summary.innerHTML = '';
    const status = statusId && document.getElementById(statusId);
    if (status) status.textContent = message;
  });
}

async function renderPrivateWbOperations(sb, fromDate, toDate) {
  const [stock, supplies, items, claims] = await Promise.all([
    selectAllRows(sb.from('wb_stock_history').select('snapshot_date,nm_id,vendor_code,warehouse_name,region_name,tech_size,quantity,in_way_to_client,in_way_from_client').gte('snapshot_date', fromDate).lte('snapshot_date', toDate).order('snapshot_date', { ascending: false })),
    selectAllRows(sb.from('wb_fbw_supplies').select('supply_ref,supply_id,preorder_id,status_id,created_at,planned_at,shipped_at,updated_at,warehouse_name,quantity,accepted_quantity,discrepancies').gte('created_at', `${fromDate}T00:00:00+03:00`).lte('created_at', `${toDate}T23:59:59+03:00`).order('created_at', { ascending: false })),
    selectAllRows(sb.from('wb_fbw_supply_items').select('supply_ref,nm_id,vendor_code,barcode,tech_size,quantity,accepted_quantity,corrected_quantity').order('updated_at', { ascending: false })),
    selectAllRows(sb.from('wb_return_claims').select('claim_id,is_archive,claim_type,status,status_ex,nm_id,product_name,created_at,updated_at,price,currency_code,buyer_comment,seller_comment').gte('created_at', `${fromDate}T00:00:00+03:00`).lte('created_at', `${toDate}T23:59:59+03:00`).order('created_at', { ascending: false })),
  ]);
  const money = value => (Number(value) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₽';
  const putRows = (id, rows, colCount, render) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = rows.length ? rows.map(render).join('') : `<tr><td colspan="${colCount}" class="hint">За выбранный период записей нет. Проверьте успешный запуск WB-синхронизации.</td></tr>`;
  };

  const latestStockDate = stock[0]?.snapshot_date || null;
  const latestStock = latestStockDate ? stock.filter(row => row.snapshot_date === latestStockDate) : [];
  const stockCount = latestStock.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
  renderPrivateKpis(document.getElementById('wb_stock_history_summary'), [
    ['Строк истории', stock.length.toLocaleString('ru-RU'), `${fromDate} — ${toDate}`],
    ['Остаток в последнем снимке', stockCount.toLocaleString('ru-RU') + ' шт.', latestStockDate ? `${latestStockDate} · один тип складов; WB и склад продавца чередуются` : 'Нет снимка'],
    ['В пути к клиентам', latestStock.reduce((sum, row) => sum + (Number(row.in_way_to_client) || 0), 0).toLocaleString('ru-RU') + ' шт.', latestStockDate ? `На ${latestStockDate}` : 'Нет снимка'],
  ]);
  const stockStatus = document.getElementById('wb_stock_history_status');
  if (stockStatus) stockStatus.textContent = stock.length ? `Загружено ${stock.length} строк истории остатков WB за период. WB хранит отчёты максимум за 3 месяца; CSV обновляется примерно раз в 2 часа.` : 'История остатков появится после завершения фонового CSV-отчёта WB (обычно не мгновенно).';
  putRows('wb_stock_history_table', stock.slice(0, 1000), 7, row => `<tr><td>${escapeHtml(row.snapshot_date || '—')}</td><td>${escapeHtml([row.warehouse_name, row.region_name].filter(Boolean).join(' · ') || '—')}</td><td>${escapeHtml(row.vendor_code || row.nm_id || '—')}</td><td>${escapeHtml(row.tech_size || '—')}</td><td>${Number(row.quantity) || 0}</td><td>${Number(row.in_way_to_client) || 0}</td><td>${Number(row.in_way_from_client) || 0}</td></tr>`);

  const statusNames = {1:'Не запланирована',2:'Запланирована',3:'Разрешена отгрузка',4:'Идёт приёмка',5:'Принята',6:'Отгружена на воротах'};
  const sent = supplies.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
  const accepted = supplies.reduce((sum, row) => sum + (Number(row.accepted_quantity) || 0), 0);
  const discrepancy = supplies.reduce((sum, row) => sum + (Number(row.discrepancies) || 0), 0);
  renderPrivateKpis(document.getElementById('wb_fbw_summary'), [
    ['Поставок за период', supplies.length.toLocaleString('ru-RU')],
    ['Отправлено / принято', `${sent.toLocaleString('ru-RU')} / ${accepted.toLocaleString('ru-RU')} шт.`, 'Сводные количества WB по поставкам'],
    ['Расхождения', discrepancy.toLocaleString('ru-RU') + ' шт.', 'Сверяйте с корректировками по позициям'],
    ['Детализировано позиций', items.length.toLocaleString('ru-RU'), 'Для последних обновлённых поставок'],
  ]);
  putRows('wb_fbw_table', supplies.slice(0, 500), 7, row => `<tr><td>${escapeHtml(row.supply_id ?? row.preorder_id ?? '—')}</td><td>${escapeHtml(statusNames[row.status_id] || `Статус ${row.status_id ?? '—'}`)}</td><td>${escapeHtml(row.warehouse_name || '—')}</td><td>${escapeHtml(row.created_at ? new Date(row.created_at).toLocaleDateString('ru-RU') : '—')}</td><td>${Number(row.quantity) || 0}</td><td>${Number(row.accepted_quantity) || 0}</td><td>${Number(row.discrepancies) || 0}</td></tr>`);
  putRows('wb_fbw_items_table', items.slice(0, 1000), 7, row => `<tr><td>${escapeHtml(row.supply_ref || '—')}</td><td>${escapeHtml(row.vendor_code || row.nm_id || '—')}</td><td>${escapeHtml(row.barcode || '—')}</td><td>${escapeHtml(row.tech_size || '—')}</td><td>${Number(row.quantity) || 0}</td><td>${Number(row.accepted_quantity) || 0}</td><td>${Number(row.corrected_quantity) || 0}</td></tr>`);
  const fbwStatus = document.getElementById('wb_fbw_status');
  if (fbwStatus) fbwStatus.textContent = supplies.length ? 'Данные FBW синхронизированы отдельно от заказов FBS; сведения о покупателях и управление черновиками сюда не попадают.' : 'Поставки FBW появятся после фоновой синхронизации. Подключение только для чтения.';

  const openClaims = claims.filter(row => row.is_archive === false).length;
  renderPrivateKpis(document.getElementById('wb_return_claims_summary'), [
    ['Заявок за период', claims.length.toLocaleString('ru-RU')],
    ['Активные · на рассмотрении', openClaims.toLocaleString('ru-RU')],
    ['Сумма заявок', money(claims.reduce((sum, row) => sum + (Number(row.price) || 0), 0)), 'Сумма цены товаров в заявках; не сумма возврата денег'],
  ]);
  putRows('wb_return_claims_table', claims.slice(0, 500), 6, row => `<tr><td>${escapeHtml(row.created_at ? new Date(row.created_at).toLocaleDateString('ru-RU') : '—')}</td><td>${escapeHtml(row.nm_id || '—')}</td><td>${escapeHtml(row.product_name || '—')}</td><td>${escapeHtml(`Статус ${row.status ?? '—'} / ${row.status_ex ?? '—'}`)}</td><td>${money(row.price)} ${escapeHtml(row.currency_code || '')}</td><td>${escapeHtml([row.buyer_comment, row.seller_comment].filter(Boolean).join(' · ') || '—')}</td></tr>`);
  const claimsStatus = document.getElementById('wb_return_claims_status');
  if (claimsStatus) claimsStatus.textContent = claims.length ? 'WB API хранит активные и архивные заявки за последние 14 дней; комментарии очищаются от контактов и длинных номеров. Только просмотр.' : 'Заявки появятся после синхронизации. WB API возвращает период до 14 дней.';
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
      clearPrivateWbOperations('Сначала войдите в защищённую учётную запись.');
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
    clearPrivateWbOperations('Доступ не подтверждён; приватные данные не запрашивались.');
    return;
  }

  await renderPrivateWbCustomerInbox(sb, fromDate, toDate);
  try {
    await renderPrivateWbOperations(sb, fromDate, toDate);
  } catch (error) {
    clearPrivateWbOperations('Закрытые данные WB недоступны: проверьте применение миграции и повторите синхронизацию.');
    console.info('WB operational analytics is private:', error && error.message);
  }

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
