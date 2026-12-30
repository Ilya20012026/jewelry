/* ============================================================
   cloud.js — синхронизация с Supabase (с поддержкой tombstones)
   Требует: db.js
   ============================================================ */

const RUSICH_PROJECT_ORIGIN = 'https://kjiybjmisztrwymkwwsg.supabase.co';
// Set this only to a team-controlled HTTPS gateway. No client-side URL overrides.
const RUSICH_GATEWAY_ORIGIN = '';
const SUPABASE_URL = RUSICH_GATEWAY_ORIGIN || RUSICH_PROJECT_ORIGIN;
const SUPABASE_KEY = 'sb_publishable_08SQ7121NYScNVQYffjjyg_mj-VWYv-';

function rusichStorageUrl(value, apiOrigin = SUPABASE_URL) {
  const url = new URL(value);
  if (url.origin !== RUSICH_PROJECT_ORIGIN || !url.pathname.startsWith('/storage/v1/object/'))
    return url;
  return new URL(url.pathname + url.search + url.hash, apiOrigin);
}

const TABLES = ['individual_order_records','individual_order_writeoffs','materials','products','cycles','opokas','batches','stock','archive','tasks','employees','groups','chats','messages','chat_participants','chat_reads','boards','columns','board_tasks','supplies','contractor_categories','contractors','notifications','settings','shifts','wb_promotions','wb_prices','wb_penalties','wb_returns','wb_ad_stats','wb_cards','wb_stocks','wb_funnel'];
function chatParticipantKey(chatId, employeeId) {
  return JSON.stringify([String(chatId ?? ''), String(employeeId ?? '')]);
}

function syncRowKey(table, row) {
  if (table === 'chat_participants') return chatParticipantKey(row?.chat_id, row?.employee_id);
  return String(row?.id);
}

// Confirmed WB operations are written by the server and must never be
// overwritten by an older offline browser.
function isServerWbArchiveRow(row) {
  return !!row?.wbOrderKey && ['Поставщик WB', 'Возврат WB'].includes(row.channel);
}

function upsertConflictTarget(table) {
  return table === 'chat_participants' ? 'chat_id,employee_id' : 'id';
}

let _sb = null;
let _sbReady = false;
let _sbPromise = null;

/* ---------- Инициализация клиента Supabase ---------- */

async function initCloud() {
  if (_sbReady) return _sb;
  if (_sbPromise) return _sbPromise; // Если уже в процессе подключения — ждем его

  _sbPromise = (async () => {
    try {
      await Promise.resolve();
      const mod = window.supabase;
      if (!mod?.createClient) throw Error('Обновите страницу для загрузки модуля входа');
      _sb = mod.createClient(SUPABASE_URL, SUPABASE_KEY);
      _sbReady = true;
      console.log('☁️ Supabase подключён');
      return _sb;
    } catch (e) {
      console.error('❌ Не удалось подключить Supabase:', e.message);
      _sbPromise = null; // Сбрасываем при ошибке, чтобы можно было попробовать снова
      return null;
    }
  })();

  return _sbPromise;
}

/* ---------- Проверка связи ---------- */
async function cloudStatus() {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };
  try {
    const { error } = await sb.from('materials').select('id').limit(1);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ---------- Очистка строки перед отправкой ---------- */
function cleanRow(row) {
  const out = {};
  for (const k in row) {
    if (row[k] === undefined) continue;
    out[k] = row[k];
  }
  return out;
}

function normalizeCloudRow(table, row) {
  const out = cleanRow(row);
  // Older local shift records predate the end-of-shift checklist column and
  // may contain an explicit null. Supabase requires a JSON array here.
  if (table === 'shifts' && (out.end_checklist === null || out.end_checklist === undefined)) {
    out.end_checklist = [];
  }
  return out;
}

async function safeUpsert(sb,table,rows) {
  if (ATOMIC_TABLES.has(table)) return {ok:false,error:'Требуется транзакция: '+table};
  const values = rows.map(r=>syncRow(table,r));
  const {error} = await sb.from(table).upsert(values,{onConflict:upsertConflictTarget(table),...(table==='messages'?{ignoreDuplicates:true}:{})});
  return error ? {ok:false,error:error.message} : {ok:true};
}
function stripRow(row) { return {...row}; }

/** Отправить локальные tombstones в облако */
async function pushDeleted(deletedList) {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };

  // deletedList: { tableName: [id1, id2, ...], ... }
  const rows = [];
  for (const tableName in deletedList) {
    if(tableName==='messages')continue; // Written atomically by message and room RPCs.
    for (const id of deletedList[tableName]) {
      rows.push({ table_name: tableName, id: String(id) });
    }
  }
  if (rows.length === 0) return { ok: true, count: 0 };

  const { error } = await sb.from('deleted').upsert(rows, { onConflict: 'table_name,id' });
  if (error) return { ok: false, error: error.message };
  return { ok: true, count: rows.length };
}

/** Скачать tombstones из облака */
async function pullDeleted() {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };

  const data = [];
  for (let offset=0;;) {
    const {data:page,error} = await sb.from('deleted').select('table_name,id,deleted_at')
      .order('table_name').order('id').range(offset,offset+499);
    if (error) return {ok:false,error:error.message};
    if (!page?.length) break;
    data.push(...page);
    offset += page.length;
    if (page.length < 500) break;
  }
  const result = {};
  for (const t of TABLES) result[t] = [];
  for (const row of (data || [])) {
    if (!Object.hasOwn(result,row.table_name)) continue;
    result[row.table_name].push(String(row.id));
  }
  return { ok: true, data: result };
}

/* ============================================================
   PUSH / PULL основных данных
   ============================================================ */

async function uploadChanges(localData) {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };

  const summary = {};
  const failures = [];
  for (const table of TABLES) {
    const currentUser = getCurrentUser();
    if (table === 'employees') {
      if (currentUser?.role !== 'admin') {
        summary[table] = 'пропущено (только руководитель может менять)';
        continue;
      }
      const employeeRows = (localData.employees || []).map(employee => {
        const row = cleanRow(employee);
        if(currentUser.accessRole!=='owner') delete row.tab_access;
        delete row.pin; // Retired credential; never send stale offline PIN fields.
        return row;
      });
      if (!employeeRows.length) { summary[table] = 0; continue; }
      const { data: result, error } = await sb.rpc('rusich_app_save_employees', { p_rows: employeeRows });
      if (error || !result?.ok) {
        const message = error?.message || 'Не удалось сохранить карточки сотрудников';
        summary[table] = `ОШИБКА: ${message}`;
        failures.push(`${table}: ${message}`);
      } else summary[table] = result.count;
      continue;
    }
    // Employee sessions may read company settings but only managers may write them.
    if (table === 'settings' && currentUser?.role !== 'admin') {
      summary[table] = 'пропущено (только руководитель может менять)';
      continue;
    }
    // Пропускаем таблицы Wildberries (начинающиеся с "wb_")
    if (table.startsWith('wb_')) {
      console.log(`⏭️ Пропуск таблицы ${table} (Wildberries)`);
      summary[table] = 0;
      continue;
    }

    const rows = (localData[table] || [])
      .filter(row => table !== 'archive' || !isServerWbArchiveRow(row))
      .map(row => normalizeCloudRow(table, row));
    if (rows.length === 0) { summary[table] = 0; continue; }

    let tableFailed = null;
    for (let offset = 0; offset < rows.length; offset += 500) {
      const result = await safeUpsert(sb, table, rows.slice(offset, offset + 500));
      if (!result.ok) {
        tableFailed = result.error;
        break;
      }
    }
    if (tableFailed) {
      console.error(`❌ push ${table}:`, tableFailed);
      summary[table] = `ОШИБКА: ${tableFailed}`;
      failures.push(`${table}: ${tableFailed}`);
    } else summary[table] = rows.length;
  }
  console.log('⬆️ Выгружено в облако:', summary);
  return failures.length
    ? { ok: false, summary, error: failures.join('; ') }
    : { ok: true, summary };
}

async function pullAll() {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };

  const remote = {};
  const failures = [];
  for (const table of TABLES) {
    // WB-аналитика читается напрямую из Supabase и имеет собственные ключи
    // (например nm_id + date), поэтому не участвует в синхронизации appdata.
    if (table.startsWith('wb_')) {
      remote[table] = [];
      continue;
    }
    const rows = [];
    let tableError = null;
    for (let offset = 0; ; offset += 1000) {
      let query = table === 'employees'
        ? sb.from('employees_app').select('employee')
        : sb.from(table).select('*');
      if (table === 'employees') query = query.order('employee->>id');
      else if (table === 'chat_participants') {
        query = query.order('chat_id', { ascending: true }).order('employee_id', { ascending: true });
      } else if (table !== 'employees') {
        query = query.order('id', { ascending: true });
      }
      const { data, error } = await query.range(offset, offset + 999)
        .then(res => res, err => ({ data: [], error: err }));
      if (error) {
        tableError = error.message;
        break;
      }
      const page = table === 'employees'
        ? (data || []).map(item => item.employee).filter(Boolean)
        : (data || []);
      rows.push(...page);
      if (page.length < 1000) break;
    }
    if (tableError) {
      console.warn(`⚠️ Таблица ${table}: ${tableError}`);
      remote[table] = [];
      failures.push(`${table}: ${tableError}`);
    } else {
      remote[table] = rows.map(stripRow);
      if(table==='employees' && typeof refreshEmployeeAccess==='function') refreshEmployeeAccess(remote[table]);
    }
  }
  console.log('⬇️ Скачано из облака:',
    Object.fromEntries(TABLES.map(t => [t, remote[t].length])));
  return failures.length
    ? { ok: false, data: remote, error: failures.join('; ') }
    : { ok: true, data: remote };
}

// A snapshot is kept in the same IndexedDB transaction as the working copy.
// It represents what this browser actually read, never the latest unconfirmed edit.
const ATOMIC_TABLES = new Set(['materials','products','cycles','opokas','batches','stock','archive','tasks','groups','supplies','shifts', 'individual_order_records','individual_order_writeoffs','boards','columns','board_tasks','settings','notifications','chat_reads']);
const NO_CLIENT_TIME = new Set(['chat_participants','chat_reads','boards','contractors','contractor_categories']);
function syncCopy(x) { return JSON.parse(JSON.stringify(x)); }
function syncEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && syncEqual(a[k],b[k]));
}
function syncIndex(t, rows) {
  const m = new Map();
  for (const row of rows || []) {
    const id = syncRowKey(t,row);
    if (m.has(id) || id === 'undefined' || id === 'null') throw Error('Повтор или отсутствие ID: ' + t + ' ' + id);
    m.set(id,row);
  }
  return m;
}
function syncRow(t,row) {
  const out = normalizeCloudRow(t,row);
  if (NO_CLIENT_TIME.has(t)) delete out.updatedAt;
  if (t === 'employees') delete out.pin;
  if (t === 'chat_participants') delete out.id;
  return out;
}
const SYNC_ADDED_FIELDS = {
  tasks: {completed_dates:null}, batches: {quality_reviewer_id:null},
  products: {extra_materials:[]}, settings: {production_water_id:null}
};
function syncBaselineFields(table, row, server) {
  if (!row) return row;
  for (const [field, value] of Object.entries(SYNC_ADDED_FIELDS[table] || {})) {
    if (!Object.hasOwn(row, field) && (!server || syncEqual(server[field], value)))
      row = {...row, [field]:value};
  }
  return row;
}
const ORDER_LISTS = {individual_order_records:'individual_orders', individual_order_writeoffs:'individual_order_archive'};
function orderRows(state,t) {
  const versions = syncIndex(t,state._syncBase?.[t]);
  return (state[ORDER_LISTS[t]] || []).map(({customer,phone,...payload})=>{
    const saved = versions.get(String(payload.id));
    if (saved && syncEqual(saved.payload,payload)) return syncCopy(saved);
    const row = {id:Number(payload.id),payload};
    if (!Number.isSafeInteger(row.id)) throw Error('Некорректный номер БО-10');
    const changed = payload.updatedAt || payload.date || payload.createdAt;
    if (changed && Number.isFinite(Date.parse(changed))) row.updated_at = new Date(changed).toISOString();
    return row;
  });
}
function applyOrderRows(state,t,rows) {
  const list = ORDER_LISTS[t], contacts = syncIndex(t,state[list]);
  state[list] = rows.map(r=>{
    const previous = contacts.get(String(r.id));
    const {customer,phone,...publicFields} = r.payload;
    if (String(publicFields.id)!==String(r.id)) throw Error('Неверная связь БО-10');
    const item = {...publicFields};
    if (previous?.customer !== undefined) item.customer = previous.customer;
    if (previous?.phone !== undefined) item.phone = previous.phone;
    return item;
  }).sort((a,b)=>Number(b.id)-Number(a.id));
}
function syncSnapshot(state) {
  const copy = syncCopy(state);
  for (const t of Object.keys(ORDER_LISTS)) copy[t] = orderRows(copy,t);
  return copy;
}
// Resolve the entire pending business batch together so that a receipt
// cannot be accepted separately from its stock movement.
let syncReview = null;
function rememberSyncConflict(live,local,remote,markers,issues,user) {
  syncReview = {live,local,remote,markers,issues,owner:String(user.id)};
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('review_changes');
  if (btn) { btn.hidden=false; btn.textContent='Разобрать конфликты ('+issues.length+')'; }
}
function clearSyncReview() {
  syncReview=null;
  if (typeof document !== 'undefined') {
    const btn=document.getElementById('review_changes');
    if (btn) btn.hidden=true;
  }
}
function conflictDraft(review) {
  const {local,remote,issues,markers}=review;
  const draft=syncCopy(local);
  draft._syncBase ||= {};
  const affected=new Set(issues.map(x=>x.t));
  if (issues.some(x=>ATOMIC_TABLES.has(x.t))) {
    for (const t of ATOMIC_TABLES) affected.add(t);
    draft._syncMoves=[];
  }
  let pending=0;
  for (const t of affected) {
    const old=syncIndex(t,local._syncBase?.[t]);
    const ids=new Set((markers[t]||[]).map(String));
    const removed=(local.deleted?.[t]||[]).map(String);
    const remoteRows=(remote[t]||[]).filter(row=>!ids.has(syncRowKey(t,row)));
    const replace = id=>ATOMIC_TABLES.has(t) || issues.some(x=>x.t===t && x.id===id);
    const keep=(local[t]||[]).filter(row=>!replace(syncRowKey(t,row)));
    const selected=remoteRows.filter(row=>replace(syncRowKey(t,row)));
    pending+=(local[t]||[]).filter(row=>replace(syncRowKey(t,row)) && !syncEqual(row,old.get(syncRowKey(t,row)))).length;
    pending+=removed.filter(id=>replace(id)&&!ids.has(id)).length;
    draft[t]=[...keep,...selected];
    draft._syncBase[t]=[...[...old].filter(([id])=>!replace(id)).map(([,row])=>row),...syncCopy(selected)];
    draft.deleted ||= {};
    draft.deleted[t]=[...new Set([...removed.filter(id=>!replace(id)),...ids])];
    if (ORDER_LISTS[t]) applyOrderRows(draft,t,draft[t]);
  }
  for(const t of Object.keys(ORDER_LISTS)) delete draft[t];
  return {draft,pending};
}
async function reviewSyncChanges() {
  await syncTail;
  const r=syncReview;
  if (!r || r.live!==data || r.owner!==String(getCurrentUser()?.id)) return showToast('Повторите синхронизацию.', 'warn');
  if (data._syncOutbox?.length || !syncEqual(syncSnapshot(data),r.local)) return showToast('Есть новые изменения. Повторите синхронизацию.', 'warn');
  const {draft,pending}=conflictDraft(r);
  const title=r.issues.slice(0,8).map(x=>x.t+' · '+x.id+' · '+x.reason).join('\n');
  if (!confirm(title+'\n\nПринять облачные версии? Будет отменено локальных изменений: '+pending+'. Связанные операции производства и склада отменяются вместе. Сначала сохранится локальная копия. Отмена оставит всё как есть.')) return;
  const original=syncCopy(data);
  await dbSet('before-conflict',original);
  if (syncReview!==r || !syncEqual(data,original)) return showToast('Данные изменились. Повторите проверку.', 'warn');
  data=draft;
  try { await saveData(data); }
  catch(e) { data=original; throw e; }
  clearSyncReview();
  renderAll();
  window.__scheduleAutosync?.();
}

function planSync(local, cloud, markers, downloadOnly) {
  const base = local._syncBase || {};
  const next = { ...local, _syncBase: {}, deleted: {} };
  const writes = {}, atomic = [], conflicts = [], initial = [];
  const moves=local._syncMoves || [];
  for (const t of TABLES) {
    if (t.startsWith('wb_')) continue;
    if (t==='contractors' || t==='contractor_categories') {
      // These collections are written directly with database-generated UUIDs.
      // A stale local cache must never recreate a physically deleted supplier.
      next[t]=cloud[t] || [];
      next._syncBase[t]=next[t];
      next.deleted[t]=[];
      writes[t]=[];
      continue;
    }
    // Older devices have no completed_dates in their baseline. Only normalize
    // missing to NULL when the server already knows the column.
    const before = syncIndex(t,base[t]);
    const rows = syncIndex(t,local[t]);
    const remote = syncIndex(t,cloud[t]);
    const deleted = new Set((markers[t] || []).map(String));
    const localDeleted = new Set((local.deleted?.[t] || []).map(String));
    // A confirmed removal can later be explicitly revoked by a manager.
    // Do not push this device's old marker back over the re-invitation.
    if (t==='chat_participants') {
      for (const id of local._syncRemovedMembers || []) {
        if (!deleted.has(id) && remote.has(id)) localDeleted.delete(id);
      }
    }
    const allDeleted = new Set([...deleted,...localDeleted]);
    next.deleted[t] = [...allDeleted];
    next[t] = [];
    next._syncBase[t] = [];
    writes[t] = [];
    for (const id of new Set([...rows.keys(),...remote.keys(),...localDeleted])) {
      const current = rows.get(id), server = remote.get(id);
      let old = before.get(id);
      // Only unsent messages may be uploaded. Existing history is server-owned.
      if(t==='messages'){
        if(allDeleted.has(id))continue;
        if(server){
          const latest=(current?.edit_version||0)>(server.edit_version||0)?current:server;
          next[t].push(latest);next._syncBase[t].push(latest);
          continue;
        }
        if(current && (old || current.edit_version)){
          next[t].push(current);next._syncBase[t].push(old||current);
          continue;
        }
      }
      if (server) old = syncBaselineFields(t, old, server);
      const tracked=moves.some(e=>e.table===t && e.key===id);
      const pending = current && (tracked || !syncEqual(current,before.get(id)));
      if (tracked && (deleted.has(id) || (!old && server))) {
        conflicts.push({t,id,reason:'движение требует сверки'});
        continue;
      }
      if (['employees','settings'].includes(t) && typeof getCurrentUser === 'function' && getCurrentUser()?.role !== 'admin') {
        if (server && !deleted.has(id)) { next[t].push(server); next._syncBase[t].push(server); }
        continue;
      }
      const authoritative = t === 'archive' && server && isServerWbArchiveRow(server);
      if (authoritative) {
        next.deleted[t] = next.deleted[t].filter(k => k !== id);
      } else if (allDeleted.has(id)) {
        if (deleted.has(id) && pending && old) conflicts.push({t,id,reason:'удалено'});
        if (!downloadOnly && !deleted.has(id) && ATOMIC_TABLES.has(t)) {
          if (server && !syncEqual(old,server)) conflicts.push({t,id,reason:'изменено перед удалением'});
          else atomic.push({ table:t,id,before:old || null,after:null });
        } else if (!deleted.has(id) && old) next._syncBase[t].push(old);
        continue;
      }
      if (server) next._syncBase[t].push(server);
      if (server && current && t==='chat_reads') {
        if (Date.parse(server.read_at)>=Date.parse(current.read_at)) { next[t].push(server); continue; }
        next[t].push(current);
        if (!downloadOnly) atomic.push({table:t,id,before:server,after:syncRow(t,current)});
        continue;
      }
      if (server && current && t==='notifications' && (server.is_read || current.is_read)) {
        const merged={...server,is_read:true};
        next[t].push(merged);
        if (!downloadOnly && !server.is_read) atomic.push({table:t,id,before:server,after:merged});
        continue;
      }
      if (authoritative || !pending || (!tracked && syncEqual(current,server))) {
        if (server) next[t].push(server);
        continue;
      }
      // A pre-upgrade cache has no trustworthy version. Keep its original
      // IndexedDB checkpoint and never overwrite an existing server row with it.
      if (!base[t] && server) {
        if (ORDER_LISTS[t] && current.payload?.status==='done' && server.payload?.status!=='done') {
          conflicts.push({t,id,reason:'локальное завершение заказа требует сверки'});
          continue;
        }
        const missing = {materials:['lastAddedQty'],stock:['remainingValue','lastReceiptQty'],
          batches:['fromTaskId'],tasks:['wbOrderId'],archive:['wbOrderId'],
          supplies:['wbOrderId','wbOrderKey','wbArticle','wbNmId','wbCurrencyCode','wbPrice','shippedAt','carrier_id','carrier_name','carrier_phone','carrier_contact','arrival_date','transport_cost','goods_cost','fulfillment','received_at','photoBox','photoSent']};
        const restored = {...server};
        for (const field of missing[t] || []) {
          if (current[field] == null || server[field] != null) continue;
          if (t === 'stock' && (+current.remaining !== +server.remaining || +current.costPerUnit !== +server.costPerUnit)) continue;
          restored[field] = current[field];
        }
        if (!syncEqual(restored,server)) {
          next[t].push(restored);
          if (!downloadOnly) atomic.push({table:t,id,before:server,after:restored});
          continue;
        }
        next[t].push(server);
        if (!syncEqual(current,server)) initial.push(t+' '+id);
        continue;
      }
      if (server && !old && !ATOMIC_TABLES.has(t)) {
        next[t].push(server);
        continue;
      }
      if (server && !ATOMIC_TABLES.has(t) && Object.entries(syncRow(t,current)).every(([k,v])=>syncEqual(v,server[k]))) {
        next[t].push(server);
        continue;
      }
      if (!syncEqual(old,server)) {
        conflicts.push({t,id,reason:'две версии'});
        continue;
      }
      next[t].push(current);
      if (downloadOnly || (t==='archive' && isServerWbArchiveRow(current))) continue;
      const after = syncRow(t,current);
      if (ATOMIC_TABLES.has(t)) atomic.push({table:t,id,before:old || null,after});
      else writes[t].push(after);
    }
  }
  if (conflicts.length) {
    const err=Error('Конфликт версий. Правки на устройстве. Откройте раздел сервиса. '+conflicts.slice(0,5).map(x=>x.t+' '+x.id+' '+x.reason).join(', '));
    err.issues=conflicts;
    throw err;
  }
  if (!downloadOnly) for(const e of moves) {
    const op=atomic.find(x=>x.table===e.table && x.id===e.key);
    if (!op) throw Error('Движение без изменения остатка. Проверьте '+e.label);
    (op.moves ||= []).push(e);
  }
  return {next,writes,atomic,initial};
}

let syncTail = Promise.resolve();
function queueSync(local, downloadOnly = false) {
  const job = syncTail.then(() => {
    if (typeof offlineWorkspace!=='undefined' && offlineWorkspace.restricted())
      throw Error('Нет связи с сервером. Сохраните изменения как черновик.');
    if (typeof data !== 'undefined' && data !== local) throw Error('Локальные данные уже заменены.');
    return reconcile(local,downloadOnly);
  });
  syncTail = job.catch(() => {});
  return job.catch(e => ({ok:false,error:e.message}));
}
function pushAll(local) { return queueSync(local); }
async function flushOutbox(live,sb,user) {
  const ops = live._syncOutbox;
  if (!ops?.length) return;
  if (live._syncOwner !== String(user.id)) throw Error('Ожидается вход автора локальных изменений');
  // An older device can have queued edits using its previous baseline columns.
  const changes = ops.map(op => ({...op, before:syncBaselineFields(op.table, op.before)}));
  const {data:accepted,error} = await sb.rpc('rusich_commit_changes',{changes});
  if (error) {
    // A server-side exception aborts the entire transaction. Transport
    // failures leave the exact request on disk for an idempotent retry.
    if (error.code === 'P0001') {
      delete live._syncOutbox;
      await saveData(live);
    }
    const productionErrors = {
      PRODUCTION_REVIEWER_ASSIGNMENT_DENIED: 'Проверяющего назначает руководитель. У сотрудника должен быть активный доступ.',
      PRODUCTION_QUALITY_REVIEWER_REQUIRED: 'Контроль качества подтверждает назначенный проверяющий или руководитель.',
      PRODUCTION_WAX_PHOTO_REQUIRED: 'Для завершения восковок загрузите фотографию.',
      PRODUCTION_CAST_PHOTO_REQUIRED: 'Для завершения литья загрузите фотографию.'
    };
    throw Error(productionErrors[error.message] || error.message);
  }
  if (getCurrentUser()?.id !== user.id) throw Error('Смена пользователя');
  const key = x => JSON.stringify([x.table,x.id]);
  if (!Array.isArray(accepted)) throw Error('Нет подтверждения записи');
  const confirmed = new Map(accepted.map(x=>[key(x),x.row]));
  for (const op of ops) {
    if (op.after && String(confirmed.get(key(op))?.id) !== op.id) throw Error('Неполное подтверждение записи');
  }
  // Record the acknowledgement before other independent services run.
  live._syncBase ||= {};
  for (const op of ops) {
    const t = op.table;
    const baseline = live._syncBase[t] ||= [];
    const pos = baseline.findIndex(r=>String(r.id)===op.id);
    if (pos>=0) baseline.splice(pos,1);
    if (!op.after) continue;
    const row = confirmed.get(key(op));
    baseline.push(syncCopy(row));
    const i = live[t]?.findIndex(r=>String(r.id)===op.id) ?? -1;
    if (i>=0 && syncEqual(syncCopy(syncRow(t,live[t][i])),op.after)) live[t][i]=row;
  }
  const recorded=new Set(ops.flatMap(op=>(op.moves || []).map(e=>e.id)));
  if (recorded.size) live._syncMoves=(live._syncMoves || []).filter(e=>!recorded.has(e.id));
  delete live._syncOutbox;
  await saveData(live);
  return accepted;
}

async function reconcile(live,downloadOnly) {
  const sb = await initCloud();
  if (!sb) throw Error('Нет клиента');
  const user = getCurrentUser();
  if (!user) throw Error('Необходим вход');
  if (live._syncOutbox?.length) {
    if (downloadOnly) throw Error('Есть неподтверждённая отправка. Выполните полную синхронизацию.');
    await flushOutbox(live,sb,user);
  }
  const local = syncSnapshot(live);
  await saveData(live);
  const pull = await pullAll();
  if (!pull.ok) throw Error(pull.error);
  const del = await pullDeleted();
  if (!del.ok) throw Error(del.error);
  // The application uses soft deletion. A whole table disappearing without
  // markers is not proof of deletion (e.g. session expired during a pull).
  for (const t of ATOMIC_TABLES) {
    if (t==='chat_reads' || t==='notifications') continue;
    const known = local._syncBase?.[t] || [];
    const seen = new Set([...(pull.data[t] || []).map(r=>String(r.id)),...(del.data[t] || [])]);
    if (known.some(r=>!seen.has(String(r.id)))) throw Error('Неполный ответ облака: '+t);
  }
  let plan;
  try { plan=planSync(local,pull.data,del.data,downloadOnly); }
  catch(e) {
    if (e.issues) rememberSyncConflict(live,local,pull.data,del.data,e.issues,user);
    throw e;
  }
  const {next,writes,atomic,initial}=plan;
  if (getCurrentUser()?.id !== user.id) throw Error('Смена пользователя');
  const summary = {};
  if (!downloadOnly) {
    if (atomic.length) {
      live._syncOwner = String(user.id);
      live._syncOutbox = syncCopy(atomic);
      await saveData(live);
      const accepted = await flushOutbox(live,sb,user);
      if (!Array.isArray(accepted) || accepted.length !== atomic.filter(x=>x.after).length) throw Error('Нет подтверждения записи');
      for (const {table:t,id,row} of accepted) {
        for (const target of [next,next._syncBase]) {
          target[t] = target[t].filter(r=>syncRowKey(t,r)!==id);
          target[t].push(row);
        }
      }
      summary.production = atomic.length;
    }
    const pending = {};
    for (const [t,ids] of Object.entries(next.deleted)) {
      if (!ATOMIC_TABLES.has(t)) pending[t] = ids.filter(k=>!(del.data[t]||[]).includes(k));
    }
    const mark = await pushDeleted(pending);
    if (!mark.ok) throw Error(mark.error);
    for (const result of [await deleteTombstonedEmployees((next.deleted.employees || []).filter(id=> (pull.data.employees || []).some(r=>String(r.id)===id))),
      await deleteTombstonedChatParticipants((next.deleted.chat_participants || []).filter(id=> (pull.data.chat_participants || []).some(r=>syncRowKey("chat_participants",r)===id)))]) {
      if (!result.ok) throw Error(result.error);
    }
    const done = await uploadChanges(writes);
    if (!done.ok) throw Error(done.error);
    Object.assign(summary,done.summary);
    for (const [t,items] of Object.entries(writes)) {
      if (!items.length || typeof done.summary[t] !== 'number') continue;
      next._syncBase[t] = next[t];
    }
  }
  if (getCurrentUser()?.id !== user.id) throw Error('Смена пользователя');
  // Never replace edits made while the network was busy.
  for (const t of Object.keys(next._syncBase)) {
    if (ORDER_LISTS[t]) {
      const current=syncIndex(t,orderRows(live,t)), start=syncIndex(t,local[t]);
      const combined=syncIndex(t,next[t]);
      for (const [id,row] of current) if (!syncEqual(row,start.get(id))) combined.set(id,row);
      applyOrderRows(live,t,[...combined.values()]);
      continue;
    }
    if (syncEqual(live[t],local[t]) || syncEqual(live[t],next[t])) live[t] = next[t];
    else {
      const start = syncIndex(t,local[t]), now = syncIndex(t,live[t]);
      for (const [id,row] of start) if (syncEqual(row,now.get(id))) now.delete(id);
      for (const row of next[t]) {
        const id = syncRowKey(t,row);
        if (!now.has(id) && (!start.has(id) || (live[t] || []).some(r=>syncRowKey(t,r)===id))) now.set(id,row);
      }
      live[t] = [...now.values()];
      window.__scheduleAutosync?.();
    }
  }
  live._syncBase = syncCopy(next._syncBase);
  if (live.deleted && syncEqual(local.deleted?.chat_participants,live.deleted.chat_participants)) {
    live.deleted.chat_participants=next.deleted.chat_participants || [];
  }
  live._syncRemovedMembers=syncCopy(del.data.chat_participants || []);
  if (!downloadOnly) live._syncRemovedMembers=syncCopy(next.deleted.chat_participants || []);
  applyTombstones(live,next.deleted);
  await saveData(live);
  clearSyncReview();
  if (typeof renderIndividualOrders==='function') renderIndividualOrders();
  if (typeof renderIndividualOrderArchive==='function') renderIndividualOrderArchive();
  if (initial.length) showToast('Загружены облачные версии строк: '+initial.length+'. Проверьте прежнюю копию в сервисном разделе.','warn');
  return {ok:true,data:live,summary};
}

function mergeData(local,remote) { return planSync(local,remote,remote.deleted || {},true).next; }
function syncAll(local) { return queueSync(local); }

/* ============================================================
   REALTIME — мгновенные обновления
   ============================================================ */

/**
 * Инициализирует подписку на изменения в таблицах Supabase.
 * @param {Function} onDataChanged — коллбэк, вызывается при любом изменении.
 */
async function initRealtime(onDataChanged) {
  const sb = await initCloud();
  if (!sb) {
    console.warn('Realtime: нет клиента Supabase');
    return;
  }

  const tablesToWatch = [
    'individual_order_records','individual_order_writeoffs','boards','columns','settings','contractors','contractor_categories','deleted', 'shifts', 'materials', 'products', 'cycles', 'opokas',
    'batches', 'stock', 'archive', 'tasks',
    'groups', 'chats', 'messages', 'chat_participants', 'chat_reads', 'notifications', 'board_tasks', 'supplies'
  ];

  const channel = sb.channel('realtime-sync');

  tablesToWatch.forEach(table => {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: table },
      (payload) => {
        console.log(`Realtime [${table}]:`, payload.eventType);
        if (typeof onDataChanged === 'function') {
          onDataChanged(table, payload);
        }
      }
    );
  });

  channel.subscribe((status) => {
    console.log('Realtime статус:', status);
    if (status === 'SUBSCRIBED') {
      console.log('✅ Realtime подключен ко всем таблицам');
    }
  });

  window._realtimeChannel = channel;
  return channel;
}
