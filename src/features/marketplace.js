function internalMarketplaceArticle(vendorCode, nmId) {
  return findProductByWbArticle(data.products || [], vendorCode, nmId)?.article || 'Не привязан';
}
let stockViewRequest = 0;
async function renderWbStocks() {
  const request = ++stockViewRequest;
  const stamp = document.getElementById('wb_stocks_time');
  if (stamp) stamp.textContent = '';
  const table = document.getElementById('wb-stocks-table');
  if (!table) return;

  table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Загрузка данных...</td></tr>';

  try {
    const sb = await initCloud();
    if (!sb) {
      table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:#f87171;">Ошибка подключения к облаку</td></tr>';
      return;
    }

    // Запрашиваем ОСТАТКИ и КАРТОЧКИ параллельно
    const [latestDateRes, cards] = await Promise.all([
      sb.from('wb_stocks').select('date').order('date', { ascending: false }).limit(1).maybeSingle(),
      selectAllRows(sb.from('wb_cards').select('nm_id, title, vendor_code'))
    ]);
    if (latestDateRes.error) throw latestDateRes.error;
    const latestStockDate = latestDateRes.data?.date;
    const wbStocks = latestStockDate
      ? await selectAllRows(sb.from('wb_stocks').select('*').eq('date', latestStockDate).order('nm_id', { ascending: true }))
      : [];

    if (request !== stockViewRequest) return;
    if (wbStocks.length === 0) {
      table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет данных о товарах на Wildberries</td></tr>';
      return;
    }

    const updated = Math.max(...wbStocks.map(row => Date.parse(row.updated_at) || 0));
    if (stamp) stamp.textContent = 'Выгрузка WB · ' + (updated ? new Date(updated).toLocaleString('ru-RU') : latestStockDate);
    // Создаем карту карточек: nm_id -> { title, vendor_code }
    const cardMap = {};
    cards.forEach(c => { cardMap[String(c.nm_id)] = c; });

    // Группировка по nm_id - оставляем только последнюю запись
    const uniqueStocks = {};
    wbStocks.forEach(item => {
      const key = String(item.nm_id);
      const cur = uniqueStocks[key];
      if (!cur || (item.date || '') > (cur.date || '')) uniqueStocks[key] = item;
    });

    const sortedStocks = Object.values(uniqueStocks).sort(sortByArticle);
    let html = '';
    sortedStocks.forEach(wbItem => {
      const card = cardMap[String(wbItem.nm_id)];

      // БЕРЕМ НАЗВАНИЕ И АРТИКУЛ ИЗ КАРТОЧКИ
      const title = card?.title || wbItem.title || null;
      const article = card?.vendor_code || wbItem.article || '—';
      const displayName = title || `Товар WB: ${wbItem.nm_id}`;

      const product = findProductByWbArticle(data.products || [], article, wbItem.nm_id);

      const stockItems = product ? (data.stock || []).filter(item =>
        String(item.productId) === String(product.id) ||
        (item.productId == null && item.productName === product.name)
      ) : [];
      const myStockQty = stockItems.reduce((sum, item) => sum + (Number(item.remaining) || 0), 0);
      const values = stockItems.filter(item => Number(item.remaining) > 0).map(item =>
        RusichAccounting.remainingInventoryValue(item.remaining, item.costPerUnit, item.remainingValue));
      const myStockValue = values.includes(null) ? null : RusichAccounting.sumMoney(values);
      const cost = myStockQty > 0 && myStockValue != null ? myStockValue / myStockQty : null;

      const fbsQty = Number(wbItem.fbs_quantity) || 0;
      const fboQty = Number(wbItem.fbo_quantity) || 0;
      const wbTotal = fbsQty + fboQty;

      const balance = product && fbsBalances().get(String(product.id));
      const available = balance?.free ?? stockItems.filter(item => !fboPlannedLot(item))
        .reduce((sum, item) => sum + (Number(item.remaining) || 0), 0);
      let status = '', statusColor = '';
      if (!product) { status = '❓ Нет изделия в РУСИЧЪ'; statusColor = 'color: #60a5fa;'; }
      else if (available < 0) { status = 'Не хватает ' + (-available) + ' шт. для заказов'; statusColor = 'color:#f87171'; }
      else if (fbsQty > available) { status = '⚠️ На FBS больше'; statusColor = 'color: #f87171;'; }
      else if (fbsQty < available) { status = '⚠️ В РУСИЧЪ больше'; statusColor = 'color: #fbbf24;'; }
      else { status = '✅ FBS совпадает'; statusColor = 'color: #4ade80;'; }

      html += `
        <tr>
          <td>${escapeHtml(displayName)}</td>
          <td>${escapeHtml(product?.article || 'Не привязан')}</td>
          <td>${fbsQty}</td>
          <td>${fboQty}</td>
          <td>${wbTotal}</td>
          <td>${product ? myStockQty + (balance ? '<br><small>Свободно '+available+' · резерв '+balance.reserved+'</small>' : '') : '—'}</td>
          <td>${cost == null ? '—' : fmt(cost) + ' ₽'}</td>
          <td style="${statusColor} font-weight: 600;">${status}</td>
        </tr>
      `;
    });
    table.innerHTML = html;
  } catch (error) {
    if (request !== stockViewRequest) return;
    console.error('Ошибка загрузки данных WB:', error);
    table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:#c53030;">Ошибка загрузки данных: ' + escapeHtml(error.message) + '</td></tr>';
  }
}

function updateWbStock(productName) {
  showToast(`Обновление данных для: ${productName}`, 'info');
  // Здесь можно добавить логику для обновления конкретного товара
  // Пока просто перерисовываем всю таблицу
  renderWbStocks();
}



function loadWbSeo() {
  renderSeoDashboard();
}

let chartWbOverview = null;

async function renderWbOverview() {
  const status = document.getElementById('wb_overview_status');
  const summary = document.getElementById('wb_overview_summary');
  const funnelView = document.getElementById('wb_overview_funnel');
  const productsView = document.getElementById('wb_overview_products');
  if (!status || !summary || !funnelView || !productsView) return;
  status.textContent = 'Загружаю воронку и остатки WB…';
  const fromEl = document.getElementById('wb_overview_from');
  const toEl = document.getElementById('wb_overview_to');
  const today = new Date();
  const from = fromEl?.value || _toDateStr(new Date(Date.now() - 29 * 86400000));
  const to = toEl?.value || _toDateStr(today);
  if (fromEl && !fromEl.value) fromEl.value = from;
  if (toEl && !toEl.value) toEl.value = to;
  if (from > to) { status.textContent = 'Проверьте период: дата начала позже даты окончания.'; return; }
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const [funnel, cards, latestStockResult] = await Promise.all([
      selectAllRows(sb.from('wb_funnel').select('*').gte('date', from).lte('date', to).order('date', { ascending: true })),
      selectAllRows(sb.from('wb_cards').select('nm_id,title,vendor_code')),
      sb.from('wb_stocks').select('date').order('date', { ascending: false }).limit(1).maybeSingle()
    ]);
    if (latestStockResult.error) throw latestStockResult.error;
    const stockDate = latestStockResult.data?.date;
    const stocks = stockDate ? await selectAllRows(sb.from('wb_stocks').select('fbs_quantity,fbo_quantity').eq('date', stockDate)) : [];
    const cardMap = new Map(cards.map(card => [String(card.nm_id), card]));
    const unique = new Map();
    funnel.forEach(row => unique.set(`${row.date}_${row.nm_id}`, row));
    const rows = [...unique.values()];
    const totals = rows.reduce((sum, row) => {
      sum.views += Number(row.view_count) || 0; sum.opens += Number(row.open_count) || 0;
      sum.carts += Number(row.cart_count) || 0; sum.orders += Number(row.order_count) || 0;
      sum.orderSum += Number(row.order_sum) || 0; sum.buyouts += Number(row.buyout_count) || 0;
      sum.cancels += Number(row.cancel_count) || 0; return sum;
    }, { views: 0, opens: 0, carts: 0, orders: 0, orderSum: 0, buyouts: 0, cancels: 0 });
    const inventory = stocks.reduce((sum, row) => ({ fbs: sum.fbs + (Number(row.fbs_quantity) || 0), fbo: sum.fbo + (Number(row.fbo_quantity) || 0) }), { fbs: 0, fbo: 0 });
    const money = value => `${Number(value || 0).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ₽`;
    const count = value => Number(value || 0).toLocaleString('ru-RU');
    const kpis = [
      ['Показы карточек', count(totals.views), 'За выбранный период'],
      ['Добавления в корзину', count(totals.carts), 'По данным воронки WB'],
      ['Заказы WB', count(totals.orders), money(totals.orderSum) + ' · оценка воронки'],
      ['Выкупы', count(totals.buyouts), `${totals.orders ? (totals.buyouts / totals.orders * 100).toFixed(1) : '0.0'}% от заказов`],
      ['Остаток на WB', count(inventory.fbs + inventory.fbo), `FBS ${count(inventory.fbs)} · FBO ${count(inventory.fbo)}${stockDate ? ' · ' + stockDate : ''}`]
    ];
    summary.innerHTML = kpis.map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    const steps = [
      ['Показы', totals.views, null], ['Переходы', totals.opens, totals.views ? totals.opens / totals.views * 100 : 0],
      ['Корзины', totals.carts, totals.opens ? totals.carts / totals.opens * 100 : 0], ['Заказы', totals.orders, totals.carts ? totals.orders / totals.carts * 100 : 0],
      ['Выкупы', totals.buyouts, totals.orders ? totals.buyouts / totals.orders * 100 : 0]
    ];
    funnelView.innerHTML = steps.map(([label, value, rate]) => `<div class="wb-funnel-step"><span>${escapeHtml(label)}</span><strong>${count(value)}</strong><small>${rate == null ? 'этап воронки' : `${rate.toFixed(1)}% от предыдущего этапа`}</small></div>`).join('');
    const byProduct = new Map();
    rows.forEach(row => {
      const key = String(row.nm_id); const target = byProduct.get(key) || { nmId: key, views: 0, carts: 0, orders: 0, buyouts: 0, amount: 0 };
      target.views += Number(row.view_count) || 0; target.carts += Number(row.cart_count) || 0;
      target.orders += Number(row.order_count) || 0; target.buyouts += Number(row.buyout_count) || 0; target.amount += Number(row.order_sum) || 0;
      byProduct.set(key, target);
    });
    const topProducts = [...byProduct.values()].sort((a, b) => b.orders - a.orders || b.amount - a.amount).slice(0, 10);
    productsView.innerHTML = topProducts.length ? topProducts.map(row => {
      const card = cardMap.get(row.nmId) || {};
      return `<tr><td>${escapeHtml(card.title || 'Название не найдено')}</td><td>${escapeHtml(internalMarketplaceArticle(card.vendor_code, row.nmId))}</td><td>${count(row.views)}</td><td>${count(row.carts)}</td><td>${count(row.orders)}</td><td>${count(row.buyouts)}</td><td>${row.orders ? (row.buyouts / row.orders * 100).toFixed(1) : '0.0'}%</td><td>${money(row.amount)}</td></tr>`;
    }).join('') : '<tr><td colspan="8" class="hint">За выбранный период нет данных воронки.</td></tr>';
    const days = new Map();
    rows.forEach(row => {
      const day = days.get(row.date) || { orders: 0, buyouts: 0 };
      day.orders += Number(row.order_count) || 0; day.buyouts += Number(row.buyout_count) || 0; days.set(row.date, day);
    });
    const canvas = document.getElementById('chart_wb_overview');
    if (chartWbOverview) { chartWbOverview.destroy(); chartWbOverview = null; }
    if (canvas && typeof Chart !== 'undefined') chartWbOverview = new Chart(canvas, {
      type: 'line', data: { labels: [...days.keys()], datasets: [
        { label: 'Заказы воронки', data: [...days.values()].map(day => day.orders), borderColor: '#a78bfa', backgroundColor: 'rgba(167,139,250,.12)', fill: true, tension: .28 },
        { label: 'Выкупы воронки', data: [...days.values()].map(day => day.buyouts), borderColor: '#34d399', backgroundColor: 'transparent', tension: .28 }
      ] }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { color: '#ddd' } } }, scales: { x: { ticks: { color: '#999', maxTicksLimit: 10 } }, y: { beginAtZero: true, ticks: { color: '#999', precision: 0 } } } }
    });
    const privateStatus = document.getElementById('wb_overview_private_status');
    if (privateStatus) privateStatus.textContent = 'Фактические выплаты, удержания и рекламные расходы доступны на соседней вкладке только при наличии защищённой сессии. Суммы воронки — оценка продаж, не финансовый итог.';
    status.textContent = `Период ${from} — ${to} · строк воронки: ${rows.length} · остатки обновлены: ${stockDate || 'нет данных'}.`;
    renderWbCustomerServiceSummary();
    renderWbStatisticsSummary(from, to);
    renderWbSearchMetrics();
    renderWbItemRatingMetrics();
  } catch (error) {
    console.error('Ошибка сводки WB:', error);
    status.textContent = 'Не удалось загрузить аналитику: ' + (error.message || 'ошибка подключения');
    summary.innerHTML = ''; funnelView.innerHTML = ''; productsView.innerHTML = '<tr><td colspan="8" class="hint">Данные не загружены.</td></tr>';
  }
}

async function renderWbCustomerServiceSummary() {
  const summary = document.getElementById('wb_customer_service_summary');
  const status = document.getElementById('wb_customer_service_updated');
  if (!summary || !status) return;
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const { data: row, error } = await sb.from('wb_customer_service_summary').select('*').order('period_date', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!row) {
      summary.innerHTML = '<article class="wb-overview-kpi"><span>Вопросы и отзывы</span><strong>Нет данных</strong><small>Нужна синхронизация категории WB «Вопросы и отзывы»</small></article>';
      status.textContent = '';
      return;
    }
    const count = value => Number(value || 0).toLocaleString('ru-RU');
    const values = [
      ['Вопросы без ответа', count(row.questions_unanswered), `${count(row.questions_unanswered_today)} сегодня`],
      ['Отзывы без ответа', count(row.feedbacks_unanswered), `${count(row.feedbacks_unanswered_today)} сегодня`],
      ['Новые обращения', row.has_new_questions || row.has_new_feedbacks ? 'Есть' : 'Нет', `Вопросы: ${row.has_new_questions ? 'да' : 'нет'} · отзывы: ${row.has_new_feedbacks ? 'да' : 'нет'}`],
      ['Входящие чаты WB', count(row.incoming_buyer_messages), 'Сообщений получено сегодня · без текста и данных покупателей'],
    ];
    summary.innerHTML = values.map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    status.textContent = `Последняя синхронизация: ${new Date(row.updated_at).toLocaleString('ru-RU')}`;
  } catch (error) {
    summary.innerHTML = '<article class="wb-overview-kpi"><span>Вопросы и отзывы</span><strong>Недоступно</strong><small>Проверьте миграцию и разрешения токена WB</small></article>';
    status.textContent = error.message || 'Ошибка загрузки сводки';
  }
}

async function renderWbStatisticsSummary(from, to) {
  const summary = document.getElementById('wb_statistics_summary');
  const status = document.getElementById('wb_statistics_updated');
  if (!summary || !status) return;
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const { data: rows, error } = await sb.from('wb_statistics_daily').select('period_date,source,row_count,cancel_count,return_count,preliminary_price_sum,updated_at').gte('period_date', from).lte('period_date', to).order('period_date', { ascending: true });
    if (error) throw error;
    const totals = rows.reduce((acc, row) => {
      const target = row.source === 'orders' ? acc.orders : acc.sales;
      target.count += Number(row.row_count) || 0;
      target.cancels += Number(row.cancel_count) || 0;
      target.returns += Number(row.return_count) || 0;
      target.price += Number(row.preliminary_price_sum) || 0;
      acc.latest = !acc.latest || String(row.updated_at) > String(acc.latest) ? row.updated_at : acc.latest;
      return acc;
    }, { orders:{count:0,cancels:0,returns:0,price:0}, sales:{count:0,cancels:0,returns:0,price:0}, latest:null });
    const money = value => `${Number(value || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
    const count = value => Number(value || 0).toLocaleString('ru-RU');
    summary.innerHTML = [
      ['Строк заказов', count(totals.orders.count), money(totals.orders.price) + ' · предварительная цена'],
      ['Строк продаж', count(totals.sales.count), money(totals.sales.price) + ' · предварительная цена'],
      ['Возвраты / отмены', `${count(totals.sales.returns)} / ${count(totals.orders.cancels)}`, 'Отдельные основные отчёты WB'],
    ].map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    status.textContent = rows.length ? `Период ${from} — ${to} · последнее обновление ${new Date(totals.latest).toLocaleString('ru-RU')}` : 'Данных нет. Проверьте доступ категории «Статистика» и запуск синхронизации.';
  } catch (error) {
    summary.innerHTML = '<article class="wb-overview-kpi"><span>Статистика WB</span><strong>Недоступна</strong><small>Проверьте миграцию и разрешения токена</small></article>';
    status.textContent = error.message || 'Ошибка загрузки статистики';
  }
}

async function renderWbSearchMetrics() {
  const summary = document.getElementById('wb_search_metrics_summary');
  const status = document.getElementById('wb_search_metrics_updated');
  const table = document.getElementById('wb_search_metrics_table');
  const queryTable = document.getElementById('wb_search_queries_table');
  if (!summary || !status || !table) return;
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const latest = await sb.from('wb_search_product_metrics').select('snapshot_date').order('snapshot_date', { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw latest.error;
    if (!latest.data?.snapshot_date) {
      summary.innerHTML = '<article class="wb-overview-kpi"><span>Поисковый отчёт</span><strong>Нет данных</strong><small>Подключите Jam и запустите синхронизацию</small></article>';
      status.textContent = '';
      table.innerHTML = '<tr><td colspan="9" class="hint">Отчёт ещё не загружен или недоступен по подписке WB.</td></tr>';
      if (queryTable) queryTable.innerHTML = '<tr><td colspan="8" class="hint">Поисковые запросы появятся вместе с отчётом WB.</td></tr>';
      return;
    }
    const rows = await selectAllRows(sb.from('wb_search_product_metrics').select('*').eq('snapshot_date', latest.data.snapshot_date).order('avg_position', { ascending: true }).limit(500));
    const strong = rows.filter(row => Number.isFinite(Number(row.avg_position)) && Number(row.avg_position) <= 100).length;
    const metrics = [
      ['Карточек в отчёте', rows.length.toLocaleString('ru-RU'), 'Срез WB Search Report'],
      ['В топ‑100', strong.toLocaleString('ru-RU'), 'По средней позиции'],
      ['С рейтингом отзывов', rows.filter(row => row.feedback_rating != null).length.toLocaleString('ru-RU'), 'Оценка WB рядом с поисковыми метриками'],
    ];
    summary.innerHTML = metrics.map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    table.innerHTML = rows.map(row => `<tr><td>${escapeHtml(row.title || 'Карточка WB')}</td><td>${escapeHtml(internalMarketplaceArticle(row.vendor_code, row.nm_id))}</td><td>${row.avg_position == null ? '—' : Number(row.avg_position).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</td><td>${row.avg_position_dynamic == null ? '—' : Number(row.avg_position_dynamic).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</td><td>${row.feedback_rating == null ? '—' : Number(row.feedback_rating).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</td><td>${row.visibility == null ? '—' : Number(row.visibility).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}</td><td>${row.open_card == null ? '—' : Number(row.open_card).toLocaleString('ru-RU', { maximumFractionDigits: 0 })}</td><td>${row.add_to_cart == null ? '—' : Number(row.add_to_cart).toLocaleString('ru-RU', { maximumFractionDigits: 0 })}</td><td>${row.orders == null ? '—' : Number(row.orders).toLocaleString('ru-RU', { maximumFractionDigits: 0 })}</td></tr>`).join('') || '<tr><td colspan="9" class="hint">Пустой ответ Search Report.</td></tr>';
    if (queryTable) {
      const queries = await selectAllRows(sb.from('wb_search_queries').select('search_text,product_title,nm_id,vendor_code,frequency,frequency_dynamic,week_frequency,avg_position,open_card,add_to_cart,orders').eq('snapshot_date', latest.data.snapshot_date).order('orders', { ascending: false }).limit(500));
      const fmt = value => value == null ? '—' : Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
      queryTable.innerHTML = queries.map(row => `<tr><td>${escapeHtml(row.search_text)}</td><td>${escapeHtml(row.product_title || internalMarketplaceArticle(row.vendor_code, row.nm_id))}</td><td>${fmt(row.week_frequency ?? row.frequency)}</td><td>${fmt(row.frequency_dynamic)}</td><td>${fmt(row.avg_position)}</td><td>${fmt(row.open_card)}</td><td>${fmt(row.add_to_cart)}</td><td>${fmt(row.orders)}</td></tr>`).join('') || '<tr><td colspan="8" class="hint">Для этого среза WB не вернул поисковые фразы.</td></tr>';
    }
    status.textContent = `Срез на ${latest.data.snapshot_date} · обновление примерно раз в 2 часа; источник требует Jam.`;
  } catch (error) {
    summary.innerHTML = '<article class="wb-overview-kpi"><span>Поисковая аналитика</span><strong>Недоступна</strong><small>Проверьте подписку «Джем» и права токена</small></article>';
    status.textContent = error.message || 'Ошибка загрузки поискового отчёта';
    table.innerHTML = '<tr><td colspan="9" class="hint">Данные не загружены.</td></tr>';
    if (queryTable) queryTable.innerHTML = '<tr><td colspan="8" class="hint">Поисковые запросы сейчас недоступны.</td></tr>';
  }
}

async function renderWbItemRatingMetrics() {
  const summary = document.getElementById('wb_item_rating_summary');
  const status = document.getElementById('wb_item_rating_updated');
  const table = document.getElementById('wb_item_rating_table');
  if (!summary || !status || !table) return;
  const empty = message => {
    summary.innerHTML = '<article class="wb-overview-kpi"><span>Оценки WB</span><strong>Нет данных</strong><small>Появятся после следующей синхронизации</small></article>';
    status.textContent = message;
    table.innerHTML = '<tr><td colspan="8" class="hint">Рейтинг ещё не загружен.</td></tr>';
  };
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const auth = await getWbAnalyticsAuthorization(sb);
    if (!auth.authorized) return empty('Оценки доступны после защищённого входа владельца в блоке «Финансы и реклама».');
    const latest = await sb.from('wb_seller_rating_snapshots').select('snapshot_date,seller_rating,seller_rating_dynamic,feedback_count_current,feedback_count_total,feedback_count_dynamic,feedback_stars,updated_at').order('snapshot_date', { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw latest.error;
    if (!latest.data?.snapshot_date) return empty('Источник: WB Item Rating · отчёт обновляется примерно раз в час, подписка «Джем» не нужна.');
    const rows = await selectAllRows(sb.from('wb_item_rating_metrics').select('nm_id,title,vendor_code,card_rating,feedback_rating,feedback_rating_dynamic,feedback_count,feedback_count_dynamic,five_star_count,one_star_count,is_shadowed').eq('snapshot_date', latest.data.snapshot_date).order('feedback_rating', { ascending: true }).limit(1000));
    const seller = latest.data;
    const fmt = (value, digits = 1) => value == null ? '—' : Number(value).toLocaleString('ru-RU', { maximumFractionDigits: digits });
    const stars = seller.feedback_stars || {};
    summary.innerHTML = [
      ['Рейтинг продавца', fmt(seller.seller_rating, 2), `Изменение за период: ${fmt(seller.seller_rating_dynamic, 2)}`],
      ['Отзывов за период', fmt(seller.feedback_count_current, 0), `Всего по отчёту: ${fmt(seller.feedback_count_total, 0)}`],
      ['Товаров в отчёте', rows.length.toLocaleString('ru-RU'), `${rows.filter(row => row.is_shadowed).length} скрыто в каталоге`],
      ['Оценки 5★ / 1★', `${fmt(stars.fiveStar?.current, 0)} / ${fmt(stars.oneStar?.current, 0)}`, 'Прирост за выбранный период'],
    ].map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    table.innerHTML = rows.map(row => `<tr><td>${escapeHtml(row.title || 'Карточка WB')}</td><td>${escapeHtml(internalMarketplaceArticle(row.vendor_code, row.nm_id))}</td><td>${fmt(row.card_rating, 1)} / 10</td><td>${fmt(row.feedback_rating, 2)} / 5</td><td>${fmt(row.feedback_count, 0)}</td><td>${row.feedback_count_dynamic == null ? '—' : `${Number(row.feedback_count_dynamic) > 0 ? '+' : ''}${fmt(row.feedback_count_dynamic, 0)}`}</td><td>${fmt(row.five_star_count, 0)} / ${fmt(row.one_star_count, 0)}</td><td>${row.is_shadowed ? '<span class="stock-low-badge">Скрыта WB</span>' : 'В каталоге'}</td></tr>`).join('') || '<tr><td colspan="8" class="hint">WB вернул пустой список товаров.</td></tr>';
    status.textContent = `Срез ${seller.snapshot_date} · WB обновляет отчёт раз в час · источник доступен без «Джем».`;
  } catch (error) {
    empty(error.message || 'Рейтинг WB пока недоступен.');
  }
}

async function renderFinanceDashboard() {
  const table = document.getElementById('finance-sales-table');
  const filterSelect = document.getElementById('fin_filter_product');
  if (!table) return;

  table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Загрузка данных...</td></tr>';

  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Нет подключения к облаку");

    const fromEl = document.getElementById('fin_date_from');
    const toEl = document.getElementById('fin_date_to');

    const today = new Date();
    const monthAgo = new Date(Date.now() - 29 * 86400000);
    let fromDate = fromEl?.value || _toDateStr(monthAgo);
    let toDate = toEl?.value || _toDateStr(today);

    if (fromEl && !fromEl.value) fromEl.value = fromDate;
    if (toEl && !toEl.value) toEl.value = toDate;

    const qFunnel = sb.from('wb_funnel').select('*').gte('date', fromDate).lte('date', toDate).order('date', { ascending: true });
    const qCards  = sb.from('wb_cards').select('nm_id, title, vendor_code');
    const qPromotions = sb.from('wb_promotions').select('*').order('start_date', { ascending: true });
    const qPrices = sb.from('wb_prices').select('*').order('nm_id', { ascending: true });

    const [funnel, cards, promotions, prices] = await Promise.all([
      selectAllRows(qFunnel), selectAllRows(qCards), selectAllRows(qPromotions), selectAllRows(qPrices)
    ]);
    if (typeof renderPrivateWbFinance === 'function') await renderPrivateWbFinance(sb, fromDate, toDate);

    // ВОТ ЗДЕСЬ СОЗДАЕТСЯ cardMap ДО ТОГО, КАК ОН ИСПОЛЬЗУЕТСЯ
    const cardMap = {};
    cards.forEach(c => { cardMap[String(c.nm_id)] = c; });

    const promotionTable = document.getElementById('finance-promotions-table');
    if (promotionTable) promotionTable.innerHTML = promotions.length
      ? promotions.map(promo => `<tr><td>${escapeHtml(promo.name || '—')}</td><td>${escapeHtml(promo.start_date || '—')}</td><td>${escapeHtml(promo.end_date || '—')}</td><td>${promo.in_action ? 'Активна' : 'Запланирована / завершена'}</td><td>${escapeHtml(promo.description || '—')}</td></tr>`).join('')
      : '<tr><td colspan="5" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет сохранённых акций WB</td></tr>';

    const priceTable = document.getElementById('finance-prices-table');
    const priceRange = (low, high, fallback) => {
      const min = Number(low), max = Number(high);
      if (Number.isFinite(min) && Number.isFinite(max)) return min === max ? `${fmt(min)} ₽` : `${fmt(min)}–${fmt(max)} ₽`;
      return `${fmt(fallback)} ₽`;
    };
    if (priceTable) priceTable.innerHTML = prices.length
      ? prices.map(price => {
        const card = cardMap[String(price.nm_id)];
        return `<tr><td>${escapeHtml(internalMarketplaceArticle(card?.vendor_code, price.nm_id))}</td><td>${priceRange(price.min_price, price.max_price, price.price)}</td><td>${fmt(price.discount, 1)} %</td><td>${priceRange(price.discounted_min_price, price.discounted_max_price, price.discounted_price)}</td><td>${fmt(price.club_discount, 1)} %</td><td>—</td></tr>`;
      }).join('')
      : '<tr><td colspan="5" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет сохранённых цен WB</td></tr>';

    // Убираем дубликаты
    const uniqueFunnelMap = new Map();
    funnel.forEach(item => {
      const key = `${item.nm_id}_${item.date}`;
      uniqueFunnelMap.set(key, item);
    });
    const uniqueFunnel = Array.from(uniqueFunnelMap.values());

    const selectedNmId = filterSelect?.value || 'all';
    let filteredFunnel = uniqueFunnel;
    if (selectedNmId !== 'all') {
      filteredFunnel = uniqueFunnel.filter(x => String(x.nm_id) === String(selectedNmId));
    }

    if (filterSelect) {
      const currentVal = filterSelect.value;
      const uniqueProducts = {};
      uniqueFunnel.forEach(item => {
        const card = cardMap[String(item.nm_id)];
        if (!uniqueProducts[item.nm_id]) {
          uniqueProducts[item.nm_id] = card?.title || item.nm_id;
        }
      });

      filterSelect.innerHTML = '<option value="all">— Все товары (общая сумма) —</option>' +
        Object.entries(uniqueProducts).map(([id, name]) =>
          `<option value="${id}">${escapeHtml(name)}</option>`
        ).join('');

      if (currentVal && (currentVal === 'all' || uniqueProducts[currentVal])) {
        filterSelect.value = currentVal;
      }
    }

    // --- ТАБЛИЦА ---
    const tableMap = new Map();
    filteredFunnel.forEach(item => {
      const nmId = item.nm_id;
      if (!tableMap.has(nmId)) {
        const card = cardMap[String(nmId)]; // Теперь cardMap доступен
        tableMap.set(nmId, {
          nm_id: nmId,
          title: card?.title || 'Название не найдено',
          order_sum: 0,
          order_count: 0,
          buyout_count: 0,
          cancel_count: 0
        });
      }
      const row = tableMap.get(nmId);
      row.order_sum += Number(item.order_sum) || 0;
      row.order_count += Number(item.order_count) || 0;
      row.buyout_count += Number(item.buyout_count) || 0;
      row.cancel_count += Number(item.cancel_count) || 0;
    });

    const tableArray = Array.from(tableMap.values());
    tableArray.sort((a, b) => b.order_sum - a.order_sum);

    if (tableArray.length === 0) {
      table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет данных за выбранный период</td></tr>';
    } else {
      table.innerHTML = tableArray.map(row => {
        const avgPrice = row.order_count > 0 ? (row.order_sum / row.order_count) : 0;
        const buyoutPercent = row.order_count > 0 ? ((row.buyout_count / row.order_count) * 100).toFixed(1) : 0;

        return `<tr>
          <td>${escapeHtml(internalMarketplaceArticle(cardMap[String(row.nm_id)]?.vendor_code, row.nm_id))}</td>
          <td>${escapeHtml(row.title)}</td>
          <td style="color: #4ade80; font-weight: 600;">${row.order_sum.toFixed(2)} ₽</td>
          <td>${row.order_count}</td>
          <td>${avgPrice.toFixed(2)} ₽</td>
          <td>${row.buyout_count}</td>
          <td>${row.cancel_count}</td>
          <td style="color: #fbbf24; font-weight: 600;">${buyoutPercent}%</td>
        </tr>`;
      }).join('');
    }

    // --- ГРАФИК ---
    const allDates = [];
    let d = new Date(fromDate);
    const end = new Date(toDate);
    while (d <= end) {
      allDates.push(_toDateStr(d));
      d.setDate(d.getDate() + 1);
    }

    const revenues = allDates.map(dateStr => {
      return filteredFunnel
        .filter(x => x.date === dateStr)
        .reduce((sum, x) => sum + (Number(x.order_sum) || 0), 0);
    });

    const orders = allDates.map(dateStr => {
      return filteredFunnel
        .filter(x => x.date === dateStr)
        .reduce((sum, x) => sum + (Number(x.order_count) || 0), 0);
    });

    if (window.chartFinance) { window.chartFinance.destroy(); window.chartFinance = null; }
    const ctxFinance = document.getElementById('chart_finance');

    if (ctxFinance && allDates.length > 0) {
      window.chartFinance = new Chart(ctxFinance, {
        type: 'line',
        data: {
          labels: allDates,
          datasets: [
            { label: 'Сумма заказов WB (₽)', data: revenues, borderColor: '#4ade80', backgroundColor: 'rgba(74, 222, 128, 0.1)', tension: 0.3, fill: true, yAxisID: 'y' },
            { label: 'Заказы (шт)', data: orders, borderColor: '#60a5fa', tension: 0.3, fill: false, yAxisID: 'y1' }
          ]
        },
        options: {
          responsive: true,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { color: '#fff' } }
          },
          scales: {
            x: { ticks: { color: '#888' } },
            y: {
              type: 'linear', display: true, position: 'left', ticks: { color: '#888' },
              beginAtZero: true, title: { display: true, text: 'Сумма заказов WB (₽)', color: '#4ade80' }
            },
            y1: {
              type: 'linear', display: true, position: 'right', ticks: { color: '#888' },
              beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'Заказы (шт)', color: '#60a5fa' }
            }
          }
        }
      });
    }

  } catch (error) {
    console.error('Ошибка финансов:', error);
    table.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:20px;color:#f87171;">Ошибка: ${escapeHtml(error.message)}</td></tr>`;
  }
}

function loadWbPrices() {
  // Теперь при загрузке вкладки автоматически рендерим дашборд
  renderFinanceDashboard();
}

function loadWbReports() {
  const content = document.getElementById('wb-reports-content');
  const from = document.getElementById('wb-reports-from');
  const to = document.getElementById('wb-reports-to');
  if (from && !from.value) from.value = _toDateStr(new Date(Date.now() - 29 * 86400000));
  if (to && !to.value) to.value = _toDateStr(new Date());
  if (content) content.textContent = 'Выберите период и сформируйте Excel-выгрузку по накопленной воронке WB.';
}

function _toDateStr(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

// PostgREST ограничивает одну страницу; выгружаем окно целиком, чтобы длинные
// периоды и крупный ассортимент не обрезались на первой тысяче строк.
async function selectAllRows(query, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}


async function renderSeoDashboard() {
  const table = document.getElementById('seo-dashboard-table');
  const filterSelect = document.getElementById('seo_filter_product');
  if (!table) return;

  table.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Загрузка данных...</td></tr>';

  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Нет подключения к облаку");

    const fromEl = document.getElementById('seo_date_from');
    const toEl = document.getElementById('seo_date_to');

    const today = new Date();
    const weekAgo = new Date(Date.now() - 6 * 86400000);
    let fromDate = fromEl?.value || _toDateStr(weekAgo);
    let toDate = toEl?.value || _toDateStr(today);

    if (fromEl && !fromEl.value) fromEl.value = fromDate;
    if (toEl && !toEl.value) toEl.value = toDate;

    const qFunnel = sb.from('wb_funnel').select('*').gte('date', fromDate).lte('date', toDate).order('date', { ascending: true });
    const qCards  = sb.from('wb_cards').select('nm_id, title, vendor_code');

    const [funnel, cards] = await Promise.all([selectAllRows(qFunnel), selectAllRows(qCards)]);

    const cardMap = {};
    cards.forEach(c => { cardMap[String(c.nm_id)] = c; });

    const uniqueFunnel = [];
    const seen = new Set();
    funnel.forEach(item => {
      const key = item.date + '_' + item.nm_id;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueFunnel.push(item);
      }
    });

    if (filterSelect) {
      const currentVal = filterSelect.value;
      const uniqueProducts = {};
      uniqueFunnel.forEach(item => {
        const card = cardMap[String(item.nm_id)];
        if (!uniqueProducts[item.nm_id]) {
          uniqueProducts[item.nm_id] = card?.title || item.nm_id;
        }
      });

      filterSelect.innerHTML = '<option value="all">— Все товары (общая сумма) —</option>' +
        Object.entries(uniqueProducts).map(([id, name]) =>
          `<option value="${id}">${escapeHtml(name)}</option>`
        ).join('');

      if (currentVal && (currentVal === 'all' || uniqueProducts[currentVal])) {
        filterSelect.value = currentVal;
      }
    }

    if (uniqueFunnel.length === 0) {
      table.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет данных за выбранный период</td></tr>';
    } else {
      const sorted = [...uniqueFunnel].sort((a, b) => {
        if (a.date !== b.date) return (b.date || '').localeCompare(a.date || '');
        return String(a.nm_id).localeCompare(String(b.nm_id));
      });

      table.innerHTML = sorted.map(item => {
        const card = cardMap[String(item.nm_id)];
        const title = card?.title || 'Название не найдено';
        const article = internalMarketplaceArticle(card?.vendor_code, item.nm_id);
        const safeTitle = escapeHtml(title);

        const open = item.open_count || 0;
        const view = item.view_count || 0;
        const cart = item.cart_count || 0;
        const order = item.order_count || 0;
        const buyout = item.buyout_count || 0;

        const ctr = view > 0 ? ((open / view) * 100).toFixed(1) : 0;
        const convCart = open > 0 ? ((cart / open) * 100).toFixed(1) : 0;
        const convBuyout = order > 0 ? ((buyout / order) * 100).toFixed(1) : 0;

        return `<tr>
          <td>${escapeHtml(String(article))}</td>
          <td>${safeTitle}</td>
          <td>${escapeHtml(item.date || '—')}</td>
          <td>${view}</td>
          <td>${open}</td>
          <td style="color: #60a5fa; font-weight: 600;">${ctr}%</td>
          <td>${cart}</td>
          <td style="color: #fbbf24; font-weight: 600;">${convCart}%</td>
          <td>${order}</td>
          <td>${buyout}</td>
          <td style="color: #4ade80; font-weight: 600;">${convBuyout}%</td>
          <td><button class="action" onclick="openSeoCardDetails(this.dataset.nmId)" data-nm-id="${escapeHtml(item.nm_id)}" style="padding:4px 8px; font-size:12px;">🔍</button></td>
        </tr>`;
      }).join('');
    }

    const selectedNmId = filterSelect?.value || 'all';
    let chartData = uniqueFunnel;
    if (selectedNmId !== 'all') {
      chartData = uniqueFunnel.filter(x => String(x.nm_id) === String(selectedNmId));
    }

    const totals = chartData.reduce((sum, item) => {
      sum.views += Number(item.view_count) || 0;
      sum.opens += Number(item.open_count) || 0;
      sum.carts += Number(item.cart_count) || 0;
      sum.orders += Number(item.order_count) || 0;
      sum.orderSum += Number(item.order_sum) || 0;
      sum.buyouts += Number(item.buyout_count) || 0;
      sum.cancels += Number(item.cancel_count) || 0;
      return sum;
    }, { views: 0, opens: 0, carts: 0, orders: 0, orderSum: 0, buyouts: 0, cancels: 0 });
    const summary = document.getElementById('seo_summary');
    if (summary) {
      const ctr = totals.views ? totals.opens / totals.views * 100 : 0;
      const cartConversion = totals.opens ? totals.carts / totals.opens * 100 : 0;
      const buyoutRate = totals.orders ? totals.buyouts / totals.orders * 100 : 0;
      const cards = [
        ['Просмотры карточек', totals.views.toLocaleString('ru-RU')],
        ['Переходы', totals.opens.toLocaleString('ru-RU')],
        ['CTR', `${ctr.toFixed(1)} %`],
        ['Добавления в корзину', totals.carts.toLocaleString('ru-RU')],
        ['Конверсия в корзину', `${cartConversion.toFixed(1)} %`],
        ['Заказы WB', totals.orders.toLocaleString('ru-RU')],
      ['Сумма заказов воронки (оценка, не выплата)', `${totals.orderSum.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`],
        ['Выкупы', totals.buyouts.toLocaleString('ru-RU')],
        ['Отмены', totals.cancels.toLocaleString('ru-RU')],
        ['Выкупы / заказы', `${buyoutRate.toFixed(1)} %`],
      ];
      summary.innerHTML = cards.map(([label, value]) => `<div class="box"><div class="label">${label}</div><div class="value">${value}</div></div>`).join('');
    }

    const allDates = [];
    let d = new Date(fromDate);
    const end = new Date(toDate);
    while (d <= end) {
      allDates.push(_toDateStr(d));
      d.setDate(d.getDate() + 1);
    }

    const metric = document.getElementById('seo_chart_metric')?.value || 'view_count';
    const metricNames = {
      view_count: 'Показы', open_count: 'Переходы', cart_count: 'Добавления в корзину',
      order_count: 'Заказы воронки', buyout_count: 'Выкупы воронки',
      ctr: 'CTR, %', cart_conversion: 'Конверсия в корзину, %'
    };
    const daily = new Map(allDates.map(date => [date, { views: 0, opens: 0, carts: 0, orders: 0, buyouts: 0 }]));
    chartData.forEach(item => {
      const row = daily.get(item.date);
      if (!row) return;
      row.views += Number(item.view_count) || 0;
      row.opens += Number(item.open_count) || 0;
      row.carts += Number(item.cart_count) || 0;
      row.orders += Number(item.order_count) || 0;
      row.buyouts += Number(item.buyout_count) || 0;
    });
    const metricValues = allDates.map(date => {
      const row = daily.get(date);
      if (metric === 'ctr') return row.views ? +(row.opens / row.views * 100).toFixed(2) : 0;
      if (metric === 'cart_conversion') return row.opens ? +(row.carts / row.opens * 100).toFixed(2) : 0;
      const field = ({ view_count: 'views', open_count: 'opens', cart_count: 'carts', order_count: 'orders', buyout_count: 'buyouts' })[metric];
      return field ? row[field] : 0;
    });

    if (chartFunnel) { chartFunnel.destroy(); chartFunnel = null; }
    const ctxFunnel = document.getElementById('chart_funnel');

    if (ctxFunnel && allDates.length > 0) {
      chartFunnel = new Chart(ctxFunnel, {
        type: 'line',
        data: {
          labels: allDates,
          datasets: [{ label: metricNames[metric] || 'Показы', data: metricValues,
            borderColor: '#a78bfa', backgroundColor: 'rgba(167, 139, 250, 0.13)',
            tension: 0.28, fill: true, pointRadius: 2, pointHoverRadius: 5 }]
        },
        options: {
          responsive: true,
          interaction: { mode: 'index', intersect: false },
          plugins: {
              legend: { labels: { color: '#fff' } },
            tooltip: {
              mode: 'index',
              intersect: false,
              callbacks: {
                label: function(context) {
                  let label = context.dataset.label || '';
                  if (label) label += ': ';
                  if (context.parsed.y !== null) label += context.parsed.y;
                  return label;
                }
              }
            }
          },
          scales: {
            x: { ticks: { color: '#888' } },
            y: { ticks: { color: '#888', callback: value => metric.includes('conversion') || metric === 'ctr' ? `${value}%` : value.toLocaleString('ru-RU') }, beginAtZero: true }
          }
        }
      });
    }

  } catch (error) {
    console.error('Ошибка SEO:', error);
    table.innerHTML = `<tr><td colspan="12" style="text-align:center;padding:20px;color:#f87171;">Ошибка: ${escapeHtml(error.message)}</td></tr>`;
  }
}

function loadSeoData() {
  return renderSeoDashboard();
}

function spreadsheetMlEscape(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function wbMoscowTimestampBounds(from, to) {
  return {
    from: new Date(`${from}T00:00:00+03:00`).toISOString(),
    to: new Date(`${to}T23:59:59.999+03:00`).toISOString(),
  };
}

function spreadsheetMlSheet(name, period, columns, rows, widths) {
  const cells = row => row.map(value => {
    const numeric = typeof value === 'number' && Number.isFinite(value);
    return '<Cell><Data ss:Type="' + (numeric ? 'Number' : 'String') + '">' + spreadsheetMlEscape(value) + '</Data></Cell>';
  }).join('');
  const header = columns.map(value => '<Cell ss:StyleID="Header"><Data ss:Type="String">' + spreadsheetMlEscape(value) + '</Data></Cell>').join('');
  return '<Worksheet ss:Name="' + spreadsheetMlEscape(name) + '"><Table>' + widths.map(width => '<Column ss:Width="' + width + '"/>').join('') +
    '<Row><Cell ss:MergeAcross="' + Math.max(0, columns.length - 1) + '" ss:StyleID="Title"><Data ss:Type="String">' + spreadsheetMlEscape(name + ' · ' + period) + '</Data></Cell></Row>' +
    '<Row>' + header + '</Row>' + rows.map(row => '<Row>' + cells(row) + '</Row>').join('') +
    '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>2</SplitHorizontal><TopRowBottomPane>2</TopRowBottomPane></WorksheetOptions></Worksheet>';
}

function wbReportPrivateValue(isAvailable, value) {
  return isAvailable ? value : 'Закрыто · нужен защищённый вход';
}

async function generateWbReport() {
  const content = document.getElementById('wb-reports-content');
  if (!content) return;
  content.textContent = 'Формирую Excel-книгу…';
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const from = document.getElementById('wb-reports-from')?.value;
    const to = document.getElementById('wb-reports-to')?.value;
    if (!from || !to) throw new Error('Укажите обе даты отчёта');
    if (from > to) throw new Error('Начало периода позже его окончания');
    const timestampBounds = wbMoscowTimestampBounds(from, to);
    const [funnel, cards, prices] = await Promise.all([
      selectAllRows(sb.from('wb_funnel').select('*').gte('date', from).lte('date', to).order('date', { ascending: true })),
      selectAllRows(sb.from('wb_cards').select('nm_id, title, vendor_code')),
      selectAllRows(sb.from('wb_prices').select('nm_id,price,discount,discounted_price,club_discount,min_price,max_price,discounted_min_price,discounted_max_price').order('nm_id', { ascending: true })),
    ]);
    const cardMap = new Map(cards.map(card => [String(card.nm_id), card]));
    const sheets = [];
    if (funnel.length) {
      const columns = ['Дата', 'ID карточки WB', 'Артикул РУСИЧЪ', 'Название', 'Показы', 'Переходы', 'Корзины', 'Заказы воронки', 'Сумма заказов воронки, ₽', 'Выкупы воронки', 'Отмены', 'Средняя цена, ₽'];
      const rows = funnel.map(item => {
        const card = cardMap.get(String(item.nm_id)) || {};
        return [item.date, String(item.nm_id || ''), internalMarketplaceArticle(card.vendor_code, item.nm_id), card.title, Number(item.view_count) || 0, Number(item.open_count) || 0, Number(item.cart_count) || 0, Number(item.order_count) || 0, Number(item.order_sum) || 0, Number(item.buyout_count) || 0, Number(item.cancel_count) || 0, Number(item.avg_price) || 0];
      });
      sheets.push(spreadsheetMlSheet('Воронка WB', from + ' — ' + to + ' · сумма заказов не равна выплате', columns, rows, [92, 100, 145, 300, 90, 90, 90, 105, 150, 100, 90, 120]));
    }
    if (prices.length) {
      const priceColumns = ['ID карточки WB', 'Артикул РУСИЧЪ', 'Название', 'Цена от, ₽', 'Цена до, ₽', 'Скидка, %', 'Цена со скидкой от, ₽', 'Цена со скидкой до, ₽', 'Скидка клуба, %'];
      const priceRows = prices.map(row => {
        const card = cardMap.get(String(row.nm_id)) || {};
        return [String(row.nm_id || ''), internalMarketplaceArticle(card.vendor_code, row.nm_id), card.title, row.min_price ?? row.price, row.max_price ?? row.price, row.discount, row.discounted_min_price ?? row.discounted_price, row.discounted_max_price ?? row.discounted_price, row.club_discount];
      });
      sheets.push(spreadsheetMlSheet('Цены WB', 'Текущие цены по диапазону размеров; не финансовый отчёт', priceColumns, priceRows, [100, 145, 260, 100, 100, 90, 150, 150, 120]));
    }
    let financeCount = 0;
    let adsCount = 0;
    let financeReports = [];
    let financeDetails = [];
    let adMetrics = [];
    let financeReadable = false;
    let adsReadable = false;
    let promotionReadable = false;
    try {
      const [reports, details] = await Promise.all([
        selectAllRows(sb.from('wb_finance_reports').select('report_id:report_id::text,report_type,date_from,date_to,currency,retail_amount_sum,for_pay_sum,delivery_service_sum,paid_storage_sum,paid_acceptance_sum,penalty_sum,deduction_sum,additional_payment_sum,bank_payment_sum').gte('date_from', from).lte('date_to', to).eq('report_type', 1).order('date_from').order('report_id')),
        selectAllRows(sb.from('wb_finance_details').select('rrd_id:rrd_id::text,report_id:report_id::text,nm_id,vendor_code,title,document_type,quantity,retail_amount,for_pay,acquiring_fee,delivery_service,penalty,additional_payment,paid_storage,deduction,paid_acceptance,sale_date').gte('sale_date', from).lte('sale_date', to).order('sale_date').order('rrd_id')),
      ]);
      financeReports = reports;
      financeDetails = details;
      financeCount = details.length;
      financeReadable = true;
      const reportColumns = ['ID отчёта', 'С даты', 'По дату', 'Оборот, ₽', 'К перечислению за товары, ₽', 'Логистика, ₽', 'Хранение, ₽', 'Приёмка, ₽', 'Штрафы, ₽', 'Удержания, ₽', 'Доп. начисления, ₽', 'Фактически к перечислению, ₽'];
      const reportRows = reports.map(row => [String(row.report_id), row.date_from, row.date_to, Number(row.retail_amount_sum) || 0, Number(row.for_pay_sum) || 0, Number(row.delivery_service_sum) || 0, Number(row.paid_storage_sum) || 0, Number(row.paid_acceptance_sum) || 0, Number(row.penalty_sum) || 0, Number(row.deduction_sum) || 0, Number(row.additional_payment_sum) || 0, Number(row.bank_payment_sum) || 0]);
      if (reports.length) sheets.push(spreadsheetMlSheet('Финансы · сводки', from + ' — ' + to + ' · только общие отчёты WB типа 1', reportColumns, reportRows, [110, 90, 90, 110, 160, 110, 110, 110, 100, 110, 140, 160]));
      const detailColumns = ['Дата', 'ID карточки WB', 'Артикул РУСИЧЪ', 'Название', 'Документ', 'Кол-во', 'Оборот, ₽', 'К перечислению, ₽', 'Эквайринг, ₽', 'Логистика, ₽', 'Штраф, ₽', 'Хранение, ₽', 'Удержание, ₽', 'Приёмка, ₽', 'Доп. начисление, ₽', 'ID отчёта', 'ID операции'];
      const detailRows = details.map(row => [row.sale_date, String(row.nm_id || ''), internalMarketplaceArticle(row.vendor_code, row.nm_id), row.title, row.document_type, Number(row.quantity) || 0, Number(row.retail_amount) || 0, Number(row.for_pay) || 0, Number(row.acquiring_fee) || 0, Number(row.delivery_service) || 0, Number(row.penalty) || 0, Number(row.paid_storage) || 0, Number(row.deduction) || 0, Number(row.paid_acceptance) || 0, Number(row.additional_payment) || 0, row.report_id, row.rrd_id]);
      if (details.length) sheets.push(spreadsheetMlSheet('Финансы · операции', from + ' — ' + to + ' · фактические строки WB', detailColumns, detailRows, [90, 100, 140, 240, 150, 70, 105, 130, 105, 105, 95, 100, 100, 100, 120]));
    } catch (privateError) {
      console.info('Private WB finance data is not available for export:', privateError?.message || privateError);
    }
    try {
      const ads = await selectAllRows(sb.from('wb_advertising_metrics').select('advert_id,nm_id,date,placement,conversion_type,views,clicks,ctr,cpc,spend,add_to_cart,orders,conversion_rate,units,attributed_sales,canceled,avg_position,drr_percent').gte('date', from).lte('date', to).order('date', { ascending: true }));
      adMetrics = ads;
      adsCount = ads.length;
      adsReadable = true;
      if (ads.length) {
        const columns = ['Дата', 'Кампания', 'ID карточки WB', 'Размещение', 'Атрибуция', 'Показы', 'Клики', 'CTR, %', 'CPC, ₽', 'Расход, ₽', 'Корзины', 'Заказы', 'Конверсия, %', 'Шт.', 'Атрибутированный оборот, ₽', 'Отмены', 'Позиция', 'ДРР, %'];
        const rows = ads.map(row => [row.date, String(row.advert_id || ''), String(row.nm_id || ''), row.placement, row.conversion_type, Number(row.views) || 0, Number(row.clicks) || 0, Number(row.ctr) || 0, Number(row.cpc) || 0, Number(row.spend) || 0, Number(row.add_to_cart) || 0, Number(row.orders) || 0, Number(row.conversion_rate) || 0, Number(row.units) || 0, Number(row.attributed_sales) || 0, Number(row.canceled) || 0, Number(row.avg_position) || 0, Number(row.drr_percent) || 0]);
        sheets.push(spreadsheetMlSheet('Реклама WB', from + ' — ' + to + ' · атрибуция показана отдельными строками', columns, rows, [90, 100, 100, 110, 120, 80, 80, 90, 90, 105, 85, 75, 110, 70, 160, 75, 90, 90]));
      }
    } catch (privateError) {
      console.info('Private WB advertising data is not available for export:', privateError?.message || privateError);
    }
    try {
      const [spendRows, topupRows, balances, budgets, limits] = await Promise.all([
        selectAllRows(sb.from('wb_promotion_spend').select('event_id,event_at,advert_id,campaign_name,amount,currency,payment_type').gte('event_at', timestampBounds.from).lte('event_at', timestampBounds.to).order('event_at', { ascending: true })),
        selectAllRows(sb.from('wb_promotion_topups').select('event_id,event_at,amount,currency,payment_type,status_id,card_status').gte('event_at', timestampBounds.from).lte('event_at', timestampBounds.to).order('event_at', { ascending: true })),
        selectAllRows(sb.from('wb_promotion_balances').select('snapshot_at,currency,balance,settlement_net,bonus').order('snapshot_at', { ascending: false }).limit(1)),
        selectAllRows(sb.from('wb_promotion_budgets').select('advert_id,currency,budget_total,updated_at')),
        selectAllRows(sb.from('wb_promotion_daily_limits').select('advert_id,enabled,daily_limit_minor,spent_today_minor,currency,valid,required_limit_minor')),
      ]);
      promotionReadable = true;
      const paymentRows = [
        ...spendRows.map(row => [row.event_at, 'Списание WB', String(row.advert_id || ''), row.campaign_name, Number(row.amount) || 0, row.currency || 'RUB', row.payment_type || '']),
        ...topupRows.map(row => [row.event_at, 'Пополнение', '', 'Баланс продвижения', Number(row.amount) || 0, row.currency || 'RUB', row.card_status || row.status_id || row.payment_type || '']),
      ].sort((a, b) => String(a[0] || '').localeCompare(String(b[0] || '')));
      if (paymentRows.length) sheets.push(spreadsheetMlSheet('Реклама · платежи', from + ' — ' + to + ' · списания и пополнения показаны отдельно', ['Дата', 'Операция', 'ID кампании', 'Кампания', 'Сумма', 'Валюта', 'Тип / статус'], paymentRows, [140, 110, 110, 220, 110, 80, 120]));
      const campaignRows = budgets.map(row => {
        const cap = limits.find(item => String(item.advert_id) === String(row.advert_id));
        return [String(row.advert_id), row.currency || 'RUB', Number(row.budget_total) || 0, cap?.enabled ? 'Включён' : 'Выключен / нет данных', cap ? Number(cap.daily_limit_minor || 0) / 100 : '', cap ? Number(cap.spent_today_minor || 0) / 100 : '', cap?.valid === false ? 'Проверьте лимит' : ''];
      });
      if (balances.length || campaignRows.length) {
        const balanceRows = balances.map(row => ['Баланс кабинета', row.snapshot_at, row.currency || 'RUB', Number(row.balance) || 0, Number(row.settlement_net) || 0, Number(row.bonus) || 0]);
        const campaignSheetRows = campaignRows.map(row => ['Кампания ' + row[0], row[3], row[1], row[2], row[4], row[5], row[6]]);
        sheets.push(spreadsheetMlSheet('Реклама · баланс и бюджет', from + ' — ' + to + ' · дневные лимиты WB хранятся в API в копейках, пересчитаны в валюту', ['Показатель', 'Источник / период', 'Валюта', 'Бюджет / баланс', 'Ставка / статус', 'Лимит в день', 'Комментарий'], [...balanceRows, ...campaignSheetRows], [180, 160, 80, 130, 130, 110, 160]));
      }
    } catch (privateError) {
      console.info('Private WB Promotion financial data is not available for export:', privateError?.message || privateError);
    }
    try {
      const requestCounts = await selectAllRows(sb.from('wb_customer_service_summary').select('period_date,questions_unanswered,questions_unanswered_today,feedbacks_unanswered,feedbacks_unanswered_today,has_new_questions,has_new_feedbacks,incoming_buyer_messages,updated_at').gte('period_date', from).lte('period_date', to).order('period_date', { ascending: true }));
      if (requestCounts.length) {
        const columns = ['Дата', 'Вопросы без ответа', 'Вопросы без ответа сегодня', 'Отзывы без ответа', 'Отзывы без ответа сегодня', 'Есть новые вопросы', 'Есть новые отзывы', 'Входящие сообщения WB', 'Синхронизировано'];
        const rows = requestCounts.map(row => [row.period_date, Number(row.questions_unanswered) || 0, Number(row.questions_unanswered_today) || 0, Number(row.feedbacks_unanswered) || 0, Number(row.feedbacks_unanswered_today) || 0, row.has_new_questions ? 'Да' : 'Нет', row.has_new_feedbacks ? 'Да' : 'Нет', Number(row.incoming_buyer_messages) || 0, row.updated_at]);
        sheets.push(spreadsheetMlSheet('Обращения покупателей', from + ' — ' + to + ' · только безопасные счётчики, без персональных данных', columns, rows, [90, 130, 170, 130, 170, 120, 120, 140, 160]));
      }
    } catch (summaryError) {
      console.info('WB customer-service counts are not available for export:', summaryError?.message || summaryError);
    }
    try {
      const ownerAuth = typeof getWbAnalyticsAuthorization === 'function'
        ? await getWbAnalyticsAuthorization(sb)
        : { authorized: false };
      if (!ownerAuth.authorized) throw new Error('Владелец не вошёл в защищённую аналитику');
      const [records, messages] = await Promise.all([
        selectAllRows(sb.from('wb_customer_service_records').select('record_type,created_at,nm_id,vendor_code,product_name,rating,body,pros,cons').gte('created_at', `${from}T00:00:00+03:00`).lte('created_at', `${to}T23:59:59+03:00`).order('created_at', { ascending: true })),
        selectAllRows(sb.from('wb_buyer_chat_event_digests').select('event_date,chat_hash,sender,message_text').gte('event_date', from).lte('event_date', to).in('sender', ['client', 'seller']).order('event_date', { ascending: true })),
      ]);
      if (records.length) {
        const columns = ['Дата', 'Тип', 'ID карточки WB', 'Артикул РУСИЧЪ', 'Товар', 'Оценка', 'Обращение', 'Плюсы', 'Минусы'];
        const rows = records.map(row => [row.created_at, row.record_type === 'question' ? 'Вопрос' : 'Отзыв', String(row.nm_id || ''), internalMarketplaceArticle(row.vendor_code, row.nm_id), row.product_name, row.rating, row.body, row.pros, row.cons]);
        sheets.push(spreadsheetMlSheet('Вопросы и отзывы WB', from + ' — ' + to + ' · приватно, контакты и имена исключены', columns, rows, [150, 100, 100, 140, 220, 80, 320, 220, 220]));
      }
      const chatRows = messages.filter(row => row.message_text).map(row => [row.event_date, row.chat_hash, row.sender === 'client' ? 'Покупатель' : 'Продавец', row.message_text]);
      if (chatRows.length) sheets.push(spreadsheetMlSheet('Чаты WB', from + ' — ' + to + ' · приватно, ID чатов заменены хешем', ['Дата', 'Чат', 'Отправитель', 'Сообщение'], chatRows, [100, 100, 120, 420]));
    } catch (customerPrivateError) {
      console.info('Private WB questions and chats are not available for export:', customerPrivateError?.message || customerPrivateError);
    }
    try {
      const dailyStatistics = await selectAllRows(sb.from('wb_statistics_daily').select('period_date,source,row_count,cancel_count,return_count,preliminary_price_sum,updated_at').gte('period_date', from).lte('period_date', to).order('period_date', { ascending: true }));
      if (dailyStatistics.length) {
        const columns = ['Дата', 'Источник', 'Строк', 'Отмены', 'Возвраты', 'Предварительная сумма, ₽', 'Обновлено'];
        const rows = dailyStatistics.map(row => [row.period_date, row.source === 'orders' ? 'Основной отчёт · заказы' : 'Основной отчёт · продажи', Number(row.row_count) || 0, Number(row.cancel_count) || 0, Number(row.return_count) || 0, Number(row.preliminary_price_sum) || 0, row.updated_at]);
        sheets.push(spreadsheetMlSheet('Статистика WB', from + ' — ' + to + ' · предварительные суммы; не итоговый расчёт', columns, rows, [90, 190, 80, 90, 90, 160, 160]));
      }
    } catch (statisticsError) {
      console.info('WB Statistics aggregates are not available for export:', statisticsError?.message || statisticsError);
    }
    try {
      const latestSearch = await sb.from('wb_search_product_metrics').select('snapshot_date').lte('snapshot_date', to).order('snapshot_date', { ascending: false }).limit(1).maybeSingle();
      if (latestSearch.error) throw latestSearch.error;
      if (latestSearch.data?.snapshot_date) {
        const searchRows = await selectAllRows(sb.from('wb_search_product_metrics').select('nm_id,title,vendor_code,is_advertised,rating,feedback_rating,price_min,price_max,avg_position,avg_position_dynamic,median_position,visibility,open_card,add_to_cart,open_to_cart,orders,cart_to_order,currency').eq('snapshot_date', latestSearch.data.snapshot_date).order('avg_position', { ascending: true }));
        const columns = ['Снимок', 'ID карточки WB', 'Артикул РУСИЧЪ', 'Название', 'Продвигается', 'Рейтинг карточки', 'Рейтинг отзывов', 'Цена от', 'Цена до', 'Средняя позиция', 'Динамика позиции', 'Медианная позиция', 'Видимость', 'Переходы', 'Корзины', 'Переход → корзина', 'Заказы', 'Корзина → заказ', 'Валюта'];
        const rows = searchRows.map(row => [latestSearch.data.snapshot_date, String(row.nm_id || ''), internalMarketplaceArticle(row.vendor_code, row.nm_id), row.title, row.is_advertised ? 'Да' : 'Нет', row.rating, row.feedback_rating, row.price_min, row.price_max, row.avg_position, row.avg_position_dynamic, row.median_position, row.visibility, row.open_card, row.add_to_cart, row.open_to_cart, row.orders, row.cart_to_order, row.currency || 'RUB']);
        if (rows.length) sheets.push(spreadsheetMlSheet('Поиск и позиции WB', 'Срез ' + latestSearch.data.snapshot_date + ' · подписка Jam; динамика и охват из Search Report', columns, rows, [90, 100, 145, 240, 90, 100, 110, 90, 90, 110, 110, 110, 100, 90, 90, 120, 80, 120, 70]));
        const searchQueries = await selectAllRows(sb.from('wb_search_queries').select('nm_id,search_text,product_title,vendor_code,frequency,frequency_dynamic,week_frequency,avg_position,avg_position_dynamic,open_card,add_to_cart,orders,currency').eq('snapshot_date', latestSearch.data.snapshot_date).order('orders', { ascending: false }));
        if (searchQueries.length) {
          const queryColumns = ['Снимок', 'ID карточки WB', 'Поисковый запрос', 'Товар', 'Артикул РУСИЧЪ', 'Частота', 'Динамика частоты', 'Частота за неделю', 'Средняя позиция', 'Динамика позиции', 'Переходы', 'Корзины', 'Заказы', 'Валюта'];
          const queryRows = searchQueries.map(row => [latestSearch.data.snapshot_date, String(row.nm_id || ''), row.search_text, row.product_title, internalMarketplaceArticle(row.vendor_code, row.nm_id), row.frequency, row.frequency_dynamic, row.week_frequency, row.avg_position, row.avg_position_dynamic, row.open_card, row.add_to_cart, row.orders, row.currency || 'RUB']);
          sheets.push(spreadsheetMlSheet('Поисковые запросы WB', 'Top-запросы по товарам из WB Search Report · срез ' + latestSearch.data.snapshot_date, queryColumns, queryRows, [90, 100, 220, 240, 145, 90, 120, 110, 110, 110, 90, 90, 90, 70]));
        }
      }
    } catch (searchError) {
      console.info('WB Search Report is not available for export:', searchError?.message || searchError);
    }
    if (!sheets.length) throw new Error('За выбранный период нет данных для отчёта');
    const funnelTotals = funnel.reduce((sum, row) => {
      sum.views += Number(row.view_count) || 0; sum.clicks += Number(row.open_count) || 0;
      sum.carts += Number(row.cart_count) || 0; sum.orders += Number(row.order_count) || 0;
      sum.orderAmount += Number(row.order_sum) || 0; sum.buyouts += Number(row.buyout_count) || 0;
      sum.cancels += Number(row.cancel_count) || 0; return sum;
    }, { views: 0, clicks: 0, carts: 0, orders: 0, orderAmount: 0, buyouts: 0, cancels: 0 });
    const latestReport = [...financeReports].sort((a, b) => String(b.date_to || '').localeCompare(String(a.date_to || '')))[0];
    const financeTotal = (key) => financeReports.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    // WB may return separate direct and associated attribution rows. Never add
    // both as if they were independent sales or advertising expenses.
    const directAdMetrics = adMetrics.filter(row => row.conversion_type === 'direct');
    const associatedAdMetrics = adMetrics.filter(row => row.conversion_type === 'attributed' || row.conversion_type === 'associated');
    const adTotal = (key) => directAdMetrics.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    const associatedAdTotal = (key) => associatedAdMetrics.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    const summaryRows = [
      ['Период отчёта', from + ' — ' + to, 'Заданный пользователем период'],
      ['Показы карточек', funnelTotals.views, 'Воронка WB; накопленные дневные показатели'],
      ['Переходы в карточки', funnelTotals.clicks, 'Воронка WB'],
      ['Добавления в корзину', funnelTotals.carts, 'Воронка WB'],
      ['Заказы воронки, шт.', funnelTotals.orders, 'Не равно фактическим продажам или выплате'],
      ['Сумма заказов воронки, ₽', funnelTotals.orderAmount, 'Оценка WB; не складывать с фактической выплатой'],
      ['Выкупы воронки, шт.', funnelTotals.buyouts, 'Аналитическая воронка; сверяйте с финансовым отчётом'],
      ['Отмены воронки, шт.', funnelTotals.cancels, 'Аналитическая воронка'],
      ['Доступ к финансовым сводкам', financeReadable ? 'Доступны' : 'Закрыт', financeReadable ? 'Чтение разрешено' : 'Таблицы защищены; значения ниже не подменены нулями'],
      ['Отчётов о реализации, шт.', wbReportPrivateValue(financeReadable, financeReports.length), 'Общие финансовые отчёты WB типа 1'],
      ['К перечислению по сводкам, ₽', wbReportPrivateValue(financeReadable, financeTotal('bank_payment_sum')), 'Сумма банковских выплат по отчётам за период'],
      ['Оборот по финансовым сводкам, ₽', wbReportPrivateValue(financeReadable, financeTotal('retail_amount_sum')), 'Фактические финансовые отчёты WB'],
      ['Логистика, ₽', wbReportPrivateValue(financeReadable, financeTotal('delivery_service_sum')), 'Финансовые отчёты WB'],
      ['Штрафы, ₽', wbReportPrivateValue(financeReadable, financeTotal('penalty_sum')), 'Финансовые отчёты WB'],
      ['Удержания, ₽', wbReportPrivateValue(financeReadable, financeTotal('deduction_sum')), 'Финансовые отчёты WB'],
      ['Хранение, ₽', wbReportPrivateValue(financeReadable, financeTotal('paid_storage_sum')), 'Финансовые отчёты WB'],
      ['Доступ к рекламной статистике', adsReadable ? 'Доступна' : 'Закрыта', adsReadable ? 'Чтение разрешено' : 'Таблицы защищены; значения ниже не подменены нулями'],
      ['Расход на рекламу, ₽', wbReportPrivateValue(adsReadable, adTotal('spend')), 'Прямые метрики; атрибуция не суммируется повторно'],
      ['Атрибутированные продажи рекламы, ₽', wbReportPrivateValue(adsReadable, adTotal('attributed_sales')), 'Только прямая атрибуция; не прибавляется к выплатам WB'],
      ['Ассоциированный оборот рекламы, ₽', wbReportPrivateValue(adsReadable, associatedAdTotal('attributed_sales')), 'Отдельная атрибуция; не складывайте с прямыми продажами'],
      ['Строк финансовых операций', wbReportPrivateValue(financeReadable, financeDetails.length), 'Детализация вынесена на отдельный лист'],
      ['Строк рекламных метрик', wbReportPrivateValue(adsReadable, adMetrics.length), 'Детализация вынесена на отдельный лист'],
      ['Доступ к балансу и платежам продвижения', promotionReadable ? 'Доступен' : 'Закрыт', promotionReadable ? 'Чтение разрешено' : 'Таблицы защищены от публичного ключа'],
      ['Последний конец фин. отчёта', wbReportPrivateValue(financeReadable, latestReport?.date_to || 'Нет данных'), latestReport ? 'Сводные суммы выше агрегированы по выгруженным общим отчётам' : 'За период сводки WB не найдены'],
    ];
    sheets.unshift(spreadsheetMlSheet('Сводка', from + ' — ' + to + ' · сначала прочитайте примечания в третьем столбце', ['Показатель', 'Значение', 'Как читать'], summaryRows, [230, 165, 430]));
    const xml = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Styles><Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#402D52" ss:Pattern="Solid"/></Style><Style ss:ID="Title"><Font ss:Bold="1" ss:Color="#FFFFFF" ss:Size="12"/><Interior ss:Color="#402D52" ss:Pattern="Solid"/></Style></Styles>' + sheets.join('') + '</Workbook>';
    const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wb-analytics-' + from + '-' + to + '.xls';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    content.textContent = 'Excel-книга готова · листов: ' + sheets.length + ' · воронка: ' + funnel.length + ' строк · финансы: ' + (financeReadable ? financeCount + ' операций' : 'закрыты') + ' · реклама: ' + (adsReadable ? adsCount + ' строк' : 'закрыта') + ' · ' + (promotionReadable ? 'платежи продвижения включены' : 'платежи продвижения закрыты') + '. Сводки книги отмечают недоступные защищённые разделы; заказы воронки не являются выплатой WB.';
  } catch (error) {
    content.textContent = 'Не удалось сформировать отчёт: ' + error.message;
  }
}

/* ---------- СТАРТ ПРИЛОЖЕНИЯ ---------- */
