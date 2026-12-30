const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const accounting = require('../src/domain/accounting.js');

function createAppContext(data, fields = {}) {
  const elements = new Map();
  const context = {
    data,
    RusichAccounting: accounting,
    formFields: fields,
    alerts: [],
    toasts: [],
    saves: 0,
    confirms: 0,
    confirm: () => { context.confirms++; return true; },
    alert: message => { context.alerts.push(String(message)); },
    showToast: (message, type) => context.toasts.push({ message, type }),
    save: () => { context.saves++; },
    renderBatches() {}, renderStock() {}, renderArchive() {}, renderSupplies() {}, renderChats() {}, renderCalendar() {},
    setTimeout() {},
    uid: (() => { let id = 1000; return () => ++id; })(),
    getCurrentUser: () => ({ id: 'admin', name: 'Администратор', role: 'admin' }),
    addNotification() {},
    fmt: (value, digits = 2) => (Number(value) || 0).toFixed(digits),
    escapeHtml: value => String(value == null ? '' : value),
    sortByArticle: () => 0,
    matById(id) { return data.materials.find(material => String(material.id) === String(id)); },
    markDeleted(target, table, id) {
      target.deleted ||= {};
      target.deleted[table] ||= [];
      target.deleted[table].push(String(id));
      target[table] = target[table].filter(item => String(item.id) !== String(id));
    },
    document: {
      getElementById(id) {
        if(id==='sup_carrier') return null;
        if (!elements.has(id)) elements.set(id, { value: '', innerHTML: '', textContent: '', style: {}, files: [] });
        const element = elements.get(id);
        if (Object.hasOwn(fields, id)) element.value = fields[id];
        return element;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
    console,
  };
  vm.createContext(context);
  return context;
}

function loadFeature(context, filename) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'features', filename), 'utf8');
  vm.runInContext(source, context, { filename });
}

test('Ручная работа фиксируется при запуске и начисляется по фактическому количеству', () => {
  const settings = { production_manual_rate: 20 };
  const product = { id: 'p', name: 'Крест', normProc: 1, matProc: 'deleted' };
  const data = { products: [product], settings: [settings], batches: [], groups: [], tasks: [], materials: [] };
  const c = createAppContext(data);
  loadFeature(c,'batches.js');
  c.renderBatches = () => {};
  c.recordProduction({ title: 'Пробный запуск', items: [{ productId:'p', qty: 3 }], fulfillment:'fbo' });
  const batch = data.batches[0];
  settings.production_manual_rate = 100;
  batch.stage = 5;
  c.completeStageN(batch.id, 5);
  assert.equal(batch.stageCosts[5], 60);
  assert.equal(batch.stage, 5.5);
  assert.equal(batch.stages.production.fulfillment, 'fbo');
});

test('Общая опока списывает материалы один раз, включая прокалку и литьё', () => {
  const product = (id, qty) => ({ id, qty, groupId: 'g', stage: 2, stageCosts: {},
    stages: { 1: { waxUsed: qty, waxDensity: 1 }, 2: {}, 3: {}, 4: {}, production: {} } });
  const a = product('a', 2);
  const b = product('b', 3);
  b.photoMetal = 'https://test.invalid/casting.jpg';
  const materials = ['formomass','water','energy','metal'].map((type, i) => ({
    id: i + 1, type, unit: ['г','мл','кВт·ч','г'][i], stock: 100, price: 1
  }));
  const c = createAppContext({ materials, batches: [a, b],
    opokas: [{ id: 1, mass: 10, water: 5, gating_weight: 1 }],
    cycles: [{ id: 1, hours: 2, kw: 2, matEnergy: 3 }]
  }, { s2_opoka_a: 1, s2_mat_mass_a: 1, s2_mat_water_a: 2, flasks_a: 1,
       s3_b: 1, cycles_b: 1, s4_used_b: 30, s4_ret_b: 5, s4_mat_metal_b: 4 });
  loadFeature(c,'batches.js');
  c.renderBatches = () => {};
  c.document.getElementById('flask_peer_a_b').checked = true;
  c.completeStage2('a');
  c.completeStage2('b');
  assert.deepEqual([a.stageCosts[2], b.stageCosts[2]], [6, 9]);
  c.completeStage3('b');
  c.completeStage3('b');
  assert.deepEqual([a.stageCosts[3], b.stageCosts[3]], [1.6, 2.4]);
  const photo = b.photoMetal; b.photoMetal = '';
  c.completeStage4('b');
  assert.equal(materials[3].stock,100);
  b.photoMetal = photo;
  c.completeStage4('b');
  c.completeStage4('b');
  assert.deepEqual([a.stage, b.stage, a.stageCosts[4], b.stageCosts[4]], [5, 5, 10, 15]);
  assert.deepEqual(materials.map(row => row.stock), [90, 95, 96, 75]);
});

test('Брак возвращает металл, сохраняет расходы и удерживает выпуск до переделки', () => {
  const batch = {
    id: 'b', productId: 'p', stage: 7.5, qty: 10,
    stages: { 4: { metalId: 'm', net: 50 }, 8: {}, production: { target: 10, packed: 0, pending: 0, runs: [] } },
    stageCosts: { 2: 100, 4: 250, 7: 50 }
  };
  const metal = { id: 'm', type: 'metal', unit: 'г', stock: 100 };
  const data = { products: [{ id: 'p', name: 'Крест' }], batches: [batch], materials: [metal], stock: [] };
  const fields = { qc_rejected_b: 5, qc_metal_b: 10 };
  const c = createAppContext(data, fields);
  loadFeature(c, 'batches.js');
  c.renderBatches = () => {};
  c.completeStageN('b', 7.5);
  assert.equal(batch.stage, 7.5);
  assert.equal(metal.stock, 100);
  batch.stages[7.5] = { photo: 'https://example.test/quality.jpg' };
  c.completeStageN('b', 7.5);
  c.completeStageN('b', 8);
  assert.equal(batch.stage, 1);
  assert.equal(batch.qty, 5);
  assert.equal(batch.totalCost, 350);
  assert.equal(metal.stock, 110);
  assert.equal(data.stock.length, 0);
  batch.stage = 7.5;
  fields.qc_rejected_b = fields.qc_metal_b = 0;
  batch.stageCosts[2] = 50;
  c.completeStageN('b', 7.5);
  c.completeStageN('b', 8);
  c.completeStageN('b', 8);
  assert.equal(data.stock.length, 1);
  assert.equal(data.stock[0].remaining, 10);
  assert.equal(data.stock[0].costPerUnit, 40);
  assert.equal(batch.stages.production.runs[0].stages[7.5].rejected, 5);
});

test('Отдельные партии, работа и брак при выпуске, защита от повторного выпуска',()=>{
  const data={products:[{id:'p',name:'Кольцо'}],stock:[],tasks:[],
    batches:['a','b','c'].map(id=>({id,productId:'p',stage:8,qty:3,stages:{8:{}},stageCosts:{1:20}}))};
  const ctx=createAppContext(data,{reject_a:1,labour_a:5,overhead_a:2,reject_c:3});
  loadFeature(ctx,'batches.js');
  ctx.renderBatches=()=>{};
  for(const id of ['a','b','c','a']) ctx.completeStageN(id,8);
  assert.deepEqual(data.stock.map(r=>[r.batchId,r.remaining,r.remainingValue]),[['a',2,27],['b',3,20]]);
  assert.equal(data._syncMoves.length,2);
  assert.equal(data.batches[2].stages[8].good,0);
  assert.equal(data.batches[2].totalCost,20);
});

test('Комплектация списывает выбранные упаковку и шнурок только при наличии обоих', () => {
  const packaging = { id: 'pack', type: 'packaging', unit: 'шт', stock: 5, price: 2 };
  const lace = { id: 'lace', type: 'consumable', unit: 'шт', stock: 1, price: 3 };
  const batch = {
    id: 'b', productId: 'p', stage: 8, qty: 2, stageCosts: {},
    stages: { 8: {}, production: { target: 2, packed: 0, pending: 0, runs: [] } }
  };
  const data = { products: [{ id: 'p', name: 'Крест' }], batches: [batch], materials: [packaging, lace], stock: [] };
  const c = createAppContext(data, { package_material_b: 'pack', lace_material_b: 'lace' });
  loadFeature(c, 'batches.js');
  c.renderBatches = () => {};
  Object.assign(c.document.getElementById('package_needed_b'), { type: 'checkbox', checked: true });
  c.document.getElementById('lace_needed_b').checked = true;
  c.completeStageN('b', 8);
  assert.equal(packaging.stock, 5);
  assert.equal(data.stock.length, 0);
  lace.stock = 2;
  c.completeStageN('b', 8);
  assert.deepEqual([packaging.stock, lace.stock, data.stock[0].costPerUnit], [3, 0, 5]);
});

test('Пересчёт партии сохраняет копейки, дробные изделия запрещены',()=>{
  const lot={remaining:3,remainingValue:10,costPerUnit:3.333333};
  assert.equal(accounting.countLine('stock',lot,2).total,6.67);
  assert.equal(accounting.countLine('stock',lot,0).change,-10);
  assert.equal(accounting.countLine('stock',lot,1.5),null);
  assert.equal(accounting.countLine('stock',lot,''),null);
});

test('closing a group cannot receive a finished batch a second time after stock was issued', () => {
  const batch = { id: 1, groupId: 2, qty: 3, finished: true, stage: 9, stageCosts: { 1: 30 } };
  const data = { batches: [batch], groups: [{ id: 2, title: 'Группа' }], stock: [], tasks: [], employees: [] };
  const context = createAppContext(data);
  loadFeature(context, 'batches.js');
  context.renderBatches = () => {};
  context.finishGroup(2);
  assert.equal(data.stock.length, 0);
  assert.equal(batch.totalCost, 30);
});

test('closing a group cannot bypass unfinished material-consuming stages', () => {
  const batch = { id: 1, groupId: 2, qty: 3, finished: false, stage: 4, stageCosts: { 1: 30 } };
  const data = { batches: [batch], groups: [{ id: 2, title: 'Группа' }], stock: [], tasks: [], employees: [] };
  const context = createAppContext(data);
  loadFeature(context, 'batches.js');
  context.finishGroup(2);
  assert.equal(batch.finished, false);
  assert.equal(data.stock.length, 0);
  assert.equal(context.saves, 0);
});

test('casting stage deducts gross metal, returns the unused amount, and costs only consumed metal', () => {
  const batch = { id: 1, productId: 7, productName: 'Кольцо', qty: 1, stage: 4, photoMetal:'casting.jpg', stages: { 4: {} }, stageCosts: {} };
  const metal = { id: 2, name: 'Золото', stock: 100, price: 50, infinite: false };
  const context = createAppContext({ batches: [batch], products: [], materials: [metal], stock: [], groups: [], tasks: [], employees: [] }, {
    's4_used_1': '10', 's4_ret_1': '2', 's4_mat_metal_1': '2',
  });
  loadFeature(context, 'batches.js');

  context.completeStage4(1);

  assert.equal(metal.stock, 92);
  assert.equal(batch.stageCosts[4], 400);
  assert.equal(batch.stage, 5);
  assert.equal(batch.stages[4].metalUsed, 10);
  assert.equal(batch.stages[4].metalReturned, 2);
});

test('casting refuses insufficient gross metal even when net consumption would fit', () => {
  const batch = { id: 1, productId: 7, productName: 'Кольцо', qty: 1, stage: 4, photoMetal:'casting.jpg', stages: { 4: {} }, stageCosts: {} };
  const metal = { id: 2, name: 'Золото', stock: 8, price: 50, infinite: false };
  const context = createAppContext({ batches: [batch], products: [], materials: [metal], stock: [], groups: [], tasks: [], employees: [] }, {
    's4_used_1': '10', 's4_ret_1': '5', 's4_mat_metal_1': '2',
  });
  loadFeature(context, 'batches.js');

  context.completeStage4(1);

  assert.equal(metal.stock, 8);
  assert.equal(batch.stage, 4);
  assert.equal(batch.stageCosts[4], undefined);
});

test('flask completion is atomic when water is insufficient', () => {
  const batch = { id: 1, productId: 7, productName: 'Кольцо', qty: 1, stage: 2, stages: { 2: {} }, stageCosts: {} };
  const materials = [
    { id: 2, name: 'Формомасса', stock: 20, price: 3, infinite: false },
    { id: 3, name: 'Вода', stock: 2, price: 0.1, infinite: false },
  ];
  const context = createAppContext({ batches: [batch], products: [], materials, opokas: [{ id: 4, mass: 10, water: 5 }], stock: [], groups: [], tasks: [], employees: [] }, {
    's2_opoka_1': '4', 's2_mat_mass_1': '2', 's2_mat_water_1': '3',
  });
  loadFeature(context, 'batches.js');

  context.completeStage2(1);

  assert.equal(materials[0].stock, 20);
  assert.equal(materials[1].stock, 2);
  assert.equal(batch.stage, 2);
  assert.equal(batch.stageCosts[2], undefined);
});

test('carrier snapshot, calendar and freight stay separate from inventory across lots',()=>{
  const carrier={id:7,name:'ТК',contact_person:'Ольга',phone:'+7 999 1234567'};
  const data={contractors:[carrier],employees:[],supplies:[],tasks:[],archive:[],chats:[],stock:[
    {id:'a',batchId:'A',productName:'Крест',remaining:3,remainingValue:100,costPerUnit:33.333333},
    {id:'b',batchId:'B',productName:'Кольцо',remaining:1,costPerUnit:10}
  ]};
  const c=createAppContext(data);
  loadFeature(c,'supplies.js');
  const date='2026-12-24';
  assert.throws(()=>c.supplyTransport(date,7,'2026-12-23'),/раньше/);
  assert.throws(()=>c.supplyTransport(date,9),/не найден/);
  for(const amount of ['-2','1.123','12 34','NaN'])assert.throws(()=>c.supplyFreight(amount));
  assert.equal(c.supplyFreight('0'),0);
  assert.equal(c.supplyFreight(''),null);
  const s=c.recordSupply({title:'WB FBO',date,arrival_date:'2026-12-28',carrier_id:'7',
    transport_cost:'1 250,50',counterparty:{id:1,name:'WB'},items:['a','a','b'].map(stockId=>({stockId,qty:1}))});
  carrier.phone='';
  assert.equal(s.carrier_phone,'+7 999 1234567');
  assert.equal(s.carrier_contact,'Ольга');
  assert.equal(s.counterparty_name,'WB');
  assert.equal(data.tasks[0].date_end,'2026-12-28');
  const original={...s};
  const edit=(row,tk,end,price)=>c.updateSupplyDelivery(row,date,tk,end,price);
  assert.throws(()=>edit(s,'7','2026-12-23','2'),/раньше/);
  assert.throws(()=>edit(s,'7','','-1'));
  assert.deepEqual({...s},original);
  c.updateSupplyDelivery(s,'2026-12-25','7','','');
  assert.equal(s.carrier_phone,'+7 999 1234567');
  assert.equal(data.tasks[0].date_end,'2026-12-25');
  assert.equal(s.transport_cost,null);
  assert.equal(c.plannedSupplyCost(s.items),76.67);
  assert.equal(data.stock[0].remainingValue,100);
  c.finishSupply(s.id);
  assert.throws(()=>edit(original,'7','','3'),/изменилась/);
  const ledger=JSON.stringify([data.stock,data.archive,s.items]);
  edit(s,'','2026-12-26','0');
  assert.equal(s.transport_cost,0);
  assert.equal(s.carrier_name,null);
  assert.ok(!data.tasks[0].note.includes('ТК'));
  edit(s,'7','2026-12-29','1 250,50');
  assert.equal(data.tasks[0].done,true);
  assert.equal(data.tasks[0].date_end,'2026-12-29');
  assert.equal(s.status,'done');
  assert.equal(JSON.stringify([data.stock,data.archive,s.items]),ledger);
  assert.equal(c.canEditDelivery({wbOrderId:'111'}),false);
  assert.equal(c.canEditDelivery({status:'cancelled'}),false);
  assert.equal(s.goods_cost,76.67);
  assert.equal(s.items[2].batchId,'B');
  assert.equal(data.stock[0].remainingValue,33.33);
  assert.match(c.supplyTransportSummary(s),/1\s327,17/);
});

test('supply completion aggregates duplicate rows, preserves final-unit cost, and writes a ledger row', () => {
  const stock = { id: 'stock-1', productId: 7, productName: 'Кольцо', batchId: 'b1', remaining: 2, costPerUnit: 12.34 };
  const supply = { id: 's1', title: 'Поставка', status: 'new', items: [{ stockId: 'stock-1', qty: 1 }, { stockId: 'stock-1', qty: 1, productName: 'Кольцо' }] };
  const data = { stock: [stock], supplies: [supply], tasks: [], employees: [], chats: [], archive: [] };
  const context = createAppContext(data);
  loadFeature(context, 'supplies.js');

  context.finishSupply('s1');

  assert.equal(data.stock.length, 0);
  assert.deepEqual(data.deleted.stock, ['stock-1']);
  assert.equal(supply.status, 'done');
  assert.equal(data.archive.length, 2);
  assert.equal(data.archive[0].cost, 12.34);
  assert.equal(data.archive[1].cost, 12.34);
  context.finishSupply('s1');
  assert.equal(data.archive.length, 2);
});

test('ФБО списывает изделия только при передаче с накладной, приёмка закрывает задачу', async () => {
  const lot = { id: 'lot', productId: 'p', productName: 'Крест', batchId: 'b', remaining: 5, costPerUnit: 100 };
  const supply = {
    id: 's', fulfillment: 'fbo', status: 'box', carrier_id: 'tc', photoBox: 's/box',
    items: [{ stockId: 'lot', qty: 3 }], transport_cost: 300
  };
  const task = { supplyId: 's', done: false };
  const data = { stock: [lot], supplies: [supply], tasks: [task], archive: [] };
  const c = createAppContext(data);
  c.navigator = { onLine: true };
  loadFeature(c, 'supplies.js');
  c.renderSupplies = () => {};
  c.finishSupply('s');
  assert.equal(lot.remaining, 5);
  await c.finishSupply('s', 's/waybill');
  assert.equal(supply.status, 'transit');
  assert.equal(task.done, false);
  assert.equal(lot.remaining, 2);
  assert.equal(supply.goods_cost, 300);
  c.finishSupply('s', 's/waybill');
  c.deleteSupply('s');
  await c.receiveFboSupply('s');
  await c.receiveFboSupply('s');
  assert.equal(supply.status, 'done');
  assert.equal(task.done, true);
  assert.equal(lot.remaining, 2);
  assert.equal(data.archive.length, 1);
});

test('supply completion rejects aggregate overdraw before changing stock', () => {
  const stock = { id: 'stock-1', productName: 'Кольцо', batchId: 'b1', remaining: 1, costPerUnit: 12.34 };
  const supply = { id: 's1', title: 'Поставка', status: 'new', items: [{ stockId: 'stock-1', qty: 0.75 }, { stockId: 'stock-1', qty: 0.75 }] };
  const data = { stock: [stock], supplies: [supply], tasks: [], employees: [], chats: [], archive: [] };
  const context = createAppContext(data);
  loadFeature(context, 'supplies.js');

  context.finishSupply('s1');

  assert.equal(stock.remaining, 1);
  assert.equal(supply.status, 'new');
  assert.equal(data.archive.length, 0);
  assert.equal(context.confirms, 0);
});

test('group completion preflights every batch before changing any batch or stock row', () => {
  const batches = [
    { id: 1, productId: 7, productName: 'Кольцо', qty: 2, stage: 9, finished: false, stageCosts: { 1: 10 }, groupId: 'g1' },
    { id: 2, productId: 8, productName: 'Серьги', qty: 0, stage: 3, finished: false, stageCosts: { 1: 5 }, groupId: 'g1' },
  ];
  const group = { id: 'g1', title: 'Тест' };
  const data = { batches, groups: [group], stock: [], tasks: [], employees: [], products: [] };
  const context = createAppContext(data);
  loadFeature(context, 'batches.js');

  context.finishGroup('g1');

  assert.equal(batches[0].finished, false);
  assert.equal(batches[0].totalCost, undefined);
  assert.equal(data.stock.length, 0);
  assert.equal(batches[1].stage, 3);
  assert.match(context.alerts[0], /завершите все этапы/);
});

test('deleting a draft supply never adds units back to stock', () => {
  const stock = { id: 'stock-1', productName: 'Кольцо', remaining: 4, costPerUnit: 10 };
  const supply = { id: 's1', status: 'sent', items: [{ stockId: 'stock-1', qty: 2 }] };
  const data = { stock: [stock], supplies: [supply], tasks: [] };
  const context = createAppContext(data);
  loadFeature(context, 'supplies.js');

  context.deleteSupply('s1');

  assert.equal(stock.remaining, 4);
  assert.deepEqual(data.supplies, []);
  assert.deepEqual(data.deleted.supplies, ['s1']);
});

test('manual product issue rejects fractional jewelry units', () => {
  const stock = { id: 'stock-1', productName: 'Кольцо', remaining: 4, costPerUnit: 10 };
  const context = createAppContext({ stock: [stock], archive: [] }, { w_qty: '1.5', w_price: '20' });
  context.writeOffStockId = 'stock-1';
  loadFeature(context, 'inventory.js');

  context.writeOff();

  assert.equal(stock.remaining, 4);
  assert.equal(context.data.archive.length, 0);
  assert.match(context.alerts[0], /целым положительным/);
});

test('Партия сохраняет нормы, учитывает две опоки, два цикла, возврат, брак и отгрузку без повторного списания',()=>{
  const product={id:7,name:'Крест',normWax:1,matWax:1,matProc:6,normProc:0.1,matPack:7,normPack:1};
  const materials=['wax','formomass','water','energy','metal','consumable','packaging'].map((type,i)=>({
    id:i+1,type,name:type,unit:['г','г','г','кв.ч','г','г','Шт.'][i],price:1,stock:100
  }));
  const data={materials,products:[product],batches:[],groups:[],tasks:[],employees:[],stock:[],archive:[],supplies:[],chats:[],
    opokas:[{id:1,mass:10,water:3,gating_weight:1}],cycles:[{id:1,kw:2,hours:3,matEnergy:4}]};
  const c=createAppContext(data);
  loadFeature(c,'batches.js');loadFeature(c,'supplies.js');
  c.renderBatches=c.renderSupplies=()=>{};
  assert.equal(c.estimateCastingWeight(4.5,0.9,10),50);
  assert.equal(c.estimateCastingWeight(5,0,10),null);
  assert.throws(()=>c.recordProduction({dateStart:'2026-12-19',items:[{productId:7,qty:3},{productId:8,qty:1}]}),/не найдено/);
  assert.equal(data.tasks.length+data.batches.length+data.groups.length,0);
  c.recordProduction({title:'Тест',items:[{productId:7,productName:'Крест',qty:3}]});
  const b=data.batches[0],id=b.id;
  Object.assign(b,{photoWax:'wax.jpg',photoMetal:'casting.jpg'});
  // Records opened before v.3 still use the legacy packaging workflow.
  delete b.stages.production;
  product.normProc=10;
  for(const [k,v] of Object.entries({s1_wax:1,s1:3,s2_opoka:1,s2_mat_mass:2,s2_mat_water:3,flasks:2,s3:1,cycles:2,s4_mat_metal:5,s4_used:10,s4_ret:2,reject:1,labour:8,overhead:1})) c.formFields[k+'_'+id]=String(v);
  for(const n of [1,2,3,4]) c['completeStage'+n](id);
  for(const n of [5,5.5,6,7,7.5,8]) c.completeStageN(id,n);
  assert.equal(b.finished,true,JSON.stringify([c.alerts,c.toasts]));
  assert.deepEqual(materials.map(r=>r.stock),[97,80,94,88,92,99.7,98]);
  assert.equal(b.stages[4].consumption[0].qty,8);
  assert.equal(b.totalCost,60.3);
  assert.equal(data.stock[0].remaining,2);
  data.supplies.push({id:'s',items:[{stockId:data.stock[0].id,qty:1}],status:'sent'});
  c.finishSupply('s');c.finishSupply('s');
  assert.equal(data.stock[0].remaining,1);
  assert.equal(data.stock[0].remainingValue,30.15);
  assert.equal(data.archive.length,1);
  assert.equal(data.archive[0].cost,30.15);
  assert.deepEqual(materials.map(r=>r.stock),[97,80,94,88,92,99.7,98]);
  assert.equal(accounting.lotLabel(data,data.stock[0]),'Крест · metal');
  materials.push({id:8,type:'metal',unit:'г',price:3,name:'Серебро',stock:40});
  product.matMetal=5;
  c.recordProduction({title:'Другая партия',items:[{productId:7,productName:'Крест',qty:2}]});
  const second=data.batches[1];
  Object.assign(second,{photoWax:'wax.jpg',photoMetal:'casting.jpg'});
  assert.equal(second.stages[1].recipe.matMetal,undefined);
  for(const [k,v] of Object.entries({s1_wax:1,s1:2,s2_opoka:1,s2_mat_mass:2,s2_mat_water:3,flasks:1,s3:1,cycles:1,s4_mat_metal:'',s4_used:12,s4_ret:3,reject:0,labour:0,overhead:0})) c.formFields[k+'_'+second.id]=String(v);
  for(const n of [1,2,3,4]) c['completeStage'+n](second.id);
  assert.equal(second.stage,4);
  assert.equal(materials[4].stock,92);
  c.formFields['s4_mat_metal_'+second.id]='8';
  c.completeStage4(second.id);
  for(const n of [5,5.5,6,7,7.5,8]) c.completeStageN(second.id,n);
  assert.equal(second.finished,true);
  assert.equal(second.totalCost,71);
  assert.deepEqual(materials.map(m=>m.stock),[94,70,91,82,92,79.7,96,31]);
  assert.equal(accounting.lotLabel(data,data.stock[1]),'Крест · Серебро');
  data.supplies.push({id:'s2',items:[{stockId:data.stock[1].id,qty:2}],status:'sent'});
  c.finishSupply('s2');
  assert.equal(data.stock.length,1);
  assert.equal(data.stock[0].remainingValue,30.15);
  assert.equal(data.archive[1].cost,71);
});

test('К-001 · удалённая операция заменяется только после подтверждения для выбранной партии',()=>{
  const b={id:81,productId:3,stage:5,qty:1,stages:{1:{recipe:{normProc:1,matProc:123}},5:{}},stageCosts:{4:21}};
  const data={products:[{id:3,name:'Крест'}],batches:[b],materials:[{id:12,name:'Ручная работа',unit:'шт.',price:15,infinite:true,stock:999999}],employees:[]};
  const c=createAppContext(data);
  loadFeature(c,'batches.js');
  c.renderBatches=()=>{};
  c.completeStageN(81,5);
  assert.equal(b.stage,5);
  c.formFields.replacement_81='12';c.formFields.replacement_norm_81='1';
  c.confirm=()=>false;c.completeStageN(81,5);
  assert.equal(b.stage,5);
  c.confirm=()=>true;c.completeStageN(81,5);c.completeStageN(81,5);
  assert.equal(b.stage,5.5);
  assert.equal(b.totalCost,36);
  assert.equal(b.stages[5].replacement.previousId,123);
  assert.equal(b.stages[5].consumption.length,1);
  assert.equal(data.materials[0].stock,999999);
  assert.equal(b.stages[1].recipe.matProc,123);
});

test('Удаление задания сохраняет историю, чужие планы и общую запись до последней партии',async()=>{
  const data={groups:[{id:'g',title:'Тест'}],tasks:[{id:7,note:'Создано из раздела Партии'},{id:8,title:'Тест'}],
    batches:[1,2].map(id=>({id,groupId:'g',calTaskId:7,stage:1,stages:{1:{done:false}},stageCosts:{}}))};
  const c=createAppContext(data);
  loadFeature(c,'batches.js');
  c.renderBatches=()=>{};
  const admin=c.getCurrentUser;
  c.getCurrentUser=()=>({role:'employee'});
  await c.deleteGroup('g');
  c.getCurrentUser=admin;
  const second=data.batches[1];
  second.stages[1].consumption=[{qty:1}];
  await c.deleteGroup('g');
  assert.equal(c.saves,0);
  assert.equal(data.batches.length,2);
  delete second.stages[1].consumption;
  data.stock=[{batchId:'2'}];
  await c.deleteGroup('g');
  assert.equal(c.saves,0);
  data.stock=[];
  await c.deleteBatch('1');
  assert.equal(data.batches.length,1);
  assert.equal(data.groups.length,1);
  assert.equal(data.tasks.length,2);
  await c.deleteBatch('2');
  assert.deepEqual(data.deleted,{batches:['1','2'],groups:['g'],tasks:['7']});
  assert.equal(data.tasks[0].id,8);
  assert.equal(c.saves,2);
});

test('FBS · дефицит, выпуск, брак, резерв, отмена, себестоимость и повторная отгрузка',()=>{
  for (const good of [15,13]) {
    const order=n=>({id:-n,wbOrderId:String(n),wbArticle:'K-001',status:'new',items:[{qty:1}]});
    const lot=(id,n)=>({id,productId:'p1',remaining:n,costPerUnit:10,remainingValue:10*n,productName:'Крест'});
    const data={products:[{id:'p1',article:'К-001'}],stock:[lot('old',1)],batches:[{qty:15,productId:'p1'}],
      supplies:[order(1),order(2)],tasks:[],archive:[],chats:[],employees:[]};
    const c=createAppContext(data);
    loadFeature(c,'../domain/wb-ledger.js');loadFeature(c,'supplies.js');
    c.renderSupplies=()=>{};
    const balance=()=>c.fbsBalances().get('p1');
    assert.equal(balance().free,-1);
    assert.equal(balance().planned,15);
    assert.equal(c.fbsAllows([{stockItem:data.stock[0],qty:1}]),false);
    c.shipFbsSupply(-1);
    assert.equal(data.archive.length,0);
    vm.runInContext("for(const id of ['1','2']) fbsChecks.set(id,{phase:'active',updated_at:new Date().toISOString()})",c);
    c.shipFbsSupply(-1); c.shipFbsSupply(-1);
    assert.equal(balance().free,-1);
    c.shipFbsSupply(-2);
    assert.equal(data.archive.length,1);
    data.stock.push(lot('new',good)); data.batches[0].finished=true;
    assert.equal(balance().free,good-1);
    data.supplies[1].status='cancelled';
    assert.equal(c.fbsBalances().size,0);
    data.supplies[1].status='new';
    c.shipFbsSupply(-2);
    assert.equal(data.archive.length,2);
    assert.equal(data.stock[0].remaining,good-1);
    assert.equal(data.stock[0].remainingValue,(good-1)*10);
    assert.equal(c.fbsBalances().size,0);
  }
});

test('Сквозной цикл v.3: общая опока, переделка, ФБС и полная поставка ФБО', async () => {
  const products = [
    {id:'a', article:'К-001', name:'Крест', normWax:1, matWax:'wax',
      extra_materials:[{materialId:'lace',perUnit:1}]},
    {id:'b', article:'К-002', name:'Кулон', normWax:1, matWax:'wax'},
  ];
  const materials = [
    ['wax','wax','г'], ['plaster','formomass','г'], ['water','water','мл'],
    ['power','energy','кВт·ч'], ['metal','metal','г'], ['other','metal','г'], ['lace','consumable','шт'],
  ].map(([id,type,unit]) => ({id,type,unit,name:id,price:id==='lace'?2:1,stock:100,density:1,infinite:id==='power'}));
  const carrier = {id:'tc',name:'Перевозчик',phone:'+70000000000'};
  const data = {
    products, materials, contractors:[carrier], settings:[{production_manual_rate:2}],
    opokas:[{id:'flask',name:'85 × 180',mass:10,water:5,gating_weight:5}],
    cycles:[{id:'cycle',name:'Полный цикл',hours:2,kw:2,matEnergy:'power'}],
    batches:[], groups:[], tasks:[], employees:[{id:'qc',name:'Проверяющий'}], chats:[], archive:[],
    stock:[{id:'old',productId:'a',productName:'Крест',batchId:'old',remaining:1,costPerUnit:10,remainingValue:10}],
    supplies:[1,2].map(n => ({id:-n,wbOrderId:String(n),wbArticle:'К-001',status:'new',items:[{qty:1}]})),
  };
  const c = createAppContext(data);
  for (const feature of ['../domain/wb-ledger.js','batches.js','supplies.js']) loadFeature(c,feature);
  c.renderBatches = c.renderSupplies = () => {};
  c.navigator = {onLine:true};
  const uploaded = [];
  c.crypto = {randomUUID: () => 'proof-' + uploaded.length};
  c.initCloud = async () => ({storage:{from: bucket => ({upload: async key => {
    assert.equal(bucket,'rusich-supply-proof'); uploaded.push(key); return {};
  }})}});
  let picker;
  c.document.createElement = () => picker = {files:[{type:'image/jpeg',size:64}],click(){}};
  const lot = batch => data.stock.find(row => row.batchId === String(batch.id));
  const material = id => materials.find(row => row.id===id);
  const set = (batch, fields) => {
    for (const [key,value] of Object.entries(fields)) c.formFields[key+'_'+batch.id] = String(value);
  };
  function wax(batch, grams = batch.qty) {
    set(batch,{s1_wax:'wax',s1:grams});
    batch.photoWax = 'wax.jpg';
    c.completeStage1(batch.id);
  }
  function form(batch) {
    set(batch,{s2_opoka:'flask',s2_mat_mass:'plaster',flasks:1,s3:'cycle',cycles:1});
    c.completeStage2(batch.id);
    c.completeStage3(batch.id);
  }
  function cast(batch, used, returned, metal = 'metal', commonLoss = 0) {
    set(batch,{s4_mat_metal:metal,s4_used:used,s4_ret:returned,s4_common_loss:commonLoss});
    batch.photoMetal = 'casting.jpg';
    c.completeStage4(batch.id);
  }
  function throughCoating(batch) {
    for (const stage of [5,5.5,6,7]) c.completeStageN(batch.id,stage);
  }
  const start = (title, fulfillment, rows) => c.recordProduction({
    title, fulfillment, qualityReviewerId:'qc', items:rows.map(([product,qty]) => ({productId:product.id,productName:product.name,qty})),
  });
  start('ФБО','fbo',[[products[0],2],[products[1],3]]);
  start('ФБС','fbs',[[products[0],2]]);
  const [a,b,fbs] = data.batches;
  products[0].extra_materials[0].perUnit = 5;
  c.completeStage1(a.id);
  assert.match(c.alerts.at(-1), /фото восковок/);
  assert.equal(material('wax').stock,100);
  const balance = () => c.fbsBalances().get('a');
  assert.deepEqual([balance().physical,balance().planned,balance().reserved,balance().free],[1,2,2,-1]);
  wax(a); wax(b,8);
  c.document.getElementById('flask_peer_'+a.id+'_'+b.id).checked = true;
  material('wax').stock = 4;
  form(a);
  assert.deepEqual([a.stage,b.stage,material('plaster').stock,material('water').stock],[2,2,100,100]);
  material('wax').stock = 95;
  form(a);
  assert.deepEqual([a.stageCosts[2],b.stageCosts[2],a.stageCosts[3],b.stageCosts[3]],[8,12,1.6,2.4]);
  assert.deepEqual(['wax','plaster','water','power'].map(id=>material(id).stock),[90,90,95,100]);
  cast(b,30,5,'metal',25.001);
  assert.deepEqual([a.stage,b.stage,material('metal').stock],[4,4,100]);
  cast(b,30,5,'metal',10);
  assert.deepEqual([a.stageCosts[4],b.stageCosts[4],material('metal').stock],[8,17,75]);
  assert.deepEqual([a,b].map(row=>[row.stages[4].net,row.stages[4].commonMetalLoss,row.stages[4].commonMetalLossCost]),[[8,4,4],[17,6,6]]);
  assert.deepEqual(data._syncMoves.filter(row=>row.key==='metal').map(row=>[row.delta,row.value]),[[-30,-30],[5,5]]);
  const owner=c.getCurrentUser;
  c.completeStageN(a.id,5);
  c.getCurrentUser=()=>({id:'worker',role:'master'});
  c.completeStageN(a.id,5.5);
  assert.equal(a.stage,5.5);
  c.getCurrentUser=()=>({id:'qc',role:'master'});
  c.completeStageN(a.id,5.5);
  assert.equal(a.stages[5.5].operatorId,'qc');
  for (const stage of [6,7]) c.completeStageN(a.id,stage);
  c.getCurrentUser=owner;
  throughCoating(b);
  set(a,{qc_rejected:1,qc_metal:2});
  c.completeStageN(a.id,7.5);
  assert.equal(a.stage,7.5);
  a.stages[7.5] = {photo:'test-proof.jpg'};
  set(a,{qc_metal:5});
  c.completeStageN(a.id,7.5);
  assert.deepEqual([a.stage,material('metal').stock],[7.5,75]);
  set(a,{qc_metal:2});
  c.completeStageN(a.id,7.5);
  assert.deepEqual([a.stages[4].net,a.stages[4].commonMetalLoss,a.stageCosts[4]],[6,4,6]);
  c.completeStageN(a.id,8);
  c.completeStageN(b.id,7.5);
  c.completeStageN(b.id,8);
  assert.deepEqual([a.stage,a.qty,a.totalCost,material('metal').stock,lot(b).remainingValue,material('lace').stock],[1,1,23.6,77,45.4,99]);
  assert.equal(lot(a),undefined);
  assert.equal(c.fbsAllows([{stockItem:lot(b),qty:3}],'fbo'),false);
  assert.equal(c.fbsLots(data.supplies[0]).some(row=>row.id===lot(b).id),false);
  wax(a); form(a); cast(a,10,2,'other');
  assert.deepEqual([a.stage,material('other').stock],[4,100]);
  cast(a,10,2);
  set(a,{qc_rejected:0,qc_metal:0});
  throughCoating(a);
  c.completeStageN(a.id,7.5);
  c.completeStageN(a.id,8);
  assert.deepEqual([lot(a).remaining,lot(a).remainingValue,material('wax').stock,material('metal').stock,material('lace').stock],[2,60.6,84,69,98]);

  vm.runInContext("for(const id of ['1','2']) fbsChecks.set(id,{phase:'active',updated_at:new Date().toISOString()})",c);
  c.shipFbsSupply(-1);
  c.shipFbsSupply(-2);
  assert.equal(data.archive.length,1);
  assert.equal(balance().free,-1);
  wax(fbs); form(fbs); cast(fbs,10,2);
  throughCoating(fbs); c.completeStageN(fbs.id,7.5); c.completeStageN(fbs.id,8);
  assert.equal(balance().free,1);
  c.shipFbsSupply(-2);
  c.shipFbsSupply(-2);
  assert.deepEqual([lot(fbs).remaining,lot(fbs).remainingValue,data.archive[1].cost,material('lace').stock],[1,21,21,96]);

  const allocations = [a,b].map(row=>({stockItem:lot(row),qty:row.qty}));
  assert.equal(c.fbsAllows(allocations.slice(0,1),'fbo'),false);
  assert.equal(c.fbsAllows(allocations,'fbo'),true);
  c.recordSupply({title:'Полная ФБО',date:'2027-01-03',carrier_id:carrier.id,transport_cost:30.01,
    counterparty:carrier,fulfillment:'fbo',items:allocations.map(({stockItem,qty})=>({stockId:stockItem.id,qty}))});
  const supply = data.supplies.at(-1), task = data.tasks.find(row=>row.supplyId===supply.id);
  await c.markSupplyBox(supply.id);
  await picker.onchange();
  assert.deepEqual([supply.status,lot(a).remaining,lot(b).remaining],['box',2,3]);
  await c.markSupplySent(supply.id);
  await picker.onchange();
  assert.deepEqual([supply.status,supply.goods_cost,task.done,uploaded.length],['transit',106,false,2]);
  assert.deepEqual(Array.from(supply.items,row=>row.cost),[60.6,45.4]);
  assert.deepEqual(accounting.allocateCostByQuantity(supply.transport_cost,[2,3]),[12,18.01]);
  assert.equal(accounting.sumMoney([supply.goods_cost,supply.transport_cost]),136.01);
  const outbound = data._syncMoves.filter(row => row.table==='stock' && row.ref===String(supply.id));
  assert.deepEqual(outbound.map(row=>[row.delta,row.value]),[[-2,-60.6],[-3,-45.4]]);
  await c.receiveFboSupply(supply.id);
  await c.receiveFboSupply(supply.id);
  assert.deepEqual([supply.status,task.done,data.archive.length,data.stock.length],['done',true,4,1]);
  c.updateSupplyDelivery({...supply},'2027-01-03',carrier.id,'2027-01-05',35.01);
  assert.deepEqual([supply.goods_cost,supply.transport_cost,task.date_end,lot(fbs).remainingValue],[106,35.01,'2027-01-05',21]);

  const wbRow = (id, quantity, gross, payout, extra={}) => ({
    rrd_id:String(id), report_id:'90071992547409935', wb_report_type:1, wb_currency:'RUB',
    document_type:'Продажа', wb_operation:'Продажа', quantity, retail_amount:gross, for_pay:payout,
    wb_reward:0, wb_reward_vat:0, acquiring_fee:0, ...extra
  });
  const fbsShipment = data.supplies.find(row => row.wbOrderId === '2');
  const sale = wbRow(2,5,500,450,{wb_gi_id:'fbo-wb',delivery_service:10});
  const matches = accounting.matchWbShipmentRows([
    wbRow(1,1,100,90,{wb_assembly_id:'2',delivery_service:3}), sale, sale,
    wbRow(3,1,100,90,{wb_gi_id:'fbo-wb',document_type:'Возврат',wb_operation:'Возврат'})
  ],new Map(),new Map([['fbo-wb',supply.id]]),new Map([['2',fbsShipment.id]]));
  const fbsSettlement = accounting.summarizeWbShipment(matches.get(fbsShipment.id));
  const fboSettlement = accounting.summarizeWbShipment(matches.get(supply.id));
  assert.deepEqual([fbsSettlement.incomplete,fboSettlement.incomplete],[0,0]);
  assert.equal(accounting.shipmentMargin(fbsSettlement.settlement,{quantity:1,goods:data.archive[1].cost,freight:0}).margin,66);
  const fboMargin = accounting.shipmentMargin(fboSettlement.settlement,{quantity:5,goods:supply.goods_cost,freight:supply.transport_cost});
  assert.deepEqual([fboMargin.units,fboMargin.margin,fboMargin.perUnit],[4,208.99,52.25]);
});
