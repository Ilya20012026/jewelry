/* ============================================================
   autosync.js — автосинхронизация с поддержкой tombstones
   Требует: db.js, cloud.js
   ============================================================ */

const AUTOSYNC_DELAY_MS = 15000;
const AUTOSYNC_TABLES = ['materials','products','cycles','opokas','batches','stock','archive','tasks','employees','groups','chats','messages','chat_participants','chat_reads','boards','columns','board_tasks','supplies','contractor_categories','contractors', 'notifications','settings','shifts','wb_promotions','wb_prices','wb_penalties','wb_returns','wb_ad_stats','wb_cards','wb_stocks','wb_funnel'];
let _syncTimer = null;
let _syncInProgress = false;
let _syncPending = false;

/* ---------- Тост-уведомления ---------- */
function showToast(msg, type) {
  const colors = {
    info:    { bg: '#2b6cb0', text: '#fff' },
    success: { bg: '#2f855a', text: '#fff' },
    error:   { bg: '#c53030', text: '#fff' },
    warn:    { bg: '#b7791f', text: '#fff' },
  };
  const c = colors[type] || colors.info;

  let box = document.getElementById('toast_box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast_box';
    box.style.cssText = `
      position: fixed; right: 16px; bottom: 16px; z-index: 9999;
      display: flex; flex-direction: column; gap: 8px;
      pointer-events: none; max-width: 320px;
    `;
    document.body.appendChild(box);
  }

  const el = document.createElement('div');
  el.style.cssText = `
    background: ${c.bg}; color: ${c.text};
    padding: 10px 16px; border-radius: 8px;
    font-size: 14px; font-family: Arial, sans-serif;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    opacity: 0; transform: translateY(10px);
    transition: opacity .25s, transform .25s;
    pointer-events: auto;
  `;
  el.textContent = msg;
  box.appendChild(el);

  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'translateY(0)';
  });

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(10px)';
    setTimeout(() => el.remove(), 300);
  }, 2500);
}

/* ---------- Индикатор облака ---------- */
function setCloudIndicator(state) {
  const colors = { online: '#2f855a', syncing: '#b7791f', offline: '#718096', error: '#c53030' };
  const titles = { online: 'Облако: онлайн', syncing: 'Облако: синхронизация…', offline: 'Облако: офлайн', error: 'Облако: ошибка' };
  const el = document.getElementById('cloud_dot');
  if (!el) return;
  el.style.background = colors[state] || colors.offline;
  el.title = titles[state] || '';
}

/* ============================================================
   TOMBSTONES — учёт удалённых объектов
   ============================================================ */

/* Инициализируем структуру, если её нет */
function ensureDeletedStruct(data) {
  if (!data.deleted) {
    data.deleted = {};
    for (const t of AUTOSYNC_TABLES) data.deleted[t] = [];
  }
  for (const t of AUTOSYNC_TABLES) {
    if (!Array.isArray(data.deleted[t])) data.deleted[t] = [];
  }
  return data;
}

/* Пометить объект удалённым */
function markDeleted(data, tableName, id) {
  ensureDeletedStruct(data);
  const idStr = String(id);
  if (!data.deleted[tableName].includes(idStr)) {
    data.deleted[tableName].push(idStr);
  }
  // Также удаляем из основного массива
  if (data[tableName]) {
    data[tableName] = data[tableName].filter(x => syncRowKey(tableName, x) !== idStr);
  }
  return data;
}

function clearDeleted(data, tableName, id) {
  ensureDeletedStruct(data);
  const idStr = String(id);
  data.deleted[tableName] = data.deleted[tableName].filter(value => String(value) !== idStr);
  return data;
}

/* Применить tombstones: удалить объекты, которые помечены удалёнными */
function applyTombstones(data, deletedMap) {
  ensureDeletedStruct(data);
  const merged = { ...data.deleted };

  // Объединяем локальные и облачные tombstones
  for (const t of AUTOSYNC_TABLES) {
    const local = data.deleted[t] || [];
    const remote = (deletedMap && deletedMap[t]) || [];
    const allSet = new Set([...local.map(String), ...remote.map(String)]);
    merged[t] = [...allSet];
  }
  data.deleted = merged;

  // Удаляем объекты с удалёнными ID из основных массивов
  for (const t of AUTOSYNC_TABLES) {
    const ids = new Set(merged[t]);
    if (ids.size === 0) continue;
    data[t] = (data[t] || []).filter(item =>
      (t === 'archive' && typeof isServerWbArchiveRow === 'function' && isServerWbArchiveRow(item)) ||
      !ids.has(syncRowKey(t, item)));
  }
  return data;
}

/* Не восстанавливать сотрудников из локальной копии, если удаление помечено. */
function preserveEmployeesIfCloudEmpty(merged, local) {
  if (!Array.isArray(merged.employees) || merged.employees.length > 0 || !Array.isArray(local.employees)) return merged;
  const deletedIds = new Set((merged.deleted?.employees || []).map(String));
  const survivors = local.employees.filter(employee => !deletedIds.has(String(employee.id)));
  if (survivors.length > 0) merged.employees = survivors;
  return merged;
}

/* Удалённая сессия или старый клиент могли оставить физическую строку сотрудника. */
async function deleteTombstonedEmployees(ids) {
  const employeeIds = [...new Set((ids || []).map(String))];
  if (!employeeIds.length) return { ok: true, count: 0 };
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента Supabase' };
  if (getCurrentUser()?.role !== 'admin') return { ok: true, count: 0 };
  for (const employeeId of employeeIds) {
    const { data, error } = await sb.rpc('rusich_app_delete_employee', { p_employee_id: employeeId });
    if (error || !data?.ok) return { ok: false, error: error?.message || `Не удалось удалить сотрудника ${employeeId}` };
  }
  return { ok: true, count: employeeIds.length };
}

function parseChatParticipantKey(key) {
  try {
    const pair = JSON.parse(String(key));
    return Array.isArray(pair) && pair.length === 2 ? pair.map(String) : null;
  } catch (_) {
    return null;
  }
}

async function deleteTombstonedChatParticipants(keys) {
  const pairs = [...new Set((keys || []).map(String))].map(parseChatParticipantKey).filter(Boolean);
  if (!pairs.length) return { ok: true, count: 0 };
  const sb = await initCloud();
  if (!sb) return { ok: false, error: 'Нет клиента Supabase' };
  for (const [chatId, employeeId] of pairs) {
    const { error } = await sb.from('chat_participants').delete()
      .eq('chat_id', chatId).eq('employee_id', employeeId);
    if (error) return { ok: false, error: error.message };
  }
  return { ok: true, count: pairs.length };
}

/* ============================================================
   Основная синхронизация
   ============================================================ */
async function runAutosync(dataGetter, dataSetter) {
  if (navigator.onLine===false || (typeof offlineWorkspace!=='undefined' && offlineWorkspace.restricted())) return;
  if (_syncInProgress) { _syncPending = true; return; }
  _syncInProgress = true;
  setCloudIndicator('syncing');

  try {
    const live = dataGetter();
    const result = await queueSync(live);
    if (!result.ok) throw Error(result.error);
    if (live !== dataGetter()) throw Error('Локальные данные заменены во время синхронизации');
    dataSetter(live);
    if (typeof offlineDrafts!=='undefined') void offlineDrafts.sync();
    setCloudIndicator('online');
    showToast('✅ Синхронизировано', 'success');
  } catch (e) {
    console.error('Autosync error:', e);
    setCloudIndicator('error');
    showToast('❌ Ошибка синхронизации: ' + e.message, 'error');
    if (typeof offlineWorkspace!=='undefined') void offlineWorkspace.connectionFailed().catch(()=>{});
  } finally {
    _syncInProgress = false;
    if (_syncPending) {
      _syncPending = false;
      setTimeout(() => runAutosync(dataGetter, dataSetter), 1000);
    }
  }
}

/* ---------- Планировщик ---------- */
function scheduleAutosync(dataGetter, dataSetter) {
  if (_syncTimer) clearTimeout(_syncTimer);
  setCloudIndicator('syncing');
  _syncTimer = setTimeout(() => {
    _syncTimer = null;
    runAutosync(dataGetter, dataSetter);
  }, AUTOSYNC_DELAY_MS);
}

/* ---------- Онлайн/офлайн ---------- */
window.addEventListener('online',  () => {
  setCloudIndicator('online');
  showToast('🌐 Интернет восстановлен — синхронизирую…', 'info');
  if (window.__scheduleAutosync) window.__scheduleAutosync();
});
window.addEventListener('offline', () => {
  setCloudIndicator('offline');
  showToast('📴 Нет интернета — данные сохранятся локально', 'warn');
});
