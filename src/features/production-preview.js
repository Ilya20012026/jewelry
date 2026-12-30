// The preview is read-only. Stock changes only in the stage/document handlers.
(function productionPreview(){
  const by=id=>document.getElementById(id);
  const number=id=>Number(by(id)?.value||0);
  for(const prefix of ['','edit_']){
    for(const [key,title] of [['article','Артикул'],['name','Название'],['cat','Категория']]){
      const field=by(prefix+'p_'+key);if(!field) continue;
      const label=document.createElement('label');
      label.className='production-field';label.textContent=title;
      field.before(label);label.append(field);label.closest('.row')?.classList.add('production-grid');
    }
  }
  function output(parent,html){
    let el=parent.querySelector(':scope > .production-preview');
    if(!el){el=document.createElement('div');el.className='production-preview';el.setAttribute('aria-live','polite');parent.append(el)}
    el.innerHTML=html;el.hidden=!html;
  }
  for(const [id,title] of Object.entries({c_name:'Цикл',c_hours:'Время, ч',c_kw:'Мощность, кВт',c_energy_mat:'Электроэнергия',o_name:'Опока',o_mass:'Формомасса, г',o_water:'Вода, мл',o_gating:'Литник, г',o_mass_mat_sel:'Материал формы',o_water_mat_sel:'Материал воды',sup_title:'Поставка',sup_category:'Категория',sup_counterparty:'Получатель',sup_responsible:'Ответственный',b_title:'Задание',b_type:'Тип',b_responsible:'Ответственный',b_date_start:'Начало',b_date_end:'Окончание',b_note:'Комментарий'})){
    const field=by(id);if(!field) continue;
    const label=document.createElement('label');label.className='production-field';label.textContent=title;
    field.before(label);label.append(field);label.closest('.row')?.classList.add('production-grid');
  }
  const dispatch=by('sup_date'),arrival=by('sup_arrival');
  if(dispatch && arrival){
    function previewDelivery(){
      const start=dispatch.value || localDateKey();
      arrival.min=start;
      const days=(Date.parse(arrival.value)-Date.parse(start))/86400000;
      const hint=by('sup_delivery_hint');
      hint.classList.toggle('invalid',days<0);
      hint.textContent=days<0?'Прибытие не может быть раньше отгрузки.':
        (dispatch.value?'':'Отгрузка сегодня. ')+(Number.isFinite(days)?
          (days===0?'Прибытие в день отгрузки.':'В пути · '+days+' дн.'):'Дату прибытия и стоимость можно указать, если они известны.');
    }
    dispatch.addEventListener('input',previewDelivery);
    arrival.addEventListener('input',previewDelivery);
    previewDelivery();
    by('sup_freight')?.addEventListener('input',()=>preview(by('supply_items_rows')));
  }
  for(const id of ['n_wax','edit_n_wax','c_table','o_table']){
    const table=by(id)?.closest('table');if(!table) continue;
    table.classList.add(id.endsWith('_table')?'reference-grid':'norm-grid');
    if(id.endsWith('_table')){
      const labels=Array.from(table.querySelectorAll('th'),th=>th.textContent);
      new MutationObserver(()=>{
        for(const row of by(id).rows) Array.from(row.cells).forEach((cell,i)=>{
          if(i&&labels[i]) cell.dataset.label=labels[i];
        });
      }).observe(by(id),{childList:true});
    }
  }
  function preview(container){
    if(!container) return;
    if(container.id==='batch_items_rows'){
      const records=new Map();
      for(const row of container.querySelectorAll('.batch-item-row')){
        const id=row.querySelector('select').value;
        records.set(id,(records.get(id)||0)+Number(row.querySelector('input').value));
      }
      const balance=new Map();
      output(container,[...records].map(([id,count])=>{
        const product=data.products.find(r=>String(r.id)===id);
        return product?batchPlan(product,count,1,balance):'';
      }).join(''));
    }else{
      const demand=new Map();
      for(const row of container.querySelectorAll('.supply-item-row')){
        const key=row.querySelector('select').value;
        if(key) demand.set(key,(demand.get(key)||0)+Number(row.querySelector('input').value));
      }
      const lines=[];
      for(const [key,n] of demand){
        const lot=data.stock.find(r=>String(r.id)===key);if(!lot) continue;
        const value=RusichAccounting.remainingInventoryValue(lot.remaining,lot.costPerUnit,lot.remainingValue);
        const cost=Number.isSafeInteger(n)&&n>0&&n<=lot.remaining&&value!=null?RusichAccounting.allocateInventoryCost(lot.remaining,value,n):null;
        lines.push('<div class="'+(cost==null?'plan-short':'')+'"><span>'+escapeHtml(RusichAccounting.lotLabel(data,lot))+' · '+escapeHtml(lot.batchId)+'</span><b>'+lot.remaining+' → '+(lot.remaining-n)+' шт. · '+(cost==null?'Проверьте количество':fmt(cost)+' ₽')+'</b></div>');
      }
      if(lines.length){
        try {
          const freight=supplyFreight(by('sup_freight')?.value);
          const items=Array.from(container.querySelectorAll('.supply-item-row'),row=>({stockId:row.querySelector('select').value,qty:Number(row.querySelector('input').value)}));
          const total=plannedSupplyCost(items);
          if(total!=null)lines.push('<div><span>Изделия · '+supplyMoney(total)+'</span><b>'+ (freight==null?'Доставка не указана':'С доставкой · '+supplyMoney(RusichAccounting.sumMoney([total,freight])))+'</b></div>');
        }catch(error){lines.push('<div class="plan-short">'+escapeHtml(error.message)+'</div>')}
      }
      output(container,lines.length?'<div class="batch-plan"><strong>Остаток после поставки · себестоимость</strong>'+lines.join('')+'</div>':'');
    }
  }
  for(const id of ['batch_items_rows','supply_items_rows']){
    const parent=by(id);if(!parent) continue;
    parent.addEventListener('input',()=>preview(parent));
    new MutationObserver(list=>{
      if(list.some(change=>!change.target.closest('.production-preview')&&[...change.addedNodes,...change.removedNodes].some(n=>!n.classList?.contains('production-preview')))) preview(parent);
    }).observe(parent,{childList:true,subtree:true});
  }
  document.addEventListener('input',event=>{
    const f=event.target, row=f.closest('.production-grid');
    if(row&&f.id.startsWith('c_')) output(row,'За цикл · '+fmt(number('c_hours')*number('c_kw'),3)+' кВт·ч');
    if(row&&f.id.startsWith('o_')) output(row,'На опоку · '+number('o_mass')+' г смеси · '+number('o_water')+' мл воды · '+number('o_gating')+' г литника');
    const stage=f.closest('.stage[data-batch-id]');if(!stage)return;
    const id=stage.dataset.batchId,b=data.batches.find(r=>String(r.id)===id);if(!b)return;
    const o=data.opokas.find(r=>String(r.id)===by('s2_opoka_'+id)?.value);
    const c=data.cycles.find(r=>String(r.id)===by('s3_'+id)?.value);
    const count=number('flasks_'+id);
    if(o) {
      const sprue = b.stages[1]?.patternsOnly && Number(o.gating_weight) > 0
        ? ' · '+fmt(o.gating_weight*count,3)+' г воска на литник' : '';
      output(stage,'Всего · '+fmt(o.mass*count,3)+' г смеси · '+fmt(o.water*count,3)+' мл воды'+sprue);
    }
    if(c)output(stage,'Расход · '+fmt(c.kw*c.hours*number('cycles_'+id),3)+' кВт·ч');
    if(b.stage===4) {
      const used=number('s4_used_'+id),returned=number('s4_ret_'+id);
      output(stage,returned<0||returned>used?'Проверьте возврат металла':used>0?'Чистый расход металла · '+fmt(used-returned,3)+' г':'');
    }
    if(b.stage===8){
      const current=b.stages.production;
      const good=b.qty-(current?0:number('reject_'+id)),p=batchProduct(b);
      const replace=by('replacement_'+id);
      if (current) {
        const selected = by('package_needed_'+id)?.checked;
        const material = by('package_material_'+id)?.value;
        const norm = !selected ? 0 : material ? 1 : replace ? number('replacement_norm_'+id) : p.normPack||0;
        const packs = RusichAccounting.roundQuantity(good*norm,3);
        const lace = by('lace_needed_'+id)?.checked ? ' · Шнурков '+good+' шт.' : '';
        output(stage, 'Годных в этом цикле · '+good+' шт. · Упаковка '+packs+lace);
        return;
      }
      const packs=RusichAccounting.roundQuantity(good*(replace?number('replacement_norm_'+id):p.normPack||0),3);
      output(stage,good<0||!Number.isInteger(good)?'Проверьте количество брака':'Годных · '+good+' шт.  /  Упаковка · '+packs+' '+escapeHtml(matById(replace?replace.value:p.matPack)?.unit||'шт.'));
    }
  });
})();
