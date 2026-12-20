// Isolated PostgreSQL test. No production credentials or network.
const {PGlite}=require(process.env.PGLITE_PATH || '@electric-sql/pglite');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite(),read=f=>fs.readFileSync(f,'utf8');
 try{
 await db.exec(read('tests/fixtures/sync-layout.sql'));
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as 'select null::uuid';
 create function public.rusich_app_has_access() returns boolean language sql as 'select true';
 create function public.rusich_app_is_manager() returns boolean language sql as $$select current_setting('app.manager')='yes'$$;
 create table employees(id text,name text);
 create table rusich_app_access(user_id uuid,employee_id text,active boolean,access_role text);`);
 const dir='supabase/migrations/';
 await db.exec(read(dir+'20261219141625_production_inventory.sql'));
 await db.exec(read(dir+fs.readdirSync(dir).find(f=>f.endsWith('_rusich_cancel_batch.sql'))));
 await db.exec(`insert into materials(id,stock,price,name,unit,infinite) values
 ('wax',10,1,'Воск','г',false),('mix',100,2,'Смесь','г',false),('water',100,1,'Вода','г',false),
 ('power',999999,5,'Энергия','кВт·ч',true),('silver',100,10,'Металл','г',false);
 insert into groups(id,title) values('g','Задание');
 insert into tasks(id,title,note,done) values('t','План','Создано из раздела Партии',false);
 set app.manager='yes';`);
 const stages={},costs={};
 for(const [number,id,qty,price,returned=0] of [[1,'wax',1,1],[2,'mix',20,2],[2,'water',5,1],[3,'power',6,5],[4,'silver',12,10,3]]){
   const movement=crypto.randomUUID(),cost=(qty-returned)*price;
   const moves=[{id:movement,table:'materials',key:id,ref:'b',kind:'production',delta:-qty,value:-qty*price}];
   if(returned)moves.push({...moves[0],id:crypto.randomUUID(),kind:'return',delta:returned,value:returned*price});
   await db.transaction(async tx=>{
     await tx.query("select set_config('rusich.moves',$1,true)",[JSON.stringify(moves)]);
     await tx.query("update materials set stock=case when infinite then stock else stock-$1 end where id=$2",[qty-returned,id]);
   });
   (stages[number]??={done:true,consumption:[]}).consumption.push({id,qty:qty-returned,cost,movement});
   costs[number]=(costs[number]||0)+cost;
 }
 await db.query('insert into batches(id,qty,stage,stages,"stageCosts","totalCost","groupId","calTaskId") values ($1,1,5,$2,$3,166,$4,$5)',['b',JSON.stringify(stages),JSON.stringify(costs),'g','t']);
 const preview=async(token=null)=>(await db.query("select rusich_cancel_batch('b',$1) p",[token])).rows[0].p;
 const rows=async sql=>(await db.query(sql)).rows;
 const state=()=>rows('select id,stock,price from materials order by id');
 const before=await state();
 await db.exec("set app.manager='no'");
 await assert.rejects(preview(),/руководителя/);
 await db.exec("set app.manager='yes'; update batches set finished=true");
 await assert.rejects(preview(),/выпуска/);
 await db.exec("update batches set finished=false");
 const plan=await preview();
 assert.equal(plan.amount,166);
 assert.equal(plan.lines.find(l=>l.id==='silver').qty,9);
 assert.deepEqual(await state(),before);
 await db.exec("update materials set price=20 where id='silver'");
 await assert.rejects(preview(plan.confirmation),/изменились/);
 await db.exec("insert into deleted(table_name,id) values('materials','wax')");
 await assert.rejects(preview(),/материал/);
 await db.exec("delete from deleted;update materials set stock=9 where id='wax'");
 const retry=await preview();
 await db.exec("create function fail_return() returns trigger language plpgsql as $$begin raise exception 'test failure';end$$;create trigger block_return before update on materials for each row when(old.id='wax') execute function fail_return()");
 const unchanged=await state();
 await assert.rejects(preview(retry.confirmation),/test failure/);
 assert.deepEqual(await state(),unchanged);
 assert.equal((await rows('select * from deleted')).length,0);
 await db.exec('drop trigger block_return on materials');
 assert.equal((await preview(retry.confirmation)).cancelled,true);
 const after=await state();
 assert.deepEqual(after.map(r=>+r.stock),[100,999999,100,100,10]);
 assert.equal(+after.find(r=>r.id==='silver').price,19.1);
 assert.equal((await rows("select * from deleted where table_name in ('batches','groups','tasks')")).length,3);
 assert.deepEqual(await rows("select item_id from inventory_movements where reference='b' group by item_id having sum(delta)<>0 or sum(value_change)<>0"),[]);
 await assert.rejects(preview(retry.confirmation),/удалена/);
 assert.deepEqual(await state(),after);
 console.log('PASS batch return: preview, permissions, stale data, rollback, net metal, weighted price, unlimited, duplicate');
 }finally{await db.close()}
})().catch(e=>{console.error(e.message,e.detail,e.where);process.exitCode=1});
