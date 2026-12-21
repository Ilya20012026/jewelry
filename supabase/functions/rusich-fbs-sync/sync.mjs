export function phase(s,w) {
  if(['canceled_by_client','defect','canceled_by_carrier'].includes(w))return 'return_check';
  if(['sold','sorted','ready_for_pickup','postponed_delivery','delivering_by_carrier','accepted_by_carrier','sent_to_carrier'].includes(w))return 'transit';
  if(w==='declined_by_client'||(s!=='complete'&&(s==='cancel'||w==='canceled')))return 'cancelled';
  if(s==='complete')return w==='canceled'?'return_check':'transit';
  return ['new','confirm'].includes(s)?'active':'review';
}

async function orderKey(rid) {
  if(!rid)return null;
  const bytes=new TextEncoder().encode('rusich-wb-order:'+rid);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function collect(wb,db) {
  const started=new Date().toISOString();
  const ids=new Set(), fresh=new Map();
  const add=({orders})=>{
    if(!Array.isArray(orders))throw Error('WB orders missing');
    for(const o of orders){
      if(o.deliveryType && o.deliveryType!=='fbs')continue;
      if(!Number.isSafeInteger(o.id))throw Error('WB invalid order');
      if(!fresh.has(o.id))fresh.set(o.id,o);
      ids.add(o.id);
    }
  };
  add(await wb('new'));
  // Cover assembly transitions between polls. The secondary collector reconciles seven days.
  const end=Math.floor(Date.now()/1000);
  let cursor=0;
  for(let page=0;page<5;page++){
    const result=await wb('?limit=1000&next='+cursor+'&dateFrom='+(end-1800)+'&dateTo='+end);
    add(result);
    if(!result.orders.length||!result.next||result.next===cursor)break;
    cursor=result.next;
  }
  for(let offset=0;;offset+=500){
    const pending=await db('wb_fbs_orders?tracking=eq.true&select=id&order=id&limit=500&offset='+offset);
    for(const o of pending)ids.add(o.id);
    if(pending.length<500)break;
  }
  const list=[...ids];
  let missing=0;
  for(let i=0;i<list.length;i+=500){
    const part=list.slice(i,i+500);
    const statuses=new Map((await wb('status',{orders:part})).orders.map(r=>[r.id,r]));
    const rows=[];
    for(const id of part){
      const status=statuses.get(id);
      if(!status?.supplierStatus || !status.wbStatus){missing++;continue}
      const {supplierStatus:s,wbStatus:w}=status;
      const state=phase(s,w);
      const fields={supplier_status:s,wb_status:w,phase:state,updated_at:started,
        tracking:!['sold','canceled_by_client','defect'].includes(w)&&state!=='cancelled'};
      const o=fresh.get(id);
      if(!o){
        await db('wb_fbs_orders?id=eq.'+id,fields,'PATCH');
        continue;
      }
      rows.push({id,nm_id:o.nmId??null,article:o.article||'',created_at:o.createdAt,
        wb_order_key:await orderKey(o.rid),price:(o.convertedFinalPrice??o.finalPrice??o.price??0)/100,
        currency_code:o.convertedCurrencyCode??o.currencyCode??643,warehouse_id:o.warehouseId??null,
        warehouse_names:o.offices||[],...fields});
    }
    if(rows.length)await db('wb_fbs_orders?on_conflict=id',rows,'POST');
  }
  if(missing)throw Error('WB incomplete statuses');
  return {checked:list.length};
}
