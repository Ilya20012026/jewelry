const {PGlite}=require(process.env.PGLITE_PATH);
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const db=new PGlite();
 const a='00000000-0000-4000-a000-000000000001',b='00000000-0000-4000-a000-000000000002';
 await db.exec(`create schema auth; create schema rusich_directory;
 create role anon;create role authenticated; create role service_role bypassrls;
 grant usage on schema auth,rusich_directory to authenticated;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select current_setting('fixture.uid')::uuid$$;
 create table rusich_app_access(user_id uuid, employee_id text,active bool,access_role text);
 create table employees(id text,tab_access jsonb);
 create function rusich_directory.permitted(section text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.rusich_app_access a join public.employees e on e.id=a.employee_id
 where a.user_id=auth.uid() and a.active and (a.access_role='owner' or e.tab_access is null or e.tab_access ? section))$$;
 insert into auth.users values('${a}'),('${b}');
 insert into employees values ('alice','["calendar"]'),('bob',null);
 insert into rusich_app_access values('${a}','alice',true,'employee'),('${b}','bob',true,'owner');`);
 await db.exec(fs.readFileSync('supabase/migrations/20261221113500_personal_calendar.sql','utf8'));
 const sql=async q=>(await db.query(q)).rows;
 const table='personal_calendar_tasks';
 const insert=(uid,employee)=>sql(`insert into ${table}(author,employee_id,title,date_start,date_end) values ('${uid}','${employee}','private','2026-12-20','2026-12-20') returning *`);
 const login=id=>db.exec(`set role authenticated;set fixture.uid='${id}'`);
 await login(a);
 const [row]=await insert(a,'alice');
 assert.equal(row.title,'private');
 await assert.rejects(insert(b,'bob'),/row-level security/);
 await assert.rejects(insert(a,'bob'),/row-level security/);
 await assert.rejects(sql("update "+table+" set author='"+b+"'"),/permission denied/);
 await login(b);
 const filter=table+" where id='"+row.id+"'";
 assert.deepEqual(await sql('select * from '+filter),[]);
 assert.deepEqual(await sql('update '+table+" set done=true where id='"+row.id+"' returning *"),[]);
 assert.deepEqual(await sql('delete from '+filter+' returning *'),[]);
 await insert(b,'bob');
 await login(a);
 assert.equal((await sql('select * from '+table)).length,1);
 assert.equal((await sql('update '+table+' set revision=1,done=true where revision=0 returning *'))[0].done,true);
 assert.deepEqual(await sql('delete from '+filter+' and revision=0 returning *'),[]);
 await db.exec("reset role;update employees set tab_access='[]' where id='alice'");
 await login(a);
 assert.deepEqual(await sql('select * from '+table),[]);
 await db.exec("reset role;update employees set tab_access=null;update rusich_app_access set active=false");
 await login(a);
 assert.deepEqual(await sql('select * from '+table),[]);
 for(const role of ['anon','service_role']){
   await db.exec('reset role;set role '+role);
   await assert.rejects(sql('select * from '+table),/permission denied/);
 }
 await db.exec("reset role;update rusich_app_access set active=true");
 await login(a);
 assert.equal((await sql('delete from '+filter+' returning *')).length,1);
 await db.close();
 console.log('Personal calendar RLS checks passed');
})().catch(e=>{console.error(e.message);process.exitCode=1});
