// No private content in the shared data object, IndexedDB snapshots or outbox.
const personalCalendar = (() => {
  const table='personal_calendar_tasks';
  const el=id=>document.getElementById(id);
  let owner=null, tasks=[], epoch=0, request=0, timer, subscription, busy=false, retry=null;
  const current=()=>owner && getCurrentUser()?.authUserId===owner.authUserId &&
    String(getCurrentUser()?.id)===owner.id && tabAllowed('calendar');
  const rows=()=>current()?tasks:[];
  const display=row=>({...row,type:'personal',id:'private:'+row.id});
  function notice(text=''){
    const node=el('personal_status');
    if(node){node.textContent=text;node.hidden=!text}
  }
  function render(){
    renderCalendar();
    if (_calSelectedDay) renderDayTasks(_calSelectedDay);
  }
  function clearForm(){
    for(const id of ['task_title','task_note','task_date_start','task_date_end']) el(id).value='';
    el('task_repeat').value='none';
  }
  function lock(value){
    busy=value;
    for(const id of ['calendar_add','task_type','task_title','task_note','task_date_start','task_date_end','task_repeat']){
      const field=el(id);
      if(field)field.disabled=value;
    }
  }
  function clear(){
    epoch++; request++;
    clearInterval(timer);
    subscription?.unsubscribe();
    subscription=null;owner=null;tasks=[];retry=null;
    notice();
    if(el('task_type')?.value==='personal'){
      clearForm();lock(false);el('task_type').value='task';onTaskTypeChange();
    }
    busy=false;
    el('calendar_grid')?.closePreview?.();
    for(const id of ['calendar_grid','day_tasks_list','day_tasks_title'])el(id)?.replaceChildren();
    if(el('day_tasks_card'))el('day_tasks_card').style.display='none';
  }
  async function load(){
    if(owner && !current()){clear();return}
    if(!owner || busy || document.hidden)return;
    if(!navigator.onLine)return notice('Нет связи. Личные задачи могут быть неактуальны.');
    const seq=++request;
    try{
      const sb=await initCloud();
      if(!current() || seq!==request)return;
      const result=await selectAllRows(sb.from(table).select('*').eq('author',owner.authUserId)
        .eq('employee_id',owner.id).order('id',{ascending:true}),500);
      if(!current() || seq!==request)return;
      const next=result.map(display);
      notice();
      if(JSON.stringify(tasks)!==JSON.stringify(next)){tasks=next;render()}
    }catch{
      if(current() && seq===request)notice('Не удалось обновить личные задачи. Повторим при подключении.');
    }
  }
  async function start(){
    if(owner)clear();
    const user=getCurrentUser();
    if(!user?.authUserId || !tabAllowed('calendar'))return;
    owner={id:String(user.id),authUserId:user.authUserId};
    const ticket=++epoch;
    const sb=await initCloud();
    if(ticket!==epoch || !current())return;
    subscription=sb?.auth?.onAuthStateChange?.((event,session)=>{
      if(ticket===epoch && (event==='SIGNED_OUT' || (session && session.user.id!==user.authUserId)))clear();
    })?.data?.subscription;
    timer=setInterval(load,60000);
    await load();
  }
  async function write(operation,success){
    if(busy)return;
    if(!current() || !navigator.onLine)return alert('Для изменения личной задачи войдите в приложение и подключитесь к интернету.');
    const ticket=epoch;
    request++;lock(true);
    try{
      const sb=await initCloud();
      if(ticket!==epoch || !current())return;
      const {data:row,error}=await operation(sb.from(table)).select('*').maybeSingle();
      if(ticket!==epoch || !current())return;
      if(error || !row){
        if(!error || error.code==='23505'){
          showToast('Задача уже изменилась. Обновляем календарь.','info');
          if(error?.code==='23505')retry=null;
          setTimeout(load,0);
          return;
        }
        throw error;
      }
      notice();
      success(display(row));
    }catch{
      if(current() && ticket===epoch)showToast('Не удалось подтвердить сохранение. Проверьте соединение и календарь.','error');
    }finally{
      if(ticket===epoch){lock(false);onTaskTypeChange()}
    }
  }
  function add(fields){
    const key=JSON.stringify(fields);
    if(busy)return;
    if(retry?.key!==key)retry={key,id:crypto.randomUUID()};
    return write(q=>q.insert({...fields,id:retry.id,author:owner.authUserId,employee_id:owner.id}),row=>{
      retry=null;
      tasks=tasks.filter(t=>t.id!==row.id).concat(row);
      clearForm();selectDay(row.date_start);
      showToast('Личная задача добавлена. Её видите только вы.','success');
    });
  }
  function change(id,date,remove){
    const task=rows().find(t=>t.id===id);
    if(!task || busy)return;
    const repeats=task.repeat!=='none';
    if(remove && !confirm(repeats?'Удалить личную задачу со всеми повторами?':'Удалить личную задачу?'))return;
    const patch={revision:task.revision+1};
    if(repeats && !remove){
      if(!date)return;
      const dates=new Set(task.completed_dates);
      if(!dates.delete(date))dates.add(date);
      patch.completed_dates=[...dates];
    }else patch.done=!task.done;
    return write(q=>(remove?q.delete():q.update(patch)).eq('id',id.slice(8))
      .eq('author',owner.authUserId).eq('employee_id',owner.id).eq('revision',task.revision),row=>{
      tasks=remove?tasks.filter(t=>t.id!==id):tasks.map(t=>t.id===id?row:t);
      render();
    });
  }
  document.addEventListener('visibilitychange',load);
  window.addEventListener('online',load);
  window.addEventListener('pageshow',e=>{if(e.persisted)load()});
  return {rows,start,clear,add,change};
})();
