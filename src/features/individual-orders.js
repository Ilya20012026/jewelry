let _individualOrderMaterials = [];
let _individualOrderCompletionInFlight = false;

function renderIndividualOrderMaterialSelect() {
  const select = document.getElementById('io_material'); if (!select) return;
  select.innerHTML = '<option value="">— Материал для списания —</option>' + (data.materials || []).map(m => `<option value="${escapeHtml(String(m.id))}">${escapeHtml(m.name)} · ${escapeHtml(m.unit || '')}</option>`).join('');
}

function addIndividualOrderMaterial() {
  const materialId = document.getElementById('io_material').value;
  const qty = Number(document.getElementById('io_material_qty').value);
  const material = data.materials.find(m => String(m.id) === String(materialId));
  if (!material || !Number.isFinite(qty) || qty <= 0) return showToast('Выберите материал и укажите положительное количество', 'error');
  _individualOrderMaterials.push({ materialId: material.id, name: material.name, unit: material.unit, qty });
  document.getElementById('io_material_qty').value = '';
  renderIndividualOrderMaterialRows();
}

function renderIndividualOrderMaterialRows() {
  const el = document.getElementById('io_material_rows'); if (!el) return;
  el.innerHTML = _individualOrderMaterials.length ? `<b>Списание при завершении:</b> ${_individualOrderMaterials.map((m,i) => `${escapeHtml(m.name)} ${m.qty} ${escapeHtml(m.unit)} <button class="action danger" onclick="removeIndividualOrderMaterial(${i})">×</button>`).join(' · ')}` : 'Расход материала не добавлен';
}
function removeIndividualOrderMaterial(index) { _individualOrderMaterials.splice(index, 1); renderIndividualOrderMaterialRows(); }

function createIndividualOrder() {
  const customer = document.getElementById('io_customer').value.trim();
  const item = document.getElementById('io_item').value.trim();
  if (!customer || !item) return showToast('Укажите заказчика и изделие', 'error');
  const total = Number(document.getElementById('io_total').value || 0);
  const prepayment = Number(document.getElementById('io_prepay').value || 0);
  const weight = Number(document.getElementById('io_weight').value || 0);
  if ([total, prepayment, weight].some(n => !Number.isFinite(n) || n < 0) || prepayment > total) return showToast('Проверьте вес, стоимость и предоплату', 'error');
  const now = new Date().toISOString();
  const receiptDate = new Date();
  const receiptDay = `${receiptDate.getFullYear()}${String(receiptDate.getMonth() + 1).padStart(2, '0')}${String(receiptDate.getDate()).padStart(2, '0')}`;
  const receiptSequence = String(Math.floor(Math.random() * 100000)).padStart(5, '0');
  const order = {
    id: uid(), receiptNo: `БО-10-${receiptDay}-${receiptSequence}`, customer,
    phone: document.getElementById('io_phone').value.trim(), dueDate: document.getElementById('io_due').value || '',
    item, metal: document.getElementById('io_metal').value.trim(), weight,
    work: document.getElementById('io_work').value.trim(), total, prepayment,
    note: document.getElementById('io_note').value.trim(), materials: _individualOrderMaterials.map(x => ({...x})),
    status: 'new', createdAt: now, updatedAt: now
  };
  data.individual_orders = data.individual_orders || []; data.individual_orders.unshift(order);
  _individualOrderMaterials = [];
  ['io_customer','io_phone','io_due','io_item','io_metal','io_weight','io_work','io_total','io_prepay','io_note'].forEach(id => document.getElementById(id).value = '');
  renderIndividualOrderMaterialRows(); save(); syncIndividualOrderCloud(order); renderIndividualOrders(); printIndividualOrder(order.id);
  showToast(`Создан заказ ${order.receiptNo}`, 'success');
}

function syncIndividualOrderCloud(order) {
  const { customer, phone, ...cloudOrder } = order;
  initCloud().then(sb => sb && sb.from('individual_order_records').upsert({id: Number(order.id), payload: cloudOrder, updated_at: order.updatedAt}, {onConflict:'id'})).then(result => {
    if (result?.error) console.warn('Заказ сохранён локально, облачная синхронизация ожидает миграцию:', result.error.message);
  }).catch(error => console.warn('Облачная синхронизация БО-10:', error.message));
}
function syncIndividualOrderArchiveCloud(record) {
  const { customer, ...cloudRecord } = record;
  initCloud().then(sb => sb && sb.from('individual_order_writeoffs').upsert({id: Number(record.id), payload: cloudRecord, updated_at: new Date().toISOString()}, {onConflict:'id'})).then(result => {
    if (result?.error) console.warn('Архив БО-10 сохранён локально, облако ожидает миграцию:', result.error.message);
  }).catch(error => console.warn('Облачная синхронизация журнала БО-10:', error.message));
}

async function loadIndividualOrdersCloud() {
  try {
    const sb = await initCloud(); if (!sb) return;
    const { data: rows, error } = await sb.from('individual_order_records').select('payload,updated_at').order('id', {ascending:false}).limit(1000);
    if (error) throw error;
    data.individual_orders = data.individual_orders || [];
    for (const row of rows || []) {
      const order = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      if (!order?.id) continue;
      const i = data.individual_orders.findIndex(x => String(x.id) === String(order.id));
      if (i < 0) data.individual_orders.push(order);
      else if (Date.parse(order.updatedAt || row.updated_at || '') > Date.parse(data.individual_orders[i].updatedAt || '')) data.individual_orders[i] = {...data.individual_orders[i], ...order, customer: data.individual_orders[i].customer || '', phone: data.individual_orders[i].phone || ''};
    }
    const { data: archiveRows, error: archiveError } = await sb.from('individual_order_writeoffs').select('payload').order('id', {ascending:false}).limit(2000);
    if (archiveError) throw archiveError;
    data.individual_order_archive = data.individual_order_archive || [];
    for (const row of archiveRows || []) {
      const entry = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      if (entry?.id && !data.individual_order_archive.some(x => String(x.id) === String(entry.id))) data.individual_order_archive.push(entry);
    }
    save(); renderIndividualOrders();
  } catch (error) { console.warn('БО-10 пока хранится локально; проверьте миграцию individual_order_records:', error.message); }
}

function completeIndividualOrder(id) {
  if (_individualOrderCompletionInFlight) return;
  const order = (data.individual_orders || []).find(x => String(x.id) === String(id));
  if (!order || order.status === 'done') return;
  const requested = new Map();
  for (const row of order.materials || []) {
    if (!Number.isFinite(+row.qty) || +row.qty <= 0 ||
        Math.abs(+row.qty - RusichAccounting.roundQuantity(+row.qty, 3)) > 1e-9) return showToast('В заказе некорректное количество материала. Допустимо до трёх знаков после запятой.', 'error');
    const key = String(row.materialId);
    const item = requested.get(key) || { materialId: row.materialId, qty: 0 };
    item.qty += +row.qty;
    requested.set(key, item);
  }
  const rows = [...requested.values()].map(row => ({...row, material: data.materials.find(m => String(m.id) === String(row.materialId))}));
  const costs = new Map();
  for (const row of rows) {
    const material = row.material;
    if (!material || (!material.infinite && (+material.stock || 0) + 1e-9 < row.qty)) return showToast(`Недостаточно материала «${material?.name || 'неизвестный'}» — списание отменено`, 'error');
    const cost = RusichAccounting.materialCost(row.qty, material.price);
    if (cost === null) return showToast(`Некорректная цена материала «${material.name}» — списание отменено`, 'error');
    costs.set(String(material.id), cost);
  }
  if (!confirm(`Завершить ${order.receiptNo}? Материалы будут списаны.`)) return;
  _individualOrderCompletionInFlight = true;
  const writeOffs = [];
  for (const row of rows) {
    const material = row.material;
    const cost = costs.get(String(material.id));
    if (!material.infinite) { material.stock = RusichAccounting.roundQuantity((+material.stock || 0) - row.qty, 3); material.updatedAt = new Date().toISOString(); }
    writeOffs.push({ materialId: material.id, name: material.name, qty: row.qty, unit: material.unit, cost });
  }
  order.status = 'done'; order.completedAt = new Date().toISOString(); order.updatedAt = order.completedAt;
  data.individual_order_archive = data.individual_order_archive || [];
  // Use the order ID as the archive ID so two synced devices converge on one
  // write-off record for the same receipt instead of creating duplicates.
  const archiveEntry = {id: Number(order.id), orderId: order.id, receiptNo: order.receiptNo, customer: order.customer, item: order.item, date: order.completedAt, writeOffs, totalCost: RusichAccounting.sumMoney(writeOffs.map(w => w.cost)) || 0};
  if (!data.individual_order_archive.some(row => String(row.orderId) === String(order.id))) data.individual_order_archive.unshift(archiveEntry);
  save(); syncIndividualOrderCloud(order); syncIndividualOrderArchiveCloud(archiveEntry); renderIndividualOrders(); renderIndividualOrderArchive(); renderMaterials();
  _individualOrderCompletionInFlight = false;
  showToast('Заказ закрыт, списания внесены в отдельный журнал', 'success');
}

function printIndividualOrder(id) {
  const o = (data.individual_orders || []).find(x => String(x.id) === String(id)); if (!o) return;
  const w = window.open('', '_blank', 'width=900,height=700'); if (!w) return showToast('Разрешите всплывающее окно для печати БО-10', 'warn');
  const esc = escapeHtml;
  w.document.write(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>${esc(o.receiptNo)}</title><style>@page{size:A4;margin:14mm}body{font:13px Arial;color:#111}h1{text-align:center;font-size:18px}table{width:100%;border-collapse:collapse;margin:14px 0}td,th{border:1px solid #444;padding:7px;text-align:left}.sign{display:flex;justify-content:space-between;margin-top:55px}.muted{color:#555}</style><h1>КВИТАНЦИЯ БО‑10<br>Индивидуальный заказ</h1><p><b>Квитанция:</b> ${esc(o.receiptNo)}　 <b>Дата:</b> ${new Date(o.createdAt).toLocaleDateString('ru-RU')}</p><p><b>Заказчик:</b> ${esc(o.customer)}　 <b>Телефон:</b> ${esc(o.phone || '—')}</p><p><b>Срок готовности:</b> ${esc(o.dueDate || '—')}</p><table><tr><th>Изделие / заказ</th><th>Металл, проба</th><th>Вес, г</th></tr><tr><td>${esc(o.item)}</td><td>${esc(o.metal || '—')}</td><td>${esc(o.weight || '—')}</td></tr></table><p><b>Работы и пожелания:</b> ${esc(o.work || '—')}</p><table><tr><th>Стоимость</th><th>Предоплата</th><th>Остаток к оплате</th></tr><tr><td>${(+o.total).toLocaleString('ru-RU')} ₽</td><td>${(+o.prepayment).toLocaleString('ru-RU')} ₽</td><td>${(+o.total - +o.prepayment).toLocaleString('ru-RU')} ₽</td></tr></table><p class="muted">Примечание: ${esc(o.note || '—')}</p><div class="sign"><span>Заказчик __________________</span><span>Принял __________________</span></div><script>window.onload=()=>window.print()</script></html>`);
  w.document.close();
}

function renderIndividualOrders() {
  const el = document.getElementById('individual_orders_list'); if (!el) return;
  const rows = data.individual_orders || [];
  el.innerHTML = `<h4>Активные заказы (${rows.filter(o=>o.status!=='done').length})</h4>` + (rows.length ? rows.map(o => `<div class="card" style="margin:8px 0"><b>${escapeHtml(o.receiptNo)}</b> · ${escapeHtml(o.customer)} · ${escapeHtml(o.item)} · срок ${escapeHtml(o.dueDate || '—')} <span class="badge ${o.status==='done'?'badge-done':'badge-active'}">${o.status==='done'?'Готово':'В работе'}</span><div class="row"><button class="action" onclick="printIndividualOrder('${o.id}')">Печать БО‑10</button>${o.status!=='done'?`<button class="action ok" onclick="completeIndividualOrder('${o.id}')">Завершить и списать</button>`:''}</div></div>`).join('') : '<p class="hint">Индивидуальных заказов пока нет</p>');
}

function renderIndividualOrderArchive() {
  const el = document.getElementById('individual_order_archive_list'); if (!el) return;
  const rows = data.individual_order_archive || [];
  el.innerHTML = rows.length ? rows.map(row => `<div style="padding:8px;border-bottom:1px solid var(--border-light)"><b>${escapeHtml(row.receiptNo)}</b> · ${escapeHtml(row.customer)} · ${escapeHtml(row.item)} · списано: ${(row.writeOffs||[]).map(w=>`${escapeHtml(w.name)} ${w.qty} ${escapeHtml(w.unit)}`).join(', ') || 'нет'} · ${(+row.totalCost||0).toLocaleString('ru-RU')} ₽</div>`).join('') : '<p class="hint">Списаний по индивидуальным заказам нет</p>';
}

document.addEventListener('DOMContentLoaded', () => { renderIndividualOrderMaterialSelect(); renderIndividualOrders(); renderIndividualOrderArchive(); });
