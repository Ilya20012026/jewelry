-- A null confirmation only returns a preview. Rebuild and compare it under
-- the same locks used by rusich_commit_changes before posting any returns.
set local lock_timeout='5s';
create function public.rusich_cancel_batch(p_id text, p_confirmation text default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog
set lock_timeout='5s' as $$
declare
  b public.batches%rowtype;
  m public.materials%rowtype;
  r record;
  lines jsonb:='[]';
  changes jsonb:='[]';
  preview jsonb;
  token text;
  next_stock numeric;
  next_price numeric;
  amount numeric:=0;
  parent jsonb;
  calendar jsonb;
  stamp timestamptz:=clock_timestamp();
begin
  if public.rusich_app_is_manager() is not true then raise exception 'Нужны права руководителя'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rusich:batches:'||p_id,0));
  select * into b from public.batches where id=p_id for update;
  if not found or exists(select from public.deleted where table_name='batches' and id=p_id) then
    raise exception 'Партия уже удалена или недоступна';
  end if;
  if b.finished or b."finishedAt" is not null or b.stage is null or b.stage<=1 or b.stage>8
    or coalesce((b.stages#>>'{8,done}')::boolean,false)
    or exists(select from public.stock s where p_id=any(string_to_array(replace(s."batchId",' ',''),',')))
    or exists(select from public.archive a where p_id=any(string_to_array(replace(a."batchId",' ',''),',')))
    or exists(select from public.inventory_movements where source='stock' and (lot=p_id or (reference=p_id and kind='output'))) then
    raise exception 'Отмена доступна только до выпуска готовой продукции';
  end if;

  -- Every recorded issue must belong to this batch, including zero-cost issues.
  if exists(
    select from generate_series(1,least(4,ceil(b.stage)::int-1)) n
    where coalesce(jsonb_array_length(b.stages->n::text->'consumption'),0)<case when n=2 then 2 else 1 end
  ) or exists(
    select from jsonb_each(b.stages) s, lateral jsonb_array_elements(s.value->'consumption') c
    left join public.inventory_movements i on i.id::text=c->>'movement' and i.source='materials'
      and i.reference=p_id and i.kind='production' and i.item_id=c->>'id'
    where i.id is null or (c->>'qty')::numeric is null or (c->>'qty')::numeric<0
      or (c->>'cost')::numeric is null or (c->>'cost')::numeric<0
  ) then raise exception 'Нет полной истории списаний. Нужна сверка склада'; end if;

  for r in
    with expected as (
      select c->>'id' as k,sum((c->>'qty')::numeric) qty,sum((c->>'cost')::numeric) cost,
        count(*) issues,count(distinct c->>'movement') unique_issues
      from jsonb_each(b.stages) s,lateral jsonb_array_elements(s.value->'consumption') c
      group by 1
    ), actual as (
      select item_id k,-sum(delta) qty,-sum(value_change) cost,
        count(*) filter(where kind='production') issues,
        bool_and(kind in ('production','return')) valid,
        min(unit) unit,count(distinct unit) units,
        bool_and(qty_before is null) unlimited,bool_and(qty_before is not null) limited
      from public.inventory_movements where source='materials' and reference=p_id group by 1
    )
    select k,e.qty,e.cost,a.unit,a.units,a.unlimited,a.limited,
      (a.valid and a.qty=e.qty and a.cost=e.cost and a.issues=e.issues and e.issues=e.unique_issues) ok
    from expected e full join actual a using(k) order by k
  loop
    if r.ok is not true or r.qty<>round(r.qty,3) or r.cost<>round(r.cost,2) then
      raise exception 'Расход партии не совпадает с журналом. Нужна сверка склада';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('rusich:materials:'||r.k,0));
    select * into m from public.materials where id=r.k for update;
    if not found or exists(select from public.deleted where table_name='materials' and id=r.k)
       or m.unit is distinct from r.unit or r.units<>1 or m.stock is null or m.stock<0 or m.price is null or m.price<0
       or (case when m.infinite then not r.unlimited else not r.limited end) then
      raise exception 'Проверьте материал %, единицу и режим учёта',r.k;
    end if;
    amount:=amount+r.cost;
    next_stock:=m.stock;
    next_price:=m.price;
    if not coalesce(m.infinite,false) then
      next_stock:=m.stock+r.qty;
      -- Restore the actual issued value even after a later receipt changed the average price.
      if round(next_stock*m.price,2)<>round(m.stock*m.price,2)+r.cost then
        next_price:=(round(m.stock*m.price,2)+r.cost)/next_stock;
      end if;
    end if;
    lines:=lines||jsonb_build_array(jsonb_build_object('id',r.k,'name',m.name,'unit',m.unit,
      'qty',r.qty,'cost',r.cost,'unlimited',r.unlimited,'before',m.stock,'after',next_stock,
      'price',m.price,'newPrice',next_price));
    changes:=changes||jsonb_build_array(jsonb_build_object('table','materials','id',r.k,'before',to_jsonb(m),
      'after',jsonb_build_object('id',r.k,'stock',next_stock,'price',next_price,'updatedAt',stamp),
      'moves',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'at',stamp,'table','materials',
        'key',r.k,'kind','return','ref',p_id,'delta',r.qty,'value',r.cost,
        'note','Отмена партии №'||p_id||' · '||coalesce(b."productName",'')))));
  end loop;
  if lines='[]'::jsonb or amount is distinct from b."totalCost" or amount is distinct from
    (select sum(value::numeric) from jsonb_each_text(b."stageCosts")) then
    raise exception 'Себестоимость расходится со списаниями. Нужна сверка';
  end if;
  changes:=changes||jsonb_build_array(jsonb_build_object('table','batches','id',p_id,'before',to_jsonb(b),'after',null));
  if b."groupId" is not null and not exists(
    select from public.batches x where x."groupId"=b."groupId" and x.id<>p_id
      and not exists(select from public.deleted where table_name='batches' and id=x.id)) then
    select to_jsonb(g) into parent from public.groups g where g.id=b."groupId";
    if parent is not null then
      changes:=changes||jsonb_build_array(jsonb_build_object('table','groups','id',b."groupId",'before',parent,'after',null));
    end if;
  end if;
  if b."calTaskId" is not null and not exists(
    select from public.batches x where b."calTaskId" in (x."calTaskId",x."fromTaskId") and x.id<>p_id
      and not exists(select from public.deleted where table_name='batches' and id=x.id)) then
    select to_jsonb(t) into calendar from public.tasks t where t.id=b."calTaskId"
      and not coalesce(t.done,false) and t.note='Создано из раздела Партии';
    if calendar is not null then
      changes:=changes||jsonb_build_array(jsonb_build_object('table','tasks','id',b."calTaskId",'before',calendar,'after',null));
    end if;
  end if;
  preview:=jsonb_build_object('id',p_id,'product',b."productName",'qty',b.qty,'stage',b.stage,
    'amount',amount,'lines',lines,'groupTitle',parent->>'title','calendarTitle',calendar->>'title');
  token:=md5(jsonb_build_array(preview,to_jsonb(b),parent,calendar)::text);
  if p_confirmation is null then return preview||jsonb_build_object('confirmation',token); end if;
  if p_confirmation is distinct from token then raise exception 'Данные изменились. Проверьте возврат заново'; end if;
  perform public.rusich_commit_changes(changes);
  return preview||jsonb_build_object('cancelled',true);
end $$;
revoke all on function public.rusich_cancel_batch(text,text) from public,anon;
grant execute on function public.rusich_cancel_batch(text,text) to authenticated;
