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

function toggleUnlimitedMaterial() {
  const unlimited=document.getElementById('m_infinite').checked;
  for(const key of ['m_stock','m_min_stock']) document.getElementById(key).disabled=unlimited;
}
function addMaterial() {
  const name = document.getElementById("m_name").value.trim();
  if (!name) return alert("Введите название");

  const price = Number(document.getElementById("m_price").value || 0);
  const entered=Number(document.getElementById("m_stock").value||0);
  const infinite=document.getElementById("m_infinite").checked || entered>=999999;
  const stockVal=infinite?Math.max(999999,entered):entered;
  const minStock = infinite?0:Number(document.getElementById("m_min_stock").value || 0);
  const type=document.getElementById('m_type').value||'';
  const field=document.getElementById('m_density');
  if(castingMaterial(type)&&field.validity?.badInput) return field.reportValidity();
  const density=castingMaterial(type)?Number(field.value||0):0;
  if (!Number.isFinite(price) || price < 0) return alert("Цена за единицу должна быть неотрицательным числом");
  if (!Number.isFinite(stockVal) || stockVal < 0) return alert("Остаток должен быть неотрицательным числом");
  if (!Number.isFinite(minStock) || minStock < 0) return alert("Минимальный остаток должен быть неотрицательным числом");
  if (!Number.isFinite(density) || density < 0) return alert("Плотность должна быть неотрицательным числом");

  if (RusichAccounting.roundQuantity(stockVal,3)!==stockVal) return alert('Допустимо до трёх знаков после запятой.');
  const receiptQty = infinite ? null : stockVal;
  const unit=document.getElementById('m_unit').value.trim();
  if(!unit) return alert('Укажите единицу измерения.');
  if(!validStageUnit(type,unit)) return alert('Проверьте единицы. Воск, металл и формомасса — г, вода — мл или г, электроэнергия — кВт·ч.');

  data.materials.push({
    id: uid(), name,
    brand: document.getElementById("m_brand").value.trim(),
    unit,
    price,
    stock: stockVal || 0,
    minStock: RusichAccounting.roundQuantity(minStock, 3),
    lastAddedQty: receiptQty,
    infinite,
    type,
    density,
    iconKey: newMaterialAppearance.key,
    iconColor: newMaterialAppearance.color
  });

  if(receiptQty>0) RusichAccounting.movement(data,'materials',data.materials.at(-1),'receipt',receiptQty,RusichAccounting.materialCost(receiptQty,price),'','Создание материала');
  ["m_name","m_brand", "m_price","m_stock","m_density"].forEach(id => document.getElementById(id).value = "");
  document.getElementById("m_min_stock").value = "0";
  document.getElementById("m_type").value = "";
  document.getElementById('m_infinite').checked=false;
  toggleUnlimitedMaterial();
  document.getElementById('m_unit').value='г';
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
  const used = [...data.products,...data.cycles,...data.opokas,...data.batches.filter(b=>!b.finished).map(b=>b.stages?.[1]?.recipe||{})].some(row=>
    ['matWax','matProc','matGalv','matBlk','matPack','matEnergy','matMass','matWater'].some(k=>row[k]!=null && String(row[k])===String(id)) ||
    row.extra_materials?.some(item=>String(item.materialId)===String(id)));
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
  const type={n_wax_mat:'wax',o_mass_mat_sel:'formomass',o_water_mat_sel:'water',c_energy_mat:'energy'}[id.replace(/^edit_/,'')];
  sel.innerHTML='<option value="">Выберите материал</option>'+data.materials.filter(m=>type?m.type===type:m.type!=='metal').map(m=>'<option value="'+escapeHtml(m.id)+'">'+escapeHtml(m.name)+' · '+escapeHtml(m.unit)+'</option>').join('');
  if(v) sel.value=v;
  const unit=sel.closest('tr')?.cells[2];
  if(unit&&id.includes('n_')){
    sel.onchange=()=>{unit.textContent=matById(sel.value)?.unit||'—'};
    sel.onchange();
  }
}


function renderAllMaterialSelects() {
  ["n_wax_mat","n_proc_mat","n_galv_mat","n_blk_mat","n_pack_mat","c_energy_mat","o_mass_mat_sel","o_water_mat_sel"].forEach(fillSelect);
}

const productPhotos={ '':{}, edit_:{} };

async function uploadStagePhoto(bid, stageNum, input) {
  const file = input.files[0]; if (!file) return;
  const qualityPhoto = stageNum === 5.5 || stageNum === 7.5;
  const batch = data.batches.find(row => String(row.id) === String(bid));
  const production = batch?.stages?.production;
  const run = production?.runs.length;
  if (!batch || Number(batch.stage) !== stageNum || (qualityPhoto && (!production || !canConfirmProductionQuality(batch)))) return;
  const status = qualityPhoto ? input.parentElement?.querySelector('small') : input.closest?.('.stage')?.querySelector('[data-stage-photo]');
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || !file.size || file.size > 20*1024*1024) {
    showToast('Выберите JPG, PNG, WebP или HEIC до 20 МБ.', 'error');
    input.value = '';
    return;
  }
  if (status) status.textContent = 'Загрузка…';
  input.disabled = true;
  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента");
    const ext = file.type.split('/')[1].toLowerCase();
    const fileName = `stage_${bid}_${stageNum}_${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from('product-photos').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);

    const b = data.batches.find(x => String(x.id) === String(bid));
    if (b === batch && Number(b.stage) === stageNum && b.stages.production?.runs.length === run) {
      if (qualityPhoto) {
        (b.stages[stageNum] ||= {}).photo = urlData.publicUrl;
      }
      if (stageNum === 1) b.photoWax = urlData.publicUrl;
      if (stageNum === 4) b.photoMetal = urlData.publicUrl;
      if (status) status.textContent = 'Фото загружено';
      b.updatedAt = new Date().toISOString();
      save();
      showToast("✅ Фото этапа загружено", "success");
    }
  } catch (e) {
    if (status) status.textContent = 'Не удалось загрузить фото';
    console.error(e); showToast("❌ Ошибка загрузки фото", "error");
  } finally { input.disabled = false; input.value = ''; }
}

function photoField(prefix,key) {return document.getElementById(prefix+'p_photo_'+key)}
function resetProductPhoto(prefix,original=productPhotos[prefix].original) {
  const d=productPhotos[prefix];
  if(d.url) URL.revokeObjectURL(d.url);
  productPhotos[prefix]={original};
  const img=photoField(prefix,'preview');
  if(original) img.src=original; else img.removeAttribute('src');
  img.hidden=!original;
  photoField(prefix,'reset').hidden=true;
  photoField(prefix,'status').textContent='Можно вставить фото через Ctrl+V';
}
function chooseProductPhoto(prefix,file) {
  if(!file || productPhotos[prefix].busy) return;
  resetProductPhoto(prefix);
  const d=productPhotos[prefix],status=photoField(prefix,'status');
  if(!file.type.startsWith('image/') || file.type==='image/svg+xml' || file.size>20*1024*1024) {
    status.textContent='Выберите фотографию до 20 МБ';
    return;
  }
  d.file=file;
  d.url=URL.createObjectURL(file);
  const img=photoField(prefix,'preview');
  img.src=d.url;
  img.hidden=false;
  const reset=photoField(prefix,'reset');
  reset.textContent=d.original?'Отменить замену':'Убрать фото';
  reset.hidden=false;
  status.textContent='Фото загрузится при сохранении изделия';
}
document.addEventListener?.('paste',event=>{
  const file=Array.from(event.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
  if(!file) return;
  const prefix=document.getElementById('product_modal')?.style.display==='flex'?'edit_':'';
  if(!photoField(prefix,'status')?.getClientRects().length) return;
  event.preventDefault();
  chooseProductPhoto(prefix,file);
});
async function storeProductPhoto(prefix,submit) {
  const d=productPhotos[prefix];
  if(d.busy) return;
  d.busy=true;
  const status=photoField(prefix,'status');
  status.textContent='Загружаем фото…';
  let ok=false;
  try {
    const img=photoField(prefix,'preview');
    await img.decode();
    const scale=Math.min(1,1920/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.9));
    if(!blob) throw Error('jpeg');
    if(d!==productPhotos[prefix]) return;
    const bucket=(await initCloud()).storage.from('product-photos');
    const path='p_'+crypto.randomUUID()+'.jpg';
    const {error}=await bucket.upload(path,blob,{contentType:'image/jpeg',upsert:false});
    if(error) throw error;
    if(d!==productPhotos[prefix]) return;
    d.saved=bucket.getPublicUrl(path).data.publicUrl;
    ok=true;
    status.textContent='Фото загружено';
  } catch(error) {
    if(d!==productPhotos[prefix]) return;
    const denied=[401,403].includes(Number(error?.statusCode||error?.status)) || /row.level security|unauthorized/i.test(error?.message||'');
    status.textContent=denied?'Нет доступа к загрузке фото. Проверьте вход и права сотрудника.':
      error?.name==='EncodingError'?'Не удалось открыть фото. Выберите JPEG или PNG.':
      'Фото не загружено. Проверьте соединение и повторите сохранение.';
    status.scrollIntoView({block:'nearest'});
  } finally {d.busy=false}
  if(ok) return submit();
}

function readProductSpec(prefix) {
  const spec={};
  for(const [key,title] of [['wax','Восковки'],['proc','Обработка'],['galv','Гальваника'],['blk','Чернение'],['pack','Упаковка']]){
    const suffix=key[0].toUpperCase()+key.slice(1);
    const id=document.getElementById(prefix+'n_'+key+'_mat').value;
    const m=id?matById(id):null;
    if(m?.type==='metal') {alert('Металл выбирается на этапе литья.');return null}
    const input=document.getElementById(prefix+'n_'+key);
    const qty=Number(input?.value||0);
    if(input?.validity?.badInput||qty<0||RusichAccounting.roundQuantity(qty,3)!==qty||qty>0&&!m){
      alert(title+' — укажите материал и неотрицательную норму с точностью до 0,001.');return null;
    }
    if(m&&key==='wax'&&!stageMaterial(m.id,key)){alert(title+' — нужен материал в граммах.');return null}
    spec['norm'+suffix]=qty;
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
    const section=name.closest('details');if(section) section.open=true;name.focus();name.scrollIntoView({block:'center'});
  }
  name.dispatchEvent(new Event('input',{bubbles:true}));
}
function readProductWbLink(prefix, productId) {
  const field = document.getElementById(prefix + 'p_wb_nm_id');
  if (!field) return {};
  const value = field.value.trim();
  if (value && !/^[1-9][0-9]{0,13}$/.test(value)) {
    alert('Введите числовой номер карточки WB.');
    return null;
  }
  if (value && data.products.some(row => String(row.id) !== String(productId) && String(row.wb_nm_id) === value)) {
    alert('Эта карточка WB уже привязана к другому изделию.');
    return null;
  }
  return { wb_nm_id: value || null };
}

function addProductMaterial(prefix, existing={}) {
  const list = document.getElementById(prefix + 'product_extra_materials');
  if (!list) return;
  const row = document.createElement('div');
  row.className = 'row product-extra-material';
  const selected = String(existing.materialId ?? '');
  const materials = (data.materials || []).filter(material => ['consumable','packaging'].includes(material.type));
  const options = materials.map(material =>
    `<option value="${escapeHtml(material.id)}">${escapeHtml(material.name)} · ${escapeHtml(material.unit)}</option>`).join('');
  const missing = selected && !materials.some(material => String(material.id) === selected);
  row.innerHTML = `<label class="production-field">Материал<select><option value="">Выберите расходник</option>${options}
    ${missing?`<option value="${escapeHtml(selected)}">Прежний материал недоступен</option>`:''}</select></label>
    <label class="production-field">Расход на 1 шт.<input type="number" min="0.001" step="0.001" value="${escapeHtml(existing.perUnit ?? 1)}"></label>
    <button type="button" class="action danger" aria-label="Убрать расходник">Убрать</button>`;
  row.querySelector('select').value = selected;
  row.querySelector('button').onclick = () => row.remove();
  list.append(row);
}

function readProductMaterials(prefix, packMaterial) {
  const rows = document.getElementById(prefix + 'product_extra_materials')?.querySelectorAll('.product-extra-material') || [];
  const result = [];
  const used = new Set(packMaterial ? [String(packMaterial)] : []);
  for (const row of rows) {
    const materialId = row.querySelector('select').value;
    const material = matById(materialId);
    const raw = Number(row.querySelector('input').value);
    const perUnit = RusichAccounting.roundQuantity(raw, 3);
    if (!material || !['consumable','packaging'].includes(material.type) || perUnit !== raw || !(perUnit > 0) || used.has(materialId)) {
      alert('Для каждого расходника выберите отдельный материал и положительную норму с точностью до 0,001.');
      return null;
    }
    used.add(materialId);
    result.push({materialId,perUnit});
  }
  return result;
}

function addProduct() {
  const name = document.getElementById("p_name").value.trim();
  if (!name) return alert("Введите название");
  const spec=readProductSpec(''); if(!spec) return;
  const extras=readProductMaterials('',spec.normPack>0?spec.matPack:null); if(!extras) return;
  const link = readProductWbLink(''); if (!link) return;
  if(productPhotos[''].file&&!productPhotos[''].saved) return storeProductPhoto('',addProduct);
  data.products.push({
    id: uid(), article: document.getElementById("p_article").value.trim(), name, category: document.getElementById("p_cat").value.trim(), photo: productPhotos[''].saved || null,
    ...spec, ...link, ...(extras.length ? {extra_materials:extras} : {})
  });
  document.querySelectorAll('#products [id^="n_"]').forEach(el=>el.value='');
  ["p_article","p_name","p_cat"].forEach(id => document.getElementById(id).value = "");
  const wbField = document.getElementById('p_wb_nm_id');
  if (wbField) wbField.value = '';
  renderAllMaterialSelects();
  resetProductPhoto('',null);
  document.getElementById('product_extra_materials')?.replaceChildren();
  save(); renderProducts(); renderBatchProductSelect();
}
function delProduct(id) {
  if (data.batches.some(b=>!b.finished && String(b.productId)===String(id)) || data.stock.some(r=>String(r.productId)===String(id))) return alert('Изделие есть на складе или в производстве.');

  if (data.tasks?.some(t => !t.done && !t.batch_created && String(t.product_id) === String(id)))
    return alert("Изделие есть в плане. Сначала измените план в календаре.");
  if (!confirm("Удалить изделие?")) return;
  markDeleted(data, "products", id); save(); renderProducts(); renderBatchProductSelect();
}

function editProduct(id) {
  const p = data.products.find(x => String(x.id) === String(id));
  if (!p) return;

  resetProductPhoto('edit_',p.photo||null);
  document.getElementById('edit_p_id').value = p.id;
  document.getElementById('edit_p_article').value = p.article || '';
  const wbField = document.getElementById('edit_p_wb_nm_id');
  if (wbField) wbField.value = p.wb_nm_id || '';
  document.getElementById('edit_p_name').value = p.name || '';
  document.getElementById('edit_p_cat').value = p.category || '';

  document.getElementById('edit_n_wax').value = p.normWax || '';
  document.getElementById('edit_n_proc').value = p.normProc || '';
  document.getElementById('edit_n_galv').value = p.normGalv || '';
  document.getElementById('edit_n_blk').value = p.normBlk || '';
  document.getElementById('edit_n_pack').value = p.normPack || '';
  document.getElementById('edit_product_extra_materials')?.replaceChildren();
  for (const row of p.extra_materials || []) addProductMaterial('edit_', row);

  for(const key of ['Wax','Proc','Galv','Blk','Pack']) {
    const id='edit_n_'+key.toLowerCase()+'_mat';
    fillSelect(id);
    const select=document.getElementById(id);
    select.value=p['mat'+key]??'';
    if(!select.value && +p['norm'+key]>0) {
      select.options[0].textContent='Выберите замену · прежний материал недоступен';
      select.value='';
    }
    select.onchange?.();
  }

  document.getElementById('product_modal').style.display = 'flex';
}

function closeProductModal() {
  resetProductPhoto('edit_',null);
  document.getElementById('product_modal').style.display = 'none';
}

async function saveProductFromModal() {
  const id = document.getElementById('edit_p_id').value;
  if (!id) return;
  const p = data.products.find(x => String(x.id) === String(id));
  if (!p) return;

  const name = document.getElementById('edit_p_name').value.trim();
  if (!name) return alert("Введите название");

  const spec=readProductSpec('edit_'); if(!spec) return;
  const extras=readProductMaterials('edit_',spec.normPack>0?spec.matPack:null); if(!extras) return;
  const link = readProductWbLink('edit_', p.id); if (!link) return;
  if(productPhotos.edit_.file&&!productPhotos.edit_.saved) return storeProductPhoto('edit_',saveProductFromModal);
  if(productPhotos.edit_.saved) p.photo=productPhotos.edit_.saved;
  p.article = document.getElementById('edit_p_article').value.trim();
  p.name = name;
  p.category = document.getElementById('edit_p_cat').value.trim();

  Object.assign(p,spec,link);
  if (extras.length || p.extra_materials != null) p.extra_materials = extras;
  p.updatedAt = new Date().toISOString();
  const saved=save(true);
  renderProducts();
  renderBatchProductSelect();
  closeProductModal();
  if(await saved) showToast("Изделие обновлено", "success");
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
function delCycle(id) {
  if (!confirm("Удалить цикл прокалки из справочника?")) return;
  markDeleted(data, "cycles", id);
  if (document.getElementById('c_name').dataset.editId === String(id)) editReference('c');
  save(); renderCycles(); renderBatches();
}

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

function renderProductionRate() {
  const input = document.getElementById('production_manual_rate');
  if (input) input.value = data.settings?.[0]?.production_manual_rate ?? '';
  const water = document.getElementById('production_water_id');
  if (water) water.innerHTML = stageOptions('water', defaultProductionWater());
}

async function saveProductionRate() {
  const user = getCurrentUser();
  if (user?.role !== 'admin' && user?.accessRole !== 'owner') return;
  const input = document.getElementById('production_manual_rate');
  const raw = input.value.trim();
  const rate = raw ? RusichAccounting.roundMoney(raw) : null;
  if (input.validity.badInput || (raw && (rate === null || rate < 0 || rate >= 1e10 || rate !== Number(raw))))
    return alert('Введите ставку с точностью до копейки.');
  const water = document.getElementById('production_water_id')?.value || null;
  if (water && !stageMaterial(water, 'water')) return alert('Выберите воду со склада материалов.');
  data.settings = [{ id:'main', ...data.settings?.[0], production_manual_rate:rate, production_water_id:water, updatedAt:new Date().toISOString() }];
  if (await save(true)) showToast('Настройки производства сохранены.', 'success');
}
function addOpoka() {saveReference('o')}
function delOpoka(id) {
  if (!confirm("Удалить опоку из справочника?")) return;
  markDeleted(data, "opokas", id);
  if (document.getElementById('o_name').dataset.editId === String(id)) editReference('o');
  save(); renderOpokas(); renderBatches();
}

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
