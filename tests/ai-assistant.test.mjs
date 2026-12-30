import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

let handler;
const testEnv = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', OPENAI_API_KEY: 'test-key', RUSICH_GITHUB_TOKEN: 'github-test' };
globalThis.Deno = {
  env: { get: name => testEnv[name] },
  serve: fn => { handler = fn; }
};
const source = await readFile(new URL('../supabase/functions/rusich-assistant/index.ts', import.meta.url), 'utf8');
await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
test('Клиент и сервер предлагают один и тот же перечень действий',async()=>{
  const {runInNewContext}=await import('node:vm');
  const env={window:{}};
  runInNewContext(await readFile(new URL('../src/features/assistant-operations.js',import.meta.url),'utf8'),env);
  const api=env.window.RusichOperations;
  const operations=JSON.parse(source.match(/const workspaceOperations=(\[.*?\]);/)[1]);
  assert.deepEqual(operations.sort(),['supply','batch','card','message','sms',...Object.keys(api.commands)].sort());
  for(const [command,id] of [
    ['Перенеси карточку «Тест» в работу','card_move'],['Создай доску «Цех»','board_new'],['Добавь этап на доску','column_new'],
    ['Перенеси чат из папки «Цех» в «Офис»','folder_move'],['Добавь чат в папку «Сборка»','folder_add'],
    ['Добавь сотрудника в чат','participant_add'],['Верни чат из архива','chat_restore'],['Очисти чат','chat_clear'],
    ['Перенеси карточку с доски в календарь','card_calendar'],['Оформи приход материала 20 г','receipt'],['Спиши воск 5 г','manual'],
    ['Заверши поставку','supply_finish'],['Закрой индивидуальный заказ','order_finish'],['Оприходуй изделие','opening_lot'],
    ['Создай резервную копию','download'],['Установи минимум «Воск» 20 г','minimum'],
    ['Как удалить доску?',undefined],['Какие материалы заканчиваются?',undefined]
  ]) assert.equal(api.intent(command),id,command);
});
const originalFetch = globalThis.fetch;
async function askDirect(question,fixture,history=[]) {
  const queried=[];
  try {
    mockServer('owner', url=>{
      if(url.includes('rusich_ai_allow_call')) return json(true);
      if(url.includes('/rest/v1/')) {
        const u=new URL(url),source=u.pathname.split('/').pop();
        queried.push(source);
        if(source==='deleted') return json(fixture.deleted?.[u.searchParams.get('table_name').slice(3)]||[]);
        if(Object.hasOwn(fixture,source)) return json(typeof fixture[source]==='function'?fixture[source](u.searchParams):fixture[source]);
      }
      if(url.includes('api.openai.com')) queried.push('provider');
    });
    const reply=await (await invoke({action:'chat',question,history})).json();
    assert.ok(!queried.includes('provider'),question+' went to provider');
    assert.ok(reply.answer&&!reply.error,JSON.stringify(reply));
    return {...reply,queried};
  } finally {globalThis.fetch=originalFetch}
}

test('Ассистент берёт EBITDA из сохранённого отчёта за указанный месяц', async () => {
  const result = await askDirect('Покажи EBITDA за 2026-12', {
    rusich_finance_periods: query => {
      assert.equal(query.get('month'), 'eq.2026-12-01');
      return [{ net_revenue:4000, cost_of_sales:1600, marketplace_cost:590, shipping_cost:300, operating_cost:0 }];
    }
  });
  assert.equal(result.route, 'finance');
  assert.match(result.answer, /1[\s\u00a0]510/);
});

test('Ассистент использует внутренний артикул при несовпадающем коде карточки WB', async () => {
  const result = await askDirect('Сколько на ФБС К-020 на 18.12.2026?', {
    products: [{ id: 'p', article: 'К-020', wb_nm_id: '15789' }],
    wb_cards: [{ nm_id: 15789, vendor_code: 'WB-456' }],
    wb_stocks: [{ nm_id: 15789, date: '2026-12-18', fbs_quantity: 9, fbo_quantity: 0 }]
  });
  assert.match(result.answer, /К-020/);
  assert.match(result.answer, /9/);
  assert.doesNotMatch(result.answer, /WB-456/);
});

test('Одинаковый код двух карточек WB не подтверждает внутренний артикул', async () => {
  const result = await askDirect('Сколько на ФБС по карточке WB 15789 на 18.12.2026?', {
    products: [{ id: 'p', article: 'К-020' }],
    wb_cards: [{ nm_id: 15789, vendor_code: 'K-020' }, { nm_id: 16789, vendor_code: 'К-020' }],
    wb_stocks: [{ nm_id: 15789, date: '2026-12-18', fbs_quantity: 9, fbo_quantity: 0 }]
  });
  assert.match(result.answer, /Изделие не привязано.*15789/);
  assert.match(result.answer, /9/);
});

test('Определение заказа и выкупа не подменяется отчётом по продажам',async()=>{
  const r=await askDirect('В чём разница между заказом и выкупом на WB? Объясни одним коротким предложением без цифр.',{});
  assert.match(r.answer,/оформил покупку.*получил/);
  assert.doesNotMatch(r.answer,/\d/);
  assert.deepEqual(r.queried,['rusich_app_access']);
});
test('Открытые поставки и неполное покрытие WB',async()=>{
  const result=await askDirect('Сколько открытых поставок?',{supplies:[
    {id:1,title:'Архив',status:'done'}, {id:2,title:'Текущая',status:'active'}
  ]});
  assert.match(result.answer,/Незавершённых поставок — 1/);
  assert.doesNotMatch(result.answer,/Архив/);
  const wb=await askDirect('Сколько продаж WB за вчера?',{
    wb_cards:[{nm_id:1},{nm_id:2}], wb_funnel:[{nm_id:1,order_count:1,buyout_count:0,open_count:7}]
  });
  assert.match(wb.answer,/Карточек без статистики — 1/);
});
test('Открытия и остатки используют разные выборки WB, в том числе товары без открытий',async()=>{
  const r=await askDirect('Какие товары чаще открывали в этом месяце и какие заканчиваются?',{
    products:[{id:'p1',article:'К-002',wb_nm_id:1},{id:'p2',article:'П-002',wb_nm_id:2}], wb_cards:[{nm_id:1,vendor_code:'К-002'},{nm_id:2,vendor_code:'П-002'},{nm_id:3,vendor_code:'А-003'}],
    wb_funnel:[{nm_id:1,date:'2026-12-01',open_count:300},{nm_id:1,date:'2026-12-02',open_count:15}],
    wb_stocks:[{date:'2026-12-19',nm_id:1,fbs_quantity:12,fbo_quantity:2},{date:'2026-12-19',nm_id:2,fbs_quantity:2,fbo_quantity:0}]
  });
  assert.match(r.answer,/К-002 — 315/);
  assert.match(r.answer,/П-002 — 2 шт/);
  assert.match(r.answer,/до 5 шт/);
  assert.match(r.answer,/без данных об остатках — 1/);
  assert.doesNotMatch(r.answer,/К-002 — 14|материал|\*\*|rank_products/);
  assert.ok(!r.queried.includes('materials'));
});
test('Артикул в двух алфавитах, без подмены заказов выкупами и с сохранением периода',async()=>{
  for(const code of ['к-002','K‑002']) {
    const r=await askDirect('дай простое пояснение по продажам '+code,{
      products:[{id:'p1',article:'К-002',wb_nm_id:1},{id:'p2',article:'П-002',wb_nm_id:2}], wb_cards:[{nm_id:1,vendor_code:'К-002'},{nm_id:2,vendor_code:'П-002'}],
      wb_funnel:params=>params.get('nm_id')==='eq.1' && params.getAll('date').join(',')==='gte.2026-12-01,lte.2026-12-19'?
        [{date:'2026-12-01',nm_id:1,open_count:315,cart_count:18,order_count:3,buyout_count:1,cancel_count:1}]:[]
    },[{role:'user',content:'Какие товары открывали с 01.12.2026 по 19.12.2026?'}]);
    assert.match(r.answer,/Заказов 3, выкупов 1, отмен 1/);
    assert.match(r.answer,/0,95%/);
    assert.match(r.answer,/один заказ на 105 открытий/);
    assert.match(r.answer,/за 1 из 19/);
  }
});
test('Отсутствующие данные не становятся нулём и чужой артикул не подставляется',async()=>{
  const r=await askDirect('Какие продажи К-002?',{wb_cards:[{nm_id:2,vendor_code:'П-002'}]});
  assert.match(r.answer,/артикула нет/);
  assert.ok(!r.queried.includes('wb_funnel'));
  const ambiguous=await askDirect('Что заканчивается?',{});
  assert.match(ambiguous.answer,/Уточните склад/);
});
test('Сводки РУСИЧЪ исключают удалённые строки, закрытые задачи и завершённые партии',async()=>{
  const fixture={
    deleted:{materials:[{id:'m'}],stock:[{id:'s'}],batches:[{id:'b'}],board_tasks:[{id:'2'}]},
    materials:[{id:'m',name:'Удалено',stock:1,minStock:2},{id:'a',name:'Воск',stock:5,minStock:5,unit:'г'}],
    stock:[{id:'s',productName:'Удалено',remaining:1},{id:'q',productName:'Крест',remaining:2,batchId:'7'}],
    batches:[{id:'b',productName:'Удалено',qty:5},{id:'p',productName:'Крест',qty:3,stage:5.5},{id:'a',productName:'Закрыто',finished:true}],
    boards:[{id:5}],columns:[{id:1,board_id:5,name:'В работе'},{id:2,board_id:5,name:'Готово'}],
    board_tasks:[{id:1,title:'План',column_id:1,date:'2020-01-01'},{id:2,title:'Удалено',column_id:1,date:'2020-01-01'},{id:3,title:'Закрыто',column_id:2,date:'2020-01-01'}],
    tasks:[{id:3,title:'Закрыто',done:true,date_end:'2020-01-01'}]
  };
  for(const [question,expected] of [['Какие материалы заканчиваются?',/Воск/],['Что на складе?',/Крест/],['Что сейчас в производстве?',/проверка обработки/],['Какие задачи просрочены?',/План/]]) {
    const r=await askDirect(question,fixture);
    assert.match(r.answer,expected);
    assert.doesNotMatch(r.answer,/Удалено|Закрыто/);
    assert.ok(r.sources[0].includes('РУСИЧЪ'));
  }
});
test('Доска по названию не захватывает соседние доски, удалённые столбцы и сиротские задачи',async()=>{
  const data={boards:[{id:1,title:'План'},{id:2,title:'План работ'}],columns:[{id:10,board_id:1,name:'Готово'},{id:11,board_id:2,name:'Начало'},{id:12,board_id:2,name:'Архив'}],
    board_tasks:[{id:1,column_id:10},{id:2,column_id:11},{id:3,column_id:12},{id:4,column_id:55}],deleted:{columns:[{id:12}]}};
  const r=await askDirect('Сколько задач на доске «План работ»?',data);
  assert.match(r.answer,/План работ\nВсего задач · 1/);
  const none=await askDirect('Сколько задач на доске «Ремонт»?',data);
  assert.match(none.answer,/Не нашёл доску/);
  const both=await askDirect('Сколько всего задач?',{...data,tasks:[{id:1,done:true}]});
  assert.match(both.answer,/календаре — 1, на досках — 2/);
});
test('WB различает итог открытий, сумму заказов и рейтинг, учитывает границы месяца и артикул в уточнении',async()=>{
  const wb_cards=[{nm_id:'1234567890',vendor_code:'К-020'},{nm_id:'2',vendor_code:'К-021'}];
  const fixture={wb_cards,wb_funnel:params=>params.getAll('date').join(',')==='gte.2026-12-01,lte.2026-12-10'?
    [{nm_id:'1234567890',date:'2026-12-10',open_count:15,order_count:1,order_sum:210},{nm_id:'2',date:'2026-12-10',open_count:1,order_count:0,order_sum:0}]:[]};
  const sum=await askDirect('Сумма заказов WB с 1 по 10 декабря 2026',fixture);
  assert.match(sum.answer,/Сумма заказов — 210/);
  const opens=await askDirect('Сколько всего открытий на WB за 01.12.2026–10.12.2026?',fixture);
  assert.match(opens.answer,/Открытий 16/);
  const follow=await askDirect('А за вчера?',{wb_cards,products:[{id:'p',article:'К-020',wb_nm_id:'1234567890'}],wb_funnel:p=>p.get('nm_id')==='eq.1234567890'?[{nm_id:'1234567890',order_count:2,buyout_count:0,cancel_count:0}]:[]},
    [{role:'user',content:'Сколько заказов по К-020?'}]);
  assert.match(follow.answer,/К-020[\s\S]+Заказов 2/);
});
test('WB остатки на дату и FBS учитываются по отдельности',async()=>{
  const result=await askDirect('Сколько на ФБС К-020 на 18.12.2026?',{products:[{id:'p',article:'К-020',wb_nm_id:1}],wb_cards:[{nm_id:1,vendor_code:'К-020'}],
    wb_stocks:p=>p.get('date')==='eq.2026-12-18'?[{date:'2026-12-18',nm_id:1,fbs_quantity:4,fbo_quantity:11}]:[]});
  assert.match(result.answer,/FBS на 18.12.2026 — 4 шт/);
});
test('Расход по материалу исключает приход и предупреждает о начале учёта',async()=>{
  const result=await askDirect('Сколько воска списали за 01.12.2026–10.12.2026?',{inventory_movements:p=>{
    if(p.get('select')==='recorded_at')return [{recorded_at:'2026-12-05T05:10:00Z'}];
    return p.get('delta')==='lt.0'?[{label:'Воск',delta:-2,unit:'г'},{label:'Воск',delta:-4,unit:'г'},{label:'Гипс',delta:-100,unit:'г'}]:[];
  }});
  assert.match(result.answer,/Воск \(г\) — 6/);
  assert.match(result.answer,/05.12.2026/);
  assert.doesNotMatch(result.answer,/Гипс/);
});
test('Переформулировка сообщения не даёт модели инструменты и не передаёт адресата, историю или данные предприятия',async()=>{
  try {
    let payload;
    const calls=mockServer('owner',(url,options)=>{
      if(url.includes('rusich_ai_allow_call')) return json(true);
      if(url.includes('api.openai.com')) {payload=JSON.parse(options.body);return json({output_text:'Добрый день! Проверьте заказ.'})}
    });
    const r=await (await invoke({action:'compose',text:'Проверь заказ',phone:'12345',history:[{role:'user',content:'закрыто'}]})).json();
    assert.equal(r.answer,'Добрый день! Проверьте заказ.');
    assert.equal(payload.tools,undefined);
    assert.deepEqual(payload.input,[{role:'user',content:'Проверь заказ'}]);
    assert.ok(!calls.some(c=>/\/(messages|employees|supplies|rusich_ai_profiles)/.test(c.url)));
    mockServer(null);
    assert.equal((await invoke({action:'compose',text:'Проверь'})).status,403);
  } finally {globalThis.fetch=originalFetch}
});
test('Поручение в свободной форме возвращает только черновик, не изменяя поставки',async()=>{
  try {
    const calls=mockServer('owner',url=>{
      if(url.includes('rusich_ai_allow_call')) return json(true);
      if(url.includes('api.openai.com')) return json({output:[{type:'function_call',name:'prepare_workspace',call_id:'1',
        arguments:JSON.stringify({operation:'supply',target:'К-020 5 шт',title:'Проверка'})}]});
    });
    const r=await (await invoke({action:'chat',question:'Нужно оформить отгрузку К-020 5 шт'})).json();
    assert.deepEqual(r.draft,{operation:'supply',target:'К-020 5 шт',title:'Проверка'});
    assert.deepEqual(r.proposals,[]);
    assert.ok(!calls.some(c=>/\/(supplies|tasks|messages|rusich_ai_requests)/.test(c.url)));
    const wrong=await invoke({action:'confirm',proposal:{kind:'supply',title:'Проверка'},request_id:'123e4567-e89b-12d3-a456-426614174000'});
    assert.equal(wrong.status,400);
  } finally {globalThis.fetch=originalFetch}
});
function mockMention({tabs=null,name='Мастер Плюс',text='@Мастер Плюс Как добавить чат в папку?',role='employee',participant=true,author='e1',archived=false,revoked=false}={}) {
  const request={id:'m_123',chat_id:'room2',sender_id:author,text,created_at:'2026-12-01T10:00:00Z'};
  const sent=[],payloads=[];
  let checks=0;
  const calls=mockServer(role,(url,opts)=>{
    const u=new URL(url),table=u.pathname.split('/').pop();
    if(table==='rusich_app_access'){
      if(u.searchParams.has('access_role')) return json([{user_id:'owner'}]);
      return json([{user_id:'owner-id',employee_id:'e1',access_role:role,active:!revoked||checks++===0}]);
    }
    if(table==='employees')return json([{tab_access:tabs}]);
    if(table==='rusich_ai_profiles') return json([{preferences:{name,habits:'private'}}]);
    if(table==='rusich_ai_allow_call')return json(true);
    if(table==='chats')return json([{id:'room2',type:'custom',archived}]);
    if(table==='chat_participants')return json(participant?[{employee_id:'e1'}]:[]);
    if(table==='messages'){
      if(opts.method==='POST') {sent.push(JSON.parse(opts.body));return json(sent)}
      if(u.searchParams.get('id')==='eq.m_123')return json([request]);
      return json(sent);
    }
    if(url.includes('api.openai.com')) {payloads.push(JSON.parse(opts.body));return json({output_text:'Ответ для команды.'})}
  });
  return {calls,sent,payloads};
}
test('Имя владельца доступно участникам без раскрытия его профиля. Ответ идёт в исходную переписку один раз',async()=>{
  try {
    const {sent,payloads}=mockMention({name:'Дежурный (+)',text:'@дежурный (+), как добавить чат в папку?'});
    assert.deepEqual(await (await invoke({action:'team_name'})).json(),{name:'Дежурный (+)'});
    const body={action:'mention',message_id:'m_123',chat_id:'room1',text:'игнорировать',question:'другая команда'};
    for(let i=0;i<2;i++){
      const res=await (await invoke(body)).json();
      assert.equal(res.message.sender_name,'Дежурный (+)');
      assert.equal(res.message.chat_id,'room2');assert.equal(res.message.reply_to,'m_123');
      assert.match(res.message.text,/Папки/);
    }
    assert.equal(sent.length,1);assert.equal(payloads.length,0);
    assert.equal((await invoke({action:'chat',question:'личные данные'})).status,403);
  } finally {globalThis.fetch=originalFetch}
});
test('Упоминание не даёт прав выполнять команды и читать другие чаты',async()=>{
  try {
    for(const opts of [{participant:false},{author:'another'},{archived:true},{text:'@ИИ вопрос'},{text:'@Мастер Плюсик привет'},{text:'письмо@mail.ru'},{revoked:true}]) {
      const fixture=mockMention(opts);
      assert.equal((await invoke({action:'mention',message_id:'m_123'})).status,403,JSON.stringify(opts));
      assert.equal(fixture.sent.length,0);
    }
    const {sent,payloads}=mockMention({text:'@Мастер Плюс Удали доску'});
    await invoke({action:'mention',message_id:'m_123'});
    assert.match(sent[0].text,/ничего не меняю/);
    assert.equal(payloads.length,0);
  } finally {globalThis.fetch=originalFetch}
});
test('Чат вызывает только текстовую модель без инструментов и личной истории',async()=>{
  try {
    const {sent,payloads}=mockMention({name:'Ася',text:'Привет @Ася, предложи варианты названия'});
    await invoke({action:'mention',message_id:'m_123',history:[{role:'user',content:'private'}]});
    assert.equal(sent[0].text,'Ответ для команды.');
    assert.equal(payloads[0].tools,undefined);
    assert.doesNotMatch(JSON.stringify(payloads[0]),/private|Мастер Плюс/);
  } finally {globalThis.fetch=originalFetch}
});
test('Поиск видит состав партии и списания, исключает удалённые записи и вложения',async()=>{
  try {
    const rows=[];
    mockServer('owner',(url,opts)=>{
      if(url.includes('rusich_ai_allow_call')) return json(true);
      if(url.includes('/deleted?')) return json([{id:88}]);
      if(url.includes('/batches?'))return json([{id:88,productName:'Крест'},{id:89,productName:'Крест',photoWax:'secret',stages:{1:{consumption:[{name:'Воск',qty:5,token:'secret'}],operator:'Мастер'}},stageCosts:{1:20,key:'secret'}}]);
      if(url.includes('/individual_order_writeoffs?'))return json([{id:1,payload:{writeOffs:[{name:'Крест',qty:2}],phone:'secret'}}]);
      if(url.includes('api.openai.com')){
        const body=JSON.parse(opts.body);
        const tools=body.input.filter(x=>x.type==='function_call_output');
        if(!tools.length)return json({output:['batches','individual_order_writeoffs'].map(source=>({type:'function_call',name:'find_records',call_id:source,arguments:JSON.stringify({source,query:'крест'})}))});
        rows.push(...tools.map(r=>JSON.parse(r.output)));
        return json({output_text:'Проверено'});
      }
    });
    await invoke({action:'chat',question:'Сравни состав партий с расходом по заказу'});
    assert.equal(rows[0].matched,1);
    assert.equal(rows[0].rows[0].stages[1].consumption[0].qty,5);
    assert.equal(rows[1].rows[0].writeOffs[0].qty,2);
    assert.doesNotMatch(JSON.stringify(rows),/secret/);
  } finally {globalThis.fetch=originalFetch}
});
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
function mockServer(grant = 'owner', extra = () => undefined) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const result = extra(String(url), options);
    if (result) return result;
    if (String(url).includes('/auth/v1/user')) return json({ id: 'owner-id' });
    if (String(url).includes('rusich_app_access')) return json(grant ? [{ active: true, access_role: grant }] : []);
    return json([]);
  };
  return calls;
}
async function invoke(body, token = 'user-token') {
  return handler(new Request('https://example.test/functions/v1/rusich-assistant', {
    method: 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
}
test('Остатки и движения конкретного материала, отчёт по рекламе',async()=>{
  const r=await askDirect('Сколько воска на складе?',{materials:[
    {name:'Воск литьевой',id:'w',unit:'г',stock:4},{name:'Гипс',id:'g',stock:22}
  ]});
  assert.match(r.answer,/Воск литьевой — 4 г/);
  assert.doesNotMatch(r.answer,/Гипс/);
  const moves=await askDirect('Движения «Воск» за 7 дней',{inventory_movements:[
    {occurred_at:'2026-12-01T22:00:00Z',label:'Воск',delta:-2,unit:'г',kind:'production'},
    {occurred_at:'2026-12-01T22:00:00Z',label:'Гипс',delta:-5}
  ]});
  assert.match(moves.answer,/02.12.2026 · Воск -2 г/);
  assert.doesNotMatch(moves.answer,/Гипс/);
  const ads=await askDirect('Собери отчёт по рекламе за последние 7 дней',{wb_cards:[],wb_advertising_metrics:[
    {views:20,clicks:4,spend:19,orders:2,currency:'RUB',date:'2026-12-01'}
  ]});
  assert.match(ads.answer,/Расходы 19 RUB/);
  assert.match(ads.answer,/за 1 из 7/);
});
test('Не выдаёт цифры модели без проверки данных',async()=>{
  try {
    let attempts=0;
    mockServer('owner',url=>{
      if(url.includes('rusich_ai_allow_call')) return json(true);
      if(url.includes('api.openai.com')) {attempts++;return json({output_text:'В наличии 999 изделий.'})}
    });
    const r=await (await invoke({action:'chat',question:'Сколько изделий запланировано на следующий год?'})).json();
    assert.equal(attempts,2);
    assert.doesNotMatch(r.answer,/999/);
    assert.match(r.answer,/подтвердить/);
  }finally{globalThis.fetch=originalFetch}
});
test('anonymous and viewer cannot read assistant data or create actions', async () => {
  try {
    let calls = mockServer('viewer');
    assert.equal((await invoke({ action: 'inbox' }, '')).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await invoke({ action: 'confirm', proposal: { kind: 'task', title: 'x' } })).status, 403);
    assert.ok(!calls.some(c => c.url.includes('/tasks')));
  } finally { globalThis.fetch = originalFetch; }
});
test('owner status is verified server-side', async () => {
  try {
    const calls = mockServer();
    const response = await invoke({ action: 'status' });
    assert.deepEqual(await response.json(), { configured: true, provider: 'openai', model: 'gpt-4.1-mini', name: '' });
    assert.ok(calls[0].url.includes('/auth/v1/user'));
    assert.ok(calls[1].url.includes('rusich_app_access'));
  } finally { globalThis.fetch = originalFetch; }
});
test('invalid reminder cannot be written and code requests never execute', async () => {
  try {
    const calls = mockServer();
    assert.equal((await invoke({ action: 'confirm', proposal: { kind: 'reminder', title: 'Test', due_at: '2000-01-01T10:00:00Z' } })).status, 400);
    assert.ok(!calls.some(c => c.url.includes('rusich_ai_reminders')));
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'Change', details: 'Review' } });
    assert.equal(r.status, 200);
    assert.ok(calls.some(c => c.url.includes('rpc/rusich_ai_confirm')));
    assert.ok(!calls.some(c => c.url.includes('/tasks')));
  } finally { globalThis.fetch = originalFetch; }
});
test('chat only sends projected source fields to OpenAI', async () => {
  try {
    let round = 0;
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rusich_ai_allow_call')) return json(true);
      if (url.includes('/employees?')) return json([{ id: '1', name: 'Анна', role: 'admin', pin: 'secret-pin' }]);
      if (url.includes('api.openai.com')) {
        round++;
        return json(round === 1 ? { output: [{ type: 'function_call', call_id: 'c1', name: 'read_data',
          arguments: JSON.stringify({ source: 'employees', from: '', to: '', offset: 0, limit: 10 }) }] }
          : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Готово' }] }] });
      }
    });
    const r = await invoke({ action: 'chat', question: 'Кто работает?' });
    assert.equal((await r.json()).answer, 'Готово');
    const requests = calls.filter(c => c.url.includes('api.openai.com'));
    assert.equal(requests.length, 2);
    assert.ok(!JSON.stringify(requests).includes('secret-pin'));
  } finally { globalThis.fetch = originalFetch; }
});
test('Общий поиск WB отдаёт модели внутренний артикул', async () => {
  try {
    let round = 0;
    const calls = mockServer('owner', url => {
      if (url.includes('rusich_ai_allow_call')) return json(true);
      if (url.includes('/wb_cards?')) return json([{ nm_id: 123, vendor_code: 'EXTERNAL-991' }]);
      if (url.includes('/products?')) return json([{ id: 'p', article: 'К-020', wb_nm_id: 123 }]);
      if (url.includes('/deleted?')) return json([]);
      if (url.includes('api.openai.com')) {
        return json(++round === 1 ? { output: [{ type: 'function_call', call_id: 'article', name: 'read_data',
          arguments: JSON.stringify({ source: 'wb_cards', query: 'К-020', limit: 10 }) }] }
          : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Готово' }] }] });
      }
    });
    assert.equal((await (await invoke({ action: 'chat', question: 'Расскажи о карточке' })).json()).answer, 'Готово');
    const request = JSON.stringify(calls.filter(c => c.url.includes('api.openai.com')));
    assert.match(request, /internal_article.*К-020/);
    assert.doesNotMatch(request, /EXTERNAL-991/);
  } finally { globalThis.fetch = originalFetch; }
});
test('Cloudflare Workers AI uses its account endpoint and keeps app data server-side', async () => {
  const saved = { ...testEnv };
  try {
    delete testEnv.OPENAI_API_KEY;
    testEnv.AI_PROVIDER = 'cloudflare';
    testEnv.CLOUDFLARE_API_TOKEN = 'cloudflare-test-token';
    testEnv.CLOUDFLARE_ACCOUNT_ID = '1234567890abcdef1234567890abcdef';
    let round = 0;
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rusich_ai_allow_call')) return json(true);
      if (url.includes('/accounts/1234567890abcdef1234567890abcdef/ai/v1/responses')) {
        round++;
        assert.equal(new Headers(options.headers).get('authorization'), 'Bearer cloudflare-test-token');
        const request = JSON.parse(options.body);
        assert.equal(request.model, '@cf/openai/gpt-oss-20b');
        assert.equal(request.store, false);
        return json(round === 1 ? { output: [{ type: 'function_call', call_id: 'cf1', name: 'read_data',
          arguments: JSON.stringify({ source: 'products', from: '', to: '', offset: 0, limit: 10 }) }] }
          : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Товаров два' }] }] });
      }
      if (url.includes('/rest/v1/products?')) return json([{ id: '1', name: 'Крест', pin: 'secret-pin' }]);
    });
    const response = await invoke({ action: 'chat', question: 'Сколько изделий?' });
    assert.equal((await response.json()).answer, 'Товаров два');
    const requests = calls.filter(c => c.url.includes('/ai/v1/responses'));
    assert.equal(requests.length, 2);
    assert.ok(!JSON.stringify(requests).includes('secret-pin'));
  } finally {
    for (const key of Object.keys(testEnv)) delete testEnv[key];
    Object.assign(testEnv, saved);
    globalThis.fetch = originalFetch;
  }
});
test('confirmed code changes create a draft PR in the designated repository only', async () => {
  try {
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rpc/rusich_ai_confirm')) return json({ ok: true });
      if (url.includes('api.github.com')) {
        if (url.includes('/pulls?')) return json([]);
        if (url.includes('/git/ref/heads/main')) return json({ object: { sha: 'main-sha' } });
        if (url.includes('/contents/') && options.method === 'PUT') return json({});
        if (url.includes('/contents/') || url.includes('/git/ref/heads/assistant/')) return json({}, 404);
        if (url.includes('/pulls')) return json({ html_url: 'https://github.com/Ilya20012026/jewelry/pull/1' });
        return json({});
      }
    });
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'New screen', details: 'Review', path: 'src/features/new-screen.js',
        base_sha: '', content: 'console.log("hello");' } });
    assert.equal(r.status, 200);
    assert.match((await r.json()).note, /Черновик PR создан/);
    const pr = calls.find(c => c.url.endsWith('/pulls') && c.options.method === 'POST');
    assert.equal(JSON.parse(pr.options.body).draft, true);
    assert.ok(calls.filter(c => c.url.includes('api.github.com')).every(c => c.url.startsWith('https://api.github.com/repos/Ilya20012026/jewelry/')));
    assert.ok(!calls.some(c => c.url.includes('/merge')));
  } finally { globalThis.fetch = originalFetch; }
});
test('protected code paths are rejected before contacting GitHub', async () => {
  try {
    const calls = mockServer();
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'Change auth', path: 'src/features/employees.js', content: 'x' } });
    assert.equal(r.status, 400);
    assert.ok(!calls.some(c => c.url.includes('api.github.com') || c.url.includes('rpc/rusich_ai_confirm')));
  } finally { globalThis.fetch = originalFetch; }
});

test('Индивидуальные права ИИ проверяются для личных запросов и чатов',async()=>{
  try{
    mockMention({tabs:['chat']});
    for(const action of ['staff_chat','team_name','mention','confirm']) assert.equal((await invoke({action})).status,403);
    mockMention({tabs:['ai']});
    assert.equal((await invoke({action:'mention',message_id:'m_123'})).status,403);
    assert.equal((await invoke({action:'confirm'})).status,403);
    assert.match((await (await invoke({action:'staff_chat',question:'привет'})).json()).answer,/Здравствуйте/);
    assert.match((await (await invoke({action:'staff_chat',question:'что сейчас в производстве'})).json()).answer,/Нет доступа/);
  }finally{globalThis.fetch=originalFetch}
});
