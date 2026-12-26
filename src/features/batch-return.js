// The server calculates the return twice. The browser never supplies quantities.
async function openBatchReturn(id) {
  const owner=getCurrentUser();
  if(owner?.role!=='admin'||document.getElementById('batch_return')) return;
  const stages = data.batches.find(row => String(row.id) === String(id))?.stages;
  if (stages?.[2]?.shared || stages?.production?.pending || stages?.production?.runs.length) {
    showToast('Партия с переделкой требует отдельной сверки журнала материалов.', 'warn');
    return;
  }
  const state=data;
  const dialog=document.createElement('dialog');
  dialog.className='chat-workspace-dialog';
  dialog.id='batch_return';
  dialog.setAttribute('aria-labelledby','batch_return_title');
  dialog.innerHTML='<h3 id="batch_return_title">Отмена партии</h3><section></section>'+
    '<p role="status">Сверяем партию с журналом…</p><footer>'+
    '<button type="button" autofocus>Закрыть</button>'+
    '<button type="button" class="action danger" hidden>Подтвердить отмену и возврат</button></footer>';
  const content=dialog.querySelector('section'),status=dialog.querySelector('[role=status]');
  const [back,apply]=dialog.querySelectorAll('button');
  let busy=false;
  back.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  const current=()=>dialog.open && state===data && getCurrentUser()?.id===owner.id && getCurrentUser()?.role==='admin';
  const qty=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:3});
  const money=n=>Number(n).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
  async function request(token) {
    const client=await initCloud();
    if(!current()||!client) throw Error();
    const {data:result,error}=await client.rpc('rusich_cancel_batch',{p_id:String(id),p_confirmation:token});
    if(error || !result || result.id!==String(id)) throw error||Error();
    return result;
  }
  function message(e,fallback) {
    return e?.code==='P0001' && /[А-Яа-я]/.test(e.message)?e.message:fallback;
  }
  try {
    if(typeof syncTail!=='undefined') await syncTail;
    if(!current()) return;
    if(state._syncOutbox?.length || state._syncMoves?.some(m=>String(m.ref)===String(id))) {
      status.textContent='Дождитесь синхронизации партии и откройте возврат заново.';
      return;
    }
    const plan=await request(null);
    if(!current()||!plan.confirmation||!plan.lines?.length) throw Error();
    const local=state.batches.find(b=>String(b.id)===String(id));
    if(!local||+local.stage!==+plan.stage||+local.qty!==+plan.qty||+local.totalCost!==+plan.amount) {
      status.textContent='Данные на устройстве отличаются от сервера. Выполните синхронизацию.';
      return;
    }
    const lines=unlimited=>plan.lines.filter(x=>x.unlimited===unlimited).map(x=>
      '<div class="return-line"><span>'+escapeHtml(x.name)+'<small>'+
      (unlimited?'Без изменения остатка':qty(x.before)+' → '+qty(x.after)+' '+escapeHtml(x.unit))+
      '</small></span><b>'+(unlimited?'':'+')+qty(x.qty)+' '+escapeHtml(x.unit)+'<small>'+money(x.cost)+'</small></b></div>').join('');
    const physical=lines(false),services=lines(true);
    content.innerHTML='<strong>№'+escapeHtml(plan.id)+' · '+escapeHtml(plan.product)+' × '+qty(plan.qty)+' шт.</strong>'+
      (physical?'<h4>Вернётся на склад</h4>'+physical:'')+
      (services?'<h4>Отмена безлимитных расходов</h4>'+services:'')+
      '<div class="return-line"><strong>Всего по партии</strong><b>'+money(plan.amount)+'</b></div>'+
      (plan.groupTitle?'<p>Удалится пустое задание «'+escapeHtml(plan.groupTitle)+'».</p>':'')+
      (plan.calendarTitle?'<p>Удалится запись календаря «'+escapeHtml(plan.calendarTitle)+'».</p>':'');
    status.textContent='Партия исчезнет из производства. История списаний и возврата сохранится. Отменить это действие нельзя.';
    apply.hidden=false;
    apply.onclick=async()=>{
      if(busy||!current()) return;
      busy=true;
      back.disabled=apply.disabled=true;
      status.textContent='Оформляем возврат…';
      let confirmed=false,problem;
      try {
        const result=await request(plan.confirmation);
        confirmed=result.cancelled===true;
      } catch(e) {problem=e}
      apply.hidden=true;
      try {
        if(!current()) return;
        const refreshed=await queueSync(state,true);
        if(!current()) return;
        if(!refreshed.ok) throw Error();
        renderBatches();renderMaterials();renderCalendar();
        if(typeof _calSelectedDay!=='undefined'&&_calSelectedDay) renderDayTasks(_calSelectedDay);
        if(confirmed && !state.batches.some(b=>String(b.id)===String(id))) {
          dialog.close();
          showToast('Партия отменена. Возврат записан в журнал.','success');
        } else {
          status.textContent=message(problem,'Нет подтверждения возврата. Проверьте журнал и состояние партии.');
        }
      } catch {
        status.textContent=confirmed?'Сервер подтвердил возврат. Обновите данные устройства.':'Не удалось проверить результат. Синхронизируйте данные и проверьте журнал.';
      } finally {
        busy=false;back.disabled=false;
      }
    };
  } catch(e) {
    status.textContent=message(e,'Не удалось сверить списания. Проверьте подключение и повторите.');
  }
}
