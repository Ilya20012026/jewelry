async function openLedger(mode, key='', draft=null) {
  const A=RusichAccounting, esc=escapeHtml;
  const titles={journal:'Журнал движений',receipt:'Приход материалов',manual:'Списание материалов',
    count:'Пересчёт материалов',goods:'Ревизия готовых изделий',opening_lot:'Оприходование изделий',lots:'Партии и затраты'};
  const admin=()=>getCurrentUser()?.role==='admin';
  const restricted=['manual','count','goods','opening_lot'].includes(mode);
  if(restricted&&!admin()) return showToast('Нужны права администратора','warn');
  const box=document.createElement('dialog');
  box.style.cssText='width:min(960px,94vw);max-height:86vh;border:0;border-radius:16px;padding:20px;background:var(--card,#fff);color:var(--text,#182231)';
  box.innerHTML='<button class="action" style="float:right">Закрыть</button><h2>'+titles[mode]+'</h2><section></section>';
  document.body.append(box);
  box.querySelector('button').onclick=()=>box.close();
  box.onclose=()=>box.remove();
  box.showModal();
  const body=box.querySelector('section'), find=s=>body.querySelector(s);
  if(mode==='lots'){
    body.innerHTML=(data.batches||[]).map(b=>`<details class="card"><summary>${esc(b.productName||data.products.find(p=>p.id===b.productId)?.name)} · ${esc(b.id)} · ${esc(b.totalCost)} ₽</summary>
      <p>План ${esc(b.stages?.production?.target ?? b.qty)} · Годные ${esc(b.stages?.[8]?.good??'—')} · Брак ${esc(b.stages?.production?.rejected ?? b.stages?.[8]?.rejected ?? '—')}</p>
      ${Object.entries(b.stageCosts||{}).map(([k,v])=>esc(({labour:'Работа',overhead:'Прочие',previousRuns:'Предыдущие циклы'})[k]||'Этап '+k)+' — '+esc(v)+' ₽').join('<br>')}
      <p><button class="action" data-key="${esc(b.id)}">Движения партии</button></p></details>`).join('')||'Нет партий';
    body.onclick=e=>{if(e.target.dataset.key) openLedger('journal',e.target.dataset.key)};
    return;
  }
  if(mode==='journal'){
    const kinds={opening:'Начальный остаток',receipt:'Приход',manual:'Списание',production:'Производство',return:'Возврат',order:'Заказ',output:'Выпуск',supply:'Поставка',sale:'Продажа',scrap:'Брак',gift:'Подарок',count:'Пересчёт',opening_lot:'Приход изделий',adjustment:'Корректировка'};
    body.textContent='Загрузка…';
    const rows=[];
    let status='';
    try{
      const client=await initCloud();
      for(;;){
        const {data:page,error}=await client.from('inventory_movements').select('*').order('seq',{ascending:false}).range(rows.length,rows.length+499);
        if(error) throw error;
        rows.push(...page);
        if(page.length<500) break;
      }
    }catch{status='Облачная история загружена не полностью.'}
    const seen=new Set(rows.map(r=>r.id));
    for(const m of data._syncMoves||[]) if(!seen.has(m.id)) rows.unshift({...m,occurred_at:m.at,reference:m.ref,lot:m.batchId,value_change:m.value,actor_name:'Ожидает отправки'});
    body.innerHTML=`<p>${status}</p><input placeholder="Поиск по журналу" value="${esc(key)}"><select><option value="">Все операции</option>${Object.entries(kinds).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select>
      <label>С <input type="date"></label><label> по <input type="date"></label> <button class="action">CSV</button><div style="overflow:auto;max-height:52vh"></div>`;
    const [search,from,to]=body.querySelectorAll('input');
    const header=['Дата','Операция','Позиция','Партия','Было','Движение','Ед.','Стало','Сумма ₽','Документ','Примечание','Сотрудник'];
    function report(){
      const out=[header];
      for(const r of rows){
        const d=new Date(r.occurred_at),date=d.toLocaleDateString('sv-SE');
        if((from.value&&date<from.value)||(to.value&&date>to.value)||(find('select').value&&r.kind!==find('select').value)) continue;
        const line=[d.toLocaleString('ru-RU'),kinds[r.kind]||r.kind,r.label,r.lot,r.qty_before,r.delta,r.unit,r.qty_after,r.value_change,r.reference,r.note,r.actor_name||r.actor_id];
        if(line.join(' ').toLowerCase().includes(search.value.trim().toLowerCase())) out.push(line);
      }
      find('div').innerHTML='<table>'+out.map(line=>'<tr>'+line.map(v=>'<td style="padding:6px">'+esc(v??'—')+'</td>').join('')+'</tr>').join('')+'</table>';
      find('button').onclick=()=>{
        const csv=out.map(line=>line.map(v=>'"'+String(v??'').replace(/"/g,'""').replace(/^\s*[=+@-]/,s=>typeof v==='number'?s:"'"+s)+'"').join(';')).join('\r\n');
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
        a.download='Движения.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
      };
    }
    body.oninput=report;report();return;
  }
  const count=['count','goods'].includes(mode), add=mode==='opening_lot', receipt=mode==='receipt';
  const table=add?'products':mode==='goods'?'stock':'materials';
  const list=syncCopy(data[table].filter(r=>!r.infinite));
  if(mode==='goods'&&!list.length){
    body.innerHTML='<p>На складе нет партий. Если при ревизии нашли изделия, оприходуйте их отдельной партией с указанием себестоимости.</p><button class="action">Оприходовать партию</button>';
    find('button').onclick=()=>{box.close();openLedger('opening_lot')};
    return;
  }
  if(!list.length){body.textContent='Нет доступных позиций';return}
  const name=r=>esc(r.name||r.productName)+' · '+esc(r.batchId||r.unit||r.id);
  body.innerHTML=`<form>${count?'<p>Укажите фактические остатки. Пустые строки будут пропущены.</p>'+list.map((r,i)=>`<label style="display:block;margin:10px 0">${name(r)} · учёт ${esc(r.remaining??r.stock)} <input type="number" min="0" step="${mode==='goods'?1:0.001}" data-i="${i}" placeholder="Факт"></label>`).join(''):
    `<select name="item">${list.map((r,i)=>'<option value="'+i+'" '+(String(r.id)===key?'selected':'')+'>'+name(r)+'</option>').join('')}</select>
    <p>Количество <input name="qty" type="number" required min="${add?1:0.001}" step="${add?1:0.001}"></p>
    ${receipt||add?'<p>Цена за единицу, ₽ <input name="price" type="number" min="0" step="any" '+(add?'required':'placeholder="Текущая цена"')+'></p>':''}`}
    <p><input name="doc" placeholder="Номер документа" maxlength="100" ${add?'required':''}></p>
    <p><input name="note" placeholder="Основание операции" maxlength="500" required></p>
    <button class="action">Провести</button><p role="alert"></p></form>`;
  if(mode==='goods'){
    box.classList.add('goods-revision');
    const form=find('form'), inputs=[...form.querySelectorAll('[data-i]')];
    find('p').innerHTML='<input type="search" aria-label="Поиск по ревизии" placeholder="Артикул, изделие или партия"><small>Введите факт по партиям. Пустые строки не меняют склад. Ноль спишет остаток партии.</small><strong role="status"></strong>';
    const search=find('[type=search]'), summary=find('[role=status]');
    const rows=inputs.map((input,i)=>{
      const r=list[i], label=input.parentElement;
      const article=(data.products||[]).find(p=>String(p.id)===String(r.productId))?.article||'';
      const name=[article,r.productName].filter(Boolean).join(' · ');
      label.removeAttribute('style');
      label.innerHTML='<span><b>'+esc(name)+'</b><small>Партия '+esc(String(r.batchId||r.id))+' · учёт '+esc(String(r.remaining))+' шт.</small></span><output></output>';
      input.setAttribute('aria-label','Факт · '+name+' · '+(r.batchId||r.id));
      input.inputMode='numeric';
      label.insertBefore(input,label.lastChild);
      return {label,input,r,out:label.lastChild};
    });
    function refresh(){
      let checked=0,plus=0,minus=0;
      const q=search.value.trim().toLowerCase();
      for(const {label,input,r,out} of rows){
        label.hidden=!label.firstChild.textContent.toLowerCase().includes(q);
        const line=input.value!==''&&A.countLine('stock',r,+input.value);
        out.textContent=input.validity.badInput?'Ошибка':!input.value?'—':!line?'Ошибка':line.diff===0?'Сходится':(line.diff>0?'+':'')+line.diff+' шт.';
        if(line){checked++;plus+=Math.max(0,line.diff);minus+=Math.max(0,-line.diff)}
      }
      summary.textContent='Всего проверено '+checked+' из '+rows.length+' · излишек +'+plus+' · недостача −'+minus+' шт.';
    }
    form.addEventListener('input',refresh);refresh();
    find('[name=note]').value='Ревизия готовых изделий';
    find('button').textContent='Проверить и провести';
  }
  if(draft&&key&&!count) {
    if(!list.some(row=>String(row.id)===key)) {body.textContent='Позиция больше недоступна.';return}
    find('[name=qty]').value=draft.qty;
    find('[name=note]').value=draft.note||'';
    find('[name=doc]').value=draft.doc||'';
    if(find('[name=price]')) find('[name=price]').value=draft.price??'';
  }
  find('form').onsubmit=async e=>{
    e.preventDefault();
    const f=new FormData(e.target),note=f.get('note').trim(),doc=f.get('doc').trim();
    const ref=doc||crypto.randomUUID(),actions=[],preview=[];
    const warn=s=>find('[role=alert]').textContent=s;
    if(!note||(add&&!doc)||(restricted&&!admin())) return warn('Проверьте основание, документ и права');
    for(const input of body.querySelectorAll(count?'[data-i]':'[name=qty]')){
      if(!input.value) continue;
      const orig=list[+(input.dataset.i??f.get('item'))],r=data[table].find(x=>x.id===orig.id);
      if(!r||!syncEqual(syncCopy(r),orig)) return warn('Остатки изменились. Откройте форму заново.');
      const q=+input.value,price=f.get('price')?+f.get('price'):+r.price;
      if(add){
        const value=A.materialCost(q,price);
        if(value===null||!Number.isSafeInteger(q)||q<=0) return warn('Проверьте количество и цену');
        const id=crypto.randomUUID();
        const lot={id:'manual:'+id,batchId:'П-'+id,productName:r.name,productId:String(r.id),remaining:q,lastReceiptQty:q,remainingValue:value,costPerUnit:+(value/q).toFixed(6),receivedAt:new Date().toISOString()};
        actions.push(()=>{data.stock.push(lot);A.movement(data,'stock',lot,mode,q,value,ref,note)});
        preview.push(r.name+' +'+q+' · '+value+' ₽');continue;
      }
      const line=A.countLine(table,r,count?q:A.roundQuantity(+r.stock+(receipt?q:-q),3));
      if(!line) return warn('Недостаточный остаток или неверное количество для '+(r.name||r.productName));
      const {qty,diff,change,total}=line;
      const value=receipt?A.materialCost(q,price):change;
      if(value===null) return warn('Проверьте цену');
      preview.push((r.name||r.productName)+(mode==='goods'?' · партия '+(r.batchId||r.id)+' · '+line.old+' → '+qty+' шт.':'')+' '+(diff>0?'+':'')+diff+' · '+value+' ₽');
      actions.push(()=>{
        if(table==='stock'){
          r.remaining=qty;r.remainingValue=total;
          if(qty) r.costPerUnit=+(total/qty).toFixed(6);
          else markDeleted(data,table,r.id);
        }else{
          if(receipt){r.price=+((A.materialCost(r.stock,r.price)+value)/qty).toFixed(10);r.lastAddedQty=q}
          r.stock=qty;
        }
        A.movement(data,table,r,count?'count':mode,diff,value,ref,note);
      });
    }
    if(!actions.length) return warn('Введите количество');
    if(!confirm(titles[mode]+' · '+ref+'\n'+preview.join('\n'))) return;
    actions.forEach(run=>run());box.close();
    try{
      await saveData(data);renderAll();
      const result=await queueSync(data);
      showToast(result.ok?'Документ проведён':'Сохранено локально. Проверьте синхронизацию: '+result.error,result.ok?'success':'warn');
    }catch{showToast('Не удалось подтвердить сохранение. Не повторяйте операцию до сверки.','warn')}
  };
}
