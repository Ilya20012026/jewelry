const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('database requires stored production photos and an authorized quality reviewer',
  { skip: !process.env.PGLITE_PATH }, async () => {
    const { PGlite } = require(process.env.PGLITE_PATH);
    const db = new PGlite();
    const owner = '00000000-0000-0000-0000-000000000001';
    const worker = '00000000-0000-0000-0000-000000000002';
    const reviewer = '00000000-0000-0000-0000-000000000003';
    try {
      await db.exec(`
        create role anon; create role authenticated;
        create schema storage; create schema auth; create schema rusich_directory;
        create function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('app.user',true),'')::uuid
        $$;
        create function public.rusich_app_is_manager() returns boolean language sql stable as $$
          select auth.uid()='${owner}'::uuid
        $$;
        create table storage.objects(bucket_id text,name text);
        create table public.settings(id text primary key);
        create table public.products(id text primary key);
        create table public.batches(id text primary key,stage numeric,stages jsonb default '{}',"photoWax" text,"photoMetal" text);
        create table public.rusich_app_access(user_id uuid,employee_id text,active boolean);
        insert into public.rusich_app_access values
          ('${owner}','owner',true),('${worker}','worker',true),('${reviewer}','reviewer',true);
      `);
      await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261230103000_rusich_production_quality_materials.sql'),'utf8'));
      const login = id => db.query("select set_config('app.user',$1,false)", [id]);
      await login(owner);
      await db.exec("insert into batches(id,stage,quality_reviewer_id) values ('a',1,'reviewer')");
      await login(worker);
      await assert.rejects(db.exec("update batches set quality_reviewer_id='worker'"), /PRODUCTION_REVIEWER_ASSIGNMENT_DENIED/);
      await assert.rejects(db.exec("update batches set stage=2"), /PRODUCTION_WAX_PHOTO_REQUIRED/);
      await db.exec("insert into storage.objects values ('product-photos','stage_a_1_picture.jpg'),('product-photos','stage_b_4_picture.jpg')");
      await db.exec(`update batches set stage=2,"photoWax"='https://fixture/storage/v1/object/public/product-photos/stage_a_1_picture.jpg';`);
      await db.exec(`update batches set stage=4,stages='{"2":{"shared":{"members":["a","b"]}}}';`);
      await assert.rejects(db.exec(`update batches set stage=5,"photoMetal"='https://fixture/storage/v1/object/public/product-photos/stage_a_4_missing.jpg';`), /PRODUCTION_CAST_PHOTO_REQUIRED/);
      await db.exec(`update batches set stage=5,"photoMetal"='https://fixture/storage/v1/object/public/product-photos/stage_b_4_picture.jpg';`);
      await db.exec("update batches set stage=5.5");
      await assert.rejects(db.exec("update batches set stage=6"), /PRODUCTION_QUALITY_REVIEWER_REQUIRED/);
      await login(reviewer);
      await db.exec("update batches set stage=6");
      await db.exec("update batches set stage=7.5");
      await login(worker);
      await assert.rejects(db.exec("update batches set stage=1"), /PRODUCTION_QUALITY_REVIEWER_REQUIRED/);
      await login(owner);
      await db.exec("update batches set stage=8");
    } finally { await db.close(); }
  });
