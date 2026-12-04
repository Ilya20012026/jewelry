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
    if (typeof renderPrivateWbFinance === 'function') await renderPrivateWbFinance(sb, fromDate, toDate);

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
    const [funnel, cards] = await Promise.all([
      selectAllRows(sb.from('wb_funnel').select('*').gte('date', from).lte('date', to).order('date', { ascending: true })),
      selectAllRows(sb.from('wb_cards').select('nm_id, title, vendor_code')),
    ]);
    const cardMap = new Map(cards.map(card => [String(card.nm_id), card]));
    const sheets = [];
    if (funnel.length) {
      const columns = ['Дата', 'Артикул WB', 'Артикул продавца', 'Название', 'Показы', 'Переходы', 'Корзины', 'Заказы воронки', 'Сумма заказов воронки, ₽', 'Выкупы воронки', 'Отмены', 'Средняя цена, ₽'];
      const rows = funnel.map(item => {
        const card = cardMap.get(String(item.nm_id)) || {};
        return [item.date, String(item.nm_id || ''), card.vendor_code, card.title, Number(item.view_count) || 0, Number(item.open_count) || 0, Number(item.cart_count) || 0, Number(item.order_count) || 0, Number(item.order_sum) || 0, Number(item.buyout_count) || 0, Number(item.cancel_count) || 0, Number(item.avg_price) || 0];
      });
      sheets.push(spreadsheetMlSheet('Воронка WB', from + ' — ' + to + ' · сумма заказов не равна выплате', columns, rows, [92, 100, 145, 300, 90, 90, 90, 105, 150, 100, 90, 120]));
    }
    let financeCount = 0;
    let adsCount = 0;
    try {
      const [reports, details] = await Promise.all([
        selectAllRows(sb.from('wb_finance_reports').select('report_id,report_type,date_from,date_to,currency,retail_amount_sum,for_pay_sum,delivery_service_sum,paid_storage_sum,paid_acceptance_sum,penalty_sum,deduction_sum,additional_payment_sum,bank_payment_sum').gte('date_from', from).lte('date_to', to).eq('report_type', 1)),
        selectAllRows(sb.from('wb_finance_details').select('rrd_id,report_id,nm_id,vendor_code,title,document_type,quantity,retail_amount,for_pay,acquiring_fee,delivery_service,penalty,additional_payment,paid_storage,deduction,paid_acceptance,sale_date').gte('sale_date', from).lte('sale_date', to).order('sale_date', { ascending: true })),
      ]);
      financeCount = details.length;
      const reportColumns = ['ID отчёта', 'С даты', 'По дату', 'Оборот, ₽', 'К перечислению за товары, ₽', 'Логистика, ₽', 'Хранение, ₽', 'Приёмка, ₽', 'Штрафы, ₽', 'Удержания, ₽', 'Доп. начисления, ₽', 'Фактически к перечислению, ₽'];
      const reportRows = reports.map(row => [String(row.report_id), row.date_from, row.date_to, Number(row.retail_amount_sum) || 0, Number(row.for_pay_sum) || 0, Number(row.delivery_service_sum) || 0, Number(row.paid_storage_sum) || 0, Number(row.paid_acceptance_sum) || 0, Number(row.penalty_sum) || 0, Number(row.deduction_sum) || 0, Number(row.additional_payment_sum) || 0, Number(row.bank_payment_sum) || 0]);
      if (reports.length) sheets.push(spreadsheetMlSheet('Финансы · сводки', from + ' — ' + to + ' · только общие отчёты WB типа 1', reportColumns, reportRows, [110, 90, 90, 110, 160, 110, 110, 110, 100, 110, 140, 160]));
      const detailColumns = ['Дата', 'Артикул WB', 'Артикул продавца', 'Название', 'Документ', 'Кол-во', 'Оборот, ₽', 'К перечислению, ₽', 'Эквайринг, ₽', 'Логистика, ₽', 'Штраф, ₽', 'Хранение, ₽', 'Удержание, ₽', 'Приёмка, ₽', 'Доп. начисление, ₽'];
      const detailRows = details.map(row => [row.sale_date, String(row.nm_id || ''), row.vendor_code, row.title, row.document_type, Number(row.quantity) || 0, Number(row.retail_amount) || 0, Number(row.for_pay) || 0, Number(row.acquiring_fee) || 0, Number(row.delivery_service) || 0, Number(row.penalty) || 0, Number(row.paid_storage) || 0, Number(row.deduction) || 0, Number(row.paid_acceptance) || 0, Number(row.additional_payment) || 0]);
      if (details.length) sheets.push(spreadsheetMlSheet('Финансы · операции', from + ' — ' + to + ' · фактические строки WB', detailColumns, detailRows, [90, 100, 140, 240, 150, 70, 105, 130, 105, 105, 95, 100, 100, 100, 120]));
    } catch (privateError) {
      console.info('Private WB finance data is not available for export:', privateError?.message || privateError);
    }
    try {
      const ads = await selectAllRows(sb.from('wb_advertising_metrics').select('advert_id,nm_id,date,placement,conversion_type,views,clicks,ctr,cpc,spend,add_to_cart,orders,conversion_rate,units,attributed_sales,canceled,avg_position,drr_percent').gte('date', from).lte('date', to).order('date', { ascending: true }));
      adsCount = ads.length;
      if (ads.length) {
        const columns = ['Дата', 'Кампания', 'Артикул WB', 'Размещение', 'Атрибуция', 'Показы', 'Клики', 'CTR, %', 'CPC, ₽', 'Расход, ₽', 'Корзины', 'Заказы', 'Конверсия, %', 'Шт.', 'Атрибутированный оборот, ₽', 'Отмены', 'Позиция', 'ДРР, %'];
        const rows = ads.map(row => [row.date, String(row.advert_id || ''), String(row.nm_id || ''), row.placement, row.conversion_type, Number(row.views) || 0, Number(row.clicks) || 0, Number(row.ctr) || 0, Number(row.cpc) || 0, Number(row.spend) || 0, Number(row.add_to_cart) || 0, Number(row.orders) || 0, Number(row.conversion_rate) || 0, Number(row.units) || 0, Number(row.attributed_sales) || 0, Number(row.canceled) || 0, Number(row.avg_position) || 0, Number(row.drr_percent) || 0]);
        sheets.push(spreadsheetMlSheet('Реклама WB', from + ' — ' + to + ' · атрибуция показана отдельными строками', columns, rows, [90, 100, 100, 110, 120, 80, 80, 90, 90, 105, 85, 75, 110, 70, 160, 75, 90, 90]));
      }
    } catch (privateError) {
      console.info('Private WB advertising data is not available for export:', privateError?.message || privateError);
    }
    if (!sheets.length) throw new Error('За выбранный период нет данных для отчёта');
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
    content.textContent = 'Excel-книга готова · листов: ' + sheets.length + ' · воронка: ' + funnel.length + ' строк · фактические финансовые операции: ' + financeCount + ' · реклама: ' + adsCount + '. Заказы воронки не являются выплатой WB.';
  } catch (error) {
    content.textContent = 'Не удалось сформировать отчёт: ' + error.message;
  }
}

/* ---------- СТАРТ ПРИЛОЖЕНИЯ ---------- */
