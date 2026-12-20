const shiftDefaults = {work_start:'09:30', lunch_start:'13:00', lunch_end:'13:45', work_end:'16:40'};

function shiftSchedule(employee) {
  const profile = data.employees?.find(row => String(row.id) === String(employee?.id)) || employee;
  const settings = profile?.shift_settings || {};
  const schedule = { ...settings };
  for (const [key, fallback] of Object.entries(shiftDefaults))
    schedule[key] = (settings[key] || data.settings?.[0]?.[key] || fallback).slice(0,5);
  return schedule;
}

function readShiftSchedule(prefix) {
  const times = Object.fromEntries(Object.keys(shiftDefaults).map(key =>
    [key, document.getElementById(prefix + key).value]));
  const {work_start:start, lunch_start:from, lunch_end:to, work_end:end} = times;
  if (!start || !from || !to || !end || start >= end || from < start || to < from || to > end) {
    showToast("Проверьте время смены. Обед должен быть внутри рабочего дня.", "warn");
    return null;
  }
  return times;
}

async function saveShiftSettings() {
  const times = readShiftSchedule('set_');
  if (!times) return;
  data.settings = [{id:'main', ...data.settings[0], ...times, updatedAt:new Date().toISOString()}];
  if (await save() === false) return;
  renderShiftSettingsEmployees();
  showToast("✅ Настройки сохранены", "success");
}

// 2. Рендер чек-листа для админа
function renderShiftSettings() {
  const st = data.settings[0] || {};
  document.getElementById("set_work_start").value = st.work_start || "09:30";
  document.getElementById("set_lunch_start").value = st.lunch_start || "13:00";
  document.getElementById("set_lunch_end").value = st.lunch_end || "13:45";
  document.getElementById("set_work_end").value = st.work_end || "16:40";

  const list = document.getElementById("checklist_admin_list");
  list.innerHTML = (st.checklist || []).map((item, i) => `
    <div style="display:flex; justify-content:space-between; padding:8px; border-bottom:1px solid #333;">
      <span>${escapeHtml(item)}</span>
      <button class="action danger" onclick="delChecklistItem(${i})" style="padding:2px 6px; font-size:10px;">×</button>
    </div>
  `).join("");
}

function addChecklistItem() {
  const val = document.getElementById("new_checklist_item").value.trim();
  if (!val) return;
  const st = data.settings[0] || { id: "main", checklist: [] };
  if (!st.checklist) st.checklist = [];
  st.checklist.push(val);
  st.updatedAt = new Date().toISOString();
  data.settings = [st];
  document.getElementById("new_checklist_item").value = "";
  save(); renderShiftSettings();
}

// --- СИСТЕМА НАСТРОЕК СМЕН ПО СОТРУДНИКАМ ---
function renderShiftSettingsEmployees() {
  const tbody = document.getElementById("shifts_employees_table");
  if (!tbody) return;

  const emps = data.employees || [];
  tbody.innerHTML = emps.map(emp => {
    const ss = shiftSchedule(emp);
    const isEnabled = ss.enabled !== false;
    const work = (ss.work_start || "09:30") + " – " + (ss.work_end || "16:40");
    const lunch = (ss.lunch_start || "13:00") + " – " + (ss.lunch_end || "13:45");
    const statusBadge = isEnabled
      ? '<span style="color:#4ade80; font-weight:bold;">🟢 Включен</span>'
      : '<span style="color:#f87171; font-weight:bold;">🔴 Выключен</span>';

    return `
      <tr>
        <td><b>${escapeHtml(emp.name)}</b><br><small style="color:#888;">${emp.role === 'admin' ? 'Руководитель' : 'Сотрудник'}</small></td>
        <td>${work}</td>
        <td>${lunch}</td>
        <td>${statusBadge}</td>
        <td><button class="action" onclick="openShiftSettingsModal('${emp.id}')" style="padding:4px 8px;">✏️ Настроить</button></td>
      </tr>
    `;
  }).join("") || '<tr><td colspan="5" style="text-align:center;">Нет сотрудников</td></tr>';
}

let _currentShiftEmpId = null;

function openShiftSettingsModal(empId) {
  const emp = (data.employees || []).find(e => String(e.id) === String(empId));
  if (!emp) return;
  _currentShiftEmpId = empId;

  const ss = shiftSchedule(emp);

  document.getElementById("shift_emp_modal_title").textContent = "Настройки смены: " + emp.name;
  document.getElementById("shift_emp_enabled").checked = ss.enabled !== false;
  document.getElementById("shift_emp_work_start").value = ss.work_start || "09:30";
  document.getElementById("shift_emp_work_end").value = ss.work_end || "16:40";
  document.getElementById("shift_emp_lunch_start").value = ss.lunch_start || "13:00";
  document.getElementById("shift_emp_lunch_end").value = ss.lunch_end || "13:45";
  document.getElementById("shift_emp_checklist").value = (ss.checklist || []).join(", ");

  document.getElementById("shift_emp_modal").style.display = "flex";
}

function saveShiftEmpSettings() {
  if (!_currentShiftEmpId) return;
  const emp = (data.employees || []).find(e => String(e.id) === String(_currentShiftEmpId));
  if (!emp) return;

  const enabled = document.getElementById("shift_emp_enabled").checked;
  const times = enabled ? readShiftSchedule("shift_emp_") : {};
  if (!times) return;
  emp.shift_settings = {
    ...emp.shift_settings, ...times, enabled,
    checklist: document.getElementById("shift_emp_checklist").value.split(",").map(s => s.trim()).filter(Boolean)
  };

  emp.updatedAt = new Date().toISOString();
  save(true);
  renderShiftSettingsEmployees();
  document.getElementById("shift_emp_modal").style.display = "none";
  showToast("✅ Настройки смены обновлены", "success");
}

function delChecklistItem(index) {
  const st = data.settings[0];
  st.checklist.splice(index, 1);
  st.updatedAt = new Date().toISOString();
  save(); renderShiftSettings();
}

// 3. Логика приветствия (вызывается при входе)
function getShiftPromptDismissalKey(userId, date = localDateKey()) {
  return `rusich_shift_prompt_dismissed_v1_${String(userId)}_${date}`;
}

function dismissShiftPrompt(userId, date = localDateKey()) {
  try { localStorage.setItem(getShiftPromptDismissalKey(userId, date), '1'); } catch (_) {}
}

function checkShiftStart() {
  // Wait for the first cloud sync so an existing cross-device shift cannot
  // trigger a stale prompt that appears and disappears a moment later.
  if (typeof window !== 'undefined' && window.__shiftPromptSyncState === 'pending') return;
  const user = getCurrentUser();
  if (!user) return;
  const modal = document.getElementById("shift_start_modal");
  if (!modal || modal.style.display === "flex") return;
  const today = localDateKey();
  try {
    if (localStorage.getItem(getShiftPromptDismissalKey(user.id, today)) === '1') return;
  } catch (_) {}

  // Проверяем, есть ли уже запись о смене на сегодня
  const existingShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today);

  // Если уже зарегистрирована или сотрудник выбрал «Просто зашел» — не повторяем плашку.
  if (existingShift && ["active", "closed", "passing"].includes(existingShift.status)) return;

  const ss = shiftSchedule(user);
  if (ss.enabled === false) return; // Если контроль выключен — ничего не показываем

  const workStart = ss.work_start || "09:30";
  const now = new Date();
  const currentTime = now.getHours().toString().padStart(2,'0') + ":" + now.getMinutes().toString().padStart(2,'0');

  // --- СЦЕНАРИЙ 1: ЗАШЕЛ РАНО ---
  if (currentTime < workStart) {
    const [h1, m1] = currentTime.split(':').map(Number);
    const [h2, m2] = workStart.split(':').map(Number);
    const diff = (h2 * 60 + m2) - (h1 * 60 + m1);

    document.getElementById("shift_greeting").textContent = `Здравствуйте, ${user.name}!`;
    document.getElementById("shift_status_text").textContent = `До начала смены осталось ${diff} минут (в ${workStart}). Вы можете зайти в приложение.`;

    // Меняем кнопку на "Понятно"
    const btnContainer = document.querySelector("#shift_start_modal button");
    btnContainer.textContent = "Понятно, зайти";
    btnContainer.onclick = () => {
      dismissShiftPrompt(user.id, today);
      document.getElementById("shift_start_modal").style.display = "none";
    };

    // Показываем список задач на сегодня
    const myTasks = getTasksForDay(today).filter(t => t.responsible === user.name);
    document.getElementById("shift_tasks_list").innerHTML = myTasks.map(t => `
      <div style="padding:8px; border-bottom:1px solid #333;">
        <b>${escapeHtml(t.title)}</b> ${t.done ? '✅' : '⏳'}
      </div>
    `).join("") || "<p>Задач на сегодня нет.</p>";

    modal.style.display = "flex";
    return;
  }

  // --- СЦЕНАРИЙ 2: ЗАШЕЛ ВОВРЕМЯ ИЛИ С ОПОЗДАНИЕМ (ДО 2 ЧАСОВ) ---
  if (currentTime >= workStart) {
    const [h1, m1] = currentTime.split(':').map(Number);
    const [h2, m2] = workStart.split(':').map(Number);
    const diff = (h1 * 60 + m1) - (h2 * 60 + m2);

    let statusText = "";
    if (diff <= 0) {
      statusText = "Вы успели вовремя!";
    } else if (diff <= 120) { // Опоздание до 2 часов
      statusText = `Вы опоздали на ${diff} минут.`;
    } else { // Опоздание больше 2 часов
      statusText = `Вы зашли в ${currentTime}, смена началась в ${workStart}.`;
    }

    document.getElementById("shift_greeting").textContent = `Здравствуйте, ${user.name}!`;
    document.getElementById("shift_status_text").textContent = statusText;

    // Показываем список задач
    const myTasks = getTasksForDay(today).filter(t => t.responsible === user.name);
    document.getElementById("shift_tasks_list").innerHTML = myTasks.map(t => `
      <div style="padding:8px; border-bottom:1px solid #333;">
        <b>${escapeHtml(t.title)}</b> ${t.done ? '✅' : '⏳'}
      </div>
    `).join("") || "<p>Задач на сегодня нет.</p>";

    // Если опоздание больше 2 часов — показываем две кнопки
    const btnContainer = document.querySelector("#shift_start_modal button");
    if (diff > 120) {
      btnContainer.textContent = "Начать смену";
      btnContainer.onclick = () => startWorkDay(false);

      // Добавляем вторую кнопку "Просто зашел"
      let secondBtn = document.getElementById("shift_pass_btn");
      if (!secondBtn) {
        secondBtn = document.createElement("button");
        secondBtn.id = "shift_pass_btn";
        secondBtn.className = "action";
        secondBtn.style.cssText = "width:100%; margin-top:10px; background:transparent; border:1px solid rgba(255,255,255,0.2);";
        secondBtn.textContent = "Просто зашел";
        secondBtn.onclick = () => startWorkDay(true);
        document.querySelector("#shift_start_modal div:last-child").appendChild(secondBtn);
      }
      secondBtn.style.display = "block";
    } else {
      btnContainer.textContent = "Начать рабочий день";
      btnContainer.onclick = () => startWorkDay(false);
      const secondBtn = document.getElementById("shift_pass_btn");
      if (secondBtn) secondBtn.style.display = "none";
    }

    modal.style.display = "flex";
  }
}

let _startingShift = false;
async function startWorkDay(isPassing = false) {
  if (_startingShift) return;
  _startingShift = true;
  const user = getCurrentUser();
  if (!user) { _startingShift = false; return; }
  const today = localDateKey();
  const now = new Date();
  const timeStr = now.getHours().toString().padStart(2, '0') + ':' + now.getMinutes().toString().padStart(2, '0');
  try {
    data.shifts = data.shifts || [];
    // Локальная копия сразу после входа может отставать от облака.
    if (!isPassing && navigator.onLine) {
      try {
        const sb = await initCloud();
        if (sb) {
          const { data: remoteShift, error } = await sb.from('shifts').select('*')
            .eq('employee_id', user.id).eq('date', today).in('status', ['active', 'closed']).limit(1).maybeSingle();
          if (!error && remoteShift) {
            if (!data.shifts.some(item => String(item.id) === String(remoteShift.id))) data.shifts.push(remoteShift);
            saveData(data).catch(e => console.warn('Не удалось сохранить смену после проверки:', e));
            document.getElementById('shift_start_modal').style.display = 'none';
            showToast('Смена на сегодня уже зарегистрирована. Повторный запуск отменён.', 'info');
            return;
          }
        }
      } catch (error) { console.warn('Проверка смены в облаке недоступна; продолжаю по локальным данным.', error); }
    }

    const existingIndex = data.shifts.findIndex(item => String(item.employee_id) === String(user.id) && item.date === today);
    const existing = existingIndex >= 0 ? data.shifts[existingIndex] : null;
    if (existing && ['active', 'closed'].includes(existing.status)) {
      document.getElementById('shift_start_modal').style.display = 'none';
      showToast('Смена на сегодня уже зарегистрирована. Повторный запуск отменён.', 'info');
      return;
    }
    const shift = existing || { id: uid(), employee_id: user.id, employee_name: user.name, date: today, start_time: timeStr };
    shift.employee_name = user.name;
    shift.start_time = timeStr;
    shift.status = isPassing ? 'passing' : 'active';
    shift.updatedAt = now.toISOString();
    if (existing) data.shifts[existingIndex] = shift;
    else data.shifts.push(shift);
    save();
    if (isPassing) dismissShiftPrompt(user.id, today);
    document.getElementById('shift_start_modal').style.display = 'none';
    showToast(isPassing ? '👀 Вы зашли просто посмотреть. Смена не открыта.' : '🚀 Рабочий день начат!', isPassing ? 'info' : 'success');
  } finally {
    _startingShift = false;
  }
}

// 4. Логика напоминаний (Обед и Конец дня) - НОВАЯ БЛОКИРУЮЩАЯ СИСТЕМА
setInterval(() => {
  const user = getCurrentUser();
  if (!user) return;

  const ss = shiftSchedule(user);
  if (ss.enabled === false) return;
  const st = {
    lunch_start: ss.lunch_start || "13:00",
    lunch_end: ss.lunch_end || "13:45",
    work_end: ss.work_end || "16:40"
  };
  const now = new Date();
  const currentTime = now.getHours().toString().padStart(2,'0') + ":" + now.getMinutes().toString().padStart(2,'0');
  const today = localDateKey(now);

  // Проверяем, что смена ОТКРЫТА (status === "active")
  const myShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");
  if (!myShift) return; // Если смена не открыта — ничего не показываем

  // --- ОБЕД ---
  if (currentTime >= st.lunch_start && currentTime < st.lunch_end) {
    if (!myShift.lunch_done) {
      const lunchModal = document.getElementById("lunch_modal");
      if (lunchModal && lunchModal.style.display !== "flex") {
        lunchModal.style.display = "flex";
        showToast("🍲 Начался обеденный перерыв", "info");
      }
    }
  }

  // --- КОНЕЦ ДНЯ ---
  if (currentTime >= st.work_end) {
    if (!myShift.end_day_done) {
      const endModal = document.getElementById("end_day_modal");
      if (endModal && endModal.style.display !== "flex") {
        endModal.style.display = "flex";
        showToast("🌙 Рабочий день заканчивается", "info");
      }
    }
  }
}, 30000); // Проверка каждые 30 секунд

// 5. Окно закрытия смены
function renderShiftEndModal(shift) {
  const today = localDateKey();
  const myTasks = getTasksForDay(today).filter(t => t.responsible === shift.employee_name);

  document.getElementById("shift_end_tasks").innerHTML = myTasks.map(t => `
    <div style="display:flex; align-items:center; gap:10px; margin-bottom:8px;">
      <input type="checkbox" id="end_task_${escapeHtml(String(t.id))}" data-task-id="${escapeHtml(String(t.id))}" ${t.done ? 'checked disabled' : typeof isSupplyPlan === 'function' && isSupplyPlan(t) ? 'disabled' : ''}>
      <label for="end_task_${escapeHtml(String(t.id))}">${escapeHtml(t.title || t.product_name || "Без названия")}${typeof isSupplyPlan === 'function' && isSupplyPlan(t) ? ' · закрывается в поставках' : ''}</label>
    </div>
  `).join("") || "<p>Задач не было.</p>";

  const emp = (data.employees || []).find(e => String(e.id) === String(shift.employee_id));
  const checklist = getShiftChecklistItems(shift, emp);
  document.getElementById("shift_end_checklist").innerHTML = checklist.map((entry, i) => `
    <div style="display:flex; align-items:center; gap:10px; margin-bottom:8px;">
      <input type="checkbox" id="end_chk_${i}" data-checklist-index="${i}" ${entry.completed ? 'checked' : ''} onchange="updateShiftChecklist(this.dataset.checklistIndex, this.checked)">
      <label for="end_chk_${i}">${escapeHtml(entry.label)}</label>
    </div>
  `).join("");
}

function getShiftChecklistItems(shift, employee = null) {
  if (Array.isArray(shift.end_checklist)) {
    return shift.end_checklist.map(item => typeof item === "string"
      ? { label: item, completed: false, completed_at: null, completed_by: null }
      : { label: String(item.label || ""), completed: item.completed === true, completed_at: item.completed_at || null, completed_by: item.completed_by || null });
  }
  const emp = employee || (data.employees || []).find(e => String(e.id) === String(shift.employee_id));
  const employeeChecklist = emp?.shift_settings?.checklist;
  const labels = Array.isArray(employeeChecklist) && employeeChecklist.length
    ? employeeChecklist
    : (data.settings?.[0]?.checklist || []);
  return labels.map(label => ({ label: String(label), completed: false, completed_at: null, completed_by: null }));
}

function updateShiftChecklist(index, completed) {
  const user = getCurrentUser();
  if (!user) return;
  const position = Number(index);
  if (!Number.isInteger(position) || position < 0) return;
  const today = localDateKey();
  const shift = (data.shifts || []).find(item =>
    String(item.employee_id) === String(user.id) && item.date === today && item.status === "active");
  if (!shift) return;
  const checklist = getShiftChecklistItems(shift);
  if (!checklist[position]) return;
  checklist[position].completed = Boolean(completed);
  checklist[position].completed_at = completed ? new Date().toISOString() : null;
  checklist[position].completed_by = String(user.id);
  shift.end_checklist = checklist;
  shift.updatedAt = new Date().toISOString();
  save(true);
}

function closeWorkDay() {
  const user = getCurrentUser();
  if (!user) return;
  const today = localDateKey();
  const now = new Date();
  const timeStr = now.getHours().toString().padStart(2,'0') + ":" + now.getMinutes().toString().padStart(2,'0');

  const shift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");
  if (!shift) return;

  // Отмеченные задачи закрываются в календаре именно на дату этой смены.
  document.querySelectorAll("#shift_end_tasks input[data-task-id]:checked:not(:disabled)").forEach(input => {
    const task = typeof getTasksForDay === 'function'
      ? getTasksForDay(today).find(row => String(row.id) === input.dataset.taskId)
      : null;
    if (!task?.done && (!task || task.responsible === shift.employee_name)) {
      toggleTaskDone(input.dataset.taskId, today);
    }
  });

  // Сохраняем снимок чек-листа вместе со сменой, включая невыполненные пункты.
  shift.end_checklist = getShiftChecklistItems(shift);
  shift.end_time = timeStr;
  shift.status = "closed";
  shift.updatedAt = new Date().toISOString();

  save();
  document.getElementById("shift_end_modal").style.display = "none";
  showToast("✅ Смена закрыта! Хорошего вечера.", "success");
}

// 6. История смен для админа
function renderShiftsHistory() {
  const dateFilter = document.getElementById("shift_filter_date").value;
  const empFilter = document.getElementById("shift_filter_emp").value;

  let shifts = data.shifts || [];
  if (dateFilter) shifts = shifts.filter(s => s.date === dateFilter);
  if (empFilter) shifts = shifts.filter(s => String(s.employee_id) === String(empFilter));

  const list = document.getElementById("shifts_history_list");
  list.innerHTML = shifts.map(s => `
    <div class="card" style="margin-bottom:8px; background:#222;">
      <b>${escapeHtml(s.employee_name)}</b> — ${s.date} (${s.start_time} - ${s.end_time || '...'})
      <span style="color:${s.status === 'closed' ? '#4ade80' : '#fbbf24'};">${s.status === 'closed' ? 'Закрыта' : s.status === 'passing' ? 'Без начала смены' : 'Активна'}</span>
    </div>
  `).join("") || "<p>Нет смен.</p>";
}

/* ============================================================
   SEO-РЕНТГЕН: Система анализа данных Wildberries
   ============================================================ */

// Функция для рендеринга дашборда SEO данных

// Функция для открытия деталей карточки
