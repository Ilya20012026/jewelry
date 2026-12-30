/* ============================================================
   db.js — локальная база данных (IndexedDB)
   Хранит те же данные, что раньше были в localStorage,
   но надёжнее и с запасом под синхронизацию.
   ============================================================ */

const DB_NAME = "jewelry_local";
const DB_VERSION = 1;
const STORE = "kv"; // key-value хранилище
const DATA_KEY = "appdata"; // ключ, под которым лежит весь объект data

let _db = null;
let localRevision = 0;
let cacheClosed = false;

function openDB() {
  return new Promise((resolve, reject) => {
    // Если уже открыта и не закрывается — используем
    if (_db && !_db._closing) {
      try {
        _db.transaction(STORE, "readonly");
        return resolve(_db);
      } catch (e) {
        _db = null;
      }
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = e => {
      _db = e.target.result;
      _db.onclose = () => { _db = null; };
      resolve(_db);
    };
    req.onerror = e => reject(e.target.error);
  });
}

async function dbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbSet(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const next = localRevision + 1;
    let failure;
    tx.oncomplete = () => {
      if (key === DATA_KEY) localRevision = next;
      resolve();
    };
    tx.onabort = () => reject(failure || tx.error || Error('Транзакция отменена'));
    if (key !== DATA_KEY) { store.put(value,key); return; }
    // Read and compare under the same IDB write lock, including across tabs.
    const request = store.get(DATA_KEY);
    request.onsuccess = () => {
      if (cacheClosed || (request.result?._syncRevision || 0) !== localRevision) {
        failure = Error('Копия изменена в другой вкладке. Экспортируйте правки и перезагрузите страницу.');
        tx.abort();
        return;
      }
      store.put({...value,_syncRevision:next}, key);
    };
  });
}

async function dbDelete(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const req = tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || Error("Транзакция отменена"));
    req.onerror = () => reject(req.error);
  });
}

// Draft edits and acknowledgements share one IndexedDB write lock across tabs.
async function updateDraftStore(owner, update) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const key = 'offline-drafts:' + owner;
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || Error('Не удалось сохранить черновик'));
    const request = store.get(key);
    request.onsuccess = () => {
      try {
        const state = request.result || {};
        result = update(state);
        store.put(state,key);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
  });
}

/* ---------- Публичные функции для приложения ---------- */

/** Загружает объект data из IndexedDB (или null, если пусто) */
async function loadData() {
  const raw = await dbGet(DATA_KEY);
  if (!raw) return null;
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('Неверный формат');
    localRevision = value._syncRevision || 0;
    delete value._syncRevision;
    return value;
  } catch (e) {
    throw Error("Повреждена локальная копия. Запись остановлена: " + e.message);
  }
}

/** Сохраняет объект data в IndexedDB */
let saveTail = Promise.resolve();
function saveData(data) {
  let snapshot;
  try { snapshot = structuredClone(data); } catch (e) { return Promise.reject(e); }
  const task = saveTail.then(() => persistSnapshot(snapshot));
  saveTail = task.catch(() => {});
  return task;
}

async function persistSnapshot(data) {
  try {
    await dbSet(DATA_KEY, data);
  } catch (e) {
    if (e.name === "InvalidStateError" || /closing|closed/i.test(e.message)) {
      _db = null;
      await new Promise(r => setTimeout(r, 100));
      try { await dbSet(DATA_KEY, data); } catch (e2) {
        console.error("Повторная ошибка сохранения:", e2);
        throw e2;
      }
    } else {
      console.error("Ошибка сохранения:", e);
      throw e;
    }
  }
}

/** Удаляет все данные */
async function clearData() {
  cacheClosed = true;
  try {
    await saveTail;
    await dbDelete(DATA_KEY);
    await dbDelete('pre-v2');
    await dbDelete('before-import');
    await dbDelete('before-conflict');
    await dbDelete('offline-access');
    const db = await openDB();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite');
      const store=tx.objectStore(STORE);
      const keys=store.getAllKeys(IDBKeyRange.bound('offline-drafts:','offline-drafts:\uffff'));
      keys.onsuccess=()=>keys.result.forEach(key=>store.delete(key));
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error||Error('Не удалось очистить черновики'));
    });
    localRevision = 0;
  } finally { cacheClosed = false; }
}

/* ---------- Миграция из localStorage (один раз) ---------- */
async function migrateFromLocalStorage() {
  const existing = await loadData();
  if (existing) return existing; // уже мигрировали

  const old = localStorage.getItem("jewelry_v2");
  if (!old) return null; // и мигрировать нечего

  try {
    const parsed = JSON.parse(old);
    await saveData(parsed);
    console.log("✅ Данные перенесены из localStorage в IndexedDB");
    return parsed;
  } catch (e) {
    throw Error("Ошибка переноса локальной копии: " + e.message);
  }
}
