function renderStock() {
  const grouped = {};
  (data.stock || []).forEach(s => {
    const key = `lot:${s.id}`;
    if (!grouped[key]) {
      grouped[key] = { ...s, remaining: 0, totalCost: 0, batchIds: [], stockRows: [] };
    }
    grouped[key].remaining = (+grouped[key].remaining || 0) + (+s.remaining || 0);
    grouped[key].totalCost += RusichAccounting.remainingInventoryValue(s.remaining, s.costPerUnit, s.remainingValue) || 0;
    grouped[key].batchIds.push(s.batchId);
    grouped[key].stockRows.push(s);
  });

  const groupedItems = Object.values(grouped).sort((a,b)=>String(a.receivedAt || '').localeCompare(String(b.receivedAt || '')));
  const lowItems = groupedItems.filter(item => item.stockRows.some(row => RusichAccounting.isLowRelativeToBaseline(row.remaining, row.lastReceiptQty)));
  const totalUnits = groupedItems.reduce((sum, item) => sum + (+item.remaining || 0), 0);
  const totalValue = RusichAccounting.sumMoney(groupedItems.map(item => item.totalCost)) || 0;
  const summary = document.getElementById('stock_summary');
  if (summary) summary.innerHTML = [
    ['Готовых изделий на складе', fmt(totalUnits, 0)],
    ['Учётная себестоимость остатков', `${fmt(totalValue)} ₽`],
    ['Позиции с низким остатком', lowItems.length ? `🔴 ${lowItems.length}` : '0'],
  ].map(([label, value]) => `<div class="box"><div class="label">${label}</div><div class="value">${value}</div></div>`).join('');

  if (summary && typeof fbsBalances==='function') {
    for (const row of fbsBalances().values()) {
      summary.insertAdjacentHTML('beforeend', `<div class="box">
        <div class="label">FBS · ${escapeHtml(row.label)} · резерв ${row.reserved} шт.</div>
        <div class="value" style="${row.free<0?'color:#ef6464':''}">${row.unmatched?'Уточните изделие':'Свободно '+row.free+' шт.'}</div>
        <small>${row.unmatched?'Выберите партию в поставке':'На складе '+row.physical+' · в работе '+row.planned+' · если без брака '+(row.free+row.planned)}</small>
      </div>`);
    }
  }
  const table = document.getElementById("stock_table");
  if (!table) return;
  if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('stock', groupedItems.map(item => {
    const product = (data.products || []).find(p => String(p.id) === String(item.productId));
    const low = lowItems.includes(item);
    return `<article class="workspace-entity ${low ? 'is-low' : ''}">
      <div class="entity-heading">
        ${product?.photo ? `<img class="entity-thumbnail" src="${escapeHtml(product.photo)}" alt="" loading="lazy">` : '<span class="entity-symbol">◇</span>'}
        <div><h4>${escapeHtml(RusichAccounting.lotLabel(data,item))}</h4><small>${escapeHtml(product?.article || 'Готовая продукция')} · партия ${escapeHtml(String(item.batchId))}</small></div>
      </div>
      <div class="entity-value">${fmt(item.remaining, 0)} <small>шт.</small></div>
      <div class="entity-meta"><span>Стоимость остатка</span><b>${fmt(item.totalCost)} ₽</b></div>
      <div class="entity-meta"><span>Себестоимость / шт.</span><b>${fmt(item.remaining ? item.totalCost / item.remaining : 0)} ₽</b></div>
      ${low ? '<span class="entity-alert">Низкий остаток</span>' : ''}
      <div class="entity-actions">${item.stockRows.map(row => `<button class="action" onclick="openWriteOff('${escapeHtml(row.id)}')">Списать ${item.stockRows.length > 1 ? '· ' + escapeHtml(row.batchId) : ''}</button>`).join('')}</div>
    </article>`;
  }), 'На складе пока нет готовых изделий');
  table.innerHTML = groupedItems.length ? groupedItems.map(s => {
    const avgCost = s.remaining > 0 ? (s.totalCost / s.remaining) : 0;
    const product = s.productId == null ? null : data.products.find(p => String(p.id) === String(s.productId));
    const productLabel = RusichAccounting.lotLabel(data,s)+(product?.article?' ('+product.article+')':'');
    const lowRows = s.stockRows.filter(row => RusichAccounting.isLowRelativeToBaseline(row.remaining, row.lastReceiptQty));
    const photo = product?.photo ? `<img class="stock-product-photo" src="${escapeHtml(product.photo)}" alt="Фото ${escapeHtml(productLabel)}" loading="lazy" onclick="window.open(this.src,'_blank','noopener')">` : '';
    const lowBadge = lowRows.length ? `<span class="stock-low-badge">Низкий остаток · ${lowRows.length} парт.</span>` : '';
    return `<tr class="${lowRows.length ? 'stock-low-row' : ''}">
      <td>${photo}${escapeHtml(productLabel)} ${lowBadge}</td>
      <td>${s.batchIds.length > 1 ? s.batchIds.length + ' партий' : '#' + s.batchId}</td>
      <td>${s.remaining} шт</td>
      <td>${fmt(avgCost)} ₽</td>
      <td>${fmt(s.totalCost)} ₽</td>
          <td>
      <button class="action warn" onclick="openWriteOff('${s.id}')">Списать</button>
      <button class="action" data-ref="${escapeHtml(String(s.batchId))}" onclick="openLedger('journal',this.dataset.ref)">История</button>
    </td>
    </tr>`;
  }).join("") : '<tr><td colspan="6" class="hint" style="text-align:center;padding:24px;">На складе пока нет готовых изделий</td></tr>';
  if (typeof renderServiceOverview === 'function') renderServiceOverview();
}

function delStock(id) {
  showToast('Прямое удаление остатка отключено. Укажите причину списания.', 'warn');
  openWriteOff(id);
}

function openWriteOff(stockId) {
  const s = data.stock.find(x => String(x.id) === String(stockId)); if (!s) return;
  writeOffStockId = stockId;
  document.getElementById("writeoff_card").style.display = "block";
  document.getElementById("w_product").innerHTML = `<option value="${s.id}">${escapeHtml(RusichAccounting.lotLabel(data,s))} (партия #${s.batchId}, осталось ${s.remaining} шт)</option>`;
  document.getElementById("w_qty").value = 1; document.getElementById("w_price").value = (+s.costPerUnit).toFixed(2); document.getElementById("w_result").innerHTML = "";
}
function closeWriteOff() {
  writeOffStockId = null; document.getElementById("writeoff_card").style.display = "none";
  document.getElementById("w_qty").value = ""; document.getElementById("w_note").value = ""; document.getElementById("w_result").innerHTML = "";
}
function writeOff() {
  const s = data.stock.find(x => String(x.id) === String(writeOffStockId)); if (!s) return alert("Выберите изделие");
  const qty=Number(document.getElementById('w_qty').value);
  const channel=document.getElementById('w_channel').value;
  const price=['Брак','Подарок'].includes(channel)?0:Number(document.getElementById('w_price').value);
  if (!Number.isFinite(price) || price<0 || RusichAccounting.roundMoney(price)!==price) return alert('Цена указывается до копейки.');
  if (!Number.isSafeInteger(qty) || qty <= 0) return alert("Количество изделий должно быть целым положительным числом");
  if (!Number.isFinite(+s.remaining) || qty > +s.remaining + 1e-9) return alert("Недостаточно на складе");
  if (typeof fbsAllows==='function' && !fbsAllows([{stockItem:s,qty}])) return;
  const currentValue = RusichAccounting.remainingInventoryValue(s.remaining, s.costPerUnit, s.remainingValue);
  const cost = currentValue === null ? null : RusichAccounting.allocateInventoryCost(s.remaining, currentValue, qty);
  const totals = cost === null ? null : RusichAccounting.transactionTotalsFromCost(qty, price, cost);
  if (!totals) return alert("Проверьте цену и себестоимость. Значения должны быть неотрицательными.");
  const now = new Date();
  const dateIso = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  data.archive.push({
    id: uid(), stockItemId: s.id, date: now.toLocaleString(), dateIso,
    productName: s.productName, batchId: s.batchId, qty,
    price: RusichAccounting.roundMoney(price), sum: totals.revenue,
    channel: document.getElementById("w_channel").value,
    note: document.getElementById("w_note").value.trim(),
    cost: totals.cost, profit: totals.profit, updatedAt: now.toISOString()
  });
  const operation=data.archive.at(-1);
  RusichAccounting.movement(data,'stock',s,channel==='Брак'?'scrap':channel==='Подарок'?'gift':'sale',-qty,-totals.cost,operation.id,channel+' '+operation.note);
  s.remaining = RusichAccounting.roundQuantity(+s.remaining - qty, 3);
  s.remainingValue = RusichAccounting.roundMoney(currentValue - totals.cost);
  s.costPerUnit = s.remaining > 0 ? +(s.remainingValue / s.remaining).toFixed(6) : 0;
  if (s.remaining <= 0) markDeleted(data, "stock", s.id); else s.updatedAt = now.toISOString();
  save(); renderStock(); renderArchive();
  document.getElementById("w_result").innerHTML = `<div class="result">Списано ${qty} шт на сумму ${fmt(totals.revenue)} ₽. Результат до прочих расходов: ${fmt(totals.profit)} ₽</div>`;
  writeOffStockId = null; document.getElementById("w_qty").value = ""; document.getElementById("w_note").value = "";
}

function resetFilters() {
  const search = document.getElementById('f_search'); if (search) search.value = '';
  document.getElementById("f_channel").value = ""; document.getElementById("f_from").value = ""; document.getElementById("f_to").value = ""; renderArchive();
}
function getFilteredArchive() {
  const ch = document.getElementById("f_channel").value; const from = document.getElementById("f_from").value; const to = document.getElementById("f_to").value;
  const query = (document.getElementById('f_search')?.value || '').trim().toLocaleLowerCase('ru-RU');
  return data.archive.filter(a => { if (ch && a.channel !== ch) return false; if (from && a.dateIso && a.dateIso < from) return false; if (to && a.dateIso && a.dateIso > to) return false;
    return !query || [a.productName, a.batchId, a.article, a.note, a.channel].join(' ').toLocaleLowerCase('ru-RU').includes(query);
  });
}
function renderArchive() {
  const channelSelect = document.getElementById('f_channel');
  if (channelSelect) {
    const selected = channelSelect.value;
    const channels = [...new Set((data.archive || []).map(row => row.channel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    channelSelect.innerHTML = '<option value="">Все каналы</option>' + channels.map(channel => `<option value="${escapeHtml(channel)}">${escapeHtml(channel)}</option>`).join('');
    if (channels.includes(selected)) channelSelect.value = selected;
  }
  const list = getFilteredArchive();
  const sortedArchive = [...list].sort((a, b) => {
    const da = a.dateIso || "";
    const db = b.dateIso || "";
    if (da !== db) return db.localeCompare(da); // новые сверху
    return sortByArticle(a, b);
  });
  document.getElementById("archive_table").innerHTML = sortedArchive.map(a => {
    const costKnown = a.costKnown !== false && a.cost != null && Number.isFinite(Number(a.cost));
    const profitCls = Number(a.profit) >= 0 ? "profit" : "loss";
    const origin = a.wbFulfillment === 'seller' ? 'WB · склад продавца' : a.wbFulfillment === 'wb' ? 'WB · склад WB (ФБО)' : a.source === 'wb_finance' ? 'WB · отчёт' : (a.batchId ? `#${a.batchId}` : '—');
    const automaticWb = a.source === 'wb_finance' || a.source === 'wb_order_feed' ||
      (!!a.wbOrderKey && ['Поставщик WB', 'Возврат WB'].includes(a.channel));
    const deleteAction = automaticWb || a.stockItemId ? '' : `<button class="action danger master-hidden" onclick="delArchive('${escapeHtml(a.id)}')">×</button>`;
    const wbOperation = ['Поставщик WB', 'Возврат WB', 'ВБ'].includes(a.channel);
    const hasPrice = a.price != null && Number.isFinite(Number(a.price)) && (!wbOperation || Number(a.price) !== 0);
    const shipmentPrice = a.channel === 'WB FBS' && Number(a.wbPrice) > 0;
    const currency = Number(a.wbCurrencyCode || 643);
    const priceLabel = shipmentPrice
      ? `${fmt(a.wbPrice)} ${currency === 643 ? '₽' : 'код валюты ' + currency}<small>Цена заказа WB</small>`
      : hasPrice ? `${fmt(wbOperation ? Math.abs(Number(a.price)) : a.price)} ₽` : a.channel === 'WB FBS' ? 'Нет цены заказа' : 'Нет данных';
    const priceAction = a.channel === 'ВБ' && !(Number(a.price) > 0) && !a.wbOrderKey
      ? `<button class="action master-hidden" onclick="setLegacyWbArchivePrice('${escapeHtml(a.id)}')">Указать цену</button>` : '';
    return `<tr><td>${escapeHtml(a.date)}</td><td>${escapeHtml(RusichAccounting.lotLabel(data,a))} <small>(${escapeHtml(origin)})</small></td><td>${a.qty}</td><td>${priceLabel} ${priceAction}</td><td>${a.sum == null ? '—' : `${fmt(a.sum)} ₽`}</td><td>${costKnown ? `${fmt(a.cost)} ₽` : '—'}</td><td class="${costKnown ? profitCls : ''}">${costKnown && a.profit != null ? `${fmt(a.profit)} ₽` : '—'}</td><td>${escapeHtml(a.channel)}</td><td>${escapeHtml(a.note) || "—"}</td><td>${deleteAction}</td></tr>`;
  }).join("");

  const totalQty = list.reduce((s,a) => s + (+a.qty || 0), 0);
  const totalSum = RusichAccounting.sumMoney(list.map(a => a.sum || 0)) || 0;
  // FBS shipment transfers stock to the marketplace. The sale records its cost
  // separately when WB confirms the buyout.
  const knownCostRows = list.filter(a => a.channel !== 'WB FBS' && a.costKnown !== false && a.cost != null && Number.isFinite(Number(a.cost)));
  const totalCost = RusichAccounting.sumMoney(knownCostRows.map(a => a.cost)) || 0;
  const totalProfit = RusichAccounting.sumMoney(knownCostRows.map(a => a.profit == null ? (Number(a.sum) || 0) - (Number(a.cost) || 0) : a.profit)) || 0;
  const knownRevenue = RusichAccounting.sumMoney(knownCostRows.map(a => a.sum || 0)) || 0;
  const margin = knownRevenue > 0 ? (totalProfit / knownRevenue * 100) : 0;
  document.getElementById("archive_summary").innerHTML = `<div class="box"><div class="label">Количество в операциях</div><div class="value">${fmt(totalQty, 3)} шт</div></div><div class="box"><div class="label">Сумма операций (возвраты со знаком минус)</div><div class="value">${fmt(totalSum)} ₽</div></div><div class="box"><div class="label">Себестоимость с учётом</div><div class="value">${fmt(totalCost)} ₽</div></div><div class="box"><div class="label">Результат по строкам с известной себестоимостью</div><div class="value ${totalProfit>=0?'profit':'loss'}">${fmt(totalProfit)} ₽</div></div><div class="box"><div class="label">Маржа по строкам с себестоимостью</div><div class="value">${fmt(margin,1)} %</div></div>`;

  const byChannel = {};
  list.forEach(a => { if (!byChannel[a.channel]) byChannel[a.channel] = { qty:0, sum:0 }; byChannel[a.channel].qty += +a.qty || 0; byChannel[a.channel].sum += +a.sum || 0; });
  document.getElementById("channel_summary").innerHTML = Object.entries(byChannel).map(([ch, v]) => {
    const sum = RusichAccounting.roundMoney(v.sum) || 0;
    const knownRows = list.filter(row => row.channel === ch && row.channel !== 'WB FBS' && row.costKnown !== false && row.cost != null && Number.isFinite(Number(row.cost)));
    const knownSum = RusichAccounting.sumMoney(knownRows.map(row => row.sum || 0)) || 0;
    const knownCost = RusichAccounting.sumMoney(knownRows.map(row => row.cost)) || 0;
    const p = RusichAccounting.roundMoney(knownSum - knownCost) || 0;
    const m = knownSum > 0 ? (p / knownSum * 100) : 0; const cls = p >= 0 ? "profit" : "loss";
    return `<tr><td>${escapeHtml(ch)}</td><td>${fmt(v.qty,3)}</td><td>${fmt(sum)} ₽</td><td>${knownRows.length ? `${fmt(knownCost)} ₽` : '—'}</td><td class="${knownRows.length ? cls : ''}">${knownRows.length ? `${fmt(p)} ₽` : '—'}</td><td>${knownRows.length ? `${fmt(m,1)} %` : '—'}</td></tr>`;
  }).join("");
  renderLifetimeSummary();
  renderServiceOverview();
}
function setLegacyWbArchivePrice(id) {
  const row = (data.archive || []).find(item => String(item.id) === String(id));
  if (!row || row.channel !== 'ВБ' || row.wbOrderKey || Number(row.price) > 0) return;
  const raw = prompt('Цена за единицу, ₽. Она изменит сумму и результат этой записи.');
  if (raw === null) return;
  const price = Number(raw.trim().replace(',', '.'));
  if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(Number(row.qty)) || Number(row.qty) <= 0)
    return showToast('Проверьте цену и количество', 'warn');
  row.price = RusichAccounting.roundMoney(price);
  row.sum = RusichAccounting.roundMoney(row.price * Number(row.qty));
  row.profit = row.cost != null && Number.isFinite(Number(row.cost)) ? RusichAccounting.roundMoney(row.sum - Number(row.cost)) : null;
  row.updatedAt = new Date().toISOString();
  save(); renderArchive(); showToast('Цена сохранена', 'success');
}
function delArchive(id) {
  if(data.archive?.some(a=>String(a.id)===String(id)&&a.stockItemId)) return showToast('Продажа связана с движением склада','warn');
  if ((data.archive || []).some(row => String(row.id) === String(id) &&
      (['wb_finance', 'wb_order_feed'].includes(row.source) || (row.wbOrderKey && ['Поставщик WB', 'Возврат WB'].includes(row.channel)))))
    return showToast('Автоматическая строка из отчёта WB защищена от ручного удаления.', 'warn');
  if (!confirm("Удалить запись из архива? Товар на склад не вернётся, а финансовая строка будет удалена.")) return;
  markDeleted(data, "archive", id); save(); renderArchive();
}

function exportData(snapshot = data) {
  const blob = new Blob([JSON.stringify(snapshot, (key,value) => key.startsWith('_sync') ? undefined : value, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = "jewelry_backup_" + localDateKey() + ".json"; a.click(); URL.revokeObjectURL(url);
}
async function exportBeforeSync(key='pre-v2') {
  if (getCurrentUser()?.role !== 'admin') return showToast('Доступно руководителю.', 'warn');
  const snapshot = await dbGet(key);
  if (!snapshot) return showToast('На этом устройстве нет такой копии.', 'info');
  exportData(snapshot);
}
function importData() {
  const f = document.getElementById("import_file").files[0]; if (!f) return alert("Выберите файл");
  const reader = new FileReader();
  reader.onload = async e => {
    try {
      const obj = JSON.parse(e.target.result);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Резервная копия должна содержать объект данных.");
      const entries = Object.entries(obj);
      if (!entries.some(([key, value]) => Object.hasOwn(EMPTY_DATA, key) && Array.isArray(value))) {
        throw new Error("В файле не найдены разделы данных РУСИЧЪ.");
      }
      for (const [key, value] of entries) {
        if (key.startsWith('_') || ['constructor','prototype'].includes(key))
          throw Error('Копия содержит служебные поля. Выберите экспорт из раздела резервного копирования.');
        if (key === "deleted") {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Раздел удалённых записей повреждён.");
        } else if (!Array.isArray(value)) {
          throw new Error(`Раздел «${key}» должен быть списком. Текущие данные не изменены.`);
        } else {
          const seen = new Set();
          for (const row of value) {
            if (!row || typeof row !== 'object' || Array.isArray(row))
              throw Error('Повреждена запись в разделе «' + key + '».');
            if (key === 'tasks' && row.completed_dates != null && !Array.isArray(row.completed_dates))
              throw Error('Повреждены даты выполнения задачи.');
            if (key.startsWith('wb_')) continue;
            const id = key === 'chat_participants' && row.chat_id != null && row.employee_id != null
              ? JSON.stringify([String(row.chat_id),String(row.employee_id)]) : row.id;
            if (id == null || !String(id).trim() || seen.has(String(id)))
              throw Error('Отсутствует или повторяется номер записи в разделе «' + key + '».');
            seen.add(String(id));
          }
        }
      }
      if (obj.deleted && Object.values(obj.deleted).some(ids=>!Array.isArray(ids)))
        throw Error('Некорректные отметки удаления.');
      const restored = JSON.parse(JSON.stringify(EMPTY_DATA));
      Object.assign(restored, obj);
      if (!restored.settings.length) restored.settings = JSON.parse(JSON.stringify(EMPTY_DATA.settings));
      if (!restored.deleted) restored.deleted = {};
      if (!confirm("Заменить все текущие данные?")) return;
      await syncTail;
      if (data._syncOutbox?.length || data._syncMoves?.length) throw Error('Сначала завершите ожидающую отправку.');
      await dbSet('before-import',data);
      await saveData(restored);
      const previous = data;
      data = restored;
      try { renderAll(); }
      catch (error) {
        data = previous;
        await saveData(previous);
        renderAll();
        throw error;
      }
      alert('Копия загружена на устройство. При первом обмене существующие облачные записи имеют приоритет.');
    } catch (err) { alert("Ошибка чтения файла: " + err.message); }
  };
  reader.readAsText(f);
}
async function clearAll() {
  if (!confirm("Очистить локальную копию на этом устройстве? Облачные данные останутся и могут вернуться после синхронизации.")) return;
  if (!confirm("Точно очистить локальную копию и выйти из учётной записи?")) return;
  try {
    if (typeof syncTail !== 'undefined') await syncTail;
    if (data._syncOutbox?.length || data._syncMoves?.length) throw Error('Сначала завершите ожидающую отправку.');
    if (typeof endRusichSession === 'function') await endRusichSession(true);
    await clearData();
    localStorage.removeItem(KEY);
    if (typeof clearAuthSession === "function") clearAuthSession();
    data = JSON.parse(JSON.stringify(EMPTY_DATA));
    if (typeof hideApp === "function") hideApp();
    showToast("Локальная копия очищена. Облачные данные не удалялись.", "success");
  } catch (error) {
    console.error("Не удалось очистить локальные данные:", error);
    showToast("Не удалось очистить локальную копию: " + error.message, "error");
  }
}
function renderAll() {
  renderMaterials(); renderAllMaterialSelects(); renderProducts(); renderBatchProductSelect(); renderBatchResponsibleSelect();
  renderCycles(); renderOpokas(); renderBatches(); renderStock();
  if (typeof renderChats === "function") renderChats();
  if (typeof renderNotifications === "function") renderNotifications();
  if (typeof renderCalendar === "function") {
    renderCalendar();
    if (typeof _calSelectedDay !== 'undefined' && _calSelectedDay) renderDayTasks(_calSelectedDay);
    renderResponsibleSelect();
    onTaskTypeChange();
  }
  if (typeof renderIndividualOrderMaterialSelect === "function") {
    renderIndividualOrderMaterialSelect();
    renderIndividualOrders();
    renderIndividualOrderArchive();
  }
  const active = id => document.getElementById(id)?.classList?.contains('active');
  if (active('company-boards')) renderBoards();
  if (active('company-employees')) renderEmployees();
  if (active('service-archive_chats')) renderArchivedChats();
  if (active('service-shift_settings')) {
    renderShiftSettingsEmployees();
    renderShiftsHistory();
  }
  if (typeof renderCategories === "function") renderCategories();
  if (typeof renderContractors === "function") renderContractors();
  if (typeof renderSupplies === "function") renderSupplies();
  renderArchive();
  renderLifetimeSummary();
  renderServiceOverview();

  // Правка 4: подгрузка категорий/контрагентов в селекты при полном ре-рендере
  if (typeof loadCategoriesToSelects === 'function') {
    loadCategoriesToSelects().catch(e => console.warn('loadCategoriesToSelects:', e));
  }
  if (typeof loadCategoriesToSupplySelect === 'function') {
    loadCategoriesToSupplySelect().catch(e => console.warn('loadCategoriesToSupplySelect:', e));
  }
}

function renderLifetimeSummary() {
  const el = document.getElementById('lifetime_summary');
  if (!el) return;
  const salesChannels = new Set(['ВБ', 'Поставщик WB', 'Озон', 'Авито', 'Опт', 'Точка продаж', 'Церковь']);
  const archive = data.archive || [];
  const sales = archive.filter(row => salesChannels.has(row.channel));
  const returns = archive.filter(row => row.channel === 'Возврат WB');
  const unitsSold = sales.reduce((sum, row) => sum + Math.abs(Number(row.qty) || 0), 0);
  const unitsReturned = returns.reduce((sum, row) => sum + Math.abs(Number(row.qty) || 0), 0);
  const revenue = RusichAccounting.sumMoney([
    ...sales.map(row => Number(row.sum) || 0),
    ...returns.map(row => -Math.abs(Number(row.sum) || 0)),
  ]) || 0;
  const known = RusichAccounting.knownSalesResult(sales, returns);
  const cells = [
    ['Продано нетто за всё время', `${fmt(unitsSold - unitsReturned, 0)} шт`, 'Продажи минус зарегистрированные возвраты'],
    ['Выручка по учтённым продажам', `${fmt(revenue)} ₽`, 'Продажи и возвраты из архива операций'],
    ['Результат с известной себестоимостью', known.count ? `${fmt(known.result)} ₽` : '—', `Продажи и возвраты с себестоимостью: ${known.count}`],
  ];
  el.innerHTML = `<div class="lifetime-heading"><div><h3>Итоги работы · за всё время</h3><span class="hint">По операциям, сохранённым в архиве. Фактические выплаты WB показываются отдельно в аналитике WB.</span></div></div><div class="lifetime-grid">${cells.map(([label, value, note]) => `<div class="box"><div class="label">${label}</div><div class="value">${value}</div><div class="hint">${note}</div></div>`).join('')}</div>`;
}

function renderServiceOverview() {
  const el = document.getElementById('service_overview');
  if (!el) return;
  const materials = (data.materials || []).filter(item => !item.infinite);
  const lowMaterials = materials.filter(item => RusichAccounting.isAtOrBelowMinimumStock(item.stock, item.minStock));
  const stock = data.stock || [];
  const lowProducts = new Set(stock.filter(item => RusichAccounting.isLowRelativeToBaseline(item.remaining, item.lastReceiptQty)).map(item => String(item.productId ?? item.productName)));
  const activeBatches = (data.batches || []).filter(batch => !batch.finished && Number(batch.stage) < 9).length;
  const amount = stock.reduce((sum, item) => sum + (+item.remaining || 0), 0);
  const items = [
    ['Материалы', `${materials.length} поз.`, lowMaterials.length ? `🔴 Низкий остаток: ${lowMaterials.length}` : 'Остатки в норме'],
    ['Готовые изделия', `${fmt(amount, 0)} шт`, lowProducts.size ? `🔴 Позиции ниже порога: ${lowProducts.size}` : `${stock.length} складских партий`],
    ['Производство', `${activeBatches} партий`, 'В работе'],
    ['Операции', `${(data.archive || []).length} записей`, 'В архиве списаний и продаж'],
  ];
  el.innerHTML = `<div class="service-overview-heading"><h3>Состояние учёта</h3><span class="hint">Ключевые остатки и работа производства</span></div><div class="service-overview-grid">${items.map(([label, value, note]) => `<div class="box"><div class="label">${label}</div><div class="value">${value}</div><div class="hint">${note}</div></div>`).join('')}</div>`;
}

function setSyncStatus(msg, color) {
  const el = document.getElementById('sync_status');
  if (el) { el.textContent = msg; el.style.color = color || '#555'; }
}
async function manualSync(downloadOnly) {
  setSyncStatus('Синхронизация…', '#b7791f');
  const res = await queueSync(data,downloadOnly);
  if (!res.ok) {
    setCloudIndicator('error');
    setSyncStatus('Ошибка: ' + res.error, '#c53030');
    return;
  }
  renderAll();
  setCloudIndicator('online');
  setSyncStatus(downloadOnly ? 'Загружено. Локальные правки сохранены.' : 'Синхронизировано', '#2f855a');
}
function uiPushToCloud() { return manualSync(false); }
function uiPullFromCloud() { return manualSync(true); }
function uiFullSync() { return manualSync(false); }
function renderArchivedChats() {
  const listEl = document.getElementById("archived_chats_list"); if (!listEl) return;
  const archived = (data.chats || []).filter(c => c.archived === true && systemChatRank(c) === 2);
  if (archived.length === 0) { listEl.innerHTML = `<p class="hint">Архив пуст.</p>`; return; }

  listEl.innerHTML = archived.map(c => `
    <div class="chat-item" onclick="openChat(this.dataset.chatId)" data-chat-id="${escapeHtml(c.id)}">
      <div class="chat-item-info">
        <div class="chat-item-title">${escapeHtml(c.title)}</div>
        <div class="chat-item-meta">Архивирован</div>
      </div>
      ${getCurrentUser()?.role === 'admin' ? '<button type="button" class="action" onclick="event.stopPropagation();restoreChat(this.closest(\'.chat-item\').dataset.chatId)">Вернуть</button>' : ''}
    </div>
  `).join("");
}

// Заглушки функций для аналитики Wildberries

function rusichJobStatus(runs,interval,now=Date.now()) {
  const ok=runs.find(r=>r.status==='completed' && r.conclusion==='success');
  if (!ok) return 'Нет успешных запусков среди последних 10';
  const date=new Date(ok.updated_at || ok.created_at);
  if (!Number.isFinite(date.getTime())) return 'Время запуска неизвестно';
  const minutes=Math.max(0,Math.floor((now-date.getTime())/60000));
  const result=runs[0]?.conclusion;
  const label=result && result!=='success' ? 'Последний запуск неуспешен' :
    minutes>interval*2 ? 'Задержка запуска' : 'Недавний успешный запуск';
  return label+' · '+date.toLocaleString('ru-RU')+' · '+minutes+' мин назад';
}
async function checkRusichJobs() {
  const box=document.getElementById('sync_jobs');
  if (!box || getCurrentUser()?.role!=='admin') return;
  box.textContent='Проверяю расписание…';
  const results=await Promise.all([['wb_fbs_sync.yml','Новые заказы FBS',15],['wb_sync.yml','Данные WB',60]].map(async ([file,label,interval])=>{
    try {
      const url='https://api.github.com/repos/Ilya20012026/jewelry/actions/workflows/'+file+'/runs?per_page=10';
      const response=await fetch(url,{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw Error('HTTP '+response.status);
      const body=await response.json();
      return label+' — '+rusichJobStatus(body.workflow_runs,interval);
    } catch { return label+' — не удалось проверить GitHub Actions'; }
  }));
  box.textContent=results.join('\n')+'\nВремя запуска не гарантирует полноту данных WB.';
}
