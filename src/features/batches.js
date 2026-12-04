function renderBatchProductSelect() {
  const selects = document.querySelectorAll(".batch-product");
  const optionsHTML = data.products.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${p.article ? " ("+escapeHtml(p.article)+")" : ""}</option>`).join("");
  selects.forEach(sel => { const current = sel.value; sel.innerHTML = optionsHTML; if (current) sel.value = current; });
}

function addBatchItemRow() {
  const container = document.getElementById("batch_items_rows"); if (!container) return;
  const row = document.createElement("div"); row.className = "row batch-item-row";
  row.innerHTML = `<select class="batch-product" style="min-width:220px"></select><input class="batch-qty" type="number" value="1" placeholder="Количество" style="width:110px">`;
  container.appendChild(row); renderBatchProductSelect();
}

function removeLastBatchItemRow() {
  const container = document.getElementById("batch_items_rows"); if (!container) return;
  const rows = container.querySelectorAll(".batch-item-row");
  if (rows.length <= 1) return alert("Должна остаться хотя бы одна строка");
  rows[rows.length - 1].remove();
}

function renderBatchResponsibleSelect() {
  const sel = document.getElementById("b_responsible"); if (!sel) return;
  const list = data.employees || [];
  sel.innerHTML = `<option value="">— Без ответственного —</option>` + list.map(e => `<option value="${escapeHtml(e.name)}">${escapeHtml(e.name)}${e.role ? " ("+escapeHtml(e.role)+")" : ""}</option>`).join("");
}

function createBatch() {
  const btn = document.querySelector('button[onclick="createBatch()"]');
  if (btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "СОЗДАНИЕ...";
    setTimeout(() => { btn.disabled = false; btn.textContent = "СОЗДАТЬ"; }, 2000);
  }

  const container = document.getElementById("batch_items_rows"); if (!container) return;
  const rows = container.querySelectorAll(".batch-item-row"); const items = [];
  let invalidQuantity = false;

  rows.forEach(row => {
    const pid = row.querySelector(".batch-product").value;
    const qty = Number(row.querySelector(".batch-qty").value);
    if (!pid) return;
    if (!Number.isSafeInteger(qty) || qty <= 0) { invalidQuantity = true; return; }
    const product = data.products.find(p => String(p.id) === String(pid));
    if (!product) return;
    items.push({ productId: product.id, productName: product.name, qty });
  });

  if (invalidQuantity) return alert("Количество изделий в партии должно быть целым положительным числом");
  if (items.length === 0) return alert("Добавьте хотя бы одно изделие с количеством");

  const title = document.getElementById("b_title").value.trim();
  const responsible = document.getElementById("b_responsible").value;
  const dateStart = document.getElementById("b_date_start").value || null;
  const dateEnd = document.getElementById("b_date_end").value || null;
  const note = document.getElementById("b_note").value.trim();

  let calTaskId = null;
  if (dateStart) {
    calTaskId = uid();
      const batchType = document.getElementById("b_type") ? document.getElementById("b_type").value : "restock";

    const calTask = {
      id: calTaskId,
      type: batchType, // <-- Теперь тип берется из выпадающего списка
      title: (batchType === "restock" ? "Пополнение: " : "Новая позиция: ") + (title || "Партия"),
      date_start: dateStart,
      date_end: dateEnd || dateStart,
      responsible: responsible,
      note: "Создано из раздела Партии",
      done: false,
      updatedAt: new Date().toISOString()
    };
    data.tasks = data.tasks || [];
    data.tasks.push(calTask);
  }

  const commonBatch = () => ({
    id: uid(), created: new Date().toLocaleString(), responsible, dateStart, dateEnd, note, stage: 1,
    stages: { 1: { done: false, waxUsed: null }, 2: { done: false, opokaId: null }, 3: { done: false, cycleId: null }, 4: { done: false, metalUsed: null, metalReturned: null }, 5: { done: false }, 6: { done: false }, 7: { done: false }, 8: { done: false } },
    stageCosts: {}, totalCost: 0, calTaskId: calTaskId
  });

  const groupId = "g_" + uid();
  const group = { id: groupId, title: title || ("Задание от " + new Date().toLocaleDateString()), type: "production", responsible, date_start: dateStart, date_end: dateEnd, note, updatedAt: new Date().toISOString() };
  data.groups = data.groups || []; data.groups.push(group);

  items.forEach(item => {
    const batch = { ...commonBatch(), productId: item.productId, productName: item.productName, qty: item.qty, groupId };
    data.batches.push(batch);
  });

  // Уведомление ответственному
  if (group.responsible && group.responsible.trim() !== "") {
    const responsibleEmp = (data.employees || []).find(e => e.name === group.responsible);
    const currentUser = getCurrentUser();
    if (responsibleEmp && currentUser && String(responsibleEmp.id) !== String(currentUser.id)) {
      addNotification(
        responsibleEmp.id,
        'batch_assigned',
        'Новое производственное задание',
        `Вас назначили ответственным в задании "${group.title}"`,
        `batch:${groupId}`
      );
    }
  }

  showToast("Создано задание: " + items.length + " партий", "success");

  document.getElementById("b_title").value = ""; document.getElementById("b_date_start").value = ""; document.getElementById("b_date_end").value = ""; document.getElementById("b_note").value = "";
  const rowsContainer = document.getElementById("batch_items_rows");
  rowsContainer.innerHTML = `<div class="row batch-item-row"><select class="batch-product" style="min-width:220px"></select><input class="batch-qty" type="number" value="1" placeholder="Количество" style="width:110px"></div>`;
  setTimeout(() => { renderCalendar(); }, 150);
  renderBatchProductSelect(); save(); renderBatches();
}

function deleteBatch(id) {
  if (!confirm("Удалить партию?")) return;
  markDeleted(data, "batches", id); save(); renderBatches();
}

function writeOffMaterial(matId, qty, strict = false) {
  const m = matById(matId);
  if (!m) {
    showToast("Материал не найден. Обновите справочники и повторите действие.", "error");
    return null;
  }

  const cost = RusichAccounting.materialCost(qty, m.price);
  if (cost === null) {
    showToast(`Некорректное количество или цена материала "${m.name}". Списание отменено.`, "error");
    return null;
  }

  // Если материал не бесконечный и на складе не хватает - блокируем
  if (!m.infinite && strict && (+m.stock || 0) + 1e-9 < qty) {
    showToast(`Недостаточно материала "${m.name}": нужно ${fmt(qty,3)}, на складе ${fmt(m.stock,3)}. Списание отменено.`, "error");
    return null;
  }

  // Уменьшаем остаток только если он не бесконечный
  if (!m.infinite && qty > 0) {
    m.stock = RusichAccounting.roundQuantity((+m.stock || 0) - qty, 3);
    m.updatedAt = new Date().toISOString();
    if (typeof renderMaterials === 'function') renderMaterials();
  }
  save();
  return cost;
}

function validateMaterialConsumption(consumptions) {
  const totals = new Map();
  for (const entry of consumptions) {
    const material = matById(entry.id);
    const quantity = Number(entry.qty);
    if (!material || !Number.isFinite(quantity) || quantity < 0 || RusichAccounting.materialCost(quantity, material.price) === null) {
      showToast("Проверьте материалы, количество и цену. Списание отменено.", "error");
      return false;
    }
    const key = String(material.id);
    const current = totals.get(key) || { material, quantity: 0 };
    current.quantity += quantity;
    totals.set(key, current);
  }
  for (const { material, quantity } of totals.values()) {
    if (!material.infinite && (+material.stock || 0) + 1e-9 < quantity) {
      showToast(`Недостаточно материала "${material.name}": нужно ${fmt(quantity,3)}, на складе ${fmt(material.stock,3)}. Списание отменено.`, "error");
      return false;
    }
  }
  return true;
}

function findStockForProduct(productId, productName) {
  const stock = data.stock || [];
  const identified = stock.find(item => item.productId != null && String(item.productId) === String(productId));
  if (identified) return identified;
  return stock.find(item => item.productId == null && item.productName === productName);
}

function stockContainsBatch(stockItem, batchId) {
  return String(stockItem.batchId == null ? "" : stockItem.batchId)
    .split(",")
    .map(id => id.trim())
    .includes(String(batchId));
}

function completeStage1(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return alert("Партия не найдена. Обновите страницу (F5).");
  if (+b.stage !== 1) return alert("Этот этап уже выполнен или недоступен.");

  const p = data.products.find(x => String(x.id) === String(b.productId));
  if (!p) return alert("Изделие удалено. Удалите партию и создайте заново.");

  const waxId = document.getElementById("s1_wax_"+bid).value;
  const used = +document.getElementById("s1_"+bid).value || 0;
  if (used <= 0) return alert("Укажите вес воска");
  if (!waxId) return alert("Выберите воск");

  const cost = writeOffMaterial(waxId, used, true);
  if (cost === null) return;

  b.stages[1].waxUsed = used;
  b.stages[1].waxId = waxId;
  b.stages[1].done = true;
  b.stageCosts[1] = cost;
  b.stage = 2;
  save();
  renderBatches();
}

function completeStage2(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return alert("Партия не найдена.");
  if (+b.stage !== 2) return alert("Этот этап уже выполнен или недоступен.");

  const opokaId = document.getElementById("s2_opoka_"+bid).value;
  const opoka = data.opokas.find(o => String(o.id) === String(opokaId));
  if (!opoka) return alert("Выберите опоку");

  const matMassId = document.getElementById("s2_mat_mass_"+bid).value;
  const matWaterId = document.getElementById("s2_mat_water_"+bid).value;

  if (!validateMaterialConsumption([
    { id: matMassId, qty: opoka.mass },
    { id: matWaterId, qty: opoka.water },
  ])) return;

  const c1 = writeOffMaterial(matMassId, opoka.mass, true); if (c1 === null) return;
  const c2 = writeOffMaterial(matWaterId, opoka.water, true); if (c2 === null) return;

  b.stages[2].opokaId = opokaId;
  b.stages[2].done = true;
  b.stageCosts[2] = c1 + c2;
  b.stage = 3;
  save();
  renderBatches();
}

function completeStage3(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return;
  if (+b.stage !== 3) return alert("Этот этап уже выполнен или недоступен.");
  const cycleId = document.getElementById("s3_"+bid).value;
  const cycle = data.cycles.find(c => String(c.id) === String(cycleId));
  if (!cycle) return alert("Выберите цикл");
  const kwh = cycle.hours * cycle.kw;
  const cost = writeOffMaterial(cycle.matEnergy, kwh, true);
  if (cost === null) return;
  b.stages[3].cycleId = cycleId; b.stages[3].done = true; b.stageCosts[3] = cost; b.stage = 4; save(); renderBatches();
}

function completeStage4(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return;
  if (+b.stage !== 4) return alert("Этот этап уже выполнен или недоступен.");

  const used = +document.getElementById("s4_used_"+bid).value || 0;
  const ret = +document.getElementById("s4_ret_"+bid).value || 0;
  const matMetalId = document.getElementById("s4_mat_metal_"+bid).value;

  if (used <= 0) return alert("Укажите использованный металл");
  if (ret < 0) return alert("Возврат не может быть отрицательным");
  if (ret > used) return alert("Возврат не может быть больше, чем использовано");
  if (!matMetalId) return alert("Выберите металл");

  const consumed = used - ret;
  const metal = matById(matMetalId);
  if (!metal) return alert("Выбранный металл не найден. Обновите справочник.");
  const cost = RusichAccounting.materialCost(consumed, metal.price);
  if (cost === null) return alert("Проверьте цену металла. Списание отменено.");
  const debitResult = writeOffMaterial(matMetalId, used, true);
  if (debitResult === null) return;

  b.stages[4].metalUsed = used;
  b.stages[4].metalReturned = ret;
  b.stages[4].done = true;

  if (!metal.infinite && ret > 0) {
    metal.stock = RusichAccounting.roundQuantity((+metal.stock || 0) + ret, 3);
    metal.updatedAt = new Date().toISOString();
  }

  b.stageCosts[4] = cost;
  b.stage = 5;
  save();
  renderBatches();
}

function completeStageN(bid, stageNum) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return alert("Партия не найдена. Обновите страницу (F5).");
  if (+b.stage !== +stageNum) return alert("Этот этап уже выполнен или недоступен.");
  if (!Number.isSafeInteger(+b.qty) || +b.qty <= 0) return alert("В партии должно быть целое положительное количество изделий.");
  const p = data.products.find(x => String(x.id) === String(b.productId));
  if (!p) return alert("Изделие удалено. Удалите партию и создайте заново.");

  const currentUser = getCurrentUser();

  // Обработка этапа 5 (Обработка) - переходим на 5.5 (КК)
  if (stageNum === 5) {
    let matId = p.matProc;
    let qtyPerUnit = p.normProc;
    const qty = qtyPerUnit * b.qty;
    const cost = matId ? writeOffMaterial(matId, qty, true) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 5.5; // Переход к контролю качества после обработки
  }
  // Контроль качества после обработки (этап 5.5)
  else if (stageNum === 5.5) {
    if (!currentUser || currentUser.role !== 'admin') {
      return alert("Только Руководитель может подтвердить контроль качества!");
    }
    b.stage = 6; // Переход к гальванике
  }
  // Этап 6 (Гальваника)
  else if (stageNum === 6) {
    let matId = p.matGalv;
    let qtyPerUnit = p.normGalv;
    const qty = qtyPerUnit * b.qty;
    const cost = matId ? writeOffMaterial(matId, qty, true) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 7; // Переход к чернению
  }
  // Этап 7 (Чернение) - переходим на 7.5 (КК)
  else if (stageNum === 7) {
    let matId = p.matBlk;
    let qtyPerUnit = p.normBlk;
    const qty = qtyPerUnit * b.qty;
    const cost = matId ? writeOffMaterial(matId, qty, true) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 7.5; // Переход к контролю качества после чернения
  }
  // Контроль качества после чернения (этап 7.5)
  else if (stageNum === 7.5) {
    if (!currentUser || currentUser.role !== 'admin') {
      return alert("Только Руководитель может подтвердить контроль качества!");
    }
    b.stage = 8; // Переход к упаковке
  }
  // Этап 8 (Упаковка) - завершение партии
  else if (stageNum === 8) {
    let matId = p.matPack;
    let qtyPerUnit = p.normPack;
    const qty = qtyPerUnit * b.qty;
    const existingStock = findStockForProduct(p.id, p.name);
    if (existingStock && RusichAccounting.remainingInventoryValue(existingStock.remaining, existingStock.costPerUnit, existingStock.remainingValue) === null) {
      return alert("В складской записи повреждена себестоимость. Этап упаковки не списан.");
    }
    const cost = matId ? writeOffMaterial(matId, qty, true) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 9;
    b.finished = true;
    b.finishedAt = new Date().toLocaleString();
    b.totalCost = RusichAccounting.sumMoney(Object.values(b.stageCosts)) || 0;

    const newCostPerUnit = +(b.totalCost / b.qty).toFixed(6);

    if (existingStock) {
      const receipt = RusichAccounting.receiveInventory(
        existingStock.remaining, existingStock.costPerUnit, existingStock.remainingValue, b.qty, b.totalCost
      );
      if (!receipt) return alert("Не удалось пересчитать стоимость остатка. Проверьте складскую запись.");
      existingStock.costPerUnit = receipt.costPerUnit;
      existingStock.remaining = receipt.remaining;
      existingStock.remainingValue = receipt.remainingValue;
      existingStock.lastReceiptQty = b.qty;
      existingStock.batchId = existingStock.batchId + ", " + b.id;
      existingStock.updatedAt = new Date().toISOString();
    } else {
      data.stock.push({ id: uid()+"_"+b.id, batchId: b.id, productId: b.productId, productName: p.name, remaining: b.qty, lastReceiptQty: b.qty, remainingValue: b.totalCost, costPerUnit: newCostPerUnit });
    }

    if (b.groupId) {
      const groupBatches = data.batches.filter(x => String(x.groupId) === String(b.groupId));
      const allDone = groupBatches.every(x => x.finished);

      if (allDone) {
        const group = data.groups.find(g => String(g.id) === String(b.groupId));
        if (group) {
           const calTask = data.tasks.find(t => t.type === "production_task" && t.title.includes(group.title));
           if (calTask) {
             calTask.done = true;
             calTask.updatedAt = new Date().toISOString();
           }
           showToast("🏆 Всё производственное задание завершено!", "success");
        }
      }
    } else {
      if (data.tasks && b.calTaskId) {
        const calTask = data.tasks.find(t => String(t.id) === String(b.calTaskId));
        if (calTask) {
          calTask.done = true;
          calTask.updatedAt = new Date().toISOString();
        }
      }
    }
  } else {
    return alert("Неизвестный этап: " + stageNum);
  }

  // Уведомление руководителям о завершении этапа
  if (currentUser && currentUser.role !== 'admin') {
    const admins = (data.employees || []).filter(e => e.role === 'admin');
    const stageNames = {5:"Обработка", 5.5:"КК после обработки", 6:"Гальваника", 7:"Чернение", 7.5:"КК после чернения", 8:"Упаковка"};

    admins.forEach(admin => {
      if (String(admin.id) !== String(currentUser.id)) {
        if (b.finished) {
          addNotification(
            admin.id,
            'batch_completed',
            'Партия завершена',
            `${currentUser.name} завершил(а) партию #${b.id} (${b.productName} × ${b.qty} шт)`,
            `batch:${b.groupId || b.id}`
          );
        } else {
          addNotification(
            admin.id,
            'stage_completed',
            'Этап производства завершен',
            `${currentUser.name} завершил(а) этап "${stageNames[stageNum] || 'Производство'}" в партии #${b.id} (${b.productName})`,
            `batch:${b.groupId || b.id}`
          );
        }
      }
    });
  }

  // Принудительная отправка в облако
  if (typeof pushAll === 'function') {
    pushAll(data).catch(e => console.warn("Синхронизация отложена:", e.message));
  }

  save();
  renderBatches();
  if (b.finished) renderStock();
  renderCalendar();
}

function calcTheoreticalMetal(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return;

  const opoka = data.opokas.find(o => String(o.id) === String(b.stages[2].opokaId));
  const gatingWeight = opoka && opoka.gating_weight != null ? +opoka.gating_weight : 0;
  const totalWax = (+b.stages[1].waxUsed || 0) + gatingWeight;

  const metalId = document.getElementById("s4_mat_metal_"+bid).value;
  const metal = data.materials.find(m => String(m.id) === String(metalId));

  if (metal && metal.density > 0) {
    const theoretical = totalWax * metal.density;
    document.getElementById("s4_theoretical_"+bid).textContent = `≈ ${fmt(theoretical, 3)} г`;
  } else {
    document.getElementById("s4_theoretical_"+bid).textContent = `(плотность не указана)`;
  }
}

function renderBatchCard(b) {
  if (typeof renderAllMaterialSelects === 'function') renderAllMaterialSelects();
  const p = data.products.find(x => x.id === b.productId); if (!p) return "";
  const s = b.stages; const st = b.stage;
  const photoHtml = (p && p.photo) ? `<img src="${p.photo}" alt="" style="width:60px;height:60px;object-fit:cover;border-radius:4px;flex-shrink:0;cursor:pointer;" onclick="window.open('${p.photo}','_blank')">` : "";

  let progressHtml = '<div class="progress-track">';
  for (let i = 1; i <= 8; i++) {
    let cls = "progress-step";
    if (i === 5) {
      if (s[5] && s[5].done) cls += " done";
      else if (st === 5 || st === 5.5) cls += " current";
    } else if (i === 7) {
      if (s[7] && s[7].done) cls += " done";
      else if (st === 7 || st === 7.5) cls += " current";
    } else {
      if (s[i] && s[i].done) cls += " done";
      else if (st === i) cls += " current";
    }
    progressHtml += `<div class="${cls}">${i}</div>`;
  }
  progressHtml += '</div>';

  let html = `<div class="stage ${st===1?'active':''}" data-batch-id="${escapeHtml(String(b.id))}">
   <div class="stage-title" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
   <span style="display:flex;align-items:center;gap:10px;">${photoHtml}<span>Партия #${b.id} — ${escapeHtml(b.productName)} × ${b.qty} шт</span></span>
   <div style="display:flex;gap:6px;">
     <button class="action" onclick="openTaskChat('batch_${b.id}', 'Партия #${b.id} — ${escapeHtml(b.productName)}')">💬 Обсудить</button>
     <button class="action danger master-hidden" onclick="deleteBatch('${b.id}')">× Удалить</button>
   </div>
 </div>
    ${progressHtml}
    <div class="stage-info">Создана: ${escapeHtml(b.created)}${b.responsible ? " • Ответственный: " + escapeHtml(b.responsible) : ""}</div>`;

  if (!s[1].done) {
    const norm = p.normWax * b.qty;
    html += `<div class="stage ${st===1?'active':''}"><div class="stage-title">1. Создание восковок ${st===1?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма: ${fmt(norm,3)} г воска. Выберите воск и введите вес:</div>`;
    if (st === 1) {
      html += `<div class="row">
        <select id="s1_wax_${b.id}">${data.materials.filter(m => m.type === 'wax').map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("")}</select>
        <input id="s1_${b.id}" type="number" step="0.001" placeholder="Вес воска, г">
        <input type="file" id="s1_photo_${b.id}" accept="image/*" style="display:none" onchange="uploadStagePhoto('${b.id}', 1, this)">
        <button class="action" onclick="document.getElementById('s1_photo_${b.id}').click()">📷 Фото</button>
        <button class="action ok" onclick="completeStage1(${b.id})">Этап завершён</button>
      </div>`;
    }
    html += `</div>`;
  } else {
    html += `<div class="stage done"><div class="stage-title">1. Восковки <span class="badge badge-done">завершён</span></div><div class="stage-info">Использовано: ${fmt(s[1].waxUsed,3)} г — ${fmt(b.stageCosts[1])} ₽</div></div>`;
  }

  if (s[1].done && !s[2].done) {
    html += `<div class="stage ${st===2?'active':''}"><div class="stage-title">2. Формовка ${st===2?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Выберите опоку и материалы:</div>`;
    if (st === 2) {
      html += `<div class="row">
        <select id="s2_opoka_${b.id}">${data.opokas.map(o => `<option value="${o.id}">${escapeHtml(o.name)} (${o.mass} г + ${o.water} мл)</option>`).join("")}</select>
        <select id="s2_mat_mass_${b.id}">${data.materials.filter(m => m.type === 'formomass').map(m => `<option value="${m.id}">${escapeHtml(m.name)} (Формомасса)</option>`).join("")}</select>
        <select id="s2_mat_water_${b.id}">${data.materials.filter(m => m.type === 'water').map(m => `<option value="${m.id}">${escapeHtml(m.name)} (Вода)</option>`).join("")}</select>
        <button class="action ok" onclick="completeStage2(${b.id})">Этап завершён</button>
      </div>`;
    }
    html += `</div>`;
  } else if (s[2].done) {
    const o = data.opokas.find(x => x.id === s[2].opokaId);
    html += `<div class="stage done"><div class="stage-title">2. Формовка <span class="badge badge-done">завершён</span></div><div class="stage-info">Опока: ${o ? escapeHtml(o.name) : "?"} — ${fmt(b.stageCosts[2])} ₽</div></div>`;
  }

  if (s[2].done && !s[3].done) {
    html += `<div class="stage ${st===3?'active':''}"><div class="stage-title">3. Прокалка ${st===3?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Выберите цикл:</div>`;
    if (st === 3) html += `<div class="row"><select id="s3_${b.id}">${data.cycles.map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${c.hours}ч × ${c.kw}кВт = ${fmt(c.hours*c.kw)} кВт·ч)</option>`).join("")}</select><button class="action ok" onclick="completeStage3(${b.id})">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[3].done) {
    const c = data.cycles.find(x => x.id === s[3].cycleId);
    html += `<div class="stage done"><div class="stage-title">3. Прокалка <span class="badge badge-done">завершён</span></div><div class="stage-info">Цикл: ${c ? escapeHtml(c.name) : "?"} — ${fmt(b.stageCosts[3])} ₽</div></div>`;
  }

  if (s[3].done && !s[4].done) {
    const opoka = data.opokas.find(o => String(o.id) === String(s[2].opokaId));
    const gatingWeight = opoka ? (opoka.gating_weight || 0) : 0;
    const totalWax = (s[1].waxUsed || 0) + gatingWeight;

    html += `<div class="stage ${st===4?'active':''}"><div class="stage-title">4. Литьё ${st===4?'<span class="badge badge-active">активен</span>':''}</div>`;
    html += `<div class="stage-info">Вес воска с литником: <b>${fmt(totalWax,3)} г</b></div>`;
    html += `<div class="stage-info">Выберите металл (теоретический вес рассчитается автоматически):</div>`;

    if (st === 4) {
      html += `<div class="row">
        <select id="s4_mat_metal_${b.id}" onchange="calcTheoreticalMetal(${b.id})">${data.materials.filter(m => m.type === 'metal').map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("")}</select>
        <span id="s4_theoretical_${b.id}" style="font-weight:600; color:#2b6cb0;"></span>
        <input id="s4_used_${b.id}" type="number" step="0.001" placeholder="Факт. использовано, г">
        <input id="s4_ret_${b.id}" type="number" step="0.001" placeholder="Возврат, г" value="0">
        <input type="file" id="s4_photo_${b.id}" accept="image/*" style="display:none" onchange="uploadStagePhoto('${b.id}', 4, this)">
        <button class="action" onclick="document.getElementById('s4_photo_${b.id}').click()">📷 Фото</button>
        <button class="action ok" onclick="completeStage4(${b.id})">Этап завершён</button>
      </div>`;
    }
    html += `</div>`;
  } else if (s[4].done) {
    html += `<div class="stage done"><div class="stage-title">4. Литьё <span class="badge badge-done">завершён</span></div><div class="stage-info">Использовано: ${fmt(s[4].metalUsed,3)} г, возврат: ${fmt(s[4].metalReturned,3)} г — ${fmt(b.stageCosts[4])} ₽</div></div>`;
  }

  // Этап 5: Обработка
  if (s[4].done && !s[5].done) {
    html += `<div class="stage ${st===5?'active':''}"><div class="stage-title">5. Обработка ${st===5?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма расхода применится автоматически.</div>`;
    if (st === 5) html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 5)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[5].done) {
    html += `<div class="stage done"><div class="stage-title">5. Обработка <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[5])} ₽</div></div>`;
  }

  // Этап 5.1: Контроль качества после обработки
  if (s[5].done && st >= 5.5) {
    const isActive = st === 5.5;
    html += `<div class="stage ${isActive?'active':''}"><div class="stage-title">5.1. Контроль качества после обработки ${isActive?'<span class="badge badge-active">активен</span>':''}</div>`;
    if (isActive) {
      const currentUser = getCurrentUser();
      if (currentUser && currentUser.role === 'admin') {
        html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 5.5)">✅ Подтвердить КК</button></div>`;
      } else {
        html += `<div class="stage-info">Ожидает проверки Руководителя</div>`;
      }
    }
    html += `</div>`;
  }

  // Этап 6: Гальваника
  if (st > 5.5 && s[5].done && !s[6].done) {
    html += `<div class="stage ${st===6?'active':''}"><div class="stage-title">6. Гальваника ${st===6?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма расхода применится автоматически.</div>`;
    if (st === 6) html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 6)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[6].done) {
    html += `<div class="stage done"><div class="stage-title">6. Гальваника <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[6])} ₽</div></div>`;
  }

  // Этап 7: Чернение
  if (st > 6 && s[6].done && !s[7].done) {
    html += `<div class="stage ${st===7?'active':''}"><div class="stage-title">7. Чернение ${st===7?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма расхода применится автоматически.</div>`;
    if (st === 7) html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 7)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[7].done) {
    html += `<div class="stage done"><div class="stage-title">7. Чернение <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[7])} ₽</div></div>`;
  }

  // Этап 7.1: Контроль качества после чернения
  if (s[7].done && st >= 7.5) {
    const isActive = st === 7.5;
    html += `<div class="stage ${isActive?'active':''}"><div class="stage-title">7.1. Контроль качества после чернения ${isActive?'<span class="badge badge-active">активен</span>':''}</div>`;
    if (isActive) {
      const currentUser = getCurrentUser();
      if (currentUser && currentUser.role === 'admin') {
        html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 7.5)">✅ Подтвердить КК</button></div>`;
      } else {
        html += `<div class="stage-info">Ожидает проверки Руководителя</div>`;
      }
    }
    html += `</div>`;
  }

  // Этап 8: Упаковка
  if (st > 7.5 && s[7].done && !s[8].done) {
    html += `<div class="stage ${st===8?'active':''}"><div class="stage-title">8. Упаковка ${st===8?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма расхода применится автоматически.</div>`;
    if (st === 8) html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 8)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[8].done) {
    html += `<div class="stage done"><div class="stage-title">8. Упаковка <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[8])} ₽</div></div>`;
  }

  html += `<div class="stage-info"><b>Себестоимость партии: ${fmt(Object.values(b.stageCosts).reduce((a,x)=>a+x,0))} ₽</b></div></div>`;
  return html;
}

function collapseAllGroups() {
  if (!data.groups || data.groups.length === 0) return;
  let changed = false;
  data.groups.forEach(g => { if (!g.collapsed) { g.collapsed = true; g.updatedAt = new Date().toISOString(); changed = true; } });
  if (changed) save();
}

function toggleGroupCollapsed(groupId) {
  if (!data.groups) return;
  const g = data.groups.find(x => String(x.id) === String(groupId)); if (!g) return;
  g.collapsed = !g.collapsed; g.updatedAt = new Date().toISOString(); save(); renderBatches();
}

function finishGroup(groupId) {
  const group = data.groups.find(g => String(g.id) === String(groupId));
  if (!group) return;
  const groupBatches = data.batches.filter(b => String(b.groupId) === String(groupId));
  if (groupBatches.length === 0) return;
  const incomplete = groupBatches.filter(b => !b.finished || +b.stage !== 9);
  const warning = incomplete.length
    ? ` В ${incomplete.length} партиях этапы не завершены; в себестоимость попадут только уже записанные расходы.`
    : "";
  if (!confirm("Закрыть задание и переместить партии на склад?" + warning)) return;

  // Подготавливаем все складские поступления заранее: ошибка в одной записи
  // не должна закрыть часть партий и оставить группу в смешанном состоянии.
  const receipts = [];
  const projectedStock = new Map();
  for (const b of groupBatches) {
    if (!Number.isSafeInteger(+b.qty) || +b.qty <= 0) return alert(`У партии ${b.id} некорректное количество. Группа не изменена.`);
    const stageCosts = Object.values(b.stageCosts || {});
    if (stageCosts.some(value => !Number.isFinite(+value) || +value < 0)) return alert(`У партии ${b.id} некорректная себестоимость. Группа не изменена.`);
    const totalCost = RusichAccounting.sumMoney(stageCosts);
    if (totalCost === null) return alert(`Не удалось рассчитать себестоимость партии ${b.id}. Группа не изменена.`);
    const existingStock = findStockForProduct(b.productId, b.productName);
    if (existingStock && !data.stock.some(s => stockContainsBatch(s, b.id))) {
      const key = String(existingStock.id);
      const prior = projectedStock.get(key);
      const receipt = RusichAccounting.receiveInventory(
        prior ? prior.remaining : existingStock.remaining,
        prior ? prior.costPerUnit : existingStock.costPerUnit,
        prior ? prior.remainingValue : existingStock.remainingValue,
        b.qty, totalCost
      );
      if (!receipt) return alert(`Не удалось пересчитать складскую запись партии ${b.id}. Группа не изменена.`);
      projectedStock.set(key, receipt);
      receipts.push({ batch: b, existingStock, receipt, totalCost });
    } else if (!data.stock.some(s => stockContainsBatch(s, b.id))) {
      receipts.push({ batch: b, totalCost });
    }
  }

  // Ручное закрытие группы остаётся доступным, но повторный запуск не дублирует склад.
  groupBatches.forEach(b => {
    b.finished = true;
    b.stage = 9;
    b.totalCost = RusichAccounting.sumMoney(Object.values(b.stageCosts || {}));
  });
  receipts.forEach(({ batch: b, existingStock, receipt, totalCost }) => {
    if (existingStock) {
      existingStock.costPerUnit = receipt.costPerUnit;
      existingStock.remaining = receipt.remaining;
      existingStock.remainingValue = receipt.remainingValue;
      existingStock.lastReceiptQty = b.qty;
      existingStock.batchId = existingStock.batchId + ", " + b.id;
      existingStock.updatedAt = new Date().toISOString();
    } else {
      data.stock.push({ id: uid()+"_"+b.id, batchId: b.id, productId: b.productId, productName: b.productName, remaining: b.qty, lastReceiptQty: b.qty, remainingValue: totalCost, costPerUnit: +(totalCost / b.qty).toFixed(6) });
    }
  });

  // 2. Гасим задачу в календаре
  const calTask = data.tasks.find(t => t.type === "production_task" && t.title.includes(group.title));
  if (calTask) {
    calTask.done = true;
    calTask.updatedAt = new Date().toISOString();

    // Уведомление о завершении производственного задания
    const currentUser = getCurrentUser();
    if (currentUser) {
      const admins = (data.employees || []).filter(e => e.role === 'admin');
      admins.forEach(admin => {
        if (String(admin.id) !== String(currentUser.id)) {
          addNotification(
            admin.id,
            'production_completed',
            'Производственное задание завершено',
            `${currentUser.name} завершил(а) задание "${group.title}"`,
            `batch:${groupId}`
          );
        }
      });
    }
  }

  save();
  renderBatches();
  renderCalendar();
  renderStock();
  showToast("✅ Задание полностью завершено", "success");
}

function renderBatches() {
  const active = data.batches.filter(b => {
    if (!b.finished) return true;
    if (b.groupId) {
      const groupBatches = data.batches.filter(x => String(x.groupId) === String(b.groupId));
      const allDone = groupBatches.every(x => x.finished);
      if (!allDone) return true;
    }
    return false;
  });
  const done = data.batches.filter(b => b.finished);
  const groupsMap = {}; const noGroup = []; data.groups = data.groups || [];

  active.forEach(b => {
    if (b.groupId) { if (!groupsMap[b.groupId]) groupsMap[b.groupId] = []; groupsMap[b.groupId].push(b); }
    else { noGroup.push(b); }
  });

  let html = "";
  Object.keys(groupsMap).forEach(gid => {
    const group = data.groups.find(g => String(g.id) === String(gid));
    const items = groupsMap[gid]; if (items.length === 0) return;
    if (!group) { items.forEach(b => { html += renderBatchCard(b); }); return; }
    const title = group.title || ("от " + (group.date_start || ""));
    const responsible = group.responsible || "—";
    const period = group.date_start ? (group.date_end && group.date_end !== group.date_start ? group.date_start + " — " + group.date_end : group.date_start) : "—";
    const isCollapsed = !!group.collapsed;

    html += `<div class="task-group"><div class="task-group-header"><div class="task-group-title">📦 ПРОИЗВОДСТВЕННОЕ ЗАДАНИЕ ${escapeHtml(title)}</div><div class="task-group-meta">Ответственный: ${escapeHtml(responsible)}</div><div class="task-group-meta">Срок: ${escapeHtml(period)}</div><div class="row" style="margin-top:8px"><button class="action" onclick="toggleGroupCollapsed('${gid}')">${isCollapsed ? "▸ РАСКРЫТЬ" : "▾ СВЕРНУТЬ"}</button><button class="action ok" onclick="finishGroup('${gid}')">✔ Завершить задание</button><button class="action danger master-hidden" onclick="deleteGroup('${gid}')">× Удалить задание</button></div></div>`;
    if (!isCollapsed) { html += `<div class="task-group-body">`; items.forEach(b => { html += renderBatchCard(b); }); html += `</div>`; }
    html += `</div>`;
  });

  noGroup.forEach(b => { html += renderBatchCard(b); });
  document.getElementById("active_batches").innerHTML = html || `<p class="hint">Нет активных партий</p>`;

  const doneGroups = {};
  done.forEach(b => {
    const gid = b.groupId || "no_group";
    if (!doneGroups[gid]) doneGroups[gid] = [];
    doneGroups[gid].push(b);
  });

  let doneHtml = "";
  Object.keys(doneGroups).forEach(gid => {
    const group = data.groups.find(g => String(g.id) === String(gid));
    const title = group ? group.title : "Одиночные партии";
    doneHtml += `<div class="task-group"><div class="task-group-header"><div class="task-group-title">✅ ЗАВЕРШЕНО: ${escapeHtml(title)}</div></div>`;
    doneHtml += `<div class="task-group-body">`;
    doneGroups[gid].forEach(b => {
      doneHtml += `
  <details data-batch-id="${escapeHtml(String(b.id))}" style="margin-bottom:12px; border:1px solid var(--border-light); border-radius:var(--r-md); padding:12px; background:rgba(255,255,255,0.03);">
    <summary style="cursor:pointer; font-size:14px; font-weight:600; color:#fff; list-style: none;">
      Партия #${b.id} — ${escapeHtml(b.productName)} × ${b.qty} шт <span class="badge badge-done">готово</span>
    </summary>
    <div style="margin-top:16px; font-size:13px; color:rgba(255,255,255,0.7);">
      <div style="margin-bottom:12px; padding-bottom:12px; border-bottom:1px solid rgba(255,255,255,0.05);">
        <div><b>Себестоимость:</b> ${fmt(b.totalCost)} ₽ (${fmt(b.totalCost/b.qty)} ₽/шт)</div>
        <div><b>Ответственный:</b> ${escapeHtml(b.responsible) || "—"}</div>
        <div><b>Завершено:</b> ${b.finishedAt || "—"}</div>
      </div>
      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px;">
        <div><b>Воск:</b> ${fmt(b.stages[1].waxUsed, 3)} г — ${fmt(b.stageCosts[1])} ₽</div>
        <div><b>Формовка:</b> ${fmt(b.stageCosts[2])} ₽</div>
        <div><b>Прокалка:</b> ${fmt(b.stageCosts[3])} ₽</div>
        <div><b>Литьё (металл):</b> ${fmt(b.stages[4].metalUsed, 3)} г (возврат ${fmt(b.stages[4].metalReturned, 3)} г) — ${fmt(b.stageCosts[4])} ₽</div>
        <div><b>Обработка:</b> ${fmt(b.stageCosts[5])} ₽</div>
        <div><b>Гальваника:</b> ${fmt(b.stageCosts[6])} ₽</div>
        <div><b>Чернение:</b> ${fmt(b.stageCosts[7])} ₽</div>
        <div><b>Упаковка:</b> ${fmt(b.stageCosts[8])} ₽</div>
      </div>
      ${b.photoWax ? `<div style="margin-top:12px;"><b>Фото восковки:</b><br><img src="${b.photoWax}" style="max-height:100px; border-radius:4px; margin-top:4px;"></div>` : ''}
      ${b.photoMetal ? `<div style="margin-top:12px;"><b>Фото литья:</b><br><img src="${b.photoMetal}" style="max-height:100px; border-radius:4px; margin-top:4px;"></div>` : ''}
      <div style="margin-top:12px; border-top:1px solid rgba(255,255,255,0.05); padding-top:12px;">
        <button class="action danger master-hidden" onclick="deleteBatch('${b.id}')" style="width:auto;">Удалить</button>
      </div>
    </div>
  </details>`;
    });
    doneHtml += `</div></div>`;
  });
  document.getElementById("done_batches").innerHTML = doneHtml || `<p class="hint">Нет завершенных партий</p>`;
}
