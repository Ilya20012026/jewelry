// Run with Playwright, Microsoft Edge and PGlite. Never contacts production.
const {chromium}=require('playwright');
const {PGlite}=require(process.env.PGLITE_PATH || '@electric-sql/pglite');
const fs=require('node:fs'), assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite();
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
 await db.exec(fs.readFileSync('tests/fixtures/sync-layout.sql','utf8'));
 const sql=fs.readFileSync('supabase/migrations/20261219092158_rusich_module_sync.sql','utf8');
 await db.exec(sql.slice(0,sql.indexOf('revoke all')));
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
  for (const path of ['db.js','cloud.js','autosync.js']) await p.addScriptTag({path});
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
    live.notifications=[{id:'1',is_read:false}];
    live.chat_reads=[{id:'1',read_at:'2026-01-01T10:00:00Z'}];
    live.individual_orders=[{id:2,status:'new',customer:'LOCAL',phone:'123',updatedAt:'2026-01-01T10:00:00Z'}];
    await sync();
 });
 await b.evaluate(async()=>{
    await sync();
    for(const t of ATOMIC_TABLES) if(!ORDER_LISTS[t] && live[t].length!==1)throw Error('missing '+t);
    if(live.individual_orders[0].customer || live.individual_orders[0].phone)throw Error('contacts sent');
    live.individual_orders[0].status='done';
    live.individual_order_archive=[{id:2,orderId:2,totalCost:9}];
    live.materials[0].stock=7;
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
    if(!d.notifications[0].is_read || Date.parse(d.chat_reads[0].read_at)!==Date.parse('2026-01-01T11:00:00Z'))throw Error('read');
    markDeleted(live,'stock','1');
    await sync();
 });
 await b.evaluate(async()=>{ await sync(); if(live.stock.length)throw Error('resurrection'); });
 assert.equal((await db.query('select count(*) n from individual_order_writeoffs')).rows[0].n,1);
 console.log('PASS: independent mobile/desktop IndexedDB, real SQL, orders, stock, read state, conflicts, deletion');
 }finally{await browser.close();await db.close()}
})().catch(err=>{console.error(err.message.slice(0,500));process.exitCode=1});
