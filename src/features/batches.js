// Lock the per-piece specification at launch, not the current stock or prices.
function batchRecipe(product) {
  const keys=['normWax','normProc','normGalv','normBlk','normPack','matWax','matProc','matGalv','matBlk','matPack'];
  return {
    ...Object.fromEntries(keys.map(key=>[key,product[key]??null])),
    extra_materials: (product.extra_materials || []).map(item => ({...item}))
  };
}
function batchRecipeError(product,qty,manualRate=data.settings?.[0]?.production_manual_rate ?? null) {
  if(!product) return 'Изделие не найдено. Обновите список.';
  if(!Number.isSafeInteger(+qty)||+qty<=0) return 'Проверьте количество изделий.';
  for(const [suffix,label] of [['Wax','воск'],['Proc','обработка'],['Galv','гальваника'],['Blk','чернение'],['Pack','упаковка']]) {
    if (suffix === 'Proc' && manualRate !== null) continue;
    const n=Number(product['norm'+suffix]??0);
    if(n===0) continue;
    const material=matById(product['mat'+suffix]);
    if(n<0 || RusichAccounting.roundQuantity(n,3)!==n || !material || material.type==='metal' || (suffix==='Wax'&&!stageMaterial(material.id,'wax'))) {
      return product.name+' — проверьте материал и норму в карточке изделия ('+label+').';
    }
  }
  if ((product.extra_materials || []).some(item => !validProductionExtra(item)))
    return product.name+' — проверьте дополнительные расходники в карточке изделия.';
  return '';
}
function batchProduct(b) {
  const p=data.products.find(x=>String(x.id)===String(b.productId));
  if (!p) return p;
  const recipe = b.stages?.[1]?.recipe;
  const resolved = {...p,...recipe,extra_materials:recipe?.extra_materials || []};
  if (b.stages?.production?.manualRate != null) resolved.normProc = 0;
  return resolved;
}
function stageOptions(type,id) {
  const rows=data.materials.filter(m=>m.type===type);
  return '<option value="">Выберите материал</option>'+rows.map(m=>'<option value="'+escapeHtml(m.id)+'" '+(String(m.id)===String(id)?'selected':'')+'>'+escapeHtml(m.name)+' · '+(m.infinite?'∞':escapeHtml(m.stock))+' '+escapeHtml(m.unit)+'</option>').join('');
}
function chooseFlask(id) {
  const o=data.opokas.find(r=>String(r.id)===document.getElementById('s2_opoka_'+id).value);
  document.getElementById('s2_mat_mass_'+id).value=o?.matMass??'';
  document.getElementById('s2_mat_water_'+id).value=defaultProductionWater(o);
}
function defaultProductionWater(opoka) {
  const water = (data.materials || []).filter(material => material.type === 'water' && validStageUnit('water', material.unit));
  const configured = data.settings?.[0]?.production_water_id;
  const selected = water.find(material => String(material.id) === String(configured ?? opoka?.matWater));
  if (selected) return String(selected.id);
  const distilled = water.filter(material => /дистилл/i.test(material.name || ''));
  if (distilled.length === 1) return String(distilled[0].id);
  return water.length === 1 ? String(water[0].id) : '';
}
function stageMaterial(id,type) {
  const m=matById(id);
  if(!m || (m.type && m.type!==type)) return false;
  return validStageUnit(type,m.unit);
}
function validStageUnit(type,value) {
  const unit=String(value||'').toLowerCase().replace(/[. ·*]/g,'');
  const allowed={wax:['г','g'],metal:['г','g'],water:['г','g','мл','ml'],formomass:['г','g'],energy:['квч','квтч','kwh']}[type];
  return !unit || !allowed || allowed.includes(unit);
}
function batchPlan(product,count,stage=1,balance=new Map()) {
  if(!product||!Number.isSafeInteger(+count)||count<1) return '';
  const lines=[];
  const norms = [[1,'Wax','Воск'],[5,'Proc','Обработка'],[6,'Galv','Гальваника'],[7,'Blk','Чернение'],[8,'Pack','Упаковка']]
    .map(([step,key,title]) => ({step,title,materialId:product['mat'+key],perUnit:product['norm'+key]}))
    .concat((product.extra_materials || []).map(item => ({...item,step:8,title:'Расходник'})));
  for(const {step,title,materialId,perUnit} of norms){
    if(stage>step) continue;
    const qty=RusichAccounting.roundQuantity((+perUnit||0)*count,3);
    if(!qty) continue;
    const m=matById(materialId);
    if(!m){lines.push('<div class="plan-short">'+title+' · выберите материал</div>');continue}
    const left=RusichAccounting.roundQuantity((balance.get(m.id)??Number(m.stock))-qty,3);
    balance.set(m.id,left);
    lines.push('<div class="'+(!m.infinite&&left<0?'plan-short':'')+'"><span>'+title+' · '+escapeHtml(m.name)+'</span><b>'+qty+' '+escapeHtml(m.unit)+' · '+fmt(RusichAccounting.materialCost(qty,m.price))+' ₽</b>'+(!m.infinite&&left<0?'<small>Не хватает '+(-left)+' '+escapeHtml(m.unit)+'</small>':'')+'</div>');
  }
  return lines.length?'<div class="batch-plan"><strong>'+escapeHtml(product.name)+' · план на '+count+' шт.</strong>'+lines.join('')+'<small>Воск и металл списываются по факту. Упаковка — только на годные изделия.</small></div>':'';
}
function renderBatchProductSelect() {
  const selects = document.querySelectorAll(".batch-product");
  const optionsHTML = '<option value="">Выберите изделие</option>'+data.products.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${p.article ? " ("+escapeHtml(p.article)+")" : ""}</option>`).join("");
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
  const selected = sel.value;
  sel.innerHTML = `<option value="">— Без ответственного —</option>` + list.map(e => `<option value="${escapeHtml(e.name)}">${escapeHtml(e.name)}${e.role ? " ("+escapeHtml(e.role)+")" : ""}</option>`).join("");
  if (selected) sel.value = selected;
  const reviewer = document.getElementById('b_quality_reviewer');
  if (reviewer) {
    const previous = reviewer.value;
    reviewer.innerHTML = qualityReviewerOptions(previous);
  }
}

function canManageProduction(user=getCurrentUser()) {
  return user?.role === 'admin' || ['owner','manager'].includes(user?.accessRole);
}

function canConfirmProductionQuality(batch, user=getCurrentUser()) {
  return Boolean(user && (canManageProduction(user) ||
    (batch.quality_reviewer_id != null && String(user.id) === String(batch.quality_reviewer_id))));
}

function qualityReviewerOptions(selected) {
  return '<option value="">Руководитель</option>' + (data.employees || []).map(employee =>
    `<option value="${escapeHtml(String(employee.id))}" ${String(employee.id) === String(selected)?'selected':''}>${escapeHtml(employee.name)}</option>`).join('');
}

async function setBatchQualityReviewer(id, value) {
  const batch = data.batches.find(row => String(row.id) === String(id));
  if (!batch || batch.finished || batch.cancelled || !canManageProduction()) return;
  if (value && !(data.employees || []).some(row => String(row.id) === value)) return;
  batch.quality_reviewer_id = value || null;
  batch.updatedAt = new Date().toISOString();
  const saved = await save(true);
  renderBatches();
  if (saved) showToast('Проверяющий сохранён.', 'success');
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
    if (!pid) { invalidQuantity=true;return; }
    if (!Number.isSafeInteger(qty) || qty <= 0) { invalidQuantity = true; return; }
    const product = data.products.find(p => String(p.id) === String(pid));
    if (!product) {invalidQuantity=true;return;}
    items.push({ productId: product.id, productName: product.name, qty });
  });

  if (invalidQuantity) return alert("В каждой строке выберите изделие и укажите целое количество больше нуля.");
  if (items.length === 0) return alert("Добавьте хотя бы одно изделие с количеством");

  const title = document.getElementById("b_title").value.trim();
  const responsible = document.getElementById("b_responsible").value;
  const dateStart = document.getElementById("b_date_start").value || null;
  const dateEnd = document.getElementById("b_date_end").value || null;
  const note = document.getElementById("b_note").value.trim();

  const fulfillment = document.getElementById('b_fulfillment')?.value || 'fbs';
  const qualityReviewer = document.getElementById('b_quality_reviewer');
  const qualityReviewerId = qualityReviewer?.value || null;
  try { recordProduction({title,responsible,dateStart,dateEnd,note,items,fulfillment,qualityReviewerId,batchType:document.getElementById("b_type")?.value}); } catch(e) { return alert(e.message); }
  showToast("Создано задание: " + items.length + " партий", "success");

  document.getElementById("b_title").value = ""; document.getElementById("b_date_start").value = ""; document.getElementById("b_date_end").value = ""; document.getElementById("b_note").value = "";
  if (qualityReviewer) qualityReviewer.value = '';
  const rowsContainer = document.getElementById("batch_items_rows");
  rowsContainer.innerHTML = `<div class="row batch-item-row"><select class="batch-product" style="min-width:220px"></select><input class="batch-qty" type="number" value="1" placeholder="Количество" style="width:110px"></div>`;
  setTimeout(() => { renderCalendar(); }, 150);
  renderBatchProductSelect(); save(); renderBatches();
}

function recordProduction({title,responsible,dateStart,dateEnd,note='',items,batchType='restock',fulfillment='fbs',qualityReviewerId=null}) {
  if (!['fbs','fbo'].includes(fulfillment)) throw Error('Выберите назначение выпуска.');
  if(dateStart&&dateEnd&&dateEnd<dateStart) throw Error('Срок завершения раньше начала задания.');
  if (qualityReviewerId && (!canManageProduction() ||
      !(data.employees || []).some(row => String(row.id) === String(qualityReviewerId))))
    throw Error('Выбрать проверяющего может руководитель.');
  const manualRate = data.settings?.[0]?.production_manual_rate ?? null;
  for(const item of items) {
    const error=batchRecipeError(data.products.find(p=>String(p.id)===String(item.productId)),item.qty,manualRate);
    if(error) throw Error(error);
  }
  let calTaskId = null;
  if (dateStart) {
    calTaskId = uid();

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
    if (qualityReviewerId) batch.quality_reviewer_id = String(qualityReviewerId);
    batch.stages.production = { target: item.qty, packed: 0, pending: 0, runs: [], fulfillment, manualRate };
    batch.stages[1].recipe=batchRecipe(data.products.find(p=>String(p.id)===String(item.productId)));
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

  return group;
}

function canDeleteBatch(row) {
  if (!row || row.finished || row.finishedAt || +row.stage!==1 || +row.totalCost ||
      Object.keys(row.stageCosts||{}).length) return false;
  if (Object.values(row.stages||{}).some(s=>s?.done || s?.completedAt || s?.consumption?.length || +s?.waxUsed || +s?.metalUsed)) return false;
  return ![...(data.stock||[]),...(data.archive||[])].some(item=>stockContainsBatch(item,row.id))
    && !(data._syncMoves||[]).some(move=>move.kind==='production' && String(move.ref)===String(row.id));
}

function deleteBatch(id) { return removeProduction(id,false); }
function deleteGroup(id) { return removeProduction(id,true); }

async function removeProduction(id,wholeGroup) {
  if (getCurrentUser()?.role!=='admin') return alert('Удалить партию может только руководитель.');
  const rows=data.batches.filter(b=>String(wholeGroup?b.groupId:b.id)===String(id));
  const groupId=wholeGroup?id:rows[0]?.groupId;
  const group=groupId==null?null:data.groups?.find(g=>String(g.id)===String(groupId));
  if (!rows.length || (wholeGroup&&!group)) return alert('Задание или партия уже недоступны. Обновите список.');
  const protectedRow=rows.find(row=>!canDeleteBatch(row));
  if (protectedRow) return alert('Партия №'+protectedRow.id+' уже в работе или содержит историю учёта. Удаление отменено.'+
    (wholeGroup?' Незапущенные партии можно удалить по отдельности.':''));

  const kept=data.batches.filter(b=>!rows.includes(b));
  const removeGroup=group && !kept.some(b=>String(b.groupId)===String(group.id));
  // Only remove a calendar entry generated by this assignment, never a similarly named plan.
  const tasks=(data.tasks||[]).filter(t=>t.note==='Создано из раздела Партии' && !t.done &&
    rows.some(b=>String(b.calTaskId)===String(t.id)) &&
    !kept.some(b=>String(b.calTaskId)===String(t.id)||String(b.fromTaskId)===String(t.id)));
  const prompt=[removeGroup?'Удалить задание «'+group.title+'» и все его незапущенные партии?':'Удалить незапущенную партию?',
    ...rows.map(b=>'№'+b.id+' · '+b.productName+' × '+b.qty+' шт.'),
    ...(tasks.length?['Связанная запись задания в календаре также будет удалена.']:[])];
  if (!confirm(prompt.join('\n'))) return;
  for(const row of rows) markDeleted(data,'batches',row.id);
  if(removeGroup) markDeleted(data,'groups',group.id);
  for(const t of tasks) markDeleted(data,'tasks',t.id);
  const saved=save(true);
  renderBatches();
  renderCalendar();
  if(typeof _calSelectedDay!=='undefined' && _calSelectedDay) renderDayTasks(_calSelectedDay);
  if(await saved) showToast(removeGroup?'Задание удалено':'Партия удалена','success');
}

function writeOffMaterial(matId, qty, strict = true, batch=null) {
  const m = matById(matId);
  if (!m) {
    showToast("Материал не найден. Обновите справочники и повторите действие.", "error");
    return null;
  }

  const quantity = Number(qty);
  if (!Number.isFinite(quantity) || quantity < 0 ||
      Math.abs(quantity - RusichAccounting.roundQuantity(quantity, 3)) > 1e-9 ||
      (!m.infinite && (!Number.isFinite(Number(m.stock)) || Number(m.stock) < 0))) {
    showToast('Проверьте остаток и количество материала. Точность списания составляет 0,001 единицы.', 'error');
    return null;
  }
  const cost = RusichAccounting.issueCost(m,quantity);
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
  }
  if (quantity>0) {
    const event=RusichAccounting.movement(data,'materials',m,'production',-quantity,-cost,batch?.id,'Этап '+(batch?.stage || ''));
    if (batch) {
      const stage=batch.stages[batch.stage] ||= {};
      (stage.consumption ||= []).push({id:m.id,name:m.name,qty:quantity,unit:m.unit,price:+m.price,cost,movement:event.id});
    }
  }
  // The caller saves the completed stage together with its material changes.
  return cost;
}

function validateMaterialConsumption(consumptions) {
  const totals = new Map();
  for (const entry of consumptions) {
    const material = matById(entry.id);
    const quantity = Number(entry.qty);
    if (!material || !Number.isFinite(quantity) || quantity < 0 || RusichAccounting.roundQuantity(quantity,3)!==quantity || RusichAccounting.issueCost(material,quantity) === null) {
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

function closeProductionStep(batch,number) {
  const step = batch.stages[number] ||= {};
  const user = getCurrentUser();
  Object.assign(step,{done:true,completedAt:new Date().toISOString(),operator:user?.name || '',operatorId:user?.id || null});
  batch.updatedAt=step.completedAt;
  batch.totalCost=RusichAccounting.sumMoney(Object.values(batch.stageCosts || {}));
  if(typeof renderMaterials==='function') queueMicrotask(renderMaterials);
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
  if (!b.photoWax) return alert('Загрузите фото восковок и дождитесь завершения загрузки.');

  const p = batchProduct(b);
  if (!p) return alert("Изделие удалено. Удалите партию и создайте заново.");

  const waxId = document.getElementById("s1_wax_"+bid).value;
  const used = +document.getElementById("s1_"+bid).value || 0;
  if (used <= 0) return alert("Укажите вес воска");
  if (!stageMaterial(waxId,'wax')) return alert('Выберите воск в граммах.');

  const cost = writeOffMaterial(waxId, used, true, b);
  if (cost === null) return;

  b.stages[1].waxUsed = used;
  b.stages[1].waxId = waxId;
  if (b.stages.production) b.stages[1].patternsOnly = true;
  b.stages[1].waxDensity = Number(matById(waxId).density)||0;
  b.stages[1].done = true;
  b.stageCosts[1] = cost;
  closeProductionStep(b,1); b.stage = 2;
  save();
  renderBatches();
}

function flaskPeers(batch) {
  if (!batch.groupId || !batch.stages.production) return [];
  return data.batches.filter(peer => peer !== batch && peer.groupId === batch.groupId &&
    peer.stages.production && +peer.stage === 2 && !peer.finished && !peer.cancelled);
}

function sharedFlaskMembers(batch, stage) {
  const shared = batch.stages[2]?.shared;
  if (!shared) return [batch];
  const members = shared.members.map(id => data.batches.find(row => String(row.id) === id));
  if (members.some(row => !row || row.finished || row.cancelled || +row.stage !== stage ||
      row.stages[2]?.shared?.id !== shared.id || !Number.isSafeInteger(row.qty) || row.qty < 1)) return null;
  return members;
}

function completeStage2(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return alert("Партия не найдена.");
  if (+b.stage !== 2) return alert("Этот этап уже выполнен или недоступен.");

  const opokaId = document.getElementById("s2_opoka_"+bid).value;
  const opoka = data.opokas.find(o => String(o.id) === String(opokaId));
  if (!opoka) return alert("Выберите опоку");

  const matMassId = document.getElementById("s2_mat_mass_"+bid).value;
  const matWaterId = document.getElementById("s2_mat_water_"+bid).value || defaultProductionWater(opoka);

  if(!stageMaterial(matMassId,'formomass')||!stageMaterial(matWaterId,'water')||String(matMassId)===String(matWaterId)) return alert('Проверьте формомассу и воду. Нужны разные позиции в г и мл (для воды допускаются г).');
  if(!(opoka.mass>0&&opoka.water>0)) return alert('Проверьте нормы опоки.');
  const units=Number(document.getElementById('flasks_'+bid)?.value??1);
  if(!Number.isSafeInteger(units)||units<=0) return alert('Введите целое число опок.');
  const mass=RusichAccounting.roundQuantity(opoka.mass*units,3),water=RusichAccounting.roundQuantity(opoka.water*units,3);
  if(!(mass>0&&water>0)) return alert('Проверьте расход формомассы и воды.');
  const members = [b, ...flaskPeers(b).filter(peer => document.getElementById('flask_peer_'+bid+'_'+peer.id)?.checked)];
  const weights = members.map(row => Number(row.qty));
  if (weights.some(qty => !Number.isSafeInteger(qty) || qty < 1)) return alert('Проверьте количество изделий в опоке.');
  const gating = RusichAccounting.roundQuantity(Number(opoka.gating_weight || 0) * units, 3);
  const gatingShares = RusichAccounting.allocateUnitsByQuantity(gating, weights, 3);
  if (!gatingShares) return alert('Проверьте вес литника.');
  const materials = [
    { id: matMassId, qty: mass },
    { id: matWaterId, qty: water },
  ];
  // Older records may already include the sprue in the measured wax.
  const gatingWaxId = b.stages[1].patternsOnly && gating > 0 ? b.stages[1].waxId : null;
  if (gatingWaxId != null) {
    if (!stageMaterial(gatingWaxId, 'wax')) return alert('Воск для литника больше недоступен на складе.');
    materials.push({ id: gatingWaxId, qty: gating });
  }
  if (!validateMaterialConsumption(materials)) return;

  const expected = RusichAccounting.sumMoney(materials.map(({id, qty}) => RusichAccounting.issueCost(matById(id), qty)));
  const costs = RusichAccounting.allocateCostByQuantity(expected, weights);
  if (!costs) return alert('Не удалось распределить стоимость формовки.');
  for (const {id, qty} of materials) writeOffMaterial(id, qty, true, b);

  const shared = members.length > 1 ? { id: String(uid()), members: members.map(row => String(row.id)) } : null;
  members.forEach((row, i) => {
    Object.assign(row.stages[2], { opokaId, opokaName: opoka.name, units, gatingWeight: gatingShares[i], matMassId, matWaterId });
    if (gatingWaxId != null) {
      row.stages[2].gatingWaxId = gatingWaxId;
      row.stages[2].gatingWaxDensity = Number(matById(gatingWaxId).density) || 0;
    }
    if (shared) row.stages[2].shared = shared;
    row.stageCosts[2] = costs[i];
    closeProductionStep(row, 2);
    row.stage = 3;
  });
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
  const cycles=Number(document.getElementById('cycles_'+bid)?.value??1);
  if(!Number.isSafeInteger(cycles)||cycles<1) return alert('Введите целое число циклов.');
  const kwh = RusichAccounting.roundQuantity(cycle.hours * cycle.kw * cycles,3);
  if(!(cycle.hours>0&&cycle.kw>0&&kwh>0)||!stageMaterial(cycle.matEnergy,'energy')) return alert('Проверьте длительность, мощность и электроэнергию в кВт·ч.');
  const members = sharedFlaskMembers(b, 3);
  if (!members) return alert('Состав общей опоки изменился. Обновите данные.');
  const weights = members.map(row => Number(row.qty));
  const costs = RusichAccounting.allocateCostByQuantity(
    RusichAccounting.issueCost(matById(cycle.matEnergy), kwh), weights);
  const energy = RusichAccounting.allocateUnitsByQuantity(kwh, weights, 3);
  if (!costs || !energy) return alert('Не удалось распределить расход прокалки.');
  if (writeOffMaterial(cycle.matEnergy, kwh, true, members[0]) === null) return;
  members.forEach((row, i) => {
    Object.assign(row.stages[3], { cycleId, cycleName: cycle.name, kwh: energy[i], cycles });
    row.stageCosts[3] = costs[i];
    closeProductionStep(row, 3);
    row.stage = 4;
  });
  save(); renderBatches();
}

function completeStage4(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return;
  if (+b.stage !== 4) return alert("Этот этап уже выполнен или недоступен.");
  if (!b.photoMetal) return alert('Загрузите фото литья и дождитесь завершения загрузки.');

  const used = +document.getElementById("s4_used_"+bid).value || 0;
  const ret = +document.getElementById("s4_ret_"+bid).value || 0;
  const matMetalId = document.getElementById("s4_mat_metal_"+bid).value;

  if (used <= 0) return alert("Укажите использованный металл");
  if (ret < 0) return alert("Возврат не может быть отрицательным");
  if (ret > used) return alert("Возврат не может быть больше, чем использовано");
  if (!stageMaterial(matMetalId,'metal')) return alert("Выберите металл");

  if (![used,ret].every(n=>Number.isFinite(n) && RusichAccounting.roundQuantity(n,3)===n)) return alert('Вес указывается с точностью до 0,001.');
  const consumed = RusichAccounting.roundQuantity(used-ret,3);
  const metal = matById(matMetalId);
  if (!metal) return alert("Выбранный металл не найден. Обновите справочник.");
  const members = sharedFlaskMembers(b, 4);
  if (!members) return alert('Состав общей опоки изменился. Обновите данные.');
  const lossInput = document.getElementById('s4_common_loss_' + bid);
  const commonLoss = members.length > 1 ? Number(lossInput?.value || 0) : 0;
  if (lossInput?.validity?.badInput || !Number.isFinite(commonLoss) || commonLoss < 0 ||
      RusichAccounting.roundQuantity(commonLoss, 3) !== commonLoss || commonLoss > consumed)
    return alert('Укажите общие потери с точностью до 0,001 г и в пределах расхода за вычетом возврата.');
  if (members.some(row => {
    const run = row.stages.production;
    const packedMetal = run?.packedMetalId ??
      run?.runs?.find(previous => previous.stages?.[8]?.good > 0)?.stages?.[4]?.metalId;
    return run?.packed > 0 && packedMetal != null && String(packedMetal) !== String(metal.id);
  })) return alert('Для переделки выберите металл уже упакованных изделий этой партии.');
  // Metal in the pieces follows the wax weights. Losses shared by the flask follow piece counts.
  const volumes = members.length === 1 ? [] : members.map(row => estimateFlaskMetal(row, 1));
  const waxWeights = members.length === 1 ? [1] : members.map((row, i) =>
    Math.max(1, Math.round(1000 * (volumes.includes(null) ? flaskWaxGrams(row) : volumes[i]))));
  const direct = RusichAccounting.roundQuantity(consumed - commonLoss, 3);
  const counts = members.map(row => Number(row.qty));
  const directShares = RusichAccounting.allocateUnitsByQuantity(direct, waxWeights, 3);
  const returnedShares = RusichAccounting.allocateUnitsByQuantity(ret, waxWeights, 3);
  const lossShares = RusichAccounting.allocateUnitsByQuantity(commonLoss, counts, 3);
  if (!directShares || !returnedShares || !lossShares) return alert('Проверьте вес восковок и количество изделий в опоке.');
  const cost = RusichAccounting.issueCost(metal,consumed);
  if (cost === null) return alert("Проверьте цену металла. Списание отменено.");
  const milligrams = qty => Math.round(qty * 1000);
  const [directCost, lossCost] = consumed > 0
    ? RusichAccounting.allocateCostByQuantity(cost, [milligrams(direct), milligrams(commonLoss)]) || []
    : [0, 0];
  const directCosts = direct > 0 ? RusichAccounting.allocateCostByQuantity(directCost, directShares.map(milligrams)) : members.map(() => 0);
  const lossCosts = RusichAccounting.allocateCostByQuantity(lossCost, counts);
  if (!directCosts || !lossCosts) return alert('Не удалось распределить стоимость металла.');
  const debitResult = writeOffMaterial(matMetalId, used, true, members[0]);
  if (debitResult === null) return;

  if (!metal.infinite && ret > 0) {
    metal.stock = RusichAccounting.roundQuantity((+metal.stock || 0) + ret, 3);
    metal.updatedAt = new Date().toISOString();
  }

  if(ret>0) RusichAccounting.movement(data,'materials',metal,'return',ret,RusichAccounting.roundMoney(debitResult-cost),members[0].id,'Возврат после литья');
  const issued=members[0].stages[4].consumption?.at(-1);
  if(issued) Object.assign(issued,{issued:used,returned:ret,qty:consumed,cost});
  members.forEach((row, i) => {
    const net = RusichAccounting.roundQuantity(directShares[i] + lossShares[i], 3);
    Object.assign(row.stages[4], {
      metalId: metal.id, metalName: metal.name,
      metalUsed: RusichAccounting.roundQuantity(net + returnedShares[i], 3),
      metalReturned: returnedShares[i], net,
      commonMetalLoss: lossShares[i], commonMetalLossCost: lossCosts[i]
    });
    if (b.photoMetal) row.photoMetal = b.photoMetal;
    row.stageCosts[4] = RusichAccounting.sumMoney([directCosts[i], lossCosts[i]]);
    closeProductionStep(row, 4);
    row.stage = 5;
  });
  save();
  renderBatches();
}

function stageSpec(p,stage) {
  const key=({5:'Proc',6:'Galv',7:'Blk',8:'Pack'})[stage];
  const id=p['mat'+key], norm=Number(p['norm'+key]??0),m=id!=null?matById(id):null;
  const missing=norm!==0 && (!m||m.type==='metal'||norm<0||RusichAccounting.roundQuantity(norm,3)!==norm);
  return {id,norm,m,missing};
}
function stageUsage(b,p,stage) {
  const manualRate = b.stages.production?.manualRate;
  if (stage === 5 && manualRate != null) return 'Ручная работа · '+fmt(manualRate)+' ₽/шт.';
  const {m,norm,missing}=stageSpec(p,stage);
  if(!missing) return norm?escapeHtml(m.name)+' · '+norm+' '+escapeHtml(m.unit)+' на изделие · '+fmt(m.price)+' ₽ за ед.':'Расход по норме не задан. Материал не спишется.';
  if(getCurrentUser()?.role!=='admin') return 'Материал удалён или норма неверна. Руководителю нужно выбрать замену в этой партии.';
  const options=data.materials.filter(r=>r.type!=='metal').map(r=>'<option value="'+escapeHtml(r.id)+'">'+escapeHtml(r.name)+' · '+fmt(r.price)+' ₽/'+escapeHtml(r.unit)+'</option>');
  return '<strong>Материал удалён или норма неверна</strong><p>Выберите замену только для этой партии. Старая норма — '+escapeHtml(norm)+'. Укажите расход в единицах замены.</p>'+
    '<label>Материал или операция<select id="replacement_'+b.id+'"><option value="">Выберите замену</option>'+options.join('')+'</select></label>'+
    '<label>Расход на одно изделие<input type="number" step="0.001" min="0.001" id="replacement_norm_'+b.id+'"></label>';
}
function restartProduction(batch) {
  const run = batch.stages.production;
  const { production, ...steps } = batch.stages;
  const { previousRuns, ...costs } = batch.stageCosts;
  run.runs.push({
    stages: steps, costs, waxPhoto: batch.photoWax, metalPhoto: batch.photoMetal
  });
  const cost = RusichAccounting.sumMoney(Object.values(batch.stageCosts));
  batch.qty = run.pending;
  run.pending = 0;
  batch.stages = { production };
  for (let step = 1; step <= 8; step++) batch.stages[step] = { done: false };
  batch.stages[1].recipe = steps[1]?.recipe;
  batch.stageCosts = { previousRuns: cost };
  batch.totalCost = cost;
  batch.photoWax = batch.photoMetal = null;
  batch.stage = 1;
}

function recordProductionQuality(batch, stage) {
  const run = batch.stages.production;
  if (!run) return true;
  const read = key => Number(document.getElementById(key + '_' + batch.id)?.value || 0);
  const rejected = read('qc_rejected');
  const returned = read('qc_metal');
  const step = batch.stages[stage] || {};
  const cast = batch.stages[4];
  const recoverable = RusichAccounting.roundQuantity((cast?.net || 0) - (cast?.commonMetalLoss || 0), 3);
  if (!Number.isSafeInteger(rejected) || rejected < 0 || rejected > batch.qty)
    return alert('Проверьте количество брака.');
  if (rejected && !step.photo) return alert('Прикрепите фотографию брака и дождитесь загрузки.');
  if (!Number.isFinite(returned) || returned < 0 || RusichAccounting.roundQuantity(returned, 3) !== returned ||
      (returned > 0 && (!rejected || !cast || returned > recoverable)))
    return alert('Проверьте фактический вес возвращаемого металла.');
  if (returned > 0) {
    const metal = stageMaterial(cast.metalId, 'metal') ? matById(cast.metalId) : null;
    const balance = Number(metal?.stock);
    if (!metal || (!metal.infinite && (!Number.isFinite(balance) || balance < 0)))
      return alert('Не удалось найти металл или проверить его остаток.');
    const recoverableCost = RusichAccounting.sumMoney([batch.stageCosts[4], -(cast.commonMetalLossCost || 0)]);
    const credit = RusichAccounting.allocateInventoryCost(recoverable, recoverableCost, returned);
    if (credit === null) return alert('Не удалось определить стоимость возвращаемого металла.');
    RusichAccounting.movement(data, 'materials', metal, 'return', returned, credit, batch.id, 'Металл после контроля качества');
    if (!metal.infinite) metal.stock = RusichAccounting.roundQuantity(balance + returned, 3);
    cast.net = RusichAccounting.roundQuantity(cast.net - returned, 3);
    batch.stageCosts[4] = RusichAccounting.roundMoney(batch.stageCosts[4] - credit);
    const entry = !batch.stages[2]?.shared && cast.consumption?.at(-1);
    if (entry) Object.assign(entry, { qty: cast.net, returned: RusichAccounting.roundQuantity(Number(entry.returned || 0) + returned, 3), cost: batch.stageCosts[4] });
  }
  batch.stages[stage] = { ...step, rejected, returned };
  batch.qty -= rejected;
  run.rejected = (run.rejected || 0) + rejected;
  run.pending += rejected;
  if (batch.qty > 0) return true;
  closeProductionStep(batch, stage);
  restartProduction(batch);
  save();
  renderBatches();
  return false;
}

function completeStageN(bid, stageNum) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return alert("Партия не найдена. Обновите страницу (F5).");
  if (+b.stage !== +stageNum) return alert("Этот этап уже выполнен или недоступен.");
  if (!Number.isSafeInteger(+b.qty) || +b.qty <= 0) return alert("В партии должно быть целое положительное количество изделий.");
  const p = batchProduct(b);
  if (!p) return alert("Изделие удалено. Удалите партию и создайте заново.");

  const currentUser = getCurrentUser();

  const packageChoice = stageNum === 8 && b.stages.production
    ? document.getElementById('package_needed_' + bid) : null;
  const manualRate = b.stages.production?.manualRate;
  let spec;
  if (stageNum === 5 && manualRate != null) {
    spec = { id: null, norm: 0 };
  } else if (packageChoice?.type === 'checkbox' && !packageChoice.checked) {
    spec = { id: null, norm: 0 };
  } else if (packageChoice?.type === 'checkbox' && document.getElementById('package_material_' + bid)?.value) {
    const material = matById(document.getElementById('package_material_' + bid).value);
    if (material?.type !== 'packaging' || !isPieceMaterial(material)) return alert('Выберите упаковку в штуках.');
    spec = { id: material.id, norm: 1 };
  } else if([5,6,7,8].includes(stageNum)) {
    spec=stageSpec(p,stageNum);
    if(spec.missing) {
      if(currentUser?.role!=='admin') return alert('Замену удалённого материала подтверждает руководитель.');
      const m=matById(document.getElementById('replacement_'+bid)?.value);
      const n=Number(document.getElementById('replacement_norm_'+bid)?.value);
      if(!m||m.type==='metal'||!(n>0)||RusichAccounting.roundQuantity(n,3)!==n) return alert('Выберите замену и укажите положительную норму с точностью до 0,001.');
      const count=b.qty-(stageNum===8 && !b.stages.production ? Number(document.getElementById('reject_'+bid)?.value||0) : 0);
      if(!Number.isSafeInteger(count)||count<0||count>b.qty) return alert('Проверьте количество брака.');
      const amount=RusichAccounting.roundQuantity(n*count,3);
      if(!confirm('Только для этой партии — '+m.name+' · '+amount+' '+m.unit+' по '+m.price+' ₽ за единицу. Подтвердить замену и завершить этап?')) return;
      spec={id:m.id,norm:n,replacement:{previousId:spec.id,materialId:m.id,norm:n,unit:m.unit}};
    }
  }

  // Обработка этапа 5 (Обработка) - переходим на 5.5 (КК)
  if (stageNum === 5) {
    const {id:matId,norm:qtyPerUnit}=spec;
    const qty = RusichAccounting.roundQuantity(Number(qtyPerUnit || 0)*b.qty,3);
    if(qty===null || qty<0 || (qty>0 && !matId)) return alert('Проверьте норму и материал этапа в карточке изделия.');
    const cost = manualRate != null ? RusichAccounting.materialCost(b.qty, manualRate) :
      qty>0 ? writeOffMaterial(matId, qty, true, b) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 5.5; // Переход к контролю качества после обработки
  }
  // Контроль качества после обработки (этап 5.5)
  else if (stageNum === 5.5) {
    if (!canConfirmProductionQuality(b, currentUser)) {
      return alert('Контроль качества подтверждает назначенный проверяющий или руководитель.');
    }
    if (!recordProductionQuality(b, stageNum)) return;
    b.stage = 6;
  }
  // Этап 6 (Гальваника)
  else if (stageNum === 6) {
    const {id:matId,norm:qtyPerUnit}=spec;
    const qty = RusichAccounting.roundQuantity(Number(qtyPerUnit || 0)*b.qty,3);
    if(qty===null || qty<0 || (qty>0 && !matId)) return alert('Проверьте норму и материал этапа в карточке изделия.');
    const cost = qty>0 ? writeOffMaterial(matId, qty, true, b) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 7; // Переход к чернению
  }
  // Этап 7 (Чернение) - переходим на 7.5 (КК)
  else if (stageNum === 7) {
    const {id:matId,norm:qtyPerUnit}=spec;
    const qty = RusichAccounting.roundQuantity(Number(qtyPerUnit || 0)*b.qty,3);
    if(qty===null || qty<0 || (qty>0 && !matId)) return alert('Проверьте норму и материал этапа в карточке изделия.');
    const cost = qty>0 ? writeOffMaterial(matId, qty, true, b) : 0;
    if (cost === null) return;

    b.stageCosts[stageNum] = cost;
    b.stages[stageNum].done = true;
    b.stage = 7.5; // Переход к контролю качества после чернения
  }
  // Контроль качества после чернения (этап 7.5)
  else if (stageNum === 7.5) {
    if (!canConfirmProductionQuality(b, currentUser)) {
      return alert('Контроль качества подтверждает назначенный проверяющий или руководитель.');
    }
    if (!recordProductionQuality(b, stageNum)) return;
    b.stage = 8;
  }
  // Этап 8 (Упаковка) - завершение партии
  else if (stageNum === 8) {
    const {id:matId,norm:qtyPerUnit}=spec;
    const qty = RusichAccounting.roundQuantity(Number(qtyPerUnit || 0)*b.qty,3);
    if(qty===null || qty<0 || (qty>0 && !matId)) return alert('Проверьте норму и материал этапа в карточке изделия.');
    if(data.stock.some(row=>stockContainsBatch(row,b.id))) return alert('Партия уже оприходована.');
    const field=key=>Number(document.getElementById(key+'_'+bid)?.value || 0);
    const run = b.stages.production;
    if (packageChoice?.type === 'checkbox' && packageChoice.checked && !matId)
      return alert('Выберите упаковку.');
    const laceChoice = run && document.getElementById('lace_needed_' + bid);
    const lace = laceChoice?.checked ? matById(document.getElementById('lace_material_' + bid)?.value) : null;
    if (laceChoice?.checked && (!isPieceMaterial(lace) || !['consumable', 'packaging'].includes(lace.type) || String(lace.id) === String(matId)))
      return alert('Выберите отдельную складскую позицию для шнурка в штуках.');
    const extras = p.extra_materials || [];
    if (extras.some(item => !validProductionExtra(item) ||
        (qty>0 && String(item.materialId)===String(matId)) ||
        (lace && String(item.materialId)===String(lace.id))))
      return alert('Проверьте расходники. Материал из нормы изделия не нужно добавлять как упаковку или шнурок повторно.');
    const rejected=run ? 0 : field('reject'), labour=manualRate == null ? field('labour') : 0, overhead=field('overhead');
    const good=+b.qty-rejected;
    if (run && run.packed + good + run.pending !== run.target) return alert('Количество изделий не совпадает с заданием.');
    if(!Number.isSafeInteger(rejected) || rejected<0 || good<0) return alert('Проверьте количество брака.');
    if(![labour,overhead,...Object.values(b.stageCosts)].every(n=>n!=null && Number.isFinite(+n) && +n>=0 && RusichAccounting.roundMoney(n)===+n)) return alert('Проверьте расходы. Допускаются суммы до копейки.');
    const packQty=RusichAccounting.roundQuantity(Number(qtyPerUnit || 0)*good,3);
    if(rejected && !confirm('Годных изделий: '+good+'. Брак: '+rejected+'. Завершить партию?')) return;
    if(packQty===null) return alert("Проверьте количество упаковки.");
    const materials = [];
    if (packQty > 0) materials.push({ id: matId, qty: packQty });
    if (lace) materials.push({ id: lace.id, qty: good });
    for (const item of extras) {
      const usage = RusichAccounting.roundQuantity(item.perUnit * good, 3);
      if (usage === null) return alert('Проверьте нормы дополнительных материалов.');
      if (usage > 0) materials.push({id:item.materialId,qty:usage});
    }
    if (!validateMaterialConsumption(materials)) return;
    const cost = RusichAccounting.sumMoney(materials.map(({ id, qty }) => writeOffMaterial(id, qty, true, b)));
    Object.assign(b.stageCosts,{8:cost,labour,overhead});
    Object.assign(b.stages[8],{good,rejected,labour,overhead});
    if (run) {
      if (good > 0 && run.packedMetalId == null && b.stages[4]?.metalId != null) run.packedMetalId = b.stages[4].metalId;
      run.packed += good;
      if (run.pending > 0) {
        closeProductionStep(b, 8);
        restartProduction(b);
        save();
        renderBatches();
        return;
      }
      b.qty = run.target;
      b.stages[8].good = run.packed;
      b.stages[8].rejected = run.rejected || 0;
    }
    b.stage=9;
    b.finished=true;
    b.finishedAt=new Date().toLocaleString();
    closeProductionStep(b,8);
    const output = b.stages[8].good;
    if(output>0) {
      const lot={id:'lot:'+b.id,batchId:String(b.id),productId:String(p.id),productName:p.name,remaining:output,
        lastReceiptQty:output,remainingValue:b.totalCost,costPerUnit:+(b.totalCost/output).toFixed(6),receivedAt:b.updatedAt};
      data.stock.push(lot);
      RusichAccounting.movement(data,'stock',lot,'output',output,b.totalCost,b.id,'Выпуск из производства');
    }
    if (b.groupId) {
      const groupBatches = data.batches.filter(x => String(x.groupId) === String(b.groupId));
      const allDone = groupBatches.every(x => x.finished);

      if (allDone) {
        const group = data.groups.find(g => String(g.id) === String(b.groupId));
        if (group) {
           const calTask = data.tasks.find(t => b.calTaskId ? String(t.id)===String(b.calTaskId) : t.type==="production_task" && t.title===group.title);
           if (calTask) {
             calTask.done = true;
             calTask.updatedAt = new Date().toISOString();
           }
           showToast("🏆 Всё производственное задание завершено!", "success");
        }
      }
    } else {
      if (data.tasks && (b.calTaskId || b.fromTaskId)) {
        const calTask = data.tasks.find(t => String(t.id) === String(b.calTaskId || b.fromTaskId));
        if (calTask) {
          calTask.done = true;
          calTask.updatedAt = new Date().toISOString();
        }
      }
    }
  } else {
    return alert("Неизвестный этап: " + stageNum);
  }

  if(spec?.replacement) b.stages[stageNum].replacement=spec.replacement;
  if(stageNum!==8) closeProductionStep(b,stageNum);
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

  save(true);
  renderBatches();
  if (b.finished) renderStock();
  renderCalendar();
}

function estimateCastingWeight(waxGrams,waxDensity,metalDensity) {
  return waxDensity>0 && metalDensity>0 ? waxGrams * metalDensity / waxDensity : null;
}
function flaskWaxGrams(batch) {
  const opoka = data.opokas.find(row => String(row.id) === String(batch.stages[2].opokaId));
  return Number(batch.stages[1].waxUsed || 0) + Number(batch.stages[2].gatingWeight ?? opoka?.gating_weight ?? 0);
}
function estimateFlaskMetal(batch, metalDensity) {
  const patterns = Number(batch.stages[1].waxUsed || 0);
  const waxDensity = batch.stages[1].waxDensity ?? matById(batch.stages[1].waxId)?.density;
  const sprue = flaskWaxGrams(batch) - patterns;
  const patternMetal = estimateCastingWeight(patterns, waxDensity, metalDensity);
  const sprueMetal = sprue > 0
    ? estimateCastingWeight(sprue, batch.stages[2].gatingWaxDensity ?? waxDensity, metalDensity)
    : 0;
  return patternMetal === null || sprueMetal === null ? null : patternMetal + sprueMetal;
}
function calcTheoreticalMetal(bid) {
  const b = data.batches.find(x => String(x.id) === String(bid));
  if (!b) return;

  const metalId = document.getElementById("s4_mat_metal_"+bid).value;
  const metal = data.materials.find(m => String(m.id) === String(metalId));

  if(!metalId) { document.getElementById("s4_theoretical_"+bid).textContent=''; return; }
  if (metal && metal.density > 0) {
    const estimates = (sharedFlaskMembers(b, 4) || [b]).map(row => estimateFlaskMetal(row, metal.density));
    const theoretical = estimates.includes(null) ? null : estimates.reduce((total, value) => total + value, 0);
    document.getElementById("s4_theoretical_"+bid).textContent = theoretical===null?'Нет плотности воска · внесите фактический вес':`≈ ${fmt(theoretical, 3)} г`;
  } else {
    document.getElementById("s4_theoretical_"+bid).textContent = 'Нет плотности металла · внесите фактический вес';
  }
}

function isPieceMaterial(material) {
  return /^(шт\.?|pcs?)$/i.test(String(material?.unit || '').trim());
}

function validProductionExtra(item) {
  const material = matById(item.materialId);
  return material && ['consumable','packaging'].includes(material.type) &&
    item.perUnit > 0 && RusichAccounting.roundQuantity(item.perUnit,3) === item.perUnit;
}

function productionPackingFields(batch, product) {
  if (!batch.stages.production) return '';
  const id = escapeHtml(String(batch.id));
  const spec = stageSpec(product, 8);
  const reserved = new Set((product.extra_materials || []).map(item=>String(item.materialId)));
  const packaging = data.materials.filter(row => row.type === 'packaging' && isPieceMaterial(row) && !reserved.has(String(row.id)));
  const laces = data.materials.filter(row => ['consumable', 'packaging'].includes(row.type) && isPieceMaterial(row) && !reserved.has(String(row.id)));
  const options = rows => rows.map(row => `<option value="${escapeHtml(String(row.id))}">${escapeHtml(row.name)} · ${fmt(row.price)} ₽/шт.</option>`).join('');
  return `<div class="ru-fields">
    <label><input id="package_needed_${id}" type="checkbox" ${spec.norm > 0 ? 'checked' : ''}> Упаковка нужна</label>
    <label>Упаковка<select id="package_material_${id}"><option value="">По норме изделия</option>${options(packaging)}</select></label>
    <label><input id="lace_needed_${id}" type="checkbox"> Шнурок нужен</label>
    <label>Шнурок<select id="lace_material_${id}"><option value="">Выберите шнурок</option>${options(laces)}</select></label>
  </div>${reserved.size?`<p class="hint">По норме изделия: ${product.extra_materials.map(item=>{
    const material=matById(item.materialId);
    return `${escapeHtml(material?.name || 'Расходник недоступен')} · ${fmt(item.perUnit,3)} ${escapeHtml(material?.unit)} на штуку`;
  }).join(' / ')}</p>`:''}`;
}

function productionQualityFields(batch, stage) {
  if (!batch.stages.production) return '';
  const id = escapeHtml(String(batch.id));
  const uploaded = batch.stages[stage]?.photo;
  return `<div class="ru-fields">
      <label>Брак, шт<input type="number" min="0" max="${batch.qty}" step="1" value="0" id="qc_rejected_${id}"></label>
      <label>Металл в переплавку, г<input type="number" min="0" step="0.001" value="0" id="qc_metal_${id}"></label>
      <label>Фото брака<input type="file" accept="image/*" data-batch-id="${id}" onchange="uploadStagePhoto(this.dataset.batchId, ${stage}, this)">
      <small>${uploaded ? 'Фото загружено' : 'Обязательно, если есть брак'}</small></label>
    </div>`;
}

function renderBatchCard(b) {

  const p = batchProduct(b); if (!p) return "";
  const s = b.stages; const st = b.stage;
  const photoHtml = (p && p.photo) ? `<img src="${p.photo}" alt="" style="width:60px;height:60px;object-fit:cover;object-position:center;background:#292930;border-radius:4px;flex-shrink:0;cursor:pointer;" onclick="window.open('${p.photo}','_blank')">` : "";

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

  let html = `<div class="stage ${st===1?'active':''}" data-batch-id="${escapeHtml(String(b.id))}" data-stage="${st}" data-qty="${b.qty}">
   <div class="stage-title" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
   <span style="display:flex;align-items:center;gap:10px;">${photoHtml}<span>Партия #${b.id} — ${escapeHtml(b.productName)} × ${b.qty} шт</span></span>
   <div style="display:flex;gap:6px;">
     <button class="action" data-link="batch_${escapeHtml(b.id)}" data-title="Партия #${escapeHtml(b.id)} — ${escapeHtml(b.productName)}" onclick="openTaskChat(this.dataset.link, this.dataset.title)">💬 Обсудить</button>
     ${canDeleteBatch(b)?`<button class="action danger master-hidden" data-id="${escapeHtml(b.id)}" onclick="deleteBatch(this.dataset.id)">× Удалить партию</button>`:
       !s[2]?.shared && !s.production?.runs.length && !s.production?.pending && !b.finished && +b.stage>1 && +b.stage<=8 && getCurrentUser()?.role==='admin'?
       `<button type="button" class="action danger" data-id="${escapeHtml(b.id)}" onclick="openBatchReturn(this.dataset.id)">Отменить с возвратом</button>`:''}
   </div>
 </div>
    ${progressHtml}
    ${s.production ? `<div class="stage-info">${s.production.fulfillment === 'fbo' ? 'Поставка ФБО' : 'Свой склад · ФБС'} · план ${s.production.target} шт · упаковано ${s.production.packed} шт · цикл ${s.production.runs.length + 1}</div>` : ''}
    <div class="batch-summary"><b>Затраты · ${fmt(b.totalCost||0)} ₽</b><span>${s[1].recipe?'Нормы на дату запуска':'Текущие нормы изделия'}</span></div>
    ${batchPlan(p,+b.qty,+st)}
    <div class="stage-info">Создана: ${escapeHtml(b.created)}${b.responsible ? " • Ответственный: " + escapeHtml(b.responsible) : ""}</div>
    ${canManageProduction() && !b.finished && !b.cancelled ? `<label class="production-field">Контроль качества<select data-batch-id="${escapeHtml(b.id)}" onchange="setBatchQualityReviewer(this.dataset.batchId,this.value)">${qualityReviewerOptions(b.quality_reviewer_id)}</select></label>` : ''}`;

  if (!s[1].done) {
    const norm = p.normWax * b.qty;
    html += `<div class="stage ${st===1?'active':''}"><div class="stage-title">1. Создание восковок ${st===1?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Норма: ${fmt(norm,3)} г воска. Выберите воск и введите вес:</div>`;
    if (st === 1) {
      html += `<div class="row">
        <select id="s1_wax_${b.id}">${stageOptions("wax",p.matWax)}</select>
        <input id="s1_${b.id}" type="number" step="0.001" placeholder="${s.production ? 'Вес восковок без литника, г' : 'Вес воска, г'}">
        <input type="file" id="s1_photo_${b.id}" accept="image/*" style="display:none" onchange="uploadStagePhoto('${b.id}', 1, this)">
        <button class="action" onclick="document.getElementById('s1_photo_${b.id}').click()">Фото восковок</button>
        <small data-stage-photo>${b.photoWax?'Фото загружено':'Фото обязательно'}</small>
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
        <label>Опок, шт. <input id="flasks_${b.id}" type="number" min="1" step="1" value="1"></label>
        <select id="s2_opoka_${b.id}" onchange="chooseFlask(${b.id})"><option value="">Выберите опоку</option>${data.opokas.map(o => `<option value="${o.id}">${escapeHtml(o.name)} (${o.mass} г + ${o.water} мл)</option>`).join("")}</select>
        <select id="s2_mat_mass_${b.id}">${stageOptions("formomass")}</select>
        <select id="s2_mat_water_${b.id}">${stageOptions("water",defaultProductionWater())}</select>
        <button class="action ok" onclick="completeStage2(${b.id})">Завершить формовку</button>
      </div>`;
      const peers = flaskPeers(b);
      if (s[1].patternsOnly) {
        const wax = matById(s[1].waxId);
        html += `<p class="stage-info">Воск на литник списывается по норме опоки. Материал — ${escapeHtml(wax?.name || 'воск первой партии')}.</p>`;
      }
      if (peers.length) html += `<fieldset class="ru-fields"><legend>Другие изделия в этих опоках</legend>${peers.map(peer =>
        `<label><input type="checkbox" id="flask_peer_${b.id}_${peer.id}"> ${escapeHtml(peer.productName)} · ${peer.qty} шт.</label>`
      ).join('')}</fieldset>`;
    }
    html += `</div>`;
  } else if (s[2].done) {
    const o = data.opokas.find(x => String(x.id) === String(s[2].opokaId));
    html += `<div class="stage done"><div class="stage-title">2. Формовка <span class="badge badge-done">завершён</span></div><div class="stage-info">Опока: ${escapeHtml(s[2].opokaName||o?.name||"—")} — ${fmt(b.stageCosts[2])} ₽</div></div>`;
  }

  if (s[2].done && !s[3].done) {
    html += `<div class="stage ${st===3?'active':''}"><div class="stage-title">3. Прокалка ${st===3?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">Выберите цикл:</div>`;
    if (s[2].shared) html += `<p class="hint">Общие опоки · ${s[2].shared.members.length} позиции. Прокалка отмечается один раз для всех.</p>`;
    if (st === 3) html += `<div class="row"><label>Циклов <input id="cycles_${b.id}" type="number" min="1" step="1" value="1"></label><select id="s3_${b.id}"><option value="">Выберите цикл</option>${data.cycles.map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${c.hours}ч × ${c.kw}кВт = ${fmt(c.hours*c.kw)} кВт·ч)</option>`).join("")}</select><button class="action ok" onclick="completeStage3(${b.id})">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[3].done) {
    const c = data.cycles.find(x => String(x.id) === String(s[3].cycleId));
    html += `<div class="stage done"><div class="stage-title">3. Прокалка <span class="badge badge-done">завершён</span></div><div class="stage-info">Цикл: ${escapeHtml(s[3].cycleName||c?.name||"—")} — ${fmt(b.stageCosts[3])} ₽</div></div>`;
  }

  if (s[3].done && !s[4].done) {
    const members = sharedFlaskMembers(b, 4) || [b];
    const totalWax = members.reduce((total, row) => total + flaskWaxGrams(row), 0);

    html += `<div class="stage ${st===4?'active':''}"><div class="stage-title">4. Литьё ${st===4?'<span class="badge badge-active">активен</span>':''}</div>`;
    html += `<div class="stage-info">Вес воска с литником: <b>${fmt(totalWax,3)} г</b></div>`;
    html += `<div class="stage-info">${s[2].shared ? 'Введите общий вес металла и возврат по всем изделиям в опоках.' : 'Выберите металл и укажите фактический вес и возврат.'}</div>`;

    if (st === 4) {
      html += `<div class="row">
        <select id="s4_mat_metal_${b.id}" onchange="calcTheoreticalMetal(${b.id})">${stageOptions("metal")}</select>
        <span id="s4_theoretical_${b.id}" style="font-weight:600;"></span>
        <input id="s4_used_${b.id}" type="number" step="0.001" placeholder="Факт. использовано, г">
        <input id="s4_ret_${b.id}" type="number" step="0.001" placeholder="Возврат, г" value="0">
        ${members.length > 1 ? `<label>Общие потери металла, г
          <input id="s4_common_loss_${b.id}" type="number" min="0" step="0.001" value="0">
          <small class="hint">Входят в фактический расход. Делятся по количеству изделий в опоке.</small>
        </label>` : ''}
        <input type="file" id="s4_photo_${b.id}" accept="image/*" style="display:none" onchange="uploadStagePhoto('${b.id}', 4, this)">
        <button class="action" onclick="document.getElementById('s4_photo_${b.id}').click()">Фото литья</button>
        <small data-stage-photo>${b.photoMetal?'Фото загружено':'Фото обязательно'}</small>
        <button class="action ok" onclick="completeStage4(${b.id})">Этап завершён</button>
      </div>`;
    }
    html += `</div>`;
  } else if (s[4].done) {
    html += `<div class="stage done"><div class="stage-title">4. Литьё <span class="badge badge-done">завершён</span></div><div class="stage-info">${escapeHtml(s[4].metalName||s[4].consumption?.[0]?.name||"Металл")} · использовано: ${fmt(s[4].metalUsed,3)} г, возврат: ${fmt(s[4].metalReturned,3)} г — ${fmt(b.stageCosts[4])} ₽</div></div>`;
    if (s[4].commonMetalLoss || s[4].commonMetalLossCost) {
      html += `<p class="hint">Доля общих потерь: ${fmt(s[4].commonMetalLoss,3)} г · ${fmt(s[4].commonMetalLossCost)} ₽</p>`;
    }
  }

  // Этап 5: Обработка
  if (s[4].done && !s[5].done) {
    html += `<div class="stage ${st===5?'active':''}"><div class="stage-title">5. Ручная обработка ${st===5?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">${stageUsage(b,p,5)}</div>`;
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
      if (canConfirmProductionQuality(b, currentUser)) {
        html += productionQualityFields(b, 5.5) + `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 5.5)">✅ Подтвердить КК</button></div>`;
      } else {
        html += `<div class="stage-info">Ожидает подтверждения проверки качества</div>`;
      }
    }
    html += `</div>`;
  }

  // Этап 6: Гальваника
  if (st > 5.5 && s[5].done && !s[6].done) {
    html += `<div class="stage ${st===6?'active':''}"><div class="stage-title">6. Гальваника ${st===6?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">${stageUsage(b,p,6)}</div>`;
    if (st === 6) html += `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 6)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[6].done) {
    html += `<div class="stage done"><div class="stage-title">6. Гальваника <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[6])} ₽</div></div>`;
  }

  // Этап 7: Чернение
  if (st > 6 && s[6].done && !s[7].done) {
    html += `<div class="stage ${st===7?'active':''}"><div class="stage-title">7. Чернение ${st===7?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">${stageUsage(b,p,7)}</div>`;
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
      if (canConfirmProductionQuality(b, currentUser)) {
        html += productionQualityFields(b, 7.5) + `<div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 7.5)">✅ Подтвердить КК</button></div>`;
      } else {
        html += `<div class="stage-info">Ожидает подтверждения проверки качества</div>`;
      }
    }
    html += `</div>`;
  }

  // Этап 8: Упаковка
  if (st > 7.5 && s[7].done && !s[8].done) {
    html += `<div class="stage ${st===8?'active':''}"><div class="stage-title">8. Упаковка ${st===8?'<span class="badge badge-active">активен</span>':''}</div><div class="stage-info">${stageUsage(b,p,8)}</div>`;
    if (st === 8) html += productionPackingFields(b, p) + `<div class="ru-fields">
      ${s.production ? '' : `<label>Брак, шт<input type="number" min="0" max="${b.qty}" step="1" value="0" id="reject_${b.id}"></label>`}
      ${s.production?.manualRate == null ? `<label>Работа за партию, ₽<input type="number" min="0" step="0.01" value="0" id="labour_${b.id}"></label>` : ''}
      <label>Прочие расходы, ₽<input type="number" min="0" step="0.01" value="0" id="overhead_${b.id}"></label>
      </div><div class="hint">Упаковка рассчитывается на годные изделия. Затраты распределяются на весь годный выпуск.</div><div class="row"><button class="action ok" onclick="completeStageN(${b.id}, 8)">Этап завершён</button></div>`;
    html += `</div>`;
  } else if (s[8].done) {
    html += `<div class="stage done"><div class="stage-title">8. Упаковка <span class="badge badge-done">завершён</span></div><div class="stage-info">Стоимость: ${fmt(b.stageCosts[8])} ₽</div></div>`;
  }

  html += `<div class="stage-info"><b>Себестоимость партии: ${fmt(RusichAccounting.sumMoney(Object.values(b.stageCosts)))} ₽</b></div></div>`;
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
  // Only packaging can receive finished goods. Closing a group must never
  // bypass material consumption or quality control on unfinished batches.
  if (incomplete.length) return alert(`Сначала завершите все этапы в партиях: ${incomplete.length}. Остатки не изменены.`);
  if (!confirm("Закрыть завершённое производственное задание?")) return;

  // Every batch was received when packaging completed. Closing the group
  // only closes the assignment, even if its stock has already been issued.
  for (const batch of groupBatches) {
    const total = RusichAccounting.sumMoney(Object.values(batch.stageCosts || {}));
    if (!Number.isSafeInteger(+batch.qty) || +batch.qty <= 0 ||
        Object.values(batch.stageCosts || {}).some(value => !Number.isFinite(+value) || +value < 0) || total === null) {
      return alert('Некорректное количество или себестоимость партии. Задание не изменено.');
    }
  }
  groupBatches.forEach(batch => {
    batch.totalCost = RusichAccounting.sumMoney(Object.values(batch.stageCosts || {}));
  });

  // 2. Гасим задачу в календаре
  const calTask = data.tasks.find(t => groupBatches.some(row=>row.calTaskId && String(row.calTaskId)===String(t.id)) || (t.type==="production_task" && t.title===group.title));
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

    html += `<div class="task-group" data-group-id="${escapeHtml(gid)}"><div class="task-group-header"><div class="task-group-title">📦 ПРОИЗВОДСТВЕННОЕ ЗАДАНИЕ ${escapeHtml(title)}</div><div class="task-group-meta">Ответственный: ${escapeHtml(responsible)}</div><div class="task-group-meta">Срок: ${escapeHtml(period)}</div><div class="row" style="margin-top:8px"><button class="action" onclick="toggleGroupCollapsed('${gid}')">${isCollapsed ? "▸ РАСКРЫТЬ" : "▾ СВЕРНУТЬ"}</button><button class="action ok" onclick="finishGroup('${gid}')">✔ Завершить задание</button>${items.every(canDeleteBatch)?`<button class="action danger master-hidden" data-id="${escapeHtml(gid)}" onclick="deleteGroup(this.dataset.id)">× Удалить задание</button>`:'<small class="master-hidden">Начатую партию можно отменить с возвратом до выпуска на склад.</small>'}</div></div>`;
    if (!isCollapsed) { html += `<div class="task-group-body">`; items.forEach(b => { html += renderBatchCard(b); }); html += `</div>`; }
    html += `</div>`;
  });

  noGroup.forEach(b => { html += renderBatchCard(b); });
  // При фоновом обновлении сохраняем ввод только в неизменившемся этапе.
  const container = document.getElementById("active_batches");
  const fields = '[data-batch-id] input[id]:not([type=file]), [data-batch-id] select[id]';
  const drafts = new Map();
  for (const field of container.querySelectorAll?.(fields) || []) {
    const {batchId, stage, qty} = field.closest('[data-batch-id]').dataset;
    const changed = field.tagName === 'SELECT'
      ? field.value !== (field.querySelector('option[selected]') || field.options[0])?.value
      : field.type === 'checkbox' ? field.checked !== field.defaultChecked : field.value !== field.defaultValue;
    if (changed || field === document.activeElement) {
      drafts.set(field.id, {batchId, stage, qty, value:field.value, checked:field.checked, focused:field === document.activeElement});
    }
  }
  container.innerHTML = html || `<p class="hint">Нет активных партий</p>`;
  for (const field of container.querySelectorAll?.(fields) || []) {
    const draft = drafts.get(field.id);
    const {batchId, stage, qty} = field.closest('[data-batch-id]').dataset;
    if (!draft || draft.batchId !== batchId || draft.stage !== stage || draft.qty !== qty) continue;
    if (field.options && !Array.from(field.options).some(option => option.value === draft.value)) {
      field.value = '';
      continue;
    }
    field.value = draft.value;
    if (field.type === 'checkbox') field.checked = draft.checked;
    if (draft.focused) field.focus({preventScroll:true});
  }
  for(const b of data.batches) if(+b.stage===4&&document.getElementById('s4_mat_metal_'+b.id)) calcTheoreticalMetal(b.id);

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
        <div><b>Себестоимость:</b> ${fmt(b.totalCost)} ₽ · ${(b.stages[8]?.good ?? b.qty)>0 ? fmt(b.totalCost/(b.stages[8]?.good ?? b.qty))+' ₽/шт' : 'вся партия в браке'}
        <div>Годные: ${b.stages[8]?.good ?? b.qty} шт · Брак: ${b.stages[8]?.rejected ?? 0} шт</div>
        <div>Работа: ${fmt(b.stageCosts.labour || 0)} ₽ · Прочие: ${fmt(b.stageCosts.overhead || 0)} ₽</div>
        <button class="action" data-ref="${escapeHtml(String(b.id))}" onclick="openLedger('journal',this.dataset.ref)">Движения партии</button></div>
        <div><b>Ответственный:</b> ${escapeHtml(b.responsible) || "—"}</div>
        <div><b>Завершено:</b> ${b.finishedAt || "—"}</div>
      </div>
      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px;">
        <div><b>Воск:</b> ${fmt(b.stages[1].waxUsed, 3)} г — ${fmt(b.stageCosts[1])} ₽</div>
        <div><b>Формовка:</b> ${fmt(b.stageCosts[2])} ₽</div>
        <div><b>Прокалка:</b> ${fmt(b.stageCosts[3])} ₽</div>
        <div><b>Литьё · ${escapeHtml(b.stages[4].metalName||b.stages[4].consumption?.[0]?.name||"металл")}:</b> ${fmt(b.stages[4].metalUsed, 3)} г (возврат ${fmt(b.stages[4].metalReturned, 3)} г) — ${fmt(b.stageCosts[4])} ₽</div>
        ${b.stages[4].commonMetalLoss || b.stages[4].commonMetalLossCost ? `<div>Доля общих потерь: ${fmt(b.stages[4].commonMetalLoss,3)} г · ${fmt(b.stages[4].commonMetalLossCost)} ₽</div>` : ''}
        <div><b>Обработка:</b> ${fmt(b.stageCosts[5])} ₽</div>
        <div><b>Гальваника:</b> ${fmt(b.stageCosts[6])} ₽</div>
        <div><b>Чернение:</b> ${fmt(b.stageCosts[7])} ₽</div>
        <div><b>Упаковка:</b> ${fmt(b.stageCosts[8])} ₽</div>
      </div>
      ${b.photoWax ? `<div style="margin-top:12px;"><b>Фото восковки:</b><br><img src="${b.photoWax}" style="max-height:100px; border-radius:4px; margin-top:4px;"></div>` : ''}
      ${b.photoMetal ? `<div style="margin-top:12px;"><b>Фото литья:</b><br><img src="${b.photoMetal}" style="max-height:100px; border-radius:4px; margin-top:4px;"></div>` : ''}
    </div>
  </details>`;
    });
    doneHtml += `</div></div>`;
  });
  document.getElementById("done_batches").innerHTML = doneHtml || `<p class="hint">Нет завершенных партий</p>`;
}
