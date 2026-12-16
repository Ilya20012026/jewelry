/* ============================================================
   cloud.js — синхронизация с Supabase (с поддержкой tombstones)
   Требует: db.js
   ============================================================ */

const SUPABASE_URL = 'https://kjiybjmisztrwymkwwsg.supabase.co';
const SUPABASE_KEY = 'sb_publishable_08SQ7121NYScNVQYffjjyg_mj-VWYv-';

const TABLES = ['materials','products','cycles','opokas','batches','stock','archive','tasks','employees','groups','chats','messages','chat_participants','chat_reads','boards','columns','board_tasks','supplies','contractor_categories','contractors','notifications','settings','shifts','wb_promotions','wb_prices','wb_penalties','wb_returns','wb_ad_stats','wb_cards','wb_stocks','wb_funnel'];
const SKIP_FIELDS = ['updated_at', 'updatedAt'];
const TOMBSTONE_TTL_DAYS = 30;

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
      const mod = await import('https://esm.sh/@supabase/supabase-js@2');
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
    if (SKIP_FIELDS.includes(k)) continue;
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

// НОВАЯ ФУНКЦИЯ: Умная отправка (если колонки нет в базе - вырезаем и пробуем снова)
async function safeUpsert(sb, table, rows) {
  let attempts = 0;
  const maxAttempts = Math.min(100, Math.max(5, ...rows.map(row => Object.keys(row).length)));
  let currentRows = rows.map(row => {
    const copy = { ...row };
    // The local store historically assigned chat_participants an id, while
    // Supabase uses the composite key (chat_id, employee_id) and has no id column.
    if (table === 'chat_participants') delete copy.id;
    return copy;
  });

  while (attempts < maxAttempts) {
    const { error } = await sb.from(table).upsert(currentRows, { onConflict: upsertConflictTarget(table) });

    if (!error) return { ok: true };

    // Если ошибка "Could not find the 'xxx' column"
    const match = error.message.match(/Could not find the '([^']+)' column/i);
    if (match) {
      const badColumn = match[1];
      console.warn(`⚠️ В таблице ${table} нет колонки '${badColumn}'. Удаляем её из запроса...`);
      currentRows = currentRows.map(r => {
        const copy = { ...r };
        delete copy[badColumn];
        return copy;
      });
      attempts++;
      continue; // Пробуем отправить снова без этой колонки
    }

    // Если какая-то другая ошибка - возвращаем её
    return { ok: false, error: error.message };
  }
  return { ok: false, error: 'Слишком много ошибок с колонками' };
}

/* ---------- Очистка строки из облака ---------- */
function stripRow(row) {
  const out = {};
  for (const k in row) {
    if (SKIP_FIELDS.includes(k)) continue;
    out[k] = row[k];
  }
  return out;
}

/* ============================================================
   TOMBSTONES — учёт удалённых объектов
   ============================================================ */

/** Удалить старые tombstones (> TOMBSTONE_TTL_DAYS дней) */
async function cleanupOldTombstones() {
  const sb = await initCloud();
  if (!sb) return;
  const cutoff = new Date(Date.now() - TOMBSTONE_TTL_DAYS * 86400000).toISOString();
  // Employee tombstones are permanent: removing them after 30 days lets an
  // offline device with an old employee row resurrect a deleted account.
  const { error } = await sb.from('deleted').delete().lt('deleted_at', cutoff).neq('table_name', 'employees');
  if (error) console.warn('cleanup tombstones:', error.message);
}

/** Отправить локальные tombstones в облако */
async function pushDeleted(deletedList) {
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента' };

  // deletedList: { tableName: [id1, id2, ...], ... }
  const rows = [];
  for (const tableName in deletedList) {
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

  const { data, error } = await sb.from('deleted').select('table_name, id, deleted_at');
  if (error) return { ok: false, error: error.message };

  const result = {};
  for (const t of TABLES) result[t] = [];
  for (const row of (data || [])) {
    if (!result[row.table_name]) result[row.table_name] = [];
    result[row.table_name].push(String(row.id));
  }
  return { ok: true, data: result };
}

/* ============================================================
   PUSH / PULL основных данных
   ============================================================ */

async function pushAll(localData) {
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
      summary[table] = 'пропущено (Wildberries)';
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
      if (table === 'chat_participants') {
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
    }
  }
  console.log('⬇️ Скачано из облака:',
    Object.fromEntries(TABLES.map(t => [t, remote[t].length])));
  return failures.length
    ? { ok: false, data: remote, error: failures.join('; ') }
    : { ok: true, data: remote };
}

/* ---------- Merge локальных и облачных данных ---------- */
function mergeData(localData, remoteData) {
  const merged = {};
  for (const table of TABLES) {
    const localArr = localData[table] || [];
    const remoteArr = remoteData[table] || [];
    const map = new Map();
    for (const item of localArr) map.set(syncRowKey(table, item), item);
    for (const item of remoteArr) {
      const key = syncRowKey(table, item);
      if (!map.has(key) || (table === 'archive' && isServerWbArchiveRow(item))) map.set(key, item);
    }
    merged[table] = [...map.values()];
  }
  return merged;
}

/* ---------- Полная синхронизация (старый режим, кнопка в UI) ---------- */
async function syncAll(localData) {
  console.log('🔄 Синхронизация...');
  const pushRes = await pushAll(localData);
  if (!pushRes.ok) return { ok: false, error: pushRes.error };

  const pullRes = await pullAll();
  if (!pullRes.ok) return { ok: false, error: pullRes.error };

  const merged = mergeData(localData, pullRes.data);
  console.log('✅ Синхронизация завершена');
  return { ok: true, data: merged };
}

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
    'materials', 'products', 'cycles', 'opokas',
    'batches', 'stock', 'archive', 'tasks',
    'groups', 'chats', 'messages', 'chat_participants', 'chat_reads', 'notifications', 'board_tasks', 'supplies'
  ];

  const channel = sb.channel('realtime-sync');

  tablesToWatch.forEach(table => {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: table },
      (payload) => {
        console.log(`Realtime [${table}]:`, payload.eventType, payload);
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
