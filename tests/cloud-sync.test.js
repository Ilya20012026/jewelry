const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function makeContext() {
  const context = {
    console,
    Date,
    JSON,
    Map,
    Set,
    String,
    window: { addEventListener() {} },
    setTimeout,
    clearTimeout,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'cloud.js'), 'utf8'), context, { filename: 'cloud.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'autosync.js'), 'utf8'), context, { filename: 'autosync.js' });
  return context;
}

test('chat participants upsert uses the composite database key', async () => {
  const context = makeContext();
  let options;
  let uploadedRows;
  const result = await context.safeUpsert({
    from(table) {
      assert.equal(table, 'chat_participants');
      return { async upsert(rows, receivedOptions) { uploadedRows = rows; options = receivedOptions; return { error: null }; } };
    },
  }, 'chat_participants', [{ id: 'legacy-id', chat_id: 'chat-1', employee_id: 'emp-1' }]);

  assert.equal(result.ok, true);
  assert.equal(options.onConflict, 'chat_id,employee_id');
  assert.equal(JSON.stringify(uploadedRows), JSON.stringify([{ chat_id: 'chat-1', employee_id: 'emp-1' }]));
});

test('chat participants pull orders by both columns in their composite key', async () => {
  const context = makeContext();
  const queries = [];
  context.initCloud = async () => ({
    from(table) {
      const orders = [];
      const query = {
        select() { return this; },
        order(column) { orders.push(column); return this; },
        async range() { queries.push({ table, orders: [...orders] }); return { data: [], error: null }; },
      };
      return query;
    },
  });

  const result = await context.pullAll();
  assert.equal(result.ok, true);
  assert.deepEqual(queries.find(query => query.table === 'chat_participants').orders, ['chat_id', 'employee_id']);
  assert.deepEqual(queries.find(query => query.table === 'employees_app').orders, ['employee->>id']);
});

test('chat participant merging preserves distinct composite-key rows', () => {
  const context = makeContext();
  const merged = context.mergeData(
    { chat_participants: [{ chat_id: 'chat-1', employee_id: 'emp-1' }] },
    { chat_participants: [
      { chat_id: 'chat-1', employee_id: 'emp-1' },
      { chat_id: 'chat-1', employee_id: 'emp-2' },
    ] },
  );

  assert.deepEqual(Array.from(merged.chat_participants, row => row.employee_id), ['emp-1', 'emp-2']);
});

test('participant tombstones remove the correct composite-key row', () => {
  const context = makeContext();
  const removedKey = context.chatParticipantKey('chat-1', 'emp-1');
  const data = {
    chat_participants: [
      { chat_id: 'chat-1', employee_id: 'emp-1' },
      { chat_id: 'chat-1', employee_id: 'emp-2' },
    ],
    deleted: { chat_participants: [] },
  };

  context.markDeleted(data, 'chat_participants', removedKey);
  assert.deepEqual(Array.from(data.chat_participants, row => row.employee_id), ['emp-2']);
  assert.deepEqual(Array.from(data.deleted.chat_participants), [removedKey]);

  const remote = { chat_participants: [{ chat_id: 'chat-1', employee_id: 'emp-1' }] };
  const filtered = context.applyTombstones(remote, { chat_participants: [removedKey] });
  assert.deepEqual(Array.from(filtered.chat_participants), []);
});

test('server version replaces unchanged 10 with 7; manual merge honours deleted rows',()=>{
  const c=makeContext();
  const old={id:'a',stock:10,updatedAt:'2026-01-01'};
  const remote={id:'a',stock:7,updatedAt:'2026-01-02'};
  const m=c.mergeData({materials:[old],_syncBase:{materials:[old]},deleted:{stock:['s']},individual_orders:[1]},
    {materials:[remote],stock:[{id:'s'}]});
  assert.equal(m.materials[0].stock,7);
  assert.equal(m.materials[0].updatedAt,remote.updatedAt);
  assert.equal(m.stock.length,0);
  assert.equal(m.individual_orders.length,1);
});
test('parallel edits and delete-vs-edit conflict before any upload',()=>{
  const c=makeContext();
  const base={materials:[{id:'m',stock:10}]};
  const local={_syncBase:base,materials:[{id:'m',stock:8}]};
  assert.throws(()=>c.planSync(local,{materials:[{id:'m',stock:7}]},{},false),/Конфликт/);
  assert.throws(()=>c.planSync(local,base,{materials:['m']},false),/удалено/);
  const p=c.planSync(local,base,{},false);
  assert.equal(p.atomic.length,1);
  assert.equal(p.atomic[0].before.stock,10);
  assert.equal(p.atomic[0].after.stock,8);
  assert.equal(c.planSync(local,base,{},true).atomic.length,0);
});
test('missing fields cannot silently disappear from upsert',async()=>{
  let tries=0;
  const c=makeContext();
  const r=await c.safeUpsert({from:()=>({upsert:async()=>{tries++;return {error:{message:"Could not find the 'remainingValue' column"}};}})},'messages',[{remainingValue:9}]);
  assert.equal(tries,1);
  assert.equal(r.ok,false);
});
test('outbox survives network failure and preserves edits during retry',async()=>{
  const c=makeContext(), actor={id:5,role:'admin'};
  const live={materials:[{id:'a',stock:8}],_syncBase:{materials:[{id:'a',stock:10}]}};
  c.getCurrentUser=()=>actor;
  let stored, attempts=0;
  c.saveData=async d=>{stored=c.syncCopy(d);};
  c.pullAll=async()=>({ok:true,data:{materials:live._syncBase.materials}});
  c.pullDeleted=async()=>({ok:true,data:{}});
  c.pushDeleted=async()=>({ok:true});
  c.uploadChanges=async()=>({ok:true,summary:{}});
  c.initCloud=async()=>({rpc:async(name,{changes})=>{
    assert.equal(name,'rusich_commit_changes');
    assert.equal(stored._syncOutbox[0].after.stock,8);
    if (++attempts===1) throw Error('network');
    live.materials[0].stock=6;
    return {data:[{table:'materials',id:'a',row:changes[0].after}]};
  }});
  assert.equal((await c.queueSync(live)).ok,false);
  assert.equal(stored._syncOutbox[0].after.stock,8);
  await c.flushOutbox(live,await c.initCloud(),actor);
  assert.equal(live.materials[0].stock,6);
  assert.equal(live._syncBase.materials[0].stock,8);
  assert.equal(stored._syncOutbox,undefined);
});
test('transaction abort after successful IndexedDB request still rejects',async()=>{
  const c=makeContext();
  vm.runInContext(fs.readFileSync(path.join(root,'db.js'),'utf8'),c);
  const tx={objectStore:()=>({put:()=>({})}),error:Error('abort')};
  c.openDB=async()=>({transaction:()=>tx});
  const p=c.dbSet('test',{});
  await new Promise(resolve=>setImmediate(resolve));
  tx.onabort();
  await assert.rejects(p,/abort/);
});
test('read all deletion pages',async()=>{
  const c=makeContext();
  c.initCloud=async()=>({from:()=>({select(){return this},order(){return this},range:async n=>({
    data:Array.from({length:n?1:500},(_,i)=>({table_name:'stock',id:n+i}))})})});
  assert.equal((await c.pullDeleted()).data.stock.length,501);
});

test('two browser tabs cannot silently replace the same local revision',async()=>{
  let stored;
  function tab(){
    const c=makeContext();
    vm.runInContext(fs.readFileSync(path.join(root,'db.js'),'utf8'),c);
    c.openDB=async()=>({transaction(){
      const tx={abort(){tx.onabort()},objectStore:()=>({
        get(){const req={result:stored};setImmediate(()=>req.onsuccess());return req;},
        put(value){stored=value;setImmediate(()=>tx.oncomplete());}
      })};
      return tx;
    }});
    return c;
  }
  const first=tab(), second=tab();
  await first.dbSet('appdata',{name:'first'});
  await assert.rejects(second.dbSet('appdata',{name:'stale'}),/другой вкладке/);
  assert.equal(stored.name,'first');
});
test('successful upload does not repeat unchanged production writes',async()=>{
  const c=makeContext();
  const live={materials:[{id:'m',stock:8}],_syncBase:{materials:[{id:'m',stock:10}]}};
  let server={id:'m',stock:10},calls=0;
  c.getCurrentUser=()=>({id:'owner',role:'admin'});
  c.saveData=async()=>{};
  c.initCloud=async()=>({rpc:async(name,args)=>{
    calls++;
    server=c.syncCopy(args.changes[0].after);
    return {data:[{table:'materials',id:'m',row:server}]};
  }});
  c.pullAll=async()=>({ok:true,data:{materials:[server]}});
  c.pullDeleted=async()=>({ok:true,data:{}});
  c.pushDeleted=async()=>({ok:true});
  c.uploadChanges=async()=>({ok:true,summary:{}});
  for(let i=0;i<2;i++){
    const r=await c.queueSync(live);
    assert.ok(r.ok,r.error);
  }
  assert.equal(calls,1);
  assert.equal(server.stock,8);
});

test('missing cloud data without deletion markers never clears a known table',async()=>{
  const c=makeContext();
  c.getCurrentUser=()=>({id:'owner',role:'admin'});
  c.saveData=async()=>{};
  c.initCloud=async()=>({});
  c.pullAll=async()=>({ok:true,data:{materials:[]}});
  c.pullDeleted=async()=>({ok:true,data:{}});
  const m={id:'a',stock:7},live={materials:[m],_syncBase:{materials:[m]}};
  const r=await c.queueSync(live,true);
  assert.equal(r.ok,false);
  assert.match(r.error,/Неполный/);
  assert.equal(live.materials[0].stock,7);
});

test('re-invitations supersede acknowledged membership removals, not pending removals',()=>{
  const c=makeContext(), p={chat_id:'c',employee_id:'e'}, k=c.chatParticipantKey('c','e');
  const local={deleted:{chat_participants:[k]}},cloud={chat_participants:[p]};
  assert.equal(c.planSync(local,cloud,{},false).next.chat_participants.length,0);
  local._syncRemovedMembers=[k];
  const result=c.planSync(local,cloud,{},false);
  assert.equal(result.next.chat_participants.length,1);
  assert.equal(result.next.deleted.chat_participants.length,0);
});
test('directory deleted remotely cannot be recreated from stale device',()=>{
  const c=makeContext();
  const local={contractors:[{id:'a'}],contractor_categories:[{id:'c'}]};
  const plan=c.planSync(local,{contractors:[{id:'b'}]}, {},false);
  assert.equal(plan.writes.contractors.length,0);
  assert.equal(plan.next.contractors[0].id,'b');
  assert.equal(plan.next.contractor_categories.length,0);
});
test('orders and writeoffs share atomic request without customer contact fields',()=>{
  const c=makeContext(), source={id:71,customer:'local',phone:'only'};
  const local=c.syncSnapshot({materials:[{id:'m',stock:7}],individual_orders:[{...source,status:'done'}],individual_order_archive:[source]});
  const p=c.planSync(local,{}, {},false);
  assert.equal(p.atomic.length,3);
  assert.doesNotMatch(JSON.stringify(p.atomic),/customer|phone/);
  assert.equal(p.atomic.filter(x=>x.table.startsWith('individual_')).length,2);
});
test('chat cursor only advances and read notifications stay read',()=>{
  const c=makeContext(), row={id:'a',read_at:'2026-01-02T00:00:00Z'};
  const p=c.planSync({chat_reads:[{...row,read_at:'2026-01-01T00:00:00Z'}],notifications:[{id:'b',is_read:false}]},
    {chat_reads:[row],notifications:[{id:'b',is_read:true}]},{},false);
  assert.equal(p.next.notifications[0].is_read,true);
  assert.equal(p.next.chat_reads[0].read_at,row.read_at);
  assert.equal(p.atomic.length,0);
});
test('employee sync excludes manager settings edits and private card cache',()=>{
  const c=makeContext();
  c.getCurrentUser=()=>({role:'master',id:'s'});
  const p=c.planSync({settings:[{id:'main',work_start:'10:00'}],employees:[{id:'admin'},{id:'s'}]},
    {settings:[{id:'main',work_start:'09:00'}],employees:[{id:'s'}]},{},false);
  assert.equal(p.next.employees.length,1);
  assert.equal(p.next.settings[0].work_start,'09:00');
  assert.equal(p.writes.employees.length,0);
  assert.equal(p.atomic.length,0);
});
test('WB collector and canonical archive rows are never uploaded by app sync',()=>{
  const c=makeContext();
  const wb={id:'a',channel:'Поставщик WB',wbOrderKey:'k',sum:25};
  const p=c.planSync({archive:[{...wb,sum:15}],wb_stocks:[{id:1}],deleted:{archive:['a']}},{archive:[wb]},{},false);
  assert.equal(p.next.archive[0].sum,25);
  assert.equal(p.atomic.length,0);
  assert.equal(p.writes.wb_stocks,undefined);
});
test('independent chats and messages survive a remote refresh',()=>{
  const c=makeContext();
  const p=c.planSync({messages:[{id:'local'}],chats:[{id:'a'}]},{messages:[{id:'remote'}],chats:[{id:'b'}]},{},false);
  assert.equal(p.next.messages.length,2);
  assert.equal(p.next.chats.length,2);
  assert.equal(p.writes.messages.length,1);
});

test('WB job monitor distinguishes a stalled schedule from a recent success',()=>{
  const c=makeContext();
  vm.runInContext(fs.readFileSync(path.join(root,'src/features/inventory.js'),'utf8'),c);
  const runs=[{status:'completed',conclusion:'success',updated_at:'2026-01-01T10:00:00Z'}];
  assert.match(c.rusichJobStatus(runs,15,Date.parse('2026-01-01T11:00:00Z')),/Задержка/);
  assert.match(c.rusichJobStatus(runs,60,Date.parse('2026-01-01T11:00:00Z')),/Недавний/);
  assert.match(c.rusichJobStatus([],15),/Нет успешных/);
});

test('second device accepts chat edits and never uploads stale bodies or resurrects deleted messages',()=>{
  const c=makeContext();
  const old={id:'m1',text:'old'}, changed={...old,text:'new',edit_version:1};
  const device={messages:[old],_syncBase:{messages:[old]}};
  const edit=c.planSync(device,{messages:[changed]}, {},false);
  assert.equal(edit.next.messages[0].text,'new');
  assert.equal(edit.writes.messages.length,0);
  const stale=c.planSync(edit.next,{messages:[old]}, {},false);
  assert.equal(stale.next.messages[0].text,'new');
  const removed=c.planSync(device,{messages:[changed]}, {messages:['m1']},false);
  assert.equal(removed.next.messages.length,0);
  assert.equal(removed.writes.messages.length,0);
});
