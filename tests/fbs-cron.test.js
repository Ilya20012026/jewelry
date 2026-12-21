const test=require('node:test');
const assert=require('node:assert/strict');
const sync=import('../supabase/functions/rusich-fbs-sync/sync.mjs');
test('FBS scheduled import deduplicates history, strips personal data, checks older orders', async()=>{
  const {collect}=await sync;
  const rows=[];
  const one={id:1,article:'К-001',rid:'fixture',price:12000,address:'private'};
  const wb=async (path,body)=>{
    if(path==='new')return {orders:[one]};
    if(path.startsWith('?'))return {orders:[one,{id:2},{id:4,deliveryType:'dbs'}]};
    assert.deepEqual(body.orders,[1,2,3]);
    return {orders:[1,2,3].map(id=>({id,supplierStatus:id===3?'cancel':'new',wbStatus:id===3?'canceled':'waiting'}))};
  };
  const db=async(path,body,method)=>{
    if(!method)return [{id:3}];
    if(method==='PATCH')assert.equal(path,'wb_fbs_orders?id=eq.3');
    rows.push(...[body].flat());
  };
  assert.deepEqual(await collect(wb,db),{checked:3});
  assert.equal(rows[0].phase,'cancelled');
  assert.equal(rows[1].price,120);
  assert.equal(rows[1].wb_order_key.length,64);
  assert.equal(rows.length,3);
  assert.ok(!JSON.stringify(rows).includes('private'));
});
test('Missing WB statuses never release reservations',async()=>{
  const {collect}=await sync;
  await assert.rejects(collect(async()=>({orders:[]}),async(path,body)=>{
    assert.equal(body,undefined);return [{id:4}];
  }),/incomplete/);
});
