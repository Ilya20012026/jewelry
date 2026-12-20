// Run with Playwright, Microsoft Edge and PGlite. Never contacts production.
const {chromium}=require('playwright');
const {PGlite}=require(process.env.PGLITE_PATH || '@electric-sql/pglite');
const fs=require('node:fs'), assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite();
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
 await db.exec(fs.readFileSync('tests/fixtures/sync-layout.sql','utf8'));
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as 'select null::uuid';
 create function public.rusich_app_has_access() returns boolean language sql as 'select true';
 create table employees(id text,name text);
 create table rusich_app_access(user_id uuid,employee_id text,active boolean,access_role text);`);
 await db.exec(fs.readFileSync('supabase/migrations/20261219141625_production_inventory.sql','utf8'));
 const session=async mobile=>{
  const ctx=await browser.newContext({isMobile:mobile,viewport:mobile?{width:390,height:844}:{width:1440,height:900},serviceWorkers:'block'});
  await ctx.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<body><button id="review_changes" hidden></button></body>'}));
  const p=await ctx.newPage();
  await p.exposeFunction('pull',async()=> {
    const {rows}=await db.query("select tablename from pg_tables where schemaname='public'");
    const data={};
    for (const {tablename:t} of rows) data[t]=(await db.query('select to_jsonb(x) v from "' + t + '" x')).rows.map(x=>x.v);
    return data;
  });
  await p.exposeFunction('commit',async changes=>(await db.query("select public.rusich_commit_changes($1::jsonb) v",[JSON.stringify(changes)])).rows[0].v);
  await p.goto('https://rusich.test/');
  for (const path of ['db.js','cloud.js','autosync.js','src/domain/accounting.js','src/features/catalog.js','src/features/ledger.js']) await p.addScriptTag({path});
  await p.evaluate(async()=>{
    window.getCurrentUser=()=>({id:'s',role:'admin'});
    window.initCloud=async()=>({rpc:async(name,{changes})=>({data:await commit(changes)})});
    window.pullAll=async()=>({ok:true,data:await pull()});
    window.pullDeleted=async()=>{
      const data={};
      for(const row of (await pull()).deleted) (data[row.table_name] ||= []).push(row.id);
      return {ok:true,data};
    };
    window.pushDeleted=async()=>({ok:true});
    window.uploadChanges=async()=>({ok:true,summary:{}});
    window.showToast=()=>{};
    window.live={};
    window.sync=async()=>{
      const result=await queueSync(live);
      if(!result.ok)throw Error(result.error);
    };
    await sync();
  });
  return p;
 };
 const a=await session(false), b=await session(true);
 await a.evaluate(async()=>{
    for (const t of ATOMIC_TABLES) {
      if(ORDER_LISTS[t])continue;
      live[t]=[{id:['boards','board_tasks','supplies','columns'].includes(t)?1:'1'}];
    }
    live.materials=[{id:'m',stock:10,price:3,name:'silver'}];
    live.tasks=[{id:'1',type:'task',repeat:'weekly',date_start:'2026-12-01'}];
    live.notifications=[{id:'1',is_read:false}];
    live.chat_reads=[{id:'1',read_at:'2026-01-01T10:00:00Z'}];
    live.individual_orders=[{id:2,status:'new',customer:'LOCAL',phone:'123',updatedAt:'2026-01-01T10:00:00Z'}];
    await sync();
 });
 await db.exec(fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_rusich_recurring_tasks.sql')),'utf8'));
 await a.evaluate(async()=>{
    live.tasks[0].completed_dates=['2026-12-01'];
    await sync();
 });
 await b.evaluate(async()=>{
    await sync();
    for(const t of ATOMIC_TABLES) if(!ORDER_LISTS[t] && live[t].length!==1)throw Error('missing '+t);
    if(live.individual_orders[0].customer || live.individual_orders[0].phone)throw Error('contacts sent');
    if (live.tasks[0].completed_dates?.[0] !== '2026-12-01') throw Error('missing recurring task completion');
    live.tasks[0].completed_dates=[];
    await sync();
    live.individual_orders[0].status='done';
    live.individual_order_archive=[{id:2,orderId:2,totalCost:9}];
    live.materials[0].stock=7;
    RusichAccounting.movement(live,'materials',live.materials[0],'order',-3,-9,'test');
    live.notifications[0].is_read=true;
    live.chat_reads[0].read_at='2026-01-01T11:00:00Z';
    await sync();await sync();
 });
 await a.evaluate(async()=>{
    live.materials[0].stock=8;
    const r=await queueSync(live);
    if(r.ok || !r.error.includes('Конфликт') || live.materials[0].stock!==8)throw Error('lost edit');
    const {draft}=conflictDraft(syncReview);
    if(draft.materials[0].stock!==7)throw Error('resolution');
    window.live=draft;
    await sync();
    const d=await loadData();
    if(d.individual_orders[0].customer!=='LOCAL'||d.individual_orders[0].status!=='done'||d.individual_order_archive.length!==1)throw Error('receipt');
    if(d.tasks[0].completed_dates?.length !== 0) throw Error('recurring task still completed');
    if(!d.notifications[0].is_read || Date.parse(d.chat_reads[0].read_at)!==Date.parse('2026-01-01T11:00:00Z'))throw Error('read');
    markDeleted(live,'stock','1');
    await sync();
 });
 await b.evaluate(async()=>{ await sync(); if(live.stock.length)throw Error('resurrection'); });
 b.on('dialog',d=>d.accept());
 await b.evaluate(async()=>{
   window.data=live;window.renderAll=()=>{};
   await openLedger('receipt','m');
 });
 await b.fill('[name=qty]','3');
 await b.fill('[name=price]','5');
 await b.fill('[name=note]','check');
 await b.click('form button');
 await b.waitForFunction(()=>live.materials[0].price===3.6 && !live._syncMoves.length,null,{timeout:3000});
 await b.evaluate(()=>openLedger('count'));
 await b.fill('[data-i="0"]','0');
 await b.fill('[name=note]','count');
 await b.click('form button');
 await b.waitForFunction(()=>live.materials[0].stock===0 && !live._syncMoves.length,null,{timeout:3000});
 assert.deepEqual((await db.query("select count(*) n,sum(delta) q,sum(value_change) v from inventory_movements where item_id='m'")).rows[0],{n:4,q:'0',v:'0.00'});
 await b.evaluate(()=>openLedger('opening_lot'));
 await b.fill('[name=qty]','3');
 await b.fill('[name=price]','5.55');
 await b.fill('[name=doc]','A-1');
 await b.fill('[name=note]','check');
 await b.click('form button');
 await b.waitForFunction(()=>live.stock.length && !live._syncMoves.length,null,{timeout:3000});
 await b.evaluate(()=>openLedger('goods'));
 await b.fill('[data-i="0"]','0');
 await b.fill('[name=note]','count');
 await b.click('form button');
 await b.waitForFunction(()=>!live.stock.length && !live._syncMoves.length,null,{timeout:3000});
 assert.equal((await db.query("select count(*) n from inventory_movements where source='stock' and delta<>0")).rows[0].n,2);
 assert.equal((await db.query('select count(*) n from individual_order_writeoffs')).rows[0].n,1);
 console.log('PASS: independent mobile/desktop IndexedDB, real SQL, orders, stock, read state, conflicts, deletion');
 }finally{await browser.close();await db.close()}
})().catch(err=>{console.error(err.message.slice(0,500));process.exitCode=1});
