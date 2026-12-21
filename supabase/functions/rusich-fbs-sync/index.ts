import { collect } from './sync.mjs';

Deno.serve(async (req:Request)=>{
  if(req.method!=='POST')return new Response(null,{status:405});
  const payload=await req.json().catch(()=>null);
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(payload?.ticket||''))return new Response(null,{status:403});
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const base=Deno.env.get('SUPABASE_URL')!;
  const token=Deno.env.get('WB_TOKEN');
  const db=async(path:string,body?:unknown,method='GET')=>{
    const res=await fetch(base+'/rest/v1/'+path,{method,signal:AbortSignal.timeout(10000),
      headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',
        ...(path.startsWith('wb_fbs_orders?on_conflict')?{Prefer:'resolution=merge-duplicates,return=minimal'}:{})},
      body:body?JSON.stringify(body):undefined});
    if(!res.ok)throw Error('db '+res.status);
    return method==='GET'||path.startsWith('rpc/')?await res.json():null;
  };
  let last=0;
  const wb=async(path:string,body?:unknown)=>{
    if(!token)throw Error('WB token unavailable');
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,last+350-Date.now())));
    last=Date.now();
    const res=await fetch('https://marketplace-api.wildberries.ru/api/v3/orders'+(path.startsWith('?')?'':'/')+path,{
      headers:{Authorization:token,'Content-Type':'application/json'},method:body?'POST':'GET',
      redirect:'error',signal:AbortSignal.timeout(14000),body:body?JSON.stringify(body):undefined});
    if(!res.ok)throw Error('WB '+res.status);
    return await res.json();
  };
  try {
    if(await db('rpc/rusich_claim_fbs_tick',{p_ticket:payload.ticket},'POST')!==true)return new Response(null,{status:403});
    return Response.json(await collect(wb,db));
  }catch(e){
    const reason=e instanceof Error && /^(WB |db )/.test(e.message)?e.message:'sync failed';
    console.error(reason);
    return Response.json({reason},{status:502});
  }
});
