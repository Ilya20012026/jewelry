function fmt(n, d=2) { return (+n || 0).toFixed(d); }
function matById(id) { return data.materials.find(m => String(m.id) === String(id)); }
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

function sortByArticle(a, b) {
  const artA = String(a.article || a.vendor_code || a.productName || "").toUpperCase();
  const artB = String(b.article || b.vendor_code || b.productName || "").toUpperCase();
  // Если оба начинаются с буквы и цифры (К-001, П-002)
  if (artA && artB && artA !== artB) {
    return artA.localeCompare(artB, undefined, { numeric: true, sensitivity: 'base' });
  }
  // Иначе по алфавиту названия
  const nameA = String(a.name || a.title || a.productName || "").toUpperCase();
  const nameB = String(b.name || b.title || b.productName || "").toUpperCase();
  return nameA.localeCompare(nameB);
}

/* Склад материалов */

function addMaterial() {
  const name = document.getElementById("m_name").value.trim();
  if (!name) return alert("Введите название");

  const price = Number(document.getElementById("m_price").value || 0);
  const stockVal = Number(document.getElementById("m_stock").value || 0);
  const minStock = Number(document.getElementById("m_min_stock").value || 0);
  const type=document.getElementById('m_type').value||'';
  const field=document.getElementById('m_density');
  if(castingMaterial(type)&&field.validity?.badInput) return field.reportValidity();
  const density=castingMaterial(type)?Number(field.value||0):0;
  if (!Number.isFinite(price) || price < 0) return alert("Цена за единицу должна быть неотрицательным числом");
  if (!Number.isFinite(stockVal) || stockVal < 0) return alert("Остаток должен быть неотрицательным числом");
  if (!Number.isFinite(minStock) || minStock < 0) return alert("Минимальный остаток должен быть неотрицательным числом");
  if (!Number.isFinite(density) || density < 0) return alert("Плотность должна быть неотрицательным числом");

  if (RusichAccounting.roundQuantity(stockVal,3)!==stockVal) return alert('Допустимо до трёх знаков после запятой.');
  const receiptQty = stockVal >= 999999 ? null : stockVal;

  data.materials.push({
    id: uid(), name,
    brand: document.getElementById("m_brand").value.trim(),
    unit: document.getElementById("m_unit").value || "г",
    price,
    stock: stockVal || 0,
    minStock: RusichAccounting.roundQuantity(minStock, 3),
    lastAddedQty: receiptQty,
    // Если ввели 999999 или больше - считаем материал бесконечным
    infinite: (stockVal >= 999999),
    type,
    density,
    iconKey: newMaterialAppearance.key,
    iconColor: newMaterialAppearance.color
  });

  if(receiptQty>0) RusichAccounting.movement(data,'materials',data.materials.at(-1),'receipt',receiptQty,RusichAccounting.materialCost(receiptQty,price),'','Создание материала');
  ["m_name","m_brand", "m_price","m_stock","m_density"].forEach(id => document.getElementById(id).value = "");
  document.getElementById("m_min_stock").value = "0";
  document.getElementById("m_type").value = "";
  updateDensityField('');
  resetNewMaterialPicker();
  save(); renderMaterials(); renderAllMaterialSelects();
  showToast("✅ Материал добавлен", "success");
}

function delMaterial(id) {
  const m = matById(id);
  if (!m) {
    showToast("❌ Материал не найден. Обновите страницу.", "error");
    return;
  }
  if (!m.infinite && +m.stock!==0) return alert('Сначала спишите или пересчитайте остаток с указанием причины.');
  const used = [...data.products,...data.cycles,...data.opokas,...data.batches.filter(b=>!b.finished).map(b=>b.stages?.[1]?.recipe||{})].some(row=>['matWax','matMetal','matProc','matGalv','matBlk','matPack','matEnergy','matMass','matWater'].some(k=>row[k]!=null && String(row[k])===String(id)));
  if(used || (data.individual_orders||[]).some(o=>o.status!=='done' && o.materials?.some(r=>String(r.materialId)===String(id)))) return alert('Материал используется в нормативах или открытом заказе.');
  if (!confirm("Удалить материал?")) return;
  markDeleted(data, "materials", id);
  save();
  renderMaterials();
  renderAllMaterialSelects();
}

function topUp(id) {
  const m = matById(id);
  if (!m) {
    showToast("❌ Материал не найден. Обновите страницу.", "error");
    return;
  }

  if(m.infinite) return showToast('Безлимитный материал не требует пополнения','info');
  openLedger('receipt',String(m.id));
}

function renderMaterials() {
  const sortedMaterials = [...data.materials].sort(sortByArticle);
  const normalMaterials = sortedMaterials.filter(m => !m.infinite);
  const lowMaterials = normalMaterials.filter(m => Number(m.minStock) > 0 && (+m.stock || 0) <= Number(m.minStock));
  const totalValue = RusichAccounting.sumMoney(normalMaterials.map(m => (+m.stock || 0) * (+m.price || 0))) || 0;
  const summary = document.getElementById('materials_summary');
  if (summary) summary.innerHTML = [
    ['Позиций материалов', sortedMaterials.length.toLocaleString('ru-RU')],
    ['Стоимость остатков по учётной цене', `${fmt(totalValue)} ₽`],
    ['Ниже заданного минимума', lowMaterials.length ? `🔴 ${lowMaterials.length}` : '0'],
  ].map(([label, value]) => `<div class="box"><div class="label">${label}</div><div class="value">${value}</div></div>`).join('');
  document.getElementById("m_table").innerHTML = sortedMaterials.map(m => {
    const isInfinite = m.infinite === true;
    const stockDisplay = isInfinite ? "∞" : fmt(m.stock, 3);
    const typeDisplay = m.type === 'metal' ? 'Металл' :
                       m.type === 'wax' ? 'Воск' :
                       m.type === 'formomass' ? 'Формомасса' :
                       m.type === 'water' ? 'Вода' :
                       m.type === 'consumable' ? 'Расходник' :
                       m.type === 'packaging' ? 'Упаковка' :
                       m.type === 'energy' ? 'Электроэнергия' : '—';
    const minStock = Math.max(0, Number(m.minStock) || 0);
    const isLow = !isInfinite && RusichAccounting.isAtOrBelowMinimumStock(m.stock, minStock);
    return `
    <tr class="${isLow ? 'stock-low-row' : ''}">
      <td><span class="material-name">${materialIconMarkup(m)}${escapeHtml(m.name)}</span></td>
      <td>${escapeHtml(typeDisplay)}</td>
      <td>${castingMaterial(m.type)&&m.density ? escapeHtml(m.density) : "—"}</td>
      <td>${escapeHtml(m.brand) || "—"}</td>
      <td>${escapeHtml(m.unit)}</td>
      <td>${fmt(m.price)} ₽</td>
      <td>${stockDisplay}${isLow ? `<span class="stock-low-badge" title="Минимум: ${fmt(minStock, 3)} ${escapeHtml(m.unit)}">Низкий остаток · минимум ${fmt(minStock, 3)}</span>` : ''}</td>
      <td><input aria-label="Минимальный остаток ${escapeHtml(m.name)}" type="number" min="0" step="0.001" value="${minStock}" onchange="setMaterialMinStock('${String(m.id).replace(/'/g, "\\'")}', this.value)" style="width:110px"></td>
      <td><button class="action" onclick="topUp(${m.id})">+</button><button class="action" onclick="editMaterialAppearance('${escapeHtml(m.id)}')">${castingMaterial(m.type)?'Плотность и вид':'Иконка'}</button></td>
      <td><button class="action danger master-hidden" onclick="delMaterial(${m.id})">×</button></td>
    </tr>`;
  }).join("");
  if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('materials', sortedMaterials.map(m => {
    const low = !m.infinite && RusichAccounting.isAtOrBelowMinimumStock(m.stock, m.minStock);
    return `<article class="workspace-entity ${low ? 'is-low' : ''}">
      <div class="entity-heading">${materialIconMarkup(m)}<div><h4>${escapeHtml(m.name)}</h4><small>${escapeHtml(m.brand || m.type || 'Материал')}</small></div></div>
      <div class="entity-value">${m.infinite ? '∞' : fmt(m.stock, 3)} <small>${escapeHtml(m.unit)}</small></div>
      <div class="entity-meta"><span>Цена за единицу</span><b>${fmt(m.price)} ₽</b></div>
      <div class="entity-meta"><span>Минимальный остаток</span><input aria-label="Минимальный остаток" type="number" min="0" step="0.001" value="${Number(m.minStock) || 0}" onchange="setMaterialMinStock('${escapeHtml(m.id)}', this.value)"></div>
      ${low ? '<span class="entity-alert">Низкий остаток</span>' : ''}
      <div class="entity-actions">${m.infinite ? '' : `<button class="action" onclick="topUp('${escapeHtml(m.id)}')">Пополнить</button>`}<button class="action" onclick="editMaterialAppearance('${escapeHtml(m.id)}')">${castingMaterial(m.type)?'Плотность и вид':'Иконка и цвет'}</button></div>
    </article>`;
  }), 'Материалов пока нет');
}

function setMaterialMinStock(id, rawValue) {
  const material = matById(id);
  const value = Number(String(rawValue).replace(',', '.'));
  if (!material || !Number.isFinite(value) || value < 0) {
    showToast("Минимальный остаток должен быть числом от нуля", "error");
    renderMaterials();
    return;
  }
  material.minStock = RusichAccounting.roundQuantity(value, 3);
  material.updatedAt = new Date().toISOString();
  save();
  renderMaterials();
}

function fillSelect(id) {
  const sel = document.getElementById(id); if (!sel) return;
  const v=sel.value;
  const type={n_wax_mat:'wax',n_metal_mat:'metal',o_mass_mat_sel:'formomass',o_water_mat_sel:'water',c_energy_mat:'energy'}[id.replace(/^edit_/,'')];
  sel.innerHTML='<option value="">Выберите материал</option>'+data.materials.filter(m=>!type||m.type===type).map(m=>'<option value="'+escapeHtml(m.id)+'">'+escapeHtml(m.name)+' · '+escapeHtml(m.unit)+'</option>').join('');
  if(v) sel.value=v;
  const unit=sel.closest('tr')?.cells[2];
  if(unit&&id.includes('n_')&&!id.includes('metal')){
    sel.onchange=()=>{unit.textContent=matById(sel.value)?.unit||'—'};
    sel.onchange();
  }
}


function renderAllMaterialSelects() {
  ["n_wax_mat","n_proc_mat","n_galv_mat","n_blk_mat","n_pack_mat","n_metal_mat","c_energy_mat","o_mass_mat_sel","o_water_mat_sel"].forEach(fillSelect);
}

let _pendingPhotoUrl = null;

async function uploadStagePhoto(bid, stageNum, input) {
  const file = input.files[0]; if (!file) return;
  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента");
    const ext = file.name.split('.').pop() || 'jpg';
    const fileName = `stage_${bid}_${stageNum}_${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('product-photos').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);

    const b = data.batches.find(x => String(x.id) === String(bid));
    if (b) {
      if (stageNum === 1) b.photoWax = urlData.publicUrl;
      if (stageNum === 4) b.photoMetal = urlData.publicUrl;
      b.updatedAt = new Date().toISOString();
      save();
      showToast("✅ Фото этапа загружено", "success");
    }
  } catch (e) { console.error(e); showToast("❌ Ошибка загрузки фото", "error"); }
}

async function uploadProductPhoto(input) {
  const file = input.files[0]; if (!file) return;
  const statusEl = document.getElementById("p_photo_status"); const previewEl = document.getElementById("p_photo_preview");
  statusEl.textContent = "Загрузка..."; statusEl.style.color = "#b7791f";
  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента Supabase");
    const ext = file.name.split('.').pop() || 'jpg';
    const fileName = "p_" + Date.now() + "_" + Math.floor(Math.random()*1000) + "." + ext;
    const { data: uploadData, error: uploadError } = await sb.storage.from('product-photos').upload(fileName, file, { cacheControl: '3600', upsert: false });
    if (uploadError) throw uploadError;
    const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);
    _pendingPhotoUrl = urlData.publicUrl;
    previewEl.src = _pendingPhotoUrl; previewEl.style.display = "block";
    statusEl.textContent = "✅ Фото загружено"; statusEl.style.color = "#2f855a";
  } catch (e) { console.error("Ошибка загрузки фото:", e); statusEl.textContent = "❌ Ошибка: " + e.message; statusEl.style.color = "#c53030"; }
}

function readProductSpec(prefix) {
  const spec={};
  for(const [key,title] of [['wax','Восковки'],['proc','Обработка'],['galv','Гальваника'],['blk','Чернение'],['pack','Упаковка'],['metal','Литьё']]){
    const suffix=key[0].toUpperCase()+key.slice(1);
    const id=document.getElementById(prefix+'n_'+key+'_mat').value;
    const m=id?matById(id):null;
    const input=document.getElementById(prefix+'n_'+key);
    const qty=Number(input?.value||0);
    if(input?.validity?.badInput||qty<0||RusichAccounting.roundQuantity(qty,3)!==qty||qty>0&&!m){
      alert(title+' — укажите материал и неотрицательную норму с точностью до 0,001.');return null;
    }
    if(m&&['wax','metal'].includes(key)&&!stageMaterial(m.id,key)){alert(title+' — нужен материал в граммах.');return null}
    if(key!=='metal') spec['norm'+suffix]=qty;
    spec['mat'+suffix]=m?.id??null;
  }
  return spec;
}
function saveReference(kind) {
  const cycle=kind==='c', list=cycle?data.cycles:data.opokas;
  const field=id=>document.getElementById(kind+'_'+id);
  const name=field('name').value.trim(), id=field('name').dataset.editId;
  if(!name) return alert('Введите название');
  const val=k=>field(k).validity?.badInput?NaN:Number(field(k).value);
  const precise=n=>Number.isFinite(n)&&n>=0&&RusichAccounting.roundQuantity(n,3)===n;
  let record;
  if(cycle) {
    const hours=val('hours'),kw=val('kw'),matEnergy=matById(field('energy_mat').value)?.id;
    if(![hours,kw].every(n=>Number.isFinite(n)&&n>0)||!(RusichAccounting.roundQuantity(hours*kw,3)>0)||!stageMaterial(matEnergy,'energy')) return alert('Укажите часы, мощность и электроэнергию в кВт·ч.');
    record={name,hours,kw,matEnergy};
  } else {
    const mass=val('mass'),water=val('water'),gating_weight=val('gating');
    const matMass=matById(field('mass_mat_sel').value)?.id,matWater=matById(field('water_mat_sel').value)?.id;
    if(![mass,water,gating_weight].every(precise)||!mass||!water||!stageMaterial(matMass,'formomass')||!stageMaterial(matWater,'water')||matMass===matWater)
      return alert('Выберите формомассу и воду. Проверьте количества и вес литника.');
    record={name,mass,water,gating_weight,matMass,matWater};
  }
  const old=list.find(r=>String(r.id)===id);
  if(id&&!old) return alert('Запись удалена. Обновите справочник.');
  if(old) Object.assign(old,record,{updatedAt:new Date().toISOString()});
  else list.push({id:uid(),...record});
  editReference(kind);
  save();renderCycles();renderOpokas();renderBatches();
  showToast('Справочник сохранён','success');
}
function editReference(kind,r){
  const cycle=kind==='c';
  const name=document.getElementById(kind+'_name');
  const form=name.closest('.row');
  name.dataset.editId=r?String(r.id):'';
  const keys=cycle?{name:'name',hours:'hours',kw:'kw',energy_mat:'matEnergy'}:{name:'name',mass:'mass',water:'water',gating:'gating_weight',mass_mat_sel:'matMass',water_mat_sel:'matWater'};
  for(const [key,prop] of Object.entries(keys)) document.getElementById(kind+'_'+key).value=r?.[prop]??'';
  form.querySelector('button').textContent=r?'Сохранить':'Добавить';
  form.querySelector('.ref-cancel')?.remove();
  if(r) {
    const button=document.createElement('button');button.className='action ref-cancel';button.textContent='Отмена';
    button.onclick=()=>editReference(kind);form.append(button);
    name.closest('details').open=true;name.focus();name.scrollIntoView({block:'center'});
  }
  name.dispatchEvent(new Event('input',{bubbles:true}));
}
function addProduct() {
  const name = document.getElementById("p_name").value.trim();
  if (!name) return alert("Введите название");
  const spec=readProductSpec(''); if(!spec) return;
  data.products.push({
    id: uid(), article: document.getElementById("p_article").value.trim(), name, category: document.getElementById("p_cat").value.trim(), photo: _pendingPhotoUrl || null,
    ...spec
  });
  document.querySelectorAll('#products [id^="n_"]').forEach(el=>el.value='');
  ["p_article","p_name","p_cat"].forEach(id => document.getElementById(id).value = "");
  _pendingPhotoUrl = null; const previewEl = document.getElementById("p_photo_preview"); if (previewEl) { previewEl.src = ""; previewEl.style.display = "none"; }
  const statusEl = document.getElementById("p_photo_status"); if (statusEl) statusEl.textContent = "";
  document.getElementById('p_photo_file').value='';
  save(); renderProducts(); renderBatchProductSelect();
}
function delProduct(id) {
  if (data.batches.some(b=>!b.finished && String(b.productId)===String(id)) || data.stock.some(r=>String(r.productId)===String(id))) return alert('Изделие есть на складе или в производстве.');

  if (!confirm("Удалить изделие?")) return;
  markDeleted(data, "products", id); save(); renderProducts(); renderBatchProductSelect();
}

function editProduct(id) {
  const p = data.products.find(x => String(x.id) === String(id));
  if (!p) return;

  document.getElementById('edit_p_id').value = p.id;
  document.getElementById('edit_p_article').value = p.article || '';
  document.getElementById('edit_p_name').value = p.name || '';
  document.getElementById('edit_p_cat').value = p.category || '';

  document.getElementById('edit_n_wax').value = p.normWax || '';
  document.getElementById('edit_n_proc').value = p.normProc || '';
  document.getElementById('edit_n_galv').value = p.normGalv || '';
  document.getElementById('edit_n_blk').value = p.normBlk || '';
  document.getElementById('edit_n_pack').value = p.normPack || '';

  for(const key of ['Wax','Proc','Galv','Blk','Pack','Metal']) {
    const id='edit_n_'+key.toLowerCase()+'_mat';
    fillSelect(id);document.getElementById(id).value=p['mat'+key]??'';
    document.getElementById(id).onchange?.();
  }

  document.getElementById('product_modal').style.display = 'flex';
}

function closeProductModal() {
  document.getElementById('product_modal').style.display = 'none';
}

function saveProductFromModal() {
  const id = document.getElementById('edit_p_id').value;
  if (!id) return;
  const p = data.products.find(x => String(x.id) === String(id));
  if (!p) return;

  const name = document.getElementById('edit_p_name').value.trim();
  if (!name) return alert("Введите название");

  const spec=readProductSpec('edit_'); if(!spec) return;
  p.article = document.getElementById('edit_p_article').value.trim();
  p.name = name;
  p.category = document.getElementById('edit_p_cat').value.trim();

  Object.assign(p,spec);
  p.updatedAt = new Date().toISOString();
  save();
  renderProducts();
  renderBatchProductSelect();
  closeProductModal();
  showToast("✅ Изделие обновлено", "success");
}
function renderProducts() {
  const searchInput = document.getElementById("p_search");
  const query = searchInput ? searchInput.value.toLowerCase() : "";

  const filtered = data.products.filter(p =>
    p.name.toLowerCase().includes(query) ||
    (p.article && p.article.toLowerCase().includes(query))
  );

  const sortedProducts = [...filtered].sort(sortByArticle);
  document.getElementById("p_table").innerHTML = sortedProducts.map(p => `
    <tr>
      <td>${(p && p.photo) ? `<img src="${p.photo}" alt="" style="width:50px;height:50px;object-fit:cover;object-position:center;background:#292930;border-radius:4px;cursor:pointer;" onclick="window.open('${p.photo}','_blank')">` : "—"}</td>
      <td>${escapeHtml(p.article) || "—"}</td>
      <td>${escapeHtml(p.name)}</td>
      <td>${escapeHtml(p.category) || "—"}</td>
      <td>
        <button class="action" onclick="editProduct(${p.id})" style="padding:5px 10px; font-size:12px;">✏️</button>
        <button class="action danger master-hidden" onclick="delProduct(${p.id})" style="padding:5px 10px; font-size:12px;">×</button>
      </td>
    </tr>`).join("");
  if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('products', sortedProducts.map(p => `
    <article class="workspace-entity product-entity">
      <div class="entity-photo">${p.photo ? `<a class="entity-photo-original" href="${escapeHtml(p.photo)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть оригинал фото ${escapeHtml(p.name)}"><img src="${escapeHtml(p.photo)}" alt="Фото ${escapeHtml(p.name)}" loading="lazy"></a>` : '<span>Нет фото</span>'}</div>
      <div class="entity-heading"><div><small>${escapeHtml(p.article || 'Без артикула')}</small><h4>${escapeHtml(p.name)}</h4></div></div>
      <div class="entity-meta"><span>Категория</span><b>${escapeHtml(p.category || '—')}</b></div>
      <div class="entity-actions"><button class="action" onclick="editProduct(${p.id})">Редактировать</button></div>
    </article>`), 'Изделий пока нет');
}

/* Справочники */
function addCycle() {saveReference('c')}
function delCycle(id) { markDeleted(data, "cycles", id); save(); renderCycles(); }

function editCycle(id) {editReference('c',data.cycles.find(c=>String(c.id)===String(id)))}
function renderCycles() {
  document.getElementById("c_table").innerHTML = data.cycles.map(c => {
    const m = matById(c.matEnergy); const kwh = c.hours * c.kw;
    return `<tr><td>${escapeHtml(c.name)}</td><td>${c.hours}</td><td>${c.kw}</td><td><b>${fmt(kwh,2)}</b></td><td>${m ? escapeHtml(m.name) : "—"}</td>
    <td>
      <button class="action" onclick="editCycle(${c.id})" style="padding:5px 10px; font-size:12px;">✏️</button>
      <button class="action danger master-hidden" onclick="delCycle(${c.id})">×</button>
    </td></tr>`;
  }).join("");
}
function addOpoka() {saveReference('o')}
function delOpoka(id) { markDeleted(data, "opokas", id); save(); renderOpokas(); }

function editOpoka(id) {editReference('o',data.opokas.find(o=>String(o.id)===String(id)))}
function renderOpokas() {
  document.getElementById("o_table").innerHTML = data.opokas.map(o => {
    const mm = matById(o.matMass);
    const mw = matById(o.matWater);
    return `<tr>
      <td>${escapeHtml(o.name)}</td>
      <td>${o.mass} г</td>
      <td>${o.gating_weight != null ? fmt(o.gating_weight) : "—"} г</td>
      <td>${mm ? escapeHtml(mm.name) : "—"}</td>
      <td>${o.water} мл</td>
      <td>${mw ? escapeHtml(mw.name) : "—"}</td>
      <td>
        <button class="action" onclick="editOpoka(${o.id})" style="padding:5px 10px; font-size:12px;">✏️</button>
        <button class="action danger master-hidden" onclick="delOpoka(${o.id})">×</button>
      </td>
    </tr>`;
  }).join("");
}
/* Партии: строки с изделиями */
