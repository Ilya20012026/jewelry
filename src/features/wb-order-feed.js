let _wbArchiveRefreshPromise = null;
function refreshWbArchiveFromCloud() {
  if (_wbArchiveRefreshPromise) return _wbArchiveRefreshPromise;
  _wbArchiveRefreshPromise = (async () => {
    if (!navigator.onLine) return;
    const sb = await initCloud();
    if (!sb) return;
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const { data: page, error } = await sb.from('archive').select('*')
        .in('channel', ['Поставщик WB', 'Возврат WB'])
        .not('wbOrderKey', 'is', null).order('id').range(offset, offset + 999);
      if (error) throw new Error(error.message);
      rows.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    if (!rows.length) return;
    const canonical = new Map(rows.map(row => [String(row.id), row]));
    data.archive = [...(data.archive || []).filter(row => !canonical.has(String(row.id))), ...rows];
    if (data.deleted?.archive) data.deleted.archive = data.deleted.archive.filter(id => !canonical.has(String(id)));
    await saveData(data);
    renderArchive();
  })().catch(error => console.warn('Не удалось обновить суммы архива WB:', error.message))
    .finally(() => { _wbArchiveRefreshPromise = null; });
  return _wbArchiveRefreshPromise;
}

function mergeWbOrderOperationsIntoArchive(rows) {
  data.archive = data.archive || [];
  const activeReturnedKeys = new Set((rows || [])
    .filter(row => row.wb_order_status === 'return')
    .map(row => String(row.wb_order_key)));
  const superseded = data.archive.filter(item => item?.source === 'wb_order_feed'
    && item.wbOrderStatus === 'returnDefective'
    && activeReturnedKeys.has(String(item.wbOrderKey)));
  if (superseded.length) {
    superseded.forEach(item => markDeleted(data, 'archive', item.id));
    const obsoleteIds = new Set(superseded.map(item => String(item.id)));
    data.archive = data.archive.filter(item => !obsoleteIds.has(String(item.id)));
  }
  const indexById = new Map(data.archive.map((item, index) => [String(item.id), index]));
  let added = 0;
  let updated = 0;
  for (const row of rows) {
    const id = String(row.id);
    if (!id) continue;
    const operation = {
      id: Number(row.id), source: 'wb_order_feed', wbOrderKey: row.wb_order_key,
      wbOrderStatus: row.wb_order_status, wbFulfillment: row.fulfillment || null, nmId: row.nm_id, warehouseName: row.warehouse_name,
      article: row.article, date: row.date ? new Date(`${row.date}T12:00:00`).toLocaleDateString('ru-RU') : '—',
      dateIso: row.date, productName: row.product_name || 'Изделие WB', batchId: 'WB', qty: Number(row.qty) || 1,
      price: row.price == null ? null : Number(row.price), sum: row.sum == null ? null : Number(row.sum),
      cost: row.cost == null ? null : Number(row.cost), costKnown: !!row.cost_known,
      profit: row.profit == null ? null : Number(row.profit), channel: row.channel,
      note: row.note || '', updatedAt: row.updated_at || new Date().toISOString(),
    };
    if (indexById.has(id)) {
      const index = indexById.get(id);
      const current = data.archive[index];
      // Only reconcile records owned by this importer; never overwrite a manual row
      // that happens to use the same id in legacy local data.
      if (current?.source === 'wb_order_feed' || (!current?.source && current?.wbOrderKey && String(current.wbOrderKey) === String(row.wb_order_key))) {
        const merged = { ...current, ...operation };
        const comparable = value => {
          const copy = { ...value };
          delete copy.updatedAt;
          return JSON.stringify(copy);
        };
        if (comparable(current) !== comparable(merged)) {
          data.archive[index] = merged;
          updated++;
        }
      }
      continue;
    }
    data.archive.push(operation);
    indexById.set(id, data.archive.length - 1);
    added++;
  }
  if (added || updated || superseded.length) { save(); renderArchive(); renderLifetimeSummary(); renderServiceOverview(); }
  return added + updated;
}

async function renderWbOrderFeed() {
  const statusEl = document.getElementById('wb_order_feed_status');
  const summaryEl = document.getElementById('wb_order_feed_summary');
  const tableEl = document.getElementById('wb_order_feed_table');
  if (!statusEl || !summaryEl || !tableEl) return;
  statusEl.textContent = 'Загружаем статусы WB…';
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Нет подключения к облаку');
    const from = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const [daily, operations] = await Promise.all([
      selectAllRows(sb.from('wb_order_feed_daily').select('period_date,status,order_count,seller_price_sum').gte('period_date', from).order('period_date', { ascending: false })),
      selectAllRows(sb.from('wb_order_archive_operations').select('*').order('date', { ascending: false })),
    ]);
    const added = mergeWbOrderOperationsIntoArchive(operations);
    const countStatus = name => daily.filter(row => row.status === name).reduce((sum, row) => sum + (Number(row.order_count) || 0), 0);
    const gross = name => daily.filter(row => row.status === name).reduce((sum, row) => sum + (Number(row.seller_price_sum) || 0), 0);
    const returnCount = countStatus('return') + countStatus('returnDefective');
    const returnSum = gross('return') + gross('returnDefective');
    const money = value => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
    const cardsData = [
      ['Заказы созданы', countStatus('created'), 'Ещё не продажа'],
      ['Подтверждённые выкупы', countStatus('buyout'), money(gross('buyout')) + ' · цена продавца'],
      ['Возвраты', returnCount, money(returnSum) + ' · сумма цены продавца'],
      ['Отмены', countStatus('cancel'), 'Не включены в выручку'],
    ];
    summaryEl.innerHTML = cardsData.map(([label, value, note]) => `<article class="wb-overview-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong><small>${escapeHtml(note)}</small></article>`).join('');
    const recentOperations = operations.filter(row => String(row.date || '') >= from).slice(0, 500);
    tableEl.innerHTML = recentOperations.map(row => {
      const state = row.wb_order_status === 'buyout' ? 'Выкуп · архив' : 'Возврат · архив';
      const price = row.sum == null ? '—' : money(Number(row.sum) || 0);
      return `<tr><td>${escapeHtml(row.date || '—')}</td><td>${escapeHtml(row.product_name || 'Изделие WB')}<small>${escapeHtml(row.article || row.nm_id || '')}</small></td><td>${escapeHtml(row.warehouse_name || '—')}</td><td>${escapeHtml(state)}</td><td>${escapeHtml(price)}</td><td>Сверено</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="hint">Лента WB пока пуста. Проверьте успешную синхронизацию и доступ Analytics в токене.</td></tr>';
    statusEl.textContent = `Обновлено: ${new Date().toLocaleString('ru-RU')} · статусов за 30 дней: ${daily.reduce((sum, row) => sum + (Number(row.order_count) || 0), 0)}${recentOperations.length > 500 ? ' · показаны первые 500 операций' : ''}${added ? ` · добавлено в архив: ${added}` : ''}`;
  } catch (error) {
    console.error('Ошибка загрузки Order Feed WB:', error);
    statusEl.textContent = `Лента недоступна: ${error.message || 'ошибка доступа'}. Нужны миграция WB-ленты и успешный серверный импорт.`;
    summaryEl.innerHTML = '';
    tableEl.innerHTML = '<tr><td colspan="6" class="hint">Нет данных Order Feed WB.</td></tr>';
  }
}
