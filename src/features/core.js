const KEY = "jewelry_v2";
const EMPTY_DATA = {
  materials: [], products: [], cycles: [], opokas: [],
  batches: [], stock: [], archive: [],
  tasks: [], employees: [], groups: [], supplies: [], contractors: [], contractor_categories: [],
  chats: [], messages: [], chat_participants: [], chat_reads: [],
  boards: [], columns: [], board_tasks: [],
  notifications: [],
  settings: [{ id: "main", work_start: "09:30", lunch_start: "13:00", lunch_end: "13:45", work_end: "16:40", checklist: ["Помыть стол", "Убрать инструменты"] }],
  shifts: [],
  individual_orders: [], individual_order_archive: []
};

let data = JSON.parse(JSON.stringify(EMPTY_DATA));
let writeOffStockId = null;
let chartFunnel = null;

function load() { return EMPTY_DATA; }

function localDateKey(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseLocalDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function save(immediate = false) {
  const current = data;
  return saveData(current).then(async () => {
    if (current !== data) return;
    if (immediate && typeof pushAll === 'function') {
      const result = await pushAll(current);
      if (!result.ok) throw Error(result.error);
    } else window.__scheduleAutosync?.();
    return true;
  }).catch(error => {
    setCloudIndicator('error');
    showToast('Ошибка сохранения: ' + error.message, 'error');
    return false;
  });
}
let lastGeneratedId = 0;
function uid() {
  // Несколько строк документа могут создаваться в одну миллисекунду.
  lastGeneratedId = Math.max(lastGeneratedId + 1, Date.now() + Math.floor(Math.random()*1000));
  return lastGeneratedId;
}

/* ============================================================
   НОВОЕ: Красивые уведомления (Toasts) вместо alert
   ============================================================ */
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
    document.body.appendChild(box);
  }

  const el = document.createElement('div');
  el.className = 'toast-item ' + (type || 'info');
  el.textContent = msg;
  box.appendChild(el);

  requestAnimationFrame(() => el.classList.add('show'));

  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

// Перехватываем стандартный alert, чтобы он вызывал красивые уведомления
const originalAlert = window.alert;
window.alert = function(message) {
  if (typeof showToast === 'function') {
    let type = "info";
    const lowerMsg = String(message).toLowerCase();
    if (lowerMsg.includes("ошибка") || lowerMsg.includes("неверные") || lowerMsg.includes("недостаточно")) type = "error";
    if (lowerMsg.includes("введите") || lowerMsg.includes("выберите") || lowerMsg.includes("укажите")) type = "warn";
    if (lowerMsg.includes("успешно") || lowerMsg.includes("создана") || lowerMsg.includes("готово")) type = "success";
    showToast(message, type);
  } else {
    originalAlert(message);
  }
};

/* ---------- КАЛЕНДАРЬ: состояние ---------- */
