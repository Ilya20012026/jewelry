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
  const batch = { id: 1, productId: 7, productName: 'Кольцо', qty: 1, stage: 4, stages: { 4: {} }, stageCosts: {} };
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
  const batch = { id: 1, productId: 7, productName: 'Кольцо', qty: 1, stage: 4, stages: { 4: {} }, stageCosts: {} };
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
