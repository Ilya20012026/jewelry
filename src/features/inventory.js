function renderStock() {
  const grouped = {};
  (data.stock || []).forEach(s => {
    const key = s.productId != null ? `id:${s.productId}` : `name:${s.productName}`;
    if (!grouped[key]) {
      grouped[key] = { ...s, remaining: 0, totalCost: 0, batchIds: [] };
    }
    grouped[key].remaining = (+grouped[key].remaining || 0) + (+s.remaining || 0);
    grouped[key].totalCost += RusichAccounting.remainingInventoryValue(s.remaining, s.costPerUnit, s.remainingValue) || 0;
    grouped[key].batchIds.push(s.batchId);
  });

  document.getElementById("stock_table").innerHTML = Object.values(grouped).map(s => {
    const avgCost = s.remaining > 0 ? (s.totalCost / s.remaining) : 0;
    const product = s.productId == null ? null : data.products.find(p => String(p.id) === String(s.productId));
    const productLabel = product && product.article ? `${s.productName} (${product.article})` : s.productName;
    return `<tr>
      <td>${escapeHtml(productLabel)}</td>
      <td>${s.batchIds.length > 1 ? s.batchIds.length + ' партий' : '#' + s.batchId}</td>
      <td>${s.remaining} шт</td>
      <td>${fmt(avgCost)} ₽</td>
      <td>${fmt(s.totalCost)} ₽</td>
          <td>
      <button class="action warn" onclick="openWriteOff('${s.id}')">Списать</button>
      <button class="action danger master-hidden" onclick="delStock('${s.id}')">×</button>
    </td>
    </tr>`;
  }).join("");
}

function delStock(id) {
  if (!confirm("Удалить позицию со склада без записи в архив операций? Для отражения списания используйте кнопку «Списать».")) return;
  markDeleted(data, "stock", id);
  save();
  renderStock();
  if (typeof renderSupplies === 'function') renderSupplies();
  showToast("Позиция удалена", "success");
}

function openWriteOff(stockId) {
  const s = data.stock.find(x => String(x.id) === String(stockId)); if (!s) return;
  writeOffStockId = stockId;
  document.getElementById("writeoff_card").style.display = "block";
  document.getElementById("w_product").innerHTML = `<option value="${s.id}">${escapeHtml(s.productName)} (партия #${s.batchId}, осталось ${s.remaining} шт)</option>`;
  document.getElementById("w_qty").value = 1; document.getElementById("w_price").value = fmt(s.costPerUnit); document.getElementById("w_result").innerHTML = "";
}
function closeWriteOff() {
  writeOffStockId = null; document.getElementById("writeoff_card").style.display = "none";
  document.getElementById("w_qty").value = ""; document.getElementById("w_note").value = ""; document.getElementById("w_result").innerHTML = "";
}
function writeOff() {
  const s = data.stock.find(x => String(x.id) === String(writeOffStockId)); if (!s) return alert("Выберите изделие");
  const qty = +document.getElementById("w_qty").value || 0; const price = +document.getElementById("w_price").value || 0;
  if (!Number.isSafeInteger(qty) || qty <= 0) return alert("Количество изделий должно быть целым положительным числом");
  if (!Number.isFinite(+s.remaining) || qty > +s.remaining + 1e-9) return alert("Недостаточно на складе");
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
  s.remaining = RusichAccounting.roundQuantity(+s.remaining - qty, 3);
  s.remainingValue = RusichAccounting.roundMoney(currentValue - totals.cost);
  s.costPerUnit = s.remaining > 0 ? +(s.remainingValue / s.remaining).toFixed(6) : 0;
  if (s.remaining <= 0) markDeleted(data, "stock", s.id); else s.updatedAt = now.toISOString();
  save(); renderStock(); renderArchive();
  document.getElementById("w_result").innerHTML = `<div class="result">Списано ${qty} шт на сумму ${fmt(totals.revenue)} ₽. Результат до прочих расходов: ${fmt(totals.profit)} ₽</div>`;
  writeOffStockId = null; document.getElementById("w_qty").value = ""; document.getElementById("w_note").value = "";
}

function resetFilters() {
  document.getElementById("f_channel").value = ""; document.getElementById("f_from").value = ""; document.getElementById("f_to").value = ""; renderArchive();
}
function getFilteredArchive() {
  const ch = document.getElementById("f_channel").value; const from = document.getElementById("f_from").value; const to = document.getElementById("f_to").value;
  return data.archive.filter(a => { if (ch && a.channel !== ch) return false; if (from && a.dateIso && a.dateIso < from) return false; if (to && a.dateIso && a.dateIso > to) return false; return true; });
}
function renderArchive() {
  const list = getFilteredArchive();
  const sortedArchive = [...list].sort((a, b) => {
    const da = a.dateIso || "";
    const db = b.dateIso || "";
    if (da !== db) return db.localeCompare(da); // новые сверху
    return sortByArticle(a, b);
  });
  document.getElementById("archive_table").innerHTML = sortedArchive.map(a => {
    const profitCls = a.profit >= 0 ? "profit" : "loss";
    return `<tr><td>${escapeHtml(a.date)}</td><td>${escapeHtml(a.productName)} <small>(#${a.batchId})</small></td><td>${a.qty}</td><td>${fmt(a.price)} ₽</td><td>${fmt(a.sum)} ₽</td><td>${fmt(a.cost)} ₽</td><td class="${profitCls}">${fmt(a.profit)} ₽</td><td>${escapeHtml(a.channel)}</td><td>${escapeHtml(a.note) || "—"}</td><td><button class="action danger master-hidden" onclick="delArchive(${a.id})">×</button></td></tr>`;
  }).join("");

  const totalQty = list.reduce((s,a) => s + (+a.qty || 0), 0);
  const totalSum = RusichAccounting.sumMoney(list.map(a => a.sum || 0)) || 0;
  const totalCost = RusichAccounting.sumMoney(list.map(a => a.cost || 0)) || 0;
  const totalProfit = RusichAccounting.roundMoney(totalSum - totalCost) || 0;
  const margin = totalSum > 0 ? (totalProfit / totalSum * 100) : 0;
  document.getElementById("archive_summary").innerHTML = `<div class="box"><div class="label">Операций, шт</div><div class="value">${fmt(totalQty, 3)}</div></div><div class="box"><div class="label">Сумма операций</div><div class="value">${fmt(totalSum)} ₽</div></div><div class="box"><div class="label">Себестоимость</div><div class="value">${fmt(totalCost)} ₽</div></div><div class="box"><div class="label">Результат до прочих расходов</div><div class="value ${totalProfit>=0?'profit':'loss'}">${fmt(totalProfit)} ₽</div></div><div class="box"><div class="label">Маржа по сумме операций</div><div class="value">${fmt(margin,1)} %</div></div>`;

  const byChannel = {};
  list.forEach(a => { if (!byChannel[a.channel]) byChannel[a.channel] = { qty:0, sum:0, cost:0 }; byChannel[a.channel].qty += +a.qty || 0; byChannel[a.channel].sum += +a.sum || 0; byChannel[a.channel].cost += +a.cost || 0; });
  document.getElementById("channel_summary").innerHTML = Object.entries(byChannel).map(([ch, v]) => {
    const sum = RusichAccounting.roundMoney(v.sum) || 0;
    const cost = RusichAccounting.roundMoney(v.cost) || 0;
    const p = RusichAccounting.roundMoney(sum - cost) || 0;
    const m = sum > 0 ? (p / sum * 100) : 0; const cls = p >= 0 ? "profit" : "loss";
    return `<tr><td>${escapeHtml(ch)}</td><td>${fmt(v.qty,3)}</td><td>${fmt(sum)} ₽</td><td>${fmt(cost)} ₽</td><td class="${cls}">${fmt(p)} ₽</td><td>${fmt(m,1)} %</td></tr>`;
  }).join("");
}
function delArchive(id) {
  if (!confirm("Удалить запись из архива? Товар на склад не вернётся, а финансовая строка будет удалена.")) return;
  markDeleted(data, "archive", id); save(); renderArchive();
}

function exportData() {
  const blob = new Blob([JSON.stringify(data, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = "jewelry_backup_" + localDateKey() + ".json"; a.click(); URL.revokeObjectURL(url);
}
function importData() {
  const f = document.getElementById("import_file").files[0]; if (!f) return alert("Выберите файл");
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const obj = JSON.parse(e.target.result);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Резервная копия должна содержать объект данных.");
      const entries = Object.entries(obj);
      if (!entries.some(([key, value]) => Object.hasOwn(EMPTY_DATA, key) && Array.isArray(value))) {
        throw new Error("В файле не найдены разделы данных РУСИЧЪ.");
      }
      for (const [key, value] of entries) {
        if (key === "deleted") {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Раздел удалённых записей повреждён.");
        } else if (!Array.isArray(value)) {
          throw new Error(`Раздел «${key}» должен быть списком. Текущие данные не изменены.`);
        }
      }
      const restored = JSON.parse(JSON.stringify(EMPTY_DATA));
      Object.assign(restored, obj);
      if (!restored.settings.length) restored.settings = JSON.parse(JSON.stringify(EMPTY_DATA.settings));
      if (!restored.deleted) restored.deleted = {};
      if (!confirm("Заменить все текущие данные?")) return;
      data = restored; save(); renderAll(); alert("Данные загружены");
    } catch (err) { alert("Ошибка чтения файла: " + err.message); }
  };
  reader.readAsText(f);
}
async function clearAll() {
  if (!confirm("Очистить локальную копию на этом устройстве? Облачные данные останутся и могут вернуться после синхронизации.")) return;
  if (!confirm("Точно очистить локальную копию и выйти из учётной записи?")) return;
  try {
    await clearData();
    localStorage.removeItem(KEY);
    if (typeof clearAuthSession === "function") clearAuthSession();
    data = JSON.parse(JSON.stringify(EMPTY_DATA));
    renderAll();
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
  if (typeof renderCategories === "function") renderCategories();
  if (typeof renderContractors === "function") renderContractors();
  if (typeof renderSupplies === "function") renderSupplies();
  renderArchive();

  // Правка 4: подгрузка категорий/контрагентов в селекты при полном ре-рендере
  if (typeof loadCategoriesToSelects === 'function') {
    loadCategoriesToSelects().catch(e => console.warn('loadCategoriesToSelects:', e));
  }
  if (typeof loadCategoriesToSupplySelect === 'function') {
    loadCategoriesToSupplySelect().catch(e => console.warn('loadCategoriesToSupplySelect:', e));
  }
}

function setSyncStatus(msg, color) {
  const el = document.getElementById('sync_status'); if (el) el.innerHTML = `<span style="color:${color || '#555'}">${msg}</span>`;
}
async function uiPushToCloud() {
  setSyncStatus('⏳ Отправка в облако...', '#b7791f'); const res = await pushAll(data);
  if (res.ok) { const total = Object.values(res.summary).reduce((s,x) => s+x, 0); setSyncStatus(`✅ Отправлено объектов: ${total}`, '#2f855a'); }
  else { setSyncStatus(`❌ Ошибка: ${res.error}`, '#c53030'); }
}
async function uiPullFromCloud() {
  setSyncStatus('⏳ Скачивание из облака...', '#b7791f'); const res = await pullAll();
  if (!res.ok) { setSyncStatus(`❌ Ошибка: ${res.error}`, '#c53030'); return; }
  const merged = mergeData(data, res.data); data = merged; await saveData(data); renderAll();
  const total = Object.values(res.data).reduce((s, arr) => s + arr.length, 0); setSyncStatus(`✅ Скачано объектов: ${total}`, '#2f855a');
}
async function uiFullSync() {
  setSyncStatus('⏳ Полная синхронизация...', '#b7791f'); const res = await syncAll(data);
  if (!res.ok) { setSyncStatus(`❌ Ошибка: ${res.error}`, '#c53030'); return; }
  data = res.data; await saveData(data); renderAll();
  const total = Object.values(data).reduce((s, arr) => s + arr.length, 0); setSyncStatus(`✅ Синхронизировано. Всего объектов: ${total}`, '#2f855a');
}
function renderArchivedChats() {
  const listEl = document.getElementById("archived_chats_list"); if (!listEl) return;
  const archived = (data.chats || []).filter(c => c.archived === true);
  if (archived.length === 0) { listEl.innerHTML = `<p class="hint">Архив пуст.</p>`; return; }

  listEl.innerHTML = archived.map(c => `
    <div class="chat-item" onclick="openChat('${c.id}')">
      <div class="chat-item-info">
        <div class="chat-item-title">${escapeHtml(c.title)}</div>
        <div class="chat-item-meta">Архивирован</div>
      </div>
    </div>
  `).join("");
}

// Заглушки функций для аналитики Wildberries
