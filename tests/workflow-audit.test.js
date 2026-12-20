const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function app(...scripts) {
  const fields = {};
  const field = id => fields[id] ||= {value:'',style:{},hidden:true};
  const calls = [];
  const ctx = vm.createContext({
    field, calls, escapeHtml:String, document:{getElementById:field}, data:{}, Date, console:{error(){},warn(){}},
    setInterval(){}, setTimeout(){}, alert:msg=>calls.push(msg), confirm:()=>true,
    showToast:msg=>calls.push(msg), save:()=>calls.push('save'), saveData:async()=>{},
    pushAll:async()=>({ok:true}), localDateKey:()=> '2030-01-01', syncTail:Promise.resolve()
  });
  ctx.window=ctx;
  for (const script of scripts) vm.runInContext(fs.readFileSync(require.resolve('../src/features/'+script+'.js'),'utf8'),ctx);
  return ctx;
}

for (const [status,pattern] of [[401,/пароль неверны/],[429,/попыток/],[503,/подключение/],[undefined,/подключение/]]) {
  test('login distinguishes credentials, throttling and connectivity '+status,async()=>{
    const c=app('app-auth');
    c.initCloud=async()=>({functions:{invoke:async()=>({error:{context:{status},message:'private error'}})}});
    c.field('login_username').value='user';
    c.field('login_password').value='password';
    await c.requestRusichLogin();
    assert.match(c.field('login_error').textContent,pattern);
    assert.doesNotMatch(c.field('login_error').textContent,/private/);
    assert.equal(c.field('login_submit').disabled,false);
  });
}

test('invitation setup explains non-matching passwords before updating auth',async()=>{
  const c=app('app-auth');
  c.initCloud=async()=>({});
  c.field('login_setup').hidden=false;
  c.field('setup_username').value='user';
  c.field('setup_password').value='password-123';
  await c.requestRusichLogin();
  assert.match(c.field('login_error').textContent,/не совпадают/);
});

test('employee invitation stays linked to the newly created profile after sync reorders rows',async()=>{
  const c=app('employees');
  c.__rusichAppAuthReady=true;
  c.__rusichAppUser={id:'admin',role:'admin',accessRole:'owner'};
  c.tabAllowed=()=>true;
  c.selectedTabAccess=()=>['chat'];
  c.setupAccessEditor=()=>{};
  c.data.employees=[];
  c.field('emp_name').value='Иван';
  c.field('emp_email').value='new@example.test';
  c.uid=()=>12;
  c.renderEmployees=()=>{};
  c.pushAll=async()=>{c.data.employees.push({id:99});return {ok:true};};
  const invited=[];
  c.inviteRusichEmployee=async id=>invited.push(id);
  await c.addEmployee();
  assert.deepEqual(invited,[12]);
  c.field('emp_name').value='Иван';
  c.field('emp_email').value='NEW@example.test';
  await c.addEmployee();
  assert.equal(c.data.employees.length,2);
});

test('invalid re-invite does not overwrite the saved employee email',async()=>{
  const c=app('app-auth');
  c.data.employees=[{id:1,email:'saved@example.test'}];
  for(const email of ['broken','other@example.test']){
    c.field('edit_emp_email').value=email;
    await c.sendRusichEmployeeInvite(1);
    assert.equal(c.data.employees[0].email,'saved@example.test');
  }
});

test('production plans require a positive integer and explicit product',()=>{
  const c=app('calendar');
  c.data={products:[{id:42,name:'Крест'}],tasks:[]};
  c.field('task_type').value='restock';
  c.field('task_date_start').value='2030-01-01';
  c.onTaskTypeChange();
  assert.equal(c.field('task_repeat').disabled,true);
  c.addTask();
  assert.match(c.calls.pop(),/Выберите изделие/);
  c.field('task_product').value='42';
  for(const n of [0,-1,1.5,2147483648]){c.field('task_qty').value=n;c.addTask();}
  assert.equal(c.data.tasks.length,0);
});

test('scheduler skips closed, already linked and invalid plans and starts valid plan once',()=>{
  const c=app('calendar');
  c.uid=()=>55;
  c.renderBatches=()=>{};
  c.data={products:[{id:'p',name:'Крест'}],batches:[],
    tasks:[{done:true},{batch_id:'old'},{qty:2.2},{qty:'2'}].map((x,i)=>({id:i,type:'restock',product_id:'p',qty:1,date_start:'2029-01-01',...x}))};
  c.checkScheduledTasks();
  c.checkScheduledTasks();
  assert.deepEqual(c.data.batches.map(b=>b.fromTaskId),[3]);
  assert.equal(c.data.batches[0].qty,2);
});

test('linked supply status cannot be changed in calendar and deleting draft removes only its own plan',()=>{
  const c=app('calendar','supplies');
  c.data={tasks:[{id:1,type:'supply_task',supplyId:22,done:false},{id:2,type:'task'}],supplies:[{id:22,status:'new'}]};
  c.markDeleted=(data,key,id)=>data[key]=data[key].filter(row=>String(row.id)!==String(id));
  c.renderCalendar=c.renderSupplies=c.renderStock=()=>{};
  c.toggleTaskDone(1);
  c.delTask(1);
  assert.equal(c.data.tasks[0].done,false);
  c.deleteSupply('22');
  assert.deepEqual(c.data.tasks,[{id:2,type:'task'}]);
});

test('stale clicks and a delayed upload cannot reopen a finished supply',async()=>{
  const c=app('supplies');
  let picker;
  c.document.createElement=()=>picker={click(){}};
  const row={id:'a',status:'new'};
  c.data.supplies=[row];
  c.initCloud=async()=>({storage:{from:()=>({upload:async()=>({}),getPublicUrl:()=>({data:{publicUrl:'test'}})})}});
  await c.markSupplyBox('a');
  row.status='done';
  await picker.onchange({target:{files:[{name:'a.jpg'}]}});
  await c.markSupplySent('a');
  assert.equal(row.status,'done');
  assert.equal(row.photos,undefined);
});

test('a late PDF upload cannot replace the last chosen document',async()=>{
  const c=app('supplies');
  let done;
  const delayed=new Promise(resolve=>{done=resolve;});
  c.initCloud=async()=>({storage:{from:()=>({upload:async(_,f)=>f.name==='first.pdf'?delayed:{},getPublicUrl:()=>({data:{publicUrl:'test'}})})}});
  const old=c.uploadSupplyPDF({files:[{name:'first.pdf'}]});
  await c.addSupply();
  assert.match(c.calls[0],/Дождитесь/);
  await c.uploadSupplyPDF({files:[{name:'last.pdf'}]});
  done({});await old;
  assert.equal(vm.runInContext('_pendingSupplyPdf.name',c),'last.pdf');
});

test('shift inherits company hours, uses personal exceptions and rejects inverted lunch',async()=>{
  const c=app('shifts');
  c.data.settings=[{work_start:'08:00',lunch_start:'12:00',lunch_end:'12:30',work_end:'17:00'}];
  assert.equal(c.shiftSchedule({}).work_start,'08:00');
  assert.equal(c.shiftSchedule({shift_settings:{work_start:'10:00'}}).work_start,'10:00');
  for(const [k,v] of Object.entries(c.data.settings[0])) c.field('set_'+k).value=v;
  c.field('set_lunch_start').value='13:00';
  await c.saveShiftSettings();
  assert.equal(c.data.settings[0].lunch_start,'12:00');
  assert.ok(!c.calls.includes('save'));
});

test('import rejects sync queues, null rows and duplicate IDs before confirmation',async()=>{
  for(const payload of [{products:[],_syncOutbox:[]},{products:[null]},{products:[{id:1},{id:'1'}]}]){
    const c=app('inventory');
    c.EMPTY_DATA={products:[]};
    c.field('import_file').files=[{}];
    let confirmed=false;
    c.confirm=()=>{confirmed=true;return true;};
    c.FileReader=class{readAsText(){this.onload({target:{result:JSON.stringify(payload)}});}};
    c.importData();
    assert.equal(confirmed,false);
    assert.match(c.calls[0],/Ошибка чтения/);
  }
});

test('pending warehouse movement blocks local reset before signing out',async()=>{
  const c=app('inventory');
  c.data._syncMoves=[{id:3}];
  c.endRusichSession=async()=>c.calls.push('logout');
  await c.clearAll();
  assert.equal(c.calls.includes('logout'),false);
  assert.match(c.calls[0],/ожидающую отправку/);
});

test('reset ends local Supabase session first and never clears files if logout fails',async()=>{
  const c=app('inventory','employees');
  c.__rusichAppAuthReady=true;
  c.__rusichAppUser={id:'1'};
  c.EMPTY_DATA={};
  c.KEY='test';
  c.hideApp=()=>{};
  c.localStorage={removeItem(){}};
  c.clearData=async()=>c.calls.push('clear');
  let reject=true;
  c.initCloud=async()=>({auth:{signOut:async opts=>{c.calls.push(opts.scope);return {error:reject};}}});
  await c.clearAll();
  assert.equal(c.calls.includes('clear'),false);
  reject=false;
  await c.clearAll();
  assert.ok(c.calls.includes('local')&&c.calls.includes('clear'));
  assert.equal(c.getCurrentUser(),null);
});
