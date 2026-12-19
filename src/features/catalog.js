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
  const density = Number(document.getElementById("m_density").value || 0);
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
    type: document.getElementById("m_type").value || "",
    density,
    iconKey: newMaterialAppearance.key,
    iconColor: newMaterialAppearance.color
  });

  if(receiptQty>0) RusichAccounting.movement(data,'materials',data.materials.at(-1),'receipt',receiptQty,RusichAccounting.materialCost(receiptQty,price),'','Создание материала');
  ["m_name","m_brand", "m_price","m_stock","m_density"].forEach(id => document.getElementById(id).value = "");
  document.getElementById("m_min_stock").value = "0";
  document.getElementById("m_type").value = "";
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
  const used = [...data.products,...data.cycles,...data.opokas].some(row=>['matWax','matMetal','matProc','matGalv','matBlk','matPack','matEnergy','matMass','matWater'].some(k=>row[k]!=null && String(row[k])===String(id)));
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
      <td>${m.density ? fmt(m.density) : "—"}</td>
      <td>${escapeHtml(m.brand) || "—"}</td>
      <td>${escapeHtml(m.unit)}</td>
      <td>${fmt(m.price)} ₽</td>
      <td>${stockDisplay}${isLow ? `<span class="stock-low-badge" title="Минимум: ${fmt(minStock, 3)} ${escapeHtml(m.unit)}">Низкий остаток · минимум ${fmt(minStock, 3)}</span>` : ''}</td>
      <td><input aria-label="Минимальный остаток ${escapeHtml(m.name)}" type="number" min="0" step="0.001" value="${minStock}" onchange="setMaterialMinStock('${String(m.id).replace(/'/g, "\\'")}', this.value)" style="width:110px"></td>
      <td><button class="action" onclick="topUp(${m.id})">+</button><button class="action" onclick="editMaterialAppearance('${escapeHtml(m.id)}')">Иконка</button></td>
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
      <div class="entity-actions">${m.infinite ? '' : `<button class="action" onclick="topUp('${escapeHtml(m.id)}')">Пополнить</button>`}<button class="action" onclick="editMaterialAppearance('${escapeHtml(m.id)}')">Иконка и цвет</button></div>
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
  const v = sel.value;
  sel.innerHTML = data.materials.map(m => `<option value="${m.id}">${escapeHtml(m.name)}${m.brand ? " / "+escapeHtml(m.brand) : ""}</option>`).join("");
  if (v) sel.value = v;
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

function addProduct() {
  const name = document.getElementById("p_name").value.trim();
  if (!name) return alert("Введите название");
  const normIds = ["n_wax", "n_proc", "n_galv", "n_blk", "n_pack"];
  const norms = normIds.map(id => Number(document.getElementById(id).value || 0));
  if (norms.some(value => !Number.isFinite(value) || value < 0)) return alert("Нормы расхода должны быть неотрицательными числами");
  data.products.push({
    id: uid(), article: document.getElementById("p_article").value.trim(), name, category: document.getElementById("p_cat").value.trim(), photo: _pendingPhotoUrl || null,
    normWax: norms[0], normProc: norms[1], normGalv: norms[2], normBlk: norms[3], normPack: norms[4],
    matWax: +document.getElementById("n_wax_mat").value || null, matProc: +document.getElementById("n_proc_mat").value || null, matGalv: +document.getElementById("n_galv_mat").value || null, matBlk: +document.getElementById("n_blk_mat").value || null, matPack: +document.getElementById("n_pack_mat").value || null, matMetal: +document.getElementById("n_metal_mat").value || null,
  });
  ["p_article","p_name","p_cat"].forEach(id => document.getElementById(id).value = "");
  _pendingPhotoUrl = null; const previewEl = document.getElementById("p_photo_preview"); if (previewEl) { previewEl.src = ""; previewEl.style.display = "none"; }
  const statusEl = document.getElementById("p_photo_status"); if (statusEl) statusEl.textContent = "";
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

  const fillSelect = (selectId, selectedValue) => {
    const sel = document.getElementById(selectId);
    sel.innerHTML = '<option value="">— Не выбрано —</option>' + data.materials.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("");
    if (selectedValue) sel.value = selectedValue;
  };

  fillSelect('edit_n_wax_mat', p.matWax);
  fillSelect('edit_n_proc_mat', p.matProc);
  fillSelect('edit_n_galv_mat', p.matGalv);
  fillSelect('edit_n_blk_mat', p.matBlk);
  fillSelect('edit_n_pack_mat', p.matPack);
  fillSelect('edit_n_metal_mat', p.matMetal);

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

  const normIds = ['edit_n_wax', 'edit_n_proc', 'edit_n_galv', 'edit_n_blk', 'edit_n_pack'];
  const norms = normIds.map(fieldId => Number(document.getElementById(fieldId).value || 0));
  if (norms.some(value => !Number.isFinite(value) || value < 0)) return alert("Нормы расхода должны быть неотрицательными числами");

  p.article = document.getElementById('edit_p_article').value.trim();
  p.name = name;
  p.category = document.getElementById('edit_p_cat').value.trim();

  p.normWax = norms[0];
  p.normProc = norms[1];
  p.normGalv = norms[2];
  p.normBlk = norms[3];
  p.normPack = norms[4];

  p.matWax = +document.getElementById('edit_n_wax_mat').value || null;
  p.matProc = +document.getElementById('edit_n_proc_mat').value || null;
  p.matGalv = +document.getElementById('edit_n_galv_mat').value || null;
  p.matBlk = +document.getElementById('edit_n_blk_mat').value || null;
  p.matPack = +document.getElementById('edit_n_pack_mat').value || null;
  p.matMetal = +document.getElementById('edit_n_metal_mat').value || null;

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
function addCycle() {
  const name = document.getElementById("c_name").value.trim(); if (!name) return alert("Введите название");
  const hours = Number(document.getElementById("c_hours").value || 0);
  const kw = Number(document.getElementById("c_kw").value || 0);
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(kw) || kw < 0) return alert("Время и мощность должны быть неотрицательными числами");
  data.cycles.push({ id: uid(), name, hours, kw, matEnergy: +document.getElementById("c_energy_mat").value || null });
  ["c_name","c_hours","c_kw"].forEach(id => document.getElementById(id).value = "");
  save(); renderCycles();
}
function delCycle(id) { markDeleted(data, "cycles", id); save(); renderCycles(); }

function editCycle(id) {
  const c = data.cycles.find(x => String(x.id) === String(id));
  if (!c) return;
  const newName = prompt("Название цикла:", c.name);
  if (newName === null) return;
  const newHours = prompt("Время (ч):", c.hours);
  if (newHours === null) return;
  const newKw = prompt("Мощность (кВт):", c.kw);
  if (newKw === null) return;
  const hours = Number(newHours.replace(',', '.'));
  const kw = Number(newKw.replace(',', '.'));
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(kw) || kw < 0) return alert("Время и мощность должны быть неотрицательными числами");

  c.name = newName.trim() || c.name;
  c.hours = hours;
  c.kw = kw;
  c.updatedAt = new Date().toISOString();
  save(); renderCycles();
  showToast("✅ Цикл обновлён", "success");
}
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
function addOpoka() {
  const name = document.getElementById("o_name").value.trim();
  if (!name) return alert("Введите название");
  const mass = Number(document.getElementById("o_mass").value || 0);
  const water = Number(document.getElementById("o_water").value || 0);
  const gatingWeight = Number(document.getElementById("o_gating").value || 0);
  if ([mass, water, gatingWeight].some(value => !Number.isFinite(value) || value < 0)) return alert("Масса, вода и вес литника должны быть неотрицательными числами");

  data.opokas.push({
    id: uid(),
    name,
    mass,
    water,
    matMass: +document.getElementById("o_mass_mat_sel").value || null,
    matWater: +document.getElementById("o_water_mat_sel").value || null,
    gating_weight: gatingWeight
  });

  ["o_name","o_mass","o_water","o_gating"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  save();
  renderOpokas();
}
function delOpoka(id) { markDeleted(data, "opokas", id); save(); renderOpokas(); }

function editOpoka(id) {
  const o = data.opokas.find(x => String(x.id) === String(id));
  if (!o) return;

  const newName = prompt("Название опоки:", o.name);
  if (newName === null) return;

  const newMass = prompt("Формомасса (г):", o.mass);
  if (newMass === null) return;

  const newWater = prompt("Вода (мл):", o.water);
  if (newWater === null) return;

  const newGating = prompt("Вес литника (г):", o.gating_weight || 0);
  if (newGating === null) return;

  const mass = Number(newMass.replace(',', '.'));
  const water = Number(newWater.replace(',', '.'));
  const gatingWeight = Number(newGating.replace(',', '.'));
  if ([mass, water, gatingWeight].some(value => !Number.isFinite(value) || value < 0)) return alert("Масса, вода и вес литника должны быть неотрицательными числами");

  o.name = newName.trim() || o.name;
  o.mass = mass;
  o.water = water;
  o.gating_weight = gatingWeight;
  o.updatedAt = new Date().toISOString();

  save();
  renderOpokas();
  showToast("✅ Опока обновлена", "success");
}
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
