const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('v.3 database constraints protect FBO, finance and concurrent office edits',
  { skip: !process.env.PGLITE_PATH }, async () => {
    const { PGlite } = require(process.env.PGLITE_PATH);
    const db = new PGlite();
    const owner = '00000000-0000-0000-0000-000000000001';
    const viewer = '00000000-0000-0000-0000-000000000002';
    const editor = '00000000-0000-0000-0000-000000000003';
    try {
      await db.exec(`
        create role anon; create role authenticated;
        create role service_role;
        create schema storage; create schema auth; create schema rusich_directory;
        grant usage on schema auth, rusich_directory to authenticated;
        create function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('app.user',true),'')::uuid
        $$;
        create function rusich_directory.permitted(text) returns boolean language sql stable as $$
          select auth.uid() is not null
        $$;
        create function public.rusich_app_has_access() returns boolean language sql stable as $$
          select auth.uid() is not null
        $$;
        create function public.rusich_app_is_manager() returns boolean language sql stable as $$
          select auth.uid()='${owner}'::uuid
        $$;
        create table storage.buckets(id text primary key,name text, public boolean,file_size_limit bigint,allowed_mime_types text[]);
        create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security;
        create table public.supplies(id bigint primary key,status text,items jsonb,goods_cost numeric,
          "photoBox" text,"photoSent" text,"shippedAt" text,"wbOrderId" text,"wbOrderKey" text);
        create table public.batches(id text primary key, stages jsonb);
        create table public.deleted(table_name text,id text);
        insert into public.supplies(id,status) values (1,'sent');
        create table public.products(id text primary key);
        create table public.settings(id text primary key);
        create table public.employees(id text primary key,name text);
        create table rusich_directory.docs(id uuid primary key,removed boolean default false,protected boolean default false,
          kind text default 'folder',parent uuid,object_key text,author uuid,created timestamptz default now());
        insert into rusich_directory.docs(id,protected) values ('00000000-0000-0000-0000-000000000010',true);
        create function rusich_directory.can_enter(folder_id uuid) returns boolean language sql stable as $$
          select folder_id is null or exists(select from rusich_directory.docs where id=folder_id and not removed
            and (not protected or auth.uid()='${owner}'))
        $$;
        create table public.rusich_app_access(user_id uuid,employee_id text,active boolean);
        insert into public.employees values ('owner','Руководитель'),('viewer','Оператор'),('editor','Мастер');
        insert into public.rusich_app_access values
          ('${owner}','owner',true),('${viewer}','viewer',true),('${editor}','editor',true);
      `);
      await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261204_add_private_wb_analytics.sql'),'utf8'));
      for (const migration of ['20261227015101_rusich_fbo_supply.sql','20261227015102_rusich_finance_periods.sql',
        '20261227015103_rusich_product_wb_link.sql','20261227015104_rusich_office_sheets.sql',
        '20261227015105_rusich_production_rate.sql','20261227015106_rusich_supply_finance.sql',
        '20261227015107_rusich_wb_supply_matching.sql'])
        await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',migration),'utf8'));

      await db.exec("insert into supplies (id,status,fulfillment) values(2,'new','fbo')");
      await assert.rejects(db.exec("update supplies set status='box' where id=2"), /supplies_fbo_state/);
      await db.exec(`update supplies set status='box',"photoBox"='2/box' where id=2;`);
      await assert.rejects(db.exec(`update supplies set status='done',"photoSent"='2/waybill',"shippedAt"='now',received_at=now(),goods_cost=300 where id=2`),/FBO_INVALID_TRANSITION/);
      await db.exec(`update supplies set status='transit',"photoSent"='2/waybill',"shippedAt"='now',goods_cost=300 where id=2;`);
      await assert.rejects(db.exec("delete from supplies where id=2"), /FBO_ALREADY_DISPATCHED/);
      await assert.rejects(db.exec("insert into deleted values('supplies','2')"), /FBO_ALREADY_DISPATCHED/);
      await db.exec(`insert into batches values ('a','{"2":{"shared":{"members":["a","b"]}}}')`);
      await assert.rejects(db.exec("insert into deleted values('batches','a')"), /PRODUCTION_REQUIRES_JOURNAL_REVIEW/);
      await assert.rejects(db.exec("update supplies set goods_cost=100 where id=2"), /FBO_DISPATCH_IMMUTABLE/);
      await db.exec("update supplies set status='done',received_at=now() where id=2");
      assert.deepEqual((await db.query('select status from supplies order by id')).rows,[{status:'sent'},{status:'done'}]);
      await db.exec("insert into products values ('a','123')");
      await assert.rejects(db.exec("insert into products values ('b','123')"), /duplicate key/);

      async function as(id) {
        await db.exec('set role authenticated');
        await db.query("select set_config('app.user',$1,false)", [id]);
      }
      const call = async (op,args = {}) => (await db.query('select public.rusich_sheet($1,$2) as result', [op,args])).rows[0].result;
      await as(owner);
      await db.exec('reset role');
      const fileId = '00000000-0000-0000-0000-000000000011';
      await db.query("insert into rusich_directory.docs(id,kind,object_key,author) values ($1,'file','original',$2)",[fileId,owner]);
      await as(owner);
      const versions = async (op,args) => (await db.query('select public.rusich_doc_versions($1,$2) as res',[op,{id:fileId,...args}])).rows[0].res;
      const first = await versions('prepare',{base:'original'});
      const competing = await versions('prepare',{base:'original'});
      await assert.rejects(versions('commit',first),/FILE_PENDING/);
      await db.exec('reset role');
      await db.query("insert into storage.objects(bucket_id,name) values ('rusich-docs',$1)",[first.key]);
      await as(owner);
      await versions('commit',first);
      await versions('commit',first);
      await assert.rejects(versions('commit',competing),/VERSION_CHANGED/);
      assert.deepEqual((await versions('list')).map(({key,current})=>({key,current})),[
        {key:first.key,current:true},{key:'original',current:false}
      ]);
      await db.exec('reset role');
      await db.exec(`insert into public.wb_finance_details
        (rrd_id,document_type,wb_operation,wb_currency,wb_report_type)
        values (9007199254740993,'Возврат','Возврат','RUB',1)`);
      await as(owner);
      await db.query("select public.rusich_wb_link_return($1,'2')",['9007199254740993']);
      await assert.rejects(db.query("select public.rusich_wb_link_return($1,'2')",['9007199254740993']),/duplicate key/);
      assert.equal((await db.query('select rrd_id::text from public.rusich_wb_return_links')).rows[0].rrd_id,'9007199254740993');
      await db.exec("insert into public.rusich_wb_fbo_links values ('2','501')");
      await assert.rejects(db.exec("insert into public.rusich_wb_fbo_links values ('3','501')"), /duplicate key/);
      await db.exec("insert into public.rusich_finance_periods values('2026-12-01',1000,200,100,100,0)");
      const settlement = "insert into public.rusich_supply_finance(supply_id,source,sold,returned,sales,refunds,commissions,services,restock_cost) values ('2','WB 101',5,1,500,100,40,20,0)";
      await db.exec(settlement);
      await assert.rejects(db.exec("update public.rusich_supply_finance set returned=6"), /check constraint/);
      const {id} = await call('create',{title:'Расходы'});
      const a = {id,row_no:1,column_no:1,value:'первый',revision:0};
      const b = {id,row_no:1,column_no:2,value:'второй',revision:0};
      await call('cell',a);
      await call('share',{id,employee_id:'viewer',permission:'read'});
      await call('share',{id,employee_id:'editor',permission:'edit'});
      await as(viewer);
      await assert.rejects(db.query("select public.rusich_wb_link_return($1,'2',true)",['9007199254740993']),/DENIED/);
      assert.deepEqual((await db.query('select * from public.rusich_wb_return_links')).rows,[]);
      assert.deepEqual((await db.query('select * from public.rusich_wb_fbo_links')).rows,[]);
      assert.deepEqual((await db.query('select month from public.rusich_finance_periods')).rows,[]);
      assert.deepEqual((await db.query('select source from public.rusich_supply_finance')).rows,[]);
      await assert.rejects(db.exec(settlement.replace("'2'", "'3'")), /row-level security/);
      assert.equal((await call('read',{id})).cells[0].value,'первый');
      await assert.rejects(call('cell',b),/DENIED/);
      await assert.rejects(call('share',{id,employee_id:'viewer',permission:'edit'}),/DENIED/);
      await as(editor);
      assert.equal((await call('cell',b)).revision,1);
      await assert.rejects(call('cell',a),/CELL_CHANGED/);
      await assert.rejects(call('cells',{id,cells:[{...b,column_no:3},a]}),/CELL_CHANGED/);
      assert.equal((await call('read',{id})).cells.length,2);
      assert.equal((await call('history',{id})).length,2);
      assert.equal((await call('cell',{...a,row_no:120,column_no:26})).revision,1);
      await assert.rejects(call('cell',{...a,row_no:121,column_no:26}),/INVALID_CELL/);
      const second = await call('add_tab',{id,title:'Февраль'});
      assert.deepEqual(second.tabs,['Лист 1','Февраль']);
      assert.equal((await call('cell',{...a,tab:second.tab,value:'=2+3'})).revision,1);
      assert.equal((await call('read',{id,tab:second.tab})).cells[0].value,'=2+3');
      assert.equal((await call('read',{id})).cells[0].value,'первый');
      await assert.rejects(call('add_tab',{id,title:'февраль'}),/INVALID_TAB/);
      await as(owner);
      await call('share',{id,employee_id:'editor',permission:'none'});
      const folder = '00000000-0000-0000-0000-000000000010';
      await call('move',{id,folder});
      assert.equal((await call('list',{folder}))[0].id,id);
      assert.equal((await call('rename',{id,title:'Расходы 2027'})).title,'Расходы 2027');
      assert.equal((await call('list',{folder}))[0].title,'Расходы 2027');
      assert.deepEqual(await call('list'),[]);
      await db.exec('reset role');
      await assert.rejects(db.query('update rusich_directory.docs set removed=true where id=$1',[folder]),/NOT_EMPTY/);
      await as(viewer);
      assert.deepEqual(await call('list',{folder}),[]);
      await assert.rejects(call('read',{id}),/DENIED/);
      await as(editor);
      assert.deepEqual(await call('list'),[]);
      await assert.rejects(call('read',{id}),/DENIED/);
    } finally { await db.close(); }
  });
