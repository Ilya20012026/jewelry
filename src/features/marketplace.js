async function renderWbStocks() {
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

    if (wbStocks.length === 0) {
      table.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет данных о товарах на Wildberries</td></tr>';
      return;
    }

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
      const title = card?.title || null;
      const article = card?.vendor_code || wbItem.article || '—';
      const displayName = title || `Товар WB: ${wbItem.nm_id}`;

      let product = null;
      if (article !== '—') {
        product = (data.products || []).find(p =>
          p.article && String(p.article).toLowerCase() === String(article).toLowerCase()
        );
      }

      const stockItems = product ? (data.stock || []).filter(item =>
        String(item.productId) === String(product.id) ||
        (item.productId == null && item.productName === product.name)
      ) : [];
      const myStockQty = stockItems.reduce((sum, item) => sum + (Number(item.remaining) || 0), 0);
      const myStockValue = RusichAccounting.sumMoney(stockItems.map(item =>
        RusichAccounting.remainingInventoryValue(item.remaining, item.costPerUnit, item.remainingValue) || 0
      )) || 0;
      const cost = myStockQty > 0 ? myStockValue / myStockQty : 0;

      const fbsQty = wbItem.fbs_quantity || 0;
      const fboQty = wbItem.fbo_quantity || 0;
      const wbTotal = fbsQty + fboQty;

      let status = '', statusColor = '';
      if (!product) { status = '❓ Нет изделия в РУСИЧЪ'; statusColor = 'color: #60a5fa;'; }
      else if (wbTotal > myStockQty) { status = '⚠️ На WB больше'; statusColor = 'color: #f87171;'; }
      else if (wbTotal < myStockQty) { status = '⚠️ В РУСИЧЪ больше'; statusColor = 'color: #fbbf24;'; }
      else { status = '✅ ОК'; statusColor = 'color: #4ade80;'; }

      html += `
        <tr>
          <td>${escapeHtml(displayName)}</td>
          <td>${escapeHtml(article)}</td>
          <td>${fbsQty}</td>
          <td>${fboQty}</td>
          <td>${wbTotal}</td>
          <td>${myStockQty}</td>
          <td>${fmt(cost)} ₽</td>
          <td style="${statusColor} font-weight: 600;">${status}</td>
        </tr>
      `;
    });
    table.innerHTML = html;
  } catch (error) {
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

    // ВОТ ЗДЕСЬ СОЗДАЕТСЯ cardMap ДО ТОГО, КАК ОН ИСПОЛЬЗУЕТСЯ
    const cardMap = {};
    cards.forEach(c => { cardMap[String(c.nm_id)] = c; });

    const promotionTable = document.getElementById('finance-promotions-table');
    if (promotionTable) promotionTable.innerHTML = promotions.length
      ? promotions.map(promo => `<tr><td>${escapeHtml(promo.name || '—')}</td><td>${escapeHtml(promo.start_date || '—')}</td><td>${escapeHtml(promo.end_date || '—')}</td><td>${promo.in_action ? 'Активна' : 'Запланирована / завершена'}</td><td>${escapeHtml(promo.description || '—')}</td></tr>`).join('')
      : '<tr><td colspan="5" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет сохранённых акций WB</td></tr>';

    const priceTable = document.getElementById('finance-prices-table');
    if (priceTable) priceTable.innerHTML = prices.length
      ? prices.map(price => {
        const card = cardMap[String(price.nm_id)];
        return `<tr><td>${escapeHtml(card?.vendor_code || price.nm_id || '—')}</td><td>${fmt(price.price)} ₽</td><td>${fmt(price.discount, 1)} %</td><td>${fmt(price.discounted_price)} ₽</td><td>${fmt(price.club_discount, 1)} %</td><td>—</td></tr>`;
      }).join('')
      : '<tr><td colspan="6" style="text-align:center;padding:20px;color:rgba(255,255,255,0.5);">Нет сохранённых цен WB</td></tr>';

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
          <td>${escapeHtml(cardMap[String(row.nm_id)]?.vendor_code || row.nm_id || '—')}</td>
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
  if (content) content.textContent = 'Выберите период и сформируйте CSV-выгрузку по накопленной воронке WB.';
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
        const article = card?.vendor_code || item.nm_id || '—';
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
        ['Сумма заказов', `${totals.orderSum.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`],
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

    const getSum = (field) => allDates.map(dateStr => {
      return chartData
        .filter(x => x.date === dateStr)
        .reduce((s, x) => s + (+x[field] || 0), 0);
    });

    const views = getSum('view_count');
    const opens = getSum('open_count');
    const carts = getSum('cart_count');
    const orders = getSum('order_count');
    const buyouts = getSum('buyout_count');

    if (chartFunnel) { chartFunnel.destroy(); chartFunnel = null; }
    const ctxFunnel = document.getElementById('chart_funnel');

    if (ctxFunnel && allDates.length > 0) {
      chartFunnel = new Chart(ctxFunnel, {
        type: 'line',
        data: {
          labels: allDates,
          datasets: [
            { label: 'Показы', data: views, borderColor: '#a78bfa', backgroundColor: 'rgba(167, 139, 250, 0.1)', tension: 0.3, fill: true },
            { label: 'Клики', data: opens, borderColor: '#60a5fa', tension: 0.3, fill: false },
            { label: 'В корзину', data: carts, borderColor: '#fbbf24', tension: 0.3, fill: false },
            { label: 'Заказы', data: orders, borderColor: '#f97316', tension: 0.3, fill: false },
            { label: 'Выкупы', data: buyouts, borderColor: '#4ade80', tension: 0.3, fill: false }
          ]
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
            y: { ticks: { color: '#888' }, beginAtZero: true }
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

async function generateWbReport() {
  const content = document.getElementById('wb-reports-content');
  if (!content) return;
  content.textContent = 'Формирую выгрузку воронки…';
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const from = document.getElementById('wb-reports-from')?.value;
    const to = document.getElementById('wb-reports-to')?.value;
    if (!from || !to) throw new Error('Укажите обе даты отчёта');
    if (from > to) throw new Error('Начало периода позже его окончания');
    const [funnel, cards] = await Promise.all([
      selectAllRows(sb.from('wb_funnel').select('*').gte('date', from).lte('date', to).order('date', { ascending: true })),
      selectAllRows(sb.from('wb_cards').select('nm_id, title, vendor_code')),
    ]);
    if (!funnel.length) throw new Error('За этот период данных нет');
    const cardMap = new Map(cards.map(card => [String(card.nm_id), card]));
    const columns = ['Дата', 'Артикул WB', 'Артикул продавца', 'Название', 'Показы', 'Переходы', 'Корзины', 'Заказы', 'Сумма заказов, ₽', 'Выкупы', 'Отмены', 'Средняя цена, ₽'];
    const csvCell = value => {
      let text = String(value == null ? '' : value);
      if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    const lines = [columns, ...funnel.map(item => {
      const card = cardMap.get(String(item.nm_id)) || {};
      return [item.date, item.nm_id, card.vendor_code, card.title, item.view_count, item.open_count, item.cart_count, item.order_count, item.order_sum, item.buyout_count, item.cancel_count, item.avg_price];
    })].map(row => row.map(csvCell).join(';'));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `wb-funnel-${from}-${to}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    content.textContent = `Выгружено строк: ${funnel.length}. Это отчёт по воронке заказов и выкупов WB, не финансовый отчёт реализации.`;
  } catch (error) {
    content.textContent = `Не удалось сформировать отчёт: ${error.message}`;
  }
}

/* ---------- СТАРТ ПРИЛОЖЕНИЯ ---------- */
