let _pendingSupplyPdf = null;
let supplyPdfRequest = 0;
let supplyPdfBusy = false;
let _pendingSupplyPhotos = [];

// Reservations are derived from open orders, never persisted a second time.
function fbsClosed(s) { return s.status === 'done' || s.status === 'cancelled'; }

function fbsProductId(s) {
  const product = findProductByWbArticle(data.products || [], s.wbArticle, s.wbNmId);
  const item = s.items?.[0];
  const lot = (data.stock || []).find(r => String(r.id) === String(item?.stockId));
  return product?.id ?? item?.productId ?? lot?.productId;
}

function fboPlannedLot(lot) {
  const batch = (data.batches || []).find(row => String(row.id) === String(lot.batchId));
  return batch?.stages?.production?.fulfillment === 'fbo';
}

function fbsBalances() {
  const byProduct = new Map(), seen = new Set();
  for (const s of data.supplies || []) {
    if (!s.wbOrderId || fbsClosed(s) || seen.has(String(s.wbOrderId))) continue;
    seen.add(String(s.wbOrderId));
    const id = fbsProductId(s);
    const key = id == null ? 'unmatched:' + s.wbOrderId : String(id);
    if (!byProduct.has(key)) {
      const match = row => id != null && String(row.productId) === key;
      const product = (data.products || []).find(p => id != null && String(p.id) === key);
      const physical = (data.stock || []).filter(row => match(row) && !fboPlannedLot(row)).reduce((n,r)=>n+Number(r.remaining),0);
      const planned = (data.batches || []).filter(b=>match(b) && !b.finished && !b.cancelled && b.stages?.production?.fulfillment !== 'fbo')
        .reduce((n,b)=>n+(Number(b.stages?.production?.target ?? b.qty)||0),0);
      byProduct.set(key,{label:product?.article || 'Изделие не привязано',
        physical,planned,reserved:0,free:physical,unmatched:id==null});
    }
    const row = byProduct.get(key);
    row.reserved++;
    row.free--;
  }
  return byProduct;
}

function fbsAllows(rows, fulfillment) {
  const allocations = Array.from(rows);
  if (fulfillment === 'fbo') {
    const plannedGroups = new Map();
    for (const {stockItem} of allocations) {
      const batch = data.batches?.find(row => String(row.id) === String(stockItem.batchId));
      if (batch?.stages?.production?.fulfillment === 'fbo') {
        plannedGroups.set(batch.groupId == null ? 'batch:' + batch.id : 'group:' + batch.groupId, batch);
      }
    }
    for (const batch of plannedGroups.values()) {
      const members = batch.groupId == null ? [batch] : data.batches.filter(row => String(row.groupId) === String(batch.groupId));
      if (members.some(row => !row.finished || row.cancelled)) {
        alert('Поставка ФБО готовится после полного выпуска задания, включая переделку брака.');
        return false;
      }
      const memberIds = new Set(members.map(row => String(row.id)));
      const lots = data.stock.filter(lot => memberIds.has(String(lot.batchId)) && Number(lot.remaining) > 0);
      const alreadyShipped = (data.supplies || []).filter(s => s.fulfillment === 'fbo' && ['transit', 'done'].includes(s.status))
        .flatMap(s => s.items || []);
      const incomplete = members.some(row => {
        const sameBatch = id => String(id) === String(row.id);
        const dispatched = alreadyShipped.filter(item => sameBatch(item.batchId)).reduce((sum, item) => sum + Number(item.qty), 0);
        const selected = allocations.filter(({stockItem}) => sameBatch(stockItem.batchId)).reduce((sum, item) => sum + item.qty, 0);
        return selected + dispatched < Number(row.stages?.production?.target ?? row.qty);
      });
      if (incomplete || lots.some(lot => !allocations.some(({stockItem, qty}) => String(stockItem.id) === String(lot.id) && qty === Number(lot.remaining)))) {
        alert('Добавьте в поставку ФБО все оставшиеся изделия из этого производственного задания.');
        return false;
      }
    }
  }
  const balances = fbsBalances();
  for (const {stockItem,qty} of allocations) {
    if (fboPlannedLot(stockItem)) {
      if (fulfillment !== 'fbo') {
        alert('Эта партия изготовлена для поставки ФБО.');
        return false;
      }
      continue;
    }
    const row = balances.get(String(stockItem.productId));
    if (!row) continue;
    row.free -= qty;
    if (row.free < 0) {
      alert('Изделие ' + row.label + ' в резерве FBS · ' + row.reserved + ' шт. Для этой операции не хватает ' + (-row.free) + ' шт.');
      return false;
    }
  }
  return true;
}

function fbsLots(s) {
  const id = fbsProductId(s);
  return (data.stock || []).filter(r=>+r.remaining >= 1 && !fboPlannedLot(r) && (id == null || String(r.productId) === String(id)));
}

const fbsChecks = new Map();
let _wbFbsImportBusy = false;
async function importWbFbsOrders() {
  if (_wbFbsImportBusy || !navigator.onLine) return;
  _wbFbsImportBusy = true;
  try {
    const sb = await initCloud(); if (!sb) return;
    const orders = await selectAllRows(sb.from('wb_fbs_orders').select('id,phase,updated_at,wb_status').eq('tracking',true).order('id', { ascending: true }));
    const current = new Map((data.supplies || []).filter(s=>s.wbOrderId).map(s=>[String(s.wbOrderId),s]));
    const live = new Set(orders.map(o=>String(o.id)));
    let changed = [...current.values()].some(s=>!fbsClosed(s) && !live.has(String(s.wbOrderId)));
    const open = [...current.values()].filter(s=>!fbsClosed(s));
    const previous = open.map(s=>fbsWarning(s));
    fbsChecks.clear();
    for (const order of orders) {
      fbsChecks.set(String(order.id),order);
      const s = current.get(String(order.id));
      if (!s ? ['active','transit','review'].includes(order.phase) && order.wb_status !== 'sold'
             : !fbsClosed(s) && order.phase !== 'active' && s.status !== order.phase && s.status !== 'review') changed = true;
    }
    // The database creates both records even while the application is closed.
    if (changed) {
      const res = await queueSync(data,true);
      if (!res.ok) throw Error(res.error);
      renderAll();
    } else if (open.some((s,i)=>previous[i]!==fbsWarning(s))) renderSupplies();
  } catch (error) {
    console.warn('Не удалось проверить заказы FBS',error.message);
  } finally { _wbFbsImportBusy = false; }
}

function fbsWarning(s) {
  const order = fbsChecks.get(String(s.wbOrderId));
  if (order?.phase === 'cancelled' && s.status!=='review') return 'WB отменил заказ. Обновите поставки.';
  if (typeof navigator!=='undefined' && navigator.onLine===false) return 'Нет связи. Подключитесь перед отгрузкой.';
  if (!order || !(Date.now()-Date.parse(order.updated_at)<3600000)) return 'Нет свежей проверки WB за последний час. Списание приостановлено.';
  return '';
}

function releaseFbsReview(id) {
  const s = data.supplies.find(r=>String(r.id)===String(id));
  if (s?.status!=='review' || !['cancelled','return_check'].includes(fbsChecks.get(String(s.wbOrderId))?.phase) || fbsWarning(s)) return;
  if (!confirm('Заказ WB #' + s.wbOrderId + ' не передавали и изделие осталось на складе? Резерв будет снят без списания.')) return;
  s.status='cancelled';
  s.updatedAt=new Date().toISOString();
  for (const t of data.tasks || []) if (String(t.supplyId)===String(s.id)) {
    t.done=true; t.updatedAt=s.updatedAt;
  }
  save(); renderSupplies(); renderStock(); renderCalendar();
}

function shipFbsSupply(id) {
  const supply = (data.supplies || []).find(s => String(s.id) === String(id));
  if (!supply || !supply.wbOrderId) return;
  if (fbsClosed(supply)) return showToast('Заказ уже закрыт', 'info');
  finishSupply(id);

}

function setFbsSupplyStock(supplyId, itemIndex, stockId) {
  const supply = (data.supplies || []).find(s => String(s.id) === String(supplyId));
  const item = supply?.items?.[itemIndex];
  if (!supply?.wbOrderId || fbsClosed(supply) || !item) return;
  const stock = (data.stock || []).find(row => String(row.id) === String(stockId));
  if (!stock || !fbsLots(supply).includes(stock)) return;
  if (fbsProductId(supply) == null && !confirm('Артикул не сопоставлен. Привязать заказ WB #' + supply.wbOrderId + ' к ' + stock.productName + '?')) return renderSupplies();
  item.productId = stock.productId;
  item.stockId = stock.id;
  item.productName = stock.productName;
  supply.updatedAt = new Date().toISOString();
  save(); renderSupplies();
}

// Обновляем функцию инициализации приложения для загрузки категорий


async function uploadSupplyPDF(input) {
  const file = input.files[0]; if (!file) return;
  const statusEl = document.getElementById("sup_pdf_status");
  const request = ++supplyPdfRequest;
  _pendingSupplyPdf = null;
  supplyPdfBusy = true;
  statusEl.textContent = "Загрузка PDF..."; statusEl.style.color = "#b7791f";

  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента");
    const ext = file.name.split('.').pop() || 'pdf';
    const fileName = `supply_${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('chat-files').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('chat-files').getPublicUrl(fileName);

    if (request !== supplyPdfRequest) return;
    _pendingSupplyPdf = { url: urlData.publicUrl, name: file.name };
    statusEl.textContent = "✅ PDF готов к созданию поставки: " + file.name;
    statusEl.style.color = "#2f855a";
  } catch (e) {
    if (request !== supplyPdfRequest) return;
    input.value = '';
    statusEl.textContent = "Ошибка загрузки. PDF не прикреплён. Выберите файл повторно.";
    statusEl.style.color = "#c53030";
  } finally {
    if (request === supplyPdfRequest) supplyPdfBusy = false;
  }
}

async function uploadSupplyPhotos(input) {
  const files = Array.from(input.files);
  if (!files.length) return;
  const sb = await initCloud(); if (!sb) return;
  const urls = [];
  for (const file of files) {
    const ext = file.name.split('.').pop();
    const fileName = `supply_${Date.now()}_${Math.random().toString(36).substr(2,5)}.${ext}`;
    const { error } = await sb.storage.from('product-photos').upload(fileName, file);
    if (!error) {
      const { data } = sb.storage.from('product-photos').getPublicUrl(fileName);
      urls.push(data.publicUrl);
    }
  }
  _pendingSupplyPhotos = (_pendingSupplyPhotos || []).concat(urls);
  showToast(`✅ Загружено фото: ${urls.length}`, "success");
}

function allocateSupplyItems(archiveItems,requestedByStock){
  const allocations = new Map();
  for (const item of archiveItems) {
    const key = String(item.stockItemId);
    let allocation = allocations.get(key);
    if (!allocation) {
      const stockItem = requestedByStock.get(key)?.stockItem;
      if (!stockItem) return null;
      const value = RusichAccounting.remainingInventoryValue(stockItem.remaining, stockItem.costPerUnit, stockItem.remainingValue);
      if (value === null) return null;
      allocation = { remaining: +stockItem.remaining, value };
    }
    const cost = RusichAccounting.allocateInventoryCost(allocation.remaining, allocation.value, item.qty);
    if (cost === null) return null;
    item.cost = cost;
    allocation.remaining = RusichAccounting.roundQuantity(allocation.remaining - item.qty, 3);
    allocation.value = RusichAccounting.roundMoney(allocation.value - cost);
    allocations.set(key, allocation);
  }

  return allocations;
}

function plannedSupplyCost(items){
  if(!items?.length)return null;
  const rows=items.map(i=>({stockItemId:i.stockId,qty:Number(i.qty)}));
  if(rows.some(r=>!Number.isSafeInteger(r.qty)||r.qty<=0))return null;
  const stock=new Map((data.stock||[]).map(r=>[String(r.id),{stockItem:r}]));
  if(!allocateSupplyItems(rows,stock))return null;
  return RusichAccounting.sumMoney(rows.map(r=>r.cost));
}

function supplyMoney(n){
  return Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
}

function carrierOptions(){
  const categories=new Map((data.contractor_categories||[]).map(c=>[String(c.id),c.name]));
  return (data.contractors||[]).map(c=>({...c,group:categories.get(String(c.category_id))||'Без категории'}))
    .sort((a,b)=>Number(/^(тк(?:\s|$)|транспорт|перевоз)/i.test(b.group))-Number(/^(тк(?:\s|$)|транспорт|перевоз)/i.test(a.group))||
      a.group.localeCompare(b.group,'ru')||a.name.localeCompare(b.name,'ru'));
}
function carrierPhone(value){
  const number=String(value||'').replace(/[^+0-9]/g,'');
  return /^\+?\d{5,15}$/.test(number)?'<a onclick="event.stopPropagation()" href="tel:'+number+'">'+escapeHtml(value)+'</a>':escapeHtml(value||'Телефон не указан');
}
function showSupplyCarrier(){
  const contact=document.getElementById('sup_contact');
  if(!contact)return;
  const id=document.getElementById('sup_carrier').value;
  const c=(data.contractors||[]).find(r=>String(r.id)===id);
  contact.hidden=!id;
  contact.innerHTML=c?[escapeHtml(c.contact_person||''),carrierPhone(c.phone)].filter(Boolean).join(' · '):'Проверьте перевозчика в разделе «Контрагенты».';
}
function renderSupplyCarriers(){
  const select=document.getElementById('sup_carrier');
  if(!select)return;
  const selected=select.value;
  select.replaceChildren(new Option('Без ТК',''));
  let group;
  for(const c of carrierOptions()){
    if(!group||group.label!==c.group){
      group=document.createElement('optgroup');group.label=c.group;select.append(group);
    }
    group.append(new Option(c.name,String(c.id)));
  }
  if(selected && !Array.from(select.options).some(o=>o.value===selected))select.add(new Option('Выберите ТК заново',selected));
  select.value=selected;
  showSupplyCarrier();
}

function supplyTransport(date,carrierId='',arrival='',freight='') {
  const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d) && d>='1000-01-01' &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  if(!valid(date)) throw Error('Проверьте дату отгрузки.');
  if(arrival && !valid(arrival)) throw Error('Проверьте дату прибытия на склад.');
  if(arrival && arrival<date) throw Error('Прибытие на склад не может быть раньше отгрузки.');
  const c=carrierId?(data.contractors||[]).find(r=>String(r.id)===String(carrierId)):null;
  if(carrierId&&!c)throw Error('Перевозчик не найден. Выберите ТК заново.');
  return {carrier_id:c?String(c.id):null,carrier_name:c?.name||null,carrier_phone:c?.phone||null,
    carrier_contact:c?.contact_person||null,arrival_date:arrival||null,transport_cost:supplyFreight(freight)};
}

function supplyFreight(freight){
  const raw=String(freight??'').trim();
  if(raw && !/^(?:\d{1,10}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3})(?:[.,]\d{1,2})?$/.test(raw))
    throw Error('Укажите стоимость ТК в рублях без минуса, например 1 250,50.');
  const amount=raw?Number(raw.replace(/\s/g,'').replace(',','.')):null;
  if(amount>9999999999.99) throw Error('Стоимость ТК превышает допустимую сумму.');
  return amount;
}

function supplyTransportSummary(s){
  if(s.wbOrderId)return '';
  const short=d=>d?String(d).split('-').reverse().join('.'):'—';
  const fields=[['Отгрузка',short(s.date)],['ТК',s.carrier_name],['Прибытие на склад',s.arrival_date && short(s.arrival_date)],
    ['Контакт',s.carrier_contact],['Телефон',s.carrier_phone],
    ['Стоимость ТК',s.transport_cost==null?(s.carrier_name?'Не указана':null):supplyMoney(s.transport_cost)]];
  const final=s.status==='done'||(s.fulfillment==='fbo'&&s.status==='transit');
  const cost=final?s.goods_cost:plannedSupplyCost(s.items);
  if(cost!=null){
    fields.push(['Изделия',supplyMoney(cost)]);
    if(s.transport_cost!=null)fields.push([final?'Итого с доставкой':'План с доставкой',supplyMoney(RusichAccounting.sumMoney([cost,s.transport_cost]))]);
  }
  return '<span class="transport-summary">'+fields.filter(([,v])=>v).map(([label,v])=>
    '<span><small>'+label+'</small>'+(label==='Телефон'?carrierPhone(v):escapeHtml(v))+'</span>').join('')+'</span>';
}

function canEditDelivery(s){
  return !!s && !s.wbOrderId && s.status!=='cancelled';
}

function deliveryButton(s,detail=false){
  if(!canEditDelivery(s))return '';
  return '<button type="button" class="action delivery-edit" data-id="'+escapeHtml(String(s.id))+
    '" onclick="event.stopPropagation();openDeliveryEditor(this.dataset.id,'+detail+')">Изменить доставку</button>';
}

function updateSupplyDelivery(original,date,carrierId,arrival,freight){
  const s=(data.supplies||[]).find(row=>String(row.id)===String(original.id));
  if(!canEditDelivery(s)||s.updatedAt!==original.updatedAt||s.status!==original.status)
    throw Error('Поставка изменилась. Закройте окно и откройте её заново.');
  const sameCarrier=String(s.carrier_id??'')===carrierId;
  const delivery=supplyTransport(date,sameCarrier?'':carrierId,arrival,freight);
  // Preserve the original contact even if the directory entry changed or disappeared.
  if(sameCarrier)for(const key of ['carrier_id','carrier_name','carrier_phone','carrier_contact'])delivery[key]=s[key]??null;
  if (s.fulfillment === 'fbo' && !delivery.carrier_id) throw Error('Выберите перевозчика для ФБО.');
  const updatedAt=new Date().toISOString();
  const task=(data.tasks||[]).find(t=>String(t.supplyId)===String(s.id)&&t.type==='supply_task');
  if(task){
    const oldSuffix=s.carrier_name?' | ТК: '+s.carrier_name:'';
    let note=task.note||'';
    if(oldSuffix && note.endsWith(oldSuffix))note=note.slice(0,-oldSuffix.length);
    if(delivery.carrier_name)note+=' | ТК: '+delivery.carrier_name;
    const end=arrival||date;
    if(task.date_start!==date||task.date_end!==end||task.note!==note)
      Object.assign(task,{date_start:date,date_end:end,note,updatedAt});
  }
  Object.assign(s,delivery,{date,updatedAt});
  return s;
}

function openDeliveryEditor(id,detail=false){
  const s=(data.supplies||[]).find(row=>String(row.id)===String(id));
  if(!canEditDelivery(s))return showToast('Поставка недоступна для изменения','error');
  const original={id:s.id,updatedAt:s.updatedAt,status:s.status};
  const dialog=document.createElement('dialog');
  dialog.className='delivery-dialog';
  dialog.setAttribute('aria-labelledby','delivery-title');
  dialog.innerHTML=`
    <form>
      <h3 id="delivery-title">Изменить доставку</h3>
      <p class="delivery-caption"></p>
      <label class="production-field">Транспортная компания<select name="carrier"></select></label>
      <div class="transport-contact"></div>
      <div class="delivery-dates">
        <label class="production-field">Дата отгрузки<input name="dispatch" type="date" min="1000-01-01" max="9999-12-31" required></label>
        <label class="production-field">Прибытие на склад<input name="arrival" type="date" max="9999-12-31"></label>
      </div>
      <label class="production-field">Стоимость ТК, ₽<input name="freight" inputmode="decimal" maxlength="20" placeholder="Не указана"></label>
      <output aria-live="polite"></output>
      <div role="alert"></div>
      <div class="delivery-actions"><button type="button" class="action">Отмена</button><button type="submit" class="action ok">Сохранить</button></div>
    </form>`;
  const form=dialog.querySelector('form');
  const {carrier,dispatch,arrival,freight}=form.elements;
  const error=form.querySelector('[role=alert]');
  const final=s.status==='done'||(s.fulfillment==='fbo'&&s.status==='transit');
  form.querySelector('p').textContent=s.title+(final?' · Завершена. Списание со склада не изменится.':'');
  carrier.add(new Option('Без ТК',''));
  const current=String(s.carrier_id??'');
  if(current)carrier.add(new Option(s.carrier_name||'Сохранённая ТК',current));
  for(const c of carrierOptions())if(String(c.id)!==current)carrier.add(new Option(c.group+' · '+c.name,String(c.id)));
  carrier.value=current;
  dispatch.value=s.date||'';
  arrival.value=s.arrival_date||'';
  freight.value=s.transport_cost??'';
  function preview(){
    error.textContent='';
    arrival.min=dispatch.value;
    const c=carrier.value===current?{phone:s.carrier_phone,contact_person:s.carrier_contact}:
      data.contractors?.find(row=>String(row.id)===carrier.value);
    form.querySelector('.transport-contact').innerHTML=carrier.value?[escapeHtml(c?.contact_person||''),carrierPhone(c?.phone)].filter(Boolean).join(' · '):'';
    const out=form.querySelector('output');
    const cost=final?s.goods_cost:plannedSupplyCost(s.items);
    try{
      const amount=supplyFreight(freight.value);
      out.textContent=cost==null?'Стоимость изделий недоступна. Доставку можно сохранить отдельно.':
        'Изделия · '+supplyMoney(cost)+(amount==null?' · Доставка не указана':
          (final?' · Итого с доставкой ':' · План с доставкой ')+supplyMoney(RusichAccounting.sumMoney([cost,amount])));
    }catch(e){out.textContent='';error.textContent=e.message}
  }
  form.oninput=preview;
  carrier.onchange=preview;
  form.querySelector('button').onclick=()=>dialog.close();
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    try{
      const row=updateSupplyDelivery(original,dispatch.value,carrier.value,arrival.value,freight.value);
      original.updatedAt=row.updatedAt;
      submit.disabled=true;
      const saved=await save();
      if(saved===false){error.textContent='Не удалось сохранить доставку. Повторите попытку.';return}
      dialog.close();
      renderSupplies();
      renderCalendar();
      if(detail)openArchivedSupply(id);
      showToast('Доставка обновлена','success');
    }catch(e){error.textContent=e.message}
    finally{submit.disabled=false}
  };
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  preview();
  dialog.showModal();
}

async function addSupply() {
  if (supplyPdfBusy) return alert("Дождитесь загрузки PDF");
  const title = document.getElementById("sup_title").value.trim();
  const date = document.getElementById("sup_date").value || localDateKey();
  const arrival=document.getElementById('sup_arrival');
  if(document.getElementById('sup_date').validity?.badInput || arrival?.validity?.badInput)
    return alert('Заполните дату полностью.');
  let delivery;
  try {
    delivery=supplyTransport(date,document.getElementById('sup_carrier')?.value,arrival?.value,document.getElementById('sup_freight')?.value);
  } catch(error){return alert(error.message)}
  const counterpartyId = document.getElementById("sup_counterparty").value;
  const responsible = document.getElementById("sup_responsible") ? document.getElementById("sup_responsible").value : "";

  if (!title) return alert("Введите название");
  if (!counterpartyId) return alert("Выберите контрагента");

  // Находим название контрагента по ID
  const counterparty = (data.contractors || []).find(c => String(c.id) === String(counterpartyId));
  if (!counterparty) return alert("Выбранный контрагент не найден");

  const rows = document.querySelectorAll(".supply-item-row");
  const items = [];
  let invalidQuantity = false;
  rows.forEach(row => {
    const stockId = row.querySelector(".supply-stock-select").value;
    const qty = Number(row.querySelector(".supply-qty").value);
    if (!stockId) {invalidQuantity=true;return;}
    if (!Number.isSafeInteger(qty) || qty <= 0) { invalidQuantity = true; return; }
    const stockItem = data.stock.find(s => String(s.id) === String(stockId));
    if (!stockItem) {invalidQuantity=true;return;}
    const product = data.products.find(p => stockItem.productId!=null ? String(p.id)===String(stockItem.productId) : p.name===stockItem.productName);
    const article = product ? product.article : stockItem.productName;
    items.push({ stockId, qty, productName: article });
  });

  if (invalidQuantity) return alert("В каждой строке выберите партию и укажите целое количество больше нуля.");
  if (items.length === 0) return alert("Добавьте хотя бы одно изделие из списка");
  const requested=new Map();
  for(const item of items) {
    const stock=data.stock.find(s=>String(s.id)===String(item.stockId));
    const need=(requested.get(item.stockId)||0)+item.qty;
    if(!stock||!(Number(stock.remaining)>=need)) return alert('Недостаточно готовых изделий в партии. Требуется '+need+' шт.');
    requested.set(item.stockId,need);
  }

  const fulfillment = document.getElementById('sup_fulfillment')?.value || null;
  if (fulfillment === 'fbo' && !delivery.carrier_id) return alert('Выберите перевозчика для ФБО.');
  const allocations = Array.from(requested, ([id, qty]) => ({
    stockItem: data.stock.find(row => String(row.id) === String(id)), qty
  }));
  if (!fbsAllows(allocations, fulfillment)) return;
  recordSupply({title,date,...delivery,counterparty,responsible,items,pdf:_pendingSupplyPdf,photos:_pendingSupplyPhotos,fulfillment});
  for(const id of ['sup_date','sup_carrier','sup_arrival','sup_freight']){
    const field=document.getElementById(id);
    if(field)field.value='';
  }
  arrival?.dispatchEvent?.(new Event('input',{bubbles:true}));
  document.getElementById("sup_title").value = "";
  document.getElementById("sup_counterparty").value = "";
  document.getElementById("sup_pdf").value = "";
  document.getElementById("sup_pdf_status").textContent = "";
  _pendingSupplyPdf = null;
  _pendingSupplyPhotos = [];
  document.getElementById("supply_items_rows").innerHTML = `<div class="row supply-item-row"><select class="supply-stock-select" style="min-width:250px"></select><input class="supply-qty" type="number" value="1" min="1" style="width:100px"></div>`;
  renderSupplyStockSelect();
  save();
  renderSupplies();
  setTimeout(() => renderCalendar(), 150);
  showToast("✅ Поставка создана", "success");
}

function recordSupply({title,date,carrier_id,arrival_date,transport_cost,counterparty,responsible,items,pdf,photos=[],fulfillment=null}) {
  const delivery=supplyTransport(date,carrier_id,arrival_date,transport_cost);
  data.supplies = data.supplies || [];
  const newSupply = {
    id: uid(),
    title,
    date,
    ...delivery,
    counterparty_id: String(counterparty.id),
    counterparty_name: counterparty.name,
    responsible: responsible,
    status: 'new',
    items: items,
    pdfUrl: pdf?.url || null,
    pdfName: pdf?.name || null,
    photos: [...photos],
    photoBox: null,
    photoSent: null,
    note: '',
    updatedAt: new Date().toISOString()
  };
  if (fulfillment === 'fbo') newSupply.fulfillment = 'fbo';
  data.supplies.push(newSupply);

  // Уведомление ответственному
  if (newSupply.responsible && newSupply.responsible.trim() !== "") {
    const responsibleEmp = (data.employees || []).find(e => e.name === newSupply.responsible);
    const currentUser = getCurrentUser();
    if (responsibleEmp && currentUser && String(responsibleEmp.id) !== String(currentUser.id)) {
      addNotification(
        responsibleEmp.id,
        'supply_assigned',
        'Новая поставка',
        `Вас назначили ответственным в поставке "${newSupply.title}"`,
        `supply:${newSupply.id}`
      );
    }
  }

  const calTask = {
    id: uid(),
    type: "supply_task",
    title: "Поставка: " + title,
    date_start: date,
    date_end: delivery.arrival_date || date,
    responsible: responsible,
    note: "Контрагент: " + counterparty.name + " | Товаров: " + items.length +
      (delivery.carrier_name ? " | ТК: "+delivery.carrier_name : ""),
    done: false,
    supplyId: newSupply.id,
    updatedAt: new Date().toISOString()
  };
  data.tasks = data.tasks || [];
  data.tasks.push(calTask);
  return newSupply;
}

async function loadCategoriesToSupplySelect() {
  const select = document.getElementById("sup_category");
  if (!select) return;

  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Нет подключения к Supabase");

    const { data: categories, error } = await sb
      .from('contractor_categories')
      .select('id, name')
      .order('name');

    if (error) throw error;

    // Сохраняем категории в локальные данные
    if (categories) {
      data.contractor_categories = categories;
      renderSupplyCarriers();
    }

    const currentValue = select.value;
    select.innerHTML = '<option value="">— Категория —</option>' +
      (categories || []).map(c =>
        `<option value="${c.id}">${escapeHtml(c.name)}</option>`
      ).join('');

    if (currentValue) select.value = currentValue;

  } catch (error) {
    console.error("Ошибка загрузки категорий:", error);
    select.innerHTML = '<option value="">Ошибка загрузки</option>';
  }
}

let supplyContractorRequest = 0;
async function loadContractorsToSupplySelect(categoryId) {
  const request = ++supplyContractorRequest;
  const select = document.getElementById("sup_counterparty");
  if (!select) return;

  const currentValue = select.value;
  select.innerHTML = '<option value="">Загрузка…</option>';
  if (!categoryId) {
    select.innerHTML = '<option value="">— Контрагент —</option>';
    return;
  }

  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Нет подключения к Supabase");

    const { data: contractors, error } = await sb
      .from('contractors')
      .select('*')
      .eq('category_id', categoryId)
      .order('name');

    if (request !== supplyContractorRequest) return;
    if (error) throw error;

    const directory = new Map((data.contractors || []).map(c => [String(c.id), c]));
    for (const row of contractors || []) directory.set(String(row.id), row);
    data.contractors = [...directory.values()];
    renderSupplyCarriers();
    select.innerHTML = '<option value="">— Контрагент —</option>' +
      (contractors || []).map(c =>
        `<option value="${c.id}">${escapeHtml(c.name)}</option>`
      ).join('');

    if ((contractors || []).some(row => String(row.id) === currentValue)) select.value = currentValue;

  } catch (error) {
    if (request !== supplyContractorRequest) return;
    console.error("Ошибка загрузки контрагентов:", error);
    select.innerHTML = '<option value="">Ошибка загрузки</option>';
  }
}

async function updateSupplyContractorSelect() {
    const categorySelect = document.getElementById("sup_category");
    const contractorSelect = document.getElementById("sup_counterparty");

    if (!contractorSelect) return;

    // Если выбрана категория, загружаем контрагентов этой категории
    if (categorySelect && categorySelect.value) {
        await loadContractorsToSupplySelect(categorySelect.value);
    } else {
        // Иначе очищаем селект контрагентов
        await loadContractorsToSupplySelect(null);
    }
}

function renderSupplyStockSelect() {
  const selects = document.querySelectorAll(".supply-stock-select");
  const fbo = document.getElementById('sup_fulfillment')?.value === 'fbo';

  // Each option refers to a specific stock row and its own available quantity.
  const options = (data.stock || []).filter(s => Number(s.remaining) > 0 && (fbo || !fboPlannedLot(s))).map(s =>
    `<option value="${escapeHtml(s.id)}">${escapeHtml(RusichAccounting.lotLabel(data,s))} · партия ${escapeHtml(s.batchId || '—')} · ${escapeHtml(s.remaining)} шт${fboPlannedLot(s) ? ' · для ФБО' : ''}</option>`
  ).join("");

  selects.forEach(sel => {
    const cur = sel.value;
    sel.innerHTML = options ? '<option value="">Выберите складскую партию</option>'+options : `<option value="">Нет товаров на складе</option>`;
    if (cur) sel.value = cur;
  });
}

function addSupplyItemRow() {
  const container = document.getElementById("supply_items_rows");
  const row = document.createElement("div");
  row.className = "row supply-item-row";
  row.innerHTML = `<select class="supply-stock-select" style="min-width:250px"></select><input class="supply-qty" type="number" value="1" min="1" placeholder="Кол-во" style="width:100px">`;
  container.appendChild(row);
  renderSupplyStockSelect();
}

function removeLastSupplyItemRow() {
  const container = document.getElementById("supply_items_rows");
  const rows = container.querySelectorAll(".supply-item-row");
  if (rows.length <= 1) return;
  rows[rows.length - 1].remove();
}

function deleteSupply(id) {
  const s = (data.supplies || []).find(x => String(x.id) === String(id));
  if (!s) return;
  if (s.wbOrderId) return alert('Заказы FBS закрываются при отгрузке или отмене в WB.');
  if (s.fulfillment === 'fbo' && ['transit','done'].includes(s.status)) return alert('Отправленную поставку ФБО нельзя удалить.');
  const prompt = s.status === 'done'
    ? "Удалить запись о завершённой поставке? Склад и архив движения останутся без изменений."
    : "Удалить незавершённую поставку и её план из календаря? Складские остатки не изменятся.";
  if (!confirm(prompt)) return;

  if (s.status !== 'done') {
    for (const task of data.tasks || []) {
      if (task.type === 'supply_task' && String(task.supplyId) === String(id))
        markDeleted(data, "tasks", task.id);
    }
  }
  markDeleted(data, "supplies", id);
  save();
  renderSupplies();
  renderStock();
  setTimeout(() => renderCalendar(), 150);
  showToast("Поставка удалена", "success");
}

function renderSupplies() {
  renderSupplyCarriers();
  const listEl = document.getElementById("supplies_active_list");
  if (!listEl) return;
  renderSupplyStockSelect();

  const supplies = data.supplies || [];
  const active = [...supplies.filter(s => !fbsClosed(s))].sort(sortByArticle);
  const archive = [...supplies.filter(fbsClosed)].sort(sortByArticle);

  if (active.length === 0) {
    listEl.innerHTML = `<p class="hint">Нет активных поставок</p>`;
  } else {
    listEl.innerHTML = active.map(s => {
      if (s.wbOrderId) {
        const lots = fbsLots(s);
        const item = s.items?.[0];
        if (item && !lots.some(r=>String(r.id)===String(item.stockId)))
          s = {...s,items:[{...item,stockId:lots.length===1 && fbsProductId(s)!=null ? lots[0].id : null}]};
      }
      // Находим контрагента по ID
      let counterpartyName = s.counterparty_name || "Контрагент не выбран";
      if (s.counterparty_id) {
        const counterparty = (data.contractors || []).find(c => String(c.id) === String(s.counterparty_id));
        counterpartyName = counterparty?.name || s.counterparty_name || "Контрагент не найден";
      }

      return `
      <div class="card" data-supply-id="${escapeHtml(String(s.id))}" style="margin-bottom:12px; border-left:4px solid var(--accent); background: #ffffff; color: #09090b;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px;">
          <div>
            <h4 style="margin:0 0 4px 0; color: #09090b;">${escapeHtml(s.title)}</h4>
            <div style="font-size:12px; color:#666; margin-bottom:8px; color: #09090b;">${s.wbOrderId ? escapeHtml(s.date)+' • ' : ''}${escapeHtml(counterpartyName)} ${s.responsible ? '• Отв: ' + escapeHtml(s.responsible) : ''}</div>
            ${s.fulfillment === 'fbo' ? '<strong>Wildberries · ФБО · '+({new:'На сборку',box:'Собрана',transit:'В пути'}[s.status] || '')+'</strong>' : ''}
            ${supplyTransportSummary(s)}
            <div style="font-size:13px; margin-bottom:8px; color: #09090b;">
              <b>Состав:</b> ${(s.items || []).map(i => `${escapeHtml(RusichAccounting.lotLabel(data,data.stock.find(row=>String(row.id)===String(i.stockId))||i))} × ${i.qty}`).join(', ')}
            </div>
            ${s.wbOrderId ? (s.items || []).map((item, index) => `<label style="display:block;color:#222;font-size:12px">Складская партия для списания
              <select aria-label="Складская партия" data-supply-id="${escapeHtml(s.id)}" onchange="setFbsSupplyStock(this.dataset.supplyId, ${index}, this.value)">
                <option value="" ${!item.stockId ? 'selected' : ''}>Выберите партию</option>
                ${fbsLots(s).map(row => `<option value="${escapeHtml(row.id)}" ${String(row.id) === String(item.stockId) ? 'selected' : ''}>${escapeHtml(RusichAccounting.lotLabel(data,row))} · ${escapeHtml(row.batchId || '—')} · ${escapeHtml(row.remaining)} шт</option>`).join('')}
              </select></label>`).join('') : ''}
            ${s.wbOrderId ? `<div style="font-size:12px;color:#444;margin-bottom:8px;"><b>${s.status==='review'?'Проверьте отказ или возврат. ':s.status==='transit'?'В доставке · проверьте передачу. ':''}Заказ WB:</b> #${escapeHtml(s.wbOrderId)} · ${escapeHtml((data.products || []).find(product => String(product.id) === String(fbsProductId(s)))?.article || 'Изделие не привязано')} · ${(+s.wbPrice || 0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})} ${String(s.wbCurrencyCode || 643)==='643'?'₽':`(валюта ${escapeHtml(s.wbCurrencyCode)})`}${s.items?.some(i => !i.stockId) ? ' · <b style="color:#c53030">Выберите партию или дождитесь выпуска</b>' : ''}</div>` : ''}
            ${s.pdfUrl ? `<a href="${s.pdfUrl}" target="_blank" style="font-size:12px; color:#2b6cb0;">📎 Скачать PDF</a>` : ''}
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${deliveryButton(s)}
            <button class="action" style="background: var(--accent); color: #fff; border: none;" data-link="${escapeHtml(s.id)}" data-title="${escapeHtml(s.title)}" onclick="openSupplyChat(this.dataset.link, this.dataset.title)">💬 Чат</button>
            ${s.wbOrderId ? `<small style="color:#ab3026">${fbsWarning(s)}</small><button class="action ok" ${fbsWarning(s)?'disabled':''} style="background:#2f855a;color:#fff;border:none;" onclick="shipFbsSupply('${s.id}')">✔ Передал · списать 1 шт.</button>` : ''}
            ${s.status==='review' && ['cancelled','return_check'].includes(fbsChecks.get(String(s.wbOrderId))?.phase) && !fbsWarning(s) ? `<button class="action" onclick="releaseFbsReview('${s.id}')">Не передавали · снять резерв</button>` : ''}
            ${!s.wbOrderId && s.status === 'new' ? `<button class="action warn" style="background: #b7791f; color: #fff; border: none;" onclick="markSupplyBox('${s.id}')">📦 Собрано</button>` : ''}
            ${s.status === 'box' ? `<button class="action warn" style="background: #b7791f; color: #fff; border: none;" onclick="markSupplySent('${s.id}')">${s.fulfillment === 'fbo' ? 'Передача в ТК · фото накладной' : '🚚 Отправлено'}</button>` : ''}
            ${s.fulfillment === 'fbo' && s.status === 'transit' ? `<button class="action ok" onclick="receiveFboSupply('${s.id}')">WB принял поставку</button>` : ''}
            ${s.status === 'sent' ? `<button class="action ok" style="background: #2f855a; color: #fff; border: none;" onclick="finishSupply('${s.id}')">✔ Завершить</button>` : ''}
            ${s.wbOrderId || (s.fulfillment === 'fbo' && s.status === 'transit') ? '' : `<button class="action danger master-hidden" style="background: #c53030; color: #fff; border: none;" onclick="deleteSupply('${s.id}')">× Удалить</button>`}
          </div>
        </div>
        <div style="margin-top:10px; display:flex; gap:12px; align-items:center;">
          ${fboProofButtons(s)}
          ${(s.photos || []).map(url => `<img src="${url}" style="height:60px; border-radius:4px; margin-right:4px; cursor:pointer;" onclick="window.open('${url}','_blank')">`).join('')}
        </div>
      </div>`;
    }).join("");
  }

  if (archive.length === 0) {
    document.getElementById("supplies_archive_list").innerHTML = `<p class="hint">Архив пуст</p>`;
  } else {
    document.getElementById("supplies_archive_list").innerHTML = archive.map(s => {
      // Находим контрагента по ID
      let counterpartyName = s.counterparty_name || "Контрагент не выбран";
      if (s.counterparty_id) {
        const counterparty = (data.contractors || []).find(c => String(c.id) === String(s.counterparty_id));
        counterpartyName = counterparty?.name || s.counterparty_name || "Контрагент не найден";
      }

      return `
      <div data-supply-id="${escapeHtml(String(s.id))}" style="padding:8px; border-bottom:1px solid #eee; font-size:13px; display:flex; align-items:center; justify-content:space-between; cursor:pointer;" onclick="openArchivedSupply('${s.id}')">
        <span>
          ${s.status==='cancelled'?'Отменено · ':''}<s>${escapeHtml(s.title)}</s> — ${s.wbOrderId ? escapeHtml(s.date)+' — ' : ''}${escapeHtml(counterpartyName)} — ${(s.items||[]).map(i=>i.qty).reduce((a,b)=>a+b,0)} шт
          ${supplyTransportSummary(s)}
          ${deliveryButton(s)}
        </span>
        ${s.fulfillment === 'fbo' ? '' : `<button class="action danger master-hidden" style="padding:2px 6px; font-size:10px; margin-left:10px;" onclick="event.stopPropagation(); deleteSupply('${s.id}')">×</button>`}
      </div>`;
    }).join("");
  }
}


function openSupplyChat(supplyId, title) {
  return openTaskChat(supplyId, "Поставка: " + title, 'supply');
}

const FBO_PROOF_BUCKET = 'rusich-supply-proof';
const fboProofUploads = new Set();

function fboProofButtons(supply) {
  if (supply.fulfillment !== 'fbo') return '';
  return [['photoBox', 'Фото сборки'], ['photoSent', 'Фото накладной']].filter(([field]) => supply[field])
    .map(([field, label]) => `<button class="action" data-id="${escapeHtml(String(supply.id))}" data-proof="${field}" onclick="openFboProof(this.dataset.id, this.dataset.proof)">${label}</button>`).join('');
}

async function openFboProof(id, field) {
  const supply = data.supplies.find(row => String(row.id) === String(id));
  if (supply?.fulfillment !== 'fbo' || !['photoBox','photoSent'].includes(field) || !supply[field]) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'chat-workspace-dialog';
  const close = document.createElement('button');
  close.textContent = 'Закрыть';
  close.onclick = () => dialog.close();
  const body = document.createElement('div');
  body.textContent = 'Загружаем фото…';
  dialog.append(close, body);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  try {
    const sb = await initCloud();
    const { data: file, error } = await sb.storage.from(FBO_PROOF_BUCKET).createSignedUrl(supply[field], 120);
    if (error || !file?.signedUrl) throw Error('Фото недоступно.');
    const image = document.createElement('img');
    image.alt = field === 'photoBox' ? 'Фото сборки' : 'Фото накладной';
    image.style.maxWidth = '100%';
    image.src = file.signedUrl;
    body.replaceChildren(image);
  } catch {
    body.textContent = 'Не удалось открыть фото. Проверьте подключение и доступ.';
  }
}

function chooseFboProof(supply, dispatch) {
  if (!navigator.onLine) return alert('Для подтверждения ФБО нужно подключение к интернету.');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
  const original = supply.updatedAt;
  input.onchange = async () => {
    const file = input.files[0];
    if (!file || fboProofUploads.has(supply.id)) return;
    if (file.size > 10485760 || !/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type))
      return alert('Выберите фото JPEG, PNG, WebP или HEIC до 10 МБ.');
    fboProofUploads.add(supply.id);
    try {
      const current = () => data.supplies.find(row => String(row.id) === String(supply.id));
      const stage = dispatch ? 'box' : 'new';
      if (current()?.status !== stage || current()?.updatedAt !== original) return alert('Поставка изменилась. Откройте её заново.');
      // Flush the preceding state before creating a new transition in the local queue.
      if (await save(true) === false) return;
      const sb = await initCloud();
      const key = String(supply.id) + '/' + crypto.randomUUID();
      const { error } = await sb.storage.from(FBO_PROOF_BUCKET).upload(key, file, { contentType: file.type });
      if (error) throw error;
      const row = current();
      if (row?.status !== stage || row.updatedAt !== original) return alert('Поставка изменилась. Проверьте её актуальный статус.');
      if (dispatch) await finishSupply(row.id, key);
      else {
        Object.assign(row, { status: 'box', photoBox: key, updatedAt: new Date().toISOString() });
        const saved = await save(true);
        renderSupplies();
        if (saved !== false) showToast('Сборка ФБО подтверждена.', 'success');
      }
    } catch (error) {
      console.error(error);
      showToast('Не удалось загрузить фото. Статус ФБО не изменён.', 'error');
    } finally { fboProofUploads.delete(supply.id); }
  };
  input.click();
}

async function markSupplyBox(id) {
  const s = (data.supplies || []).find(x => String(x.id) === String(id));
  if (!s || s.status !== 'new' || s.wbOrderId) return;
  if (s.fulfillment === 'fbo') return chooseFboProof(s, false);

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.multiple = true;
  fileInput.onchange = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    showToast("⏳ Загрузка фото...", "info");
    const newPhotos = [];

    try {
      const sb = await initCloud();
      if (!sb) throw new Error("Нет клиента");

      for (const file of files) {
        const ext = file.name.split('.').pop() || 'jpg';
        const fileName = `supply_${id}_${Date.now()}_${Math.random().toString(36).substr(2,5)}.${ext}`;
        const { error } = await sb.storage.from('product-photos').upload(fileName, file);
        if (error) throw error;
        const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);
        newPhotos.push(urlData.publicUrl);
      }

      const current = data.supplies.find(row => String(row.id) === String(id));
      if (!current || current.status !== 'new')
        return showToast("Статус поставки изменился. Проверьте вложения.", "warn");
      current.photos = (current.photos || []).concat(newPhotos);
      current.status = 'box';
      current.updatedAt = new Date().toISOString();
      save(true);
      renderSupplies();
      showToast(`✅ Коробка собрана, добавлено ${newPhotos.length} фото`, "success");
    } catch (err) {
      console.error(err);
      showToast("❌ Ошибка загрузки фото", "error");
    }
  };
  fileInput.click();
}

async function markSupplySent(id) {
  const s = (data.supplies || []).find(x => String(x.id) === String(id));
  if (!s || s.status !== 'box') return;
  if (s.fulfillment === 'fbo') return chooseFboProof(s, true);

  // Факт отправки не должен зависеть от выбора или успешной загрузки фото.
  s.status = 'sent';
  s.updatedAt = new Date().toISOString();
  save(true);
  renderSupplies();
  if (!confirm("Посылка отправлена. Хотите прикрепить фото отправления?")) {
    showToast("✅ Посылка отправлена без фото", "success");
    return;
  }

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.multiple = true;
  fileInput.onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) {
      showToast("Посылка отмечена как отправленная. Фото не добавлено.", "info");
      return;
    }

    showToast("⏳ Загрузка фото...", "info");
    const newPhotos = [];

    try {
      const sb = await initCloud();
      if (!sb) throw new Error("Нет клиента");

      for (const file of files) {
        const ext = file.name.split('.').pop() || 'jpg';
        const fileName = `supply_${id}_${Date.now()}_${Math.random().toString(36).substr(2,5)}.${ext}`;
        const { error } = await sb.storage.from('product-photos').upload(fileName, file);
        if (error) throw error;
        const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);
        newPhotos.push(urlData.publicUrl);
      }

      const current = data.supplies.find(row => String(row.id) === String(id));
      if (!current || current.status !== 'sent')
        return showToast("Статус поставки изменился. Проверьте вложения.", "warn");
      current.photos = (current.photos || []).concat(newPhotos);
      current.updatedAt = new Date().toISOString();
      save(true);
      renderSupplies();
      showToast(`✅ Фото отправления добавлено: ${newPhotos.length}`, "success");
    } catch (err) {
      console.error(err);
      showToast("Посылка отмечена как отправленная, но фото загрузить не удалось.", "error");
    }
  };
  fileInput.click();
}

function openArchivedSupply(supplyId) {
  const s = (data.supplies || []).find(x => String(x.id) === String(supplyId));
  if (!s) {
    showToast("Поставка не найдена", "error");
    return;
  }

  // Находим контрагента по ID
  let counterpartyName = s.counterparty_name || "Контрагент не выбран";
  let counterpartyDetails = "";
  if (s.counterparty_id) {
    const counterparty = (data.contractors || []).find(c => String(c.id) === String(s.counterparty_id));
    if (counterparty) {
      counterpartyName = counterparty.name;
      counterpartyDetails = `
        <div><strong>Контактное лицо:</strong> ${escapeHtml(counterparty.contact_person || "—")}</div>
        <div><strong>Телефон:</strong> ${escapeHtml(counterparty.phone || "—")}</div>
        <div><strong>Email:</strong> ${escapeHtml(counterparty.email || "—")}</div>
        <div><strong>Адрес:</strong> ${escapeHtml(counterparty.address || "—")}</div>
      `;
    } else {
      counterpartyName = "Контрагент не найден";
    }
  }

  const items = s.items || [];
  const deliveryShares = s.wbOrderId ? null : RusichAccounting.allocateCostByQuantity(
    s.transport_cost,
    items.map(item => Number(item.qty))
  );
  const itemsHtml = items.map((item, index) => `
    <div style="padding:4px 0; border-bottom:1px solid #f0f0f0;">
      ${escapeHtml(item.productName)} × ${item.qty} шт${item.batchId!=null?" · партия "+escapeHtml(String(item.batchId)):""}${item.cost!=null?" · "+supplyMoney(item.cost):""}
      ${deliveryShares && item.qty > 0 ? `<div>Доставка ${supplyMoney(deliveryShares[index])} · в среднем ${supplyMoney(deliveryShares[index] / item.qty)}/шт.${
        item.cost == null ? '' : ` · с доставкой ${supplyMoney(RusichAccounting.sumMoney([item.cost, deliveryShares[index]]) / item.qty)}/шт.`
      }</div>` : ''}
    </div>
  `).join("");

  const pdfHtml = s.pdfUrl ? `
    <div style="margin-top:12px;">
      <strong>PDF:</strong> <a href="${s.pdfUrl}" target="_blank">${escapeHtml(s.pdfName || "Скачать")}</a>
    </div>
  ` : "";

  const photosHtml = "";

  document.getElementById("archived_supply_title").textContent = s.title;
  document.getElementById("archived_supply_content").innerHTML = `
    <div style="line-height:1.6;">
      <div><strong>Название:</strong> ${escapeHtml(s.title)}</div>
      ${s.wbOrderId ? '<div><strong>Дата:</strong> '+escapeHtml(s.date)+'</div>' : supplyTransportSummary(s)}
      ${deliveryButton(s,true)}
      <div><strong>Статус:</strong> ${s.fulfillment === 'fbo' ? 'Принята WB · '+escapeHtml(new Date(s.received_at).toLocaleDateString('ru-RU')) : 'Завершено'}</div>
      <div><strong>Контрагент:</strong> ${escapeHtml(counterpartyName)}</div>
      ${counterpartyDetails}
      <div style="margin-top:12px;">
        <strong>Состав поставки:</strong>
        ${itemsHtml || "<div>Нет товаров</div>"}
      </div>
      ${pdfHtml}
      ${photosHtml}${fboProofButtons(s)}
      ${(s.photos && s.photos.length > 0) ? `
        <div style="margin-top:12px;">
          <strong>Фото поставки:</strong><br>
          ${(s.photos || []).map(url => `<img src="${url}" style="max-height:200px; border-radius:4px; margin:4px; cursor:pointer;" onclick="window.open('${url}','_blank')">`).join('')}
        </div>
      ` : ''}
      ${s.note ? `<div style="margin-top:12px;"><strong>Примечание:</strong> ${escapeHtml(s.note)}</div>` : ""}
    </div>
  `;

  document.getElementById("archived_supply_modal").style.display = "flex";
}

function closeArchivedSupplyModal() {
  document.getElementById("archived_supply_modal").style.display = "none";
}

function finishSupply(id, fboProof) {
  const s = (data.supplies || []).find(x => String(x.id) === String(id));
  if (!s) return;
  if (fbsClosed(s)) return alert("Эта поставка уже закрыта.");
  const fbo = s.fulfillment === 'fbo';
  if (fbo && (s.status !== 'box' || !s.photoBox || !s.carrier_id || !fboProof?.startsWith(String(s.id) + '/')))
    return alert('Подтвердите сборку, выберите перевозчика и приложите фото накладной.');
  if (s.wbOrderId) {
    const warning = fbsWarning(s);
    if (warning) return alert(warning);
    const lots = fbsLots(s);
    const item = s.items?.[0];
    if (s.items?.length!==1 || +item.qty!==1 || fbsProductId(s)==null) return alert('Сопоставьте изделие с заказом WB.');
    if (!lots.some(r=>String(r.id)===String(item.stockId))) {
      if (lots.length!==1) return alert('Выберите доступную партию для отгрузки FBS.');
      item.stockId=lots[0].id;
    }
    if (s.status==='review' && !confirm('WB сообщил об отказе или спорном статусе. Подтверждаете фактическую передачу товара?')) return;
  }
  if (!Array.isArray(s.items) || !s.items.length) return alert('Добавьте в поставку хотя бы одно изделие.');

  const requestedByStock = new Map();
  const archiveItems = [];
  for (const item of (s.items || [])) {
    const stockItem = data.stock.find(st => String(st.id) === String(item.stockId));
      const qty = Number(item.qty);
      if (!stockItem || !Number.isSafeInteger(qty) || qty <= 0 || !Number.isFinite(+stockItem.costPerUnit) || +stockItem.costPerUnit < 0) {
      return alert("В поставке есть некорректная позиция. Остатки не изменены.");
    }
    const key = String(stockItem.id);
    const requested = requestedByStock.get(key) || { stockItem, qty: 0 };
    requested.qty += qty;
    requestedByStock.set(key, requested);
    archiveItems.push({
      stockItemId: stockItem.id,
      batchId: stockItem.batchId,
      productName: s.wbOrderId ? stockItem.productName : item.productName || stockItem.productName,
      qty,
      costPerUnit: +stockItem.costPerUnit,
    });
  }

  // Сначала проверяем суммарное количество по каждой строке склада: одна поставка
  // может содержать несколько строк с одним и тем же stockId.
  for (const { stockItem, qty } of requestedByStock.values()) {
    if (+stockItem.remaining + 1e-9 < qty) {
      return alert("Ошибка: на складе недостаточно товара «" + stockItem.productName + "» для завершения этой поставки!");
    }
  }

  if (!s.wbOrderId && !fbsAllows(requestedByStock.values(), s.fulfillment)) return;
  const allocations = allocateSupplyItems(archiveItems,requestedByStock);
  if (!allocations) return alert('Не удалось распределить себестоимость поставки. Остатки не изменены.');
  const goodsCost=RusichAccounting.sumMoney(archiveItems.map(i=>i.cost));
  const totals=['Изделия · '+supplyMoney(goodsCost)];
  if(!s.wbOrderId && s.transport_cost!=null) {
    totals.push('Доставка · '+supplyMoney(s.transport_cost),'Себестоимость с доставкой · '+supplyMoney(RusichAccounting.sumMoney([goodsCost,s.transport_cost])));
  }

  const details=[...requestedByStock.values()].map(({stockItem:r,qty})=>RusichAccounting.lotLabel(data,r)+' · '+r.batchId+' · '+r.remaining+' → '+(r.remaining-qty)+' шт.');
  if (!confirm(['Списать со склада готовой продукции?',...details,...totals].join('\n'))) return;

  const now = new Date();
  const dateIso = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  for (const [key, { stockItem }] of requestedByStock) {
    const allocation = allocations.get(key);
    const previousValue=RusichAccounting.remainingInventoryValue(stockItem.remaining,stockItem.costPerUnit,stockItem.remainingValue);
    RusichAccounting.movement(data,'stock',stockItem,'supply',allocation.remaining-stockItem.remaining,allocation.value-previousValue,s.id,s.title);
    stockItem.remaining = allocation.remaining;
    stockItem.remainingValue = allocation.value;
    stockItem.costPerUnit = stockItem.remaining > 0 ? +(stockItem.remainingValue / stockItem.remaining).toFixed(6) : 0;
    if (stockItem.remaining <= 0) markDeleted(data, "stock", stockItem.id);
    else stockItem.updatedAt = now.toISOString();
  }

  if (s.wbOrderId) s.shippedAt=now.toISOString();
  else {
    s.goods_cost=goodsCost;
    s.items=s.items.map((row,i)=>({...row,batchId:archiveItems[i].batchId,cost:archiveItems[i].cost}));
  }
  s.status = fbo ? 'transit' : 'done';
  s.updatedAt = now.toISOString();
  if (fbo) Object.assign(s, { photoSent: fboProof, shippedAt: s.updatedAt });
  else closeSupplyTask(s);

  archiveItems.forEach(item => {
    data.archive.push({
      id: uid(), stockItemId: item.stockItemId,
      date: now.toLocaleString(), dateIso,
      productName: item.productName,
      channel: s.wbOrderId ? 'WB FBS' : 'Поставка', wbOrderId: s.wbOrderId || null,
      wbNmId: s.wbNmId == null ? null : String(s.wbNmId), wbOrderKey: s.wbOrderKey || null,
      wbPrice: s.wbOrderId && Number(s.wbPrice) > 0 ? Number(s.wbPrice) : null,
      wbCurrencyCode: s.wbOrderId ? Number(s.wbCurrencyCode || 643) : null,
      wbFulfillment: s.wbOrderId ? 'seller' : null,
      batchId: item.batchId,
      qty: item.qty,
      price: 0, sum: 0,
      note: 'Списано по поставке: ' + s.title,
      cost: item.cost,
      profit: -item.cost,
      updatedAt: now.toISOString()
    });
  });

  const saved = save(fbo);
  renderSupplies(); renderChats(); renderStock(); renderArchive();
  setTimeout(() => renderCalendar(), 150);
  if (fbo) return Promise.resolve(saved).then(ok => {
    if (ok !== false) showToast('Поставка в пути, изделия списаны.', 'success');
  });
  showToast("✅ Поставка завершена, товары списаны", "success");
}

function closeSupplyTask(supply) {
  const matches = value => String(value) === String(supply.id);
  const task = (data.tasks || []).find(row => matches(row.supplyId));
  if (task) {
    Object.assign(task, { done: true, updatedAt: supply.updatedAt });
    const user = getCurrentUser();
    for (const admin of data.employees || []) {
      if (user && admin.role === 'admin' && String(admin.id) !== String(user.id))
        addNotification(admin.id, 'supply_completed', 'Поставка завершена', supply.title, 'supply:' + supply.id);
    }
  }
  const chat = (data.chats || []).find(row => matches(row.linked_id));
  if (chat) Object.assign(chat, { archived: true, updatedAt: supply.updatedAt });
}

async function receiveFboSupply(id) {
  const find = () => (data.supplies || []).find(row => String(row.id) === String(id));
  const supply = find();
  if (supply?.fulfillment !== 'fbo' || supply.status !== 'transit' || fboProofUploads.has(supply.id)) return;
  if (!navigator.onLine) return alert('Подключитесь к интернету для подтверждения приёмки.');
  if (!confirm('Подтверждаете, что Wildberries принял всю поставку?')) return;
  fboProofUploads.add(supply.id);
  try {
    if (await save(true) === false) return;
    const row = find();
    if (row?.status !== 'transit') return;
    const now = new Date().toISOString();
    Object.assign(row, { status: 'done', received_at: now, updatedAt: now });
    closeSupplyTask(row);
    const saved = await save(true);
    renderSupplies(); renderChats(); renderCalendar();
    if (saved !== false) showToast('Приёмка ФБО подтверждена.', 'success');
  } finally { fboProofUploads.delete(supply.id); }
}
