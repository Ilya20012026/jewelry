let _pendingEmployeeAvatar = null;

async function uploadEmployeeAvatar(file) {
  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Нет клиента Supabase");
    const ext = file.name.split('.').pop() || 'jpg';
    const fileName = "avatars/" + Date.now() + "_" + Math.floor(Math.random()*1000) + "." + ext;
    const { error } = await sb.storage.from('product-photos').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);
    return urlData.publicUrl;
  } catch (e) {
    console.error("Ошибка загрузки аватара:", e);
    throw e;
  }
}

function previewEmployeeAvatar(input) {
  const file = input.files[0];
  const preview = document.getElementById("emp_avatar_preview");
  if (!file) {
    preview.innerHTML = "";
    _pendingEmployeeAvatar = null;
    return;
  }
  const reader = new FileReader();
  reader.onload = function(e) {
    preview.innerHTML = `<img src="${e.target.result}" style="width:60px;height:60px;border-radius:50%;object-fit:cover;">`;
  };
  reader.readAsDataURL(file);
  _pendingEmployeeAvatar = file;
}

function previewEditEmployeeAvatar(input) {
  const file = input.files[0];
  const preview = document.getElementById("edit_emp_avatar_preview");
  if (!file) {
    preview.innerHTML = "";
    _pendingEmployeeAvatar = null;
    return;
  }
  const reader = new FileReader();
  reader.onload = function(e) {
    preview.innerHTML = `<img src="${e.target.result}" style="width:60px;height:60px;border-radius:50%;object-fit:cover;">`;
  };
  reader.readAsDataURL(file);
  _pendingEmployeeAvatar = file;
}

function getAvatarHtml(employee, size) {
  if (employee.avatar_url) {
    return `<img src="${employee.avatar_url}" class="avatar" style="width:${size}px;height:${size}px">`;
  } else {
    // Генерируем инициалы
    const names = employee.name.split(' ');
    let initials = '';
    if (names.length > 0) initials += names[0][0];
    if (names.length > 1) initials += names[1][0];
    if (initials === '') initials = '?';

    // Генерируем цвет на основе id
    let hash = 0;
    for (let i = 0; i < String(employee.id).length; i++) {
      hash = String(employee.id).charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = hash % 360;
    const color = `hsl(${hue}, 70%, 45%)`;

    return `<span class="avatar avatar-initials" style="width:${size}px;height:${size}px;background-color:${color};font-size:${size*0.4}px">${initials}</span>`;
  }
}

async function addEmployee() {
  const name = document.getElementById("emp_name").value.trim();
  if (!name) return alert("Введите ФИО сотрудника");
  const role = document.getElementById("emp_role").value;
  const pin = document.getElementById("emp_pin").value.trim();
  if (!pin) return alert("Введите PIN");
  if (pin.length < 4) return alert("PIN должен быть не короче 4 символов");
  const existing = (data.employees || []).find(e => e.pin && e.pin === pin);
  if (existing) return alert("Такой PIN уже используется сотрудником: " + existing.name);

  let avatar_url = null;
  if (_pendingEmployeeAvatar) {
    try {
      avatar_url = await uploadEmployeeAvatar(_pendingEmployeeAvatar);
    } catch (e) {
      alert("Ошибка загрузки аватара: " + e.message);
      return;
    }
  }

  data.employees = data.employees || [];
  data.employees.push({
    id: uid(),
    name,
    role,
    pin,
    phone: document.getElementById("emp_phone").value.trim(),
    note: document.getElementById("emp_note").value.trim(),
    avatar_url,
    updatedAt: new Date().toISOString()
  });

  ["emp_name","emp_phone","emp_note","emp_pin","emp_avatar"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  document.getElementById("emp_avatar_preview").innerHTML = "";
  _pendingEmployeeAvatar = null;
  document.getElementById("emp_role").value = "master";
  save(true);
  renderEmployees();
}

async function delEmployee(id) {
  if (!confirm("Удалить сотрудника навсегда? (Он исчезнет из базы)")) return;

  // Сначала сохраняем локальный tombstone: если облачная операция прервётся,
  // синхронизация не должна вернуть сотрудника из старой копии базы.
  markDeleted(data, "employees", id);
  renderEmployees();
  if (typeof renderResponsibleSelect === 'function') renderResponsibleSelect();
  if (typeof renderBatchResponsibleSelect === 'function') renderBatchResponsibleSelect();
  try { await saveData(data); }
  catch (error) {
    console.error("Не удалось сохранить удаление локально:", error);
    showToast("Не удалось сохранить удаление на этом устройстве. Сотрудник не удалён.", "error");
    return;
  }

  if (!navigator.onLine) {
    if (window.__scheduleAutosync) window.__scheduleAutosync();
    showToast("Сотрудник скрыт на этом устройстве. Удаление из облака ожидает интернет.", "warn");
    return;
  }

  try {
    const sb = await initCloud();
    if (!sb) throw new Error("Supabase недоступен");

    const tombstones = await pushDeleted(data.deleted || {});
    if (!tombstones.ok) throw new Error("Не удалось сохранить запрет на восстановление: " + tombstones.error);

    const { error: deleteError } = await sb.from("employees").delete().eq("id", id).select("id");
    if (deleteError) throw new Error(deleteError.message);

    const { data: remainingEmployee, error: verifyError } = await sb.from("employees")
      .select("id").eq("id", id).maybeSingle();
    if (verifyError) throw new Error("Не удалось проверить результат удаления: " + verifyError.message);
    if (remainingEmployee) throw new Error("Сотрудник всё ещё присутствует в облачной базе");

    showToast("Сотрудник удалён из приложения и облака", "success");
  } catch (error) {
    console.error("Ошибка облачного удаления:", error);
    if (window.__scheduleAutosync) window.__scheduleAutosync();
    showToast("Сотрудник скрыт локально; удаление в облаке не подтверждено. Маркер сохранён, повтор синхронизации запланирован.", "warn");
  }
}

let _currentEditEmployeeId = null;

function openEmployeeModal(id) {
  const emp = (data.employees || []).find(e => String(e.id) === String(id));
  if (!emp) return showToast("Сотрудник не найден", "error");

  _currentEditEmployeeId = id;

  document.getElementById("edit_emp_name").value = emp.name || "";
  document.getElementById("edit_emp_role").value = emp.role || "master";
  document.getElementById("edit_emp_pin").value = "";
  document.getElementById("edit_emp_pin").placeholder = emp.pin ? "Оставьте пустым, чтобы не менять" : "Новый PIN";
  document.getElementById("edit_emp_phone").value = emp.phone || "";
  document.getElementById("edit_emp_note").value = emp.note || "";

  const preview = document.getElementById("edit_emp_avatar_preview");
  if (preview) {
    if (emp.avatar_url) {
      preview.innerHTML = `<img src="${escapeHtml(emp.avatar_url)}" style="width:60px;height:60px;border-radius:50%;object-fit:cover;">`;
    } else {
      const initials = (emp.name || "?").split(" ").map(w => w[0]).join("").slice(0,2).toUpperCase();
      preview.innerHTML = `<span style="width:60px;height:60px;font-size:24px;background:var(--accent);display:inline-flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:600;">${escapeHtml(initials)}</span>`;
    }
  }

  document.getElementById("employee_modal").style.display = "flex";
}

function closeEmployeeModal() {
  _currentEditEmployeeId = null;
  _pendingEmployeeAvatar = null;
  document.getElementById("employee_modal").style.display = "none";
  const prev = document.getElementById("edit_emp_avatar_preview");
  if (prev) prev.innerHTML = "";
  const inp = document.getElementById("edit_emp_avatar");
  if (inp) inp.value = "";
}

async function saveEmployeeFromModal() {
  if (!_currentEditEmployeeId) return;
  const emp = (data.employees || []).find(e => String(e.id) === String(_currentEditEmployeeId));
  if (!emp) return;

  const name = document.getElementById("edit_emp_name").value.trim();
  const pin = document.getElementById("edit_emp_pin").value.trim();

  if (!name) return alert("Введите ФИО");
  if (pin && pin.length < 4) return alert("PIN должен быть не короче 4 символов");

  // Проверка на дубликат PIN у других сотрудников
  const existing = pin && (data.employees || []).find(e => e.pin && e.pin === pin && String(e.id) !== String(emp.id));
  if (existing) return alert("Такой PIN уже используется сотрудником: " + existing.name);

  // Загрузка нового аватара, если есть
  if (_pendingEmployeeAvatar) {
    try {
      emp.avatar_url = await uploadEmployeeAvatar(_pendingEmployeeAvatar);
    } catch (e) {
      alert("Ошибка загрузки аватара: " + e.message);
      return;
    }
  }

  emp.name = name;
  emp.role = document.getElementById("edit_emp_role").value;
  if (pin) emp.pin = pin;
  emp.phone = document.getElementById("edit_emp_phone").value.trim();
  emp.note = document.getElementById("edit_emp_note").value.trim();
  emp.updatedAt = new Date().toISOString();

  save(true);
  renderEmployees();
  closeEmployeeModal();
  showToast("✅ Данные сотрудника обновлены", "success");
  _pendingEmployeeAvatar = null;
}

function renderEmployees() {
  const tbody = document.getElementById("employees_table");
  if (!tbody) return;
  const list = data.employees || [];
  if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('employees', list.map(e => `
    <article class="workspace-entity">
      <div class="entity-heading">${getAvatarHtml(e, 40)}<div><h4>${escapeHtml(e.name)}</h4><small>${e.role === 'admin' ? 'Руководитель' : 'Сотрудник'}</small></div></div>
      <div class="entity-meta"><span>Телефон</span><b>${escapeHtml(e.phone || '—')}</b></div>
      ${e.note ? `<p class="hint">${escapeHtml(e.note)}</p>` : ''}
      <div class="entity-actions"><button class="action" onclick="openEmployeeModal('${escapeHtml(e.id)}')">Редактировать</button>
      <button class="action danger" onclick="delEmployee('${escapeHtml(e.id)}')">Удалить</button></div>
    </article>`), 'Сотрудников пока нет');
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#888;padding:20px;">Пока нет сотрудников. Добавьте первого.</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(e => {
    const roleLabel = e.role === "admin" ? "Руководитель" : "Сотрудник";
    const roleClass = e.role === "admin" ? "badge-done" : "badge-active";
    const avatarHtml = getAvatarHtml(e, 40);
    return `<tr>
      <td>${avatarHtml}</td>
      <td>${escapeHtml(e.name)}</td>
      <td><span class="badge ${roleClass}">${roleLabel}</span></td>
      <td>${e.pin ? "Настроен" : "—"}</td>
      <td>${escapeHtml(e.phone) || "—"}</td>
      <td>${escapeHtml(e.note) || "—"}</td>
      <td style="display:flex; gap:4px;">
        <button class="action" onclick="openEmployeeModal('${e.id}')" style="padding:5px 10px; font-size:12px;">✏️</button>
        <button class="action danger" onclick="delEmployee('${e.id}')" style="padding:5px 10px; font-size:12px;">×</button>
      </td>
    </tr>`;
  }).join("");
}

const AUTH_KEY = "jewelry_auth";
function getAuthSession() { try { const raw = localStorage.getItem(AUTH_KEY); if (!raw) return null; return JSON.parse(raw); } catch (e) { return null; } }
function setAuthSession(emp) { localStorage.setItem(AUTH_KEY, JSON.stringify({ id: emp.id, name: emp.name, role: emp.role, loggedAt: new Date().toISOString() })); }
function clearAuthSession() { localStorage.removeItem(AUTH_KEY); }
function getCurrentUser() {
  const session = getAuthSession(); if (!session) return null;

  // Проверка на удаленного сотрудника
  const isDeleted = (data.deleted?.employees || []).includes(String(session.id));
  if (isDeleted) {
    clearAuthSession();
    return null;
  }

  if (!data.employees || !Array.isArray(data.employees) || data.employees.length === 0) return session;
  const emp = data.employees.find(e => String(e.id) === String(session.id));
  return emp || session;
}
function isAdmin() { const user = getCurrentUser(); return user && user.role === "admin"; }

async function doLogin() {
  const name = (document.getElementById("login_name").value || "").trim();
  const pin = (document.getElementById("login_pin").value || "").trim();
  const errEl = document.getElementById("login_error");
  errEl.textContent = "";
  if (!name || !pin) { errEl.textContent = "Введите ФИО и PIN"; return; }
  let emp = (data.employees || []).find(e => e.name && e.name.toLowerCase() === name.toLowerCase() && e.pin === pin);
  if (!emp) {
    errEl.textContent = "Проверка через облако..."; errEl.style.color = "#b7791f";
    try { const sb = await initCloud(); if (sb) { const { data: remote, error } = await sb.from("employees").select("*"); if (!error && remote && remote.length > 0) { data.employees = remote; await saveData(data); emp = remote.find(e => e.name && e.name.toLowerCase() === name.toLowerCase() && e.pin === pin); } } } catch (e) { console.error("Ошибка запроса к облаку:", e); }
  }
  errEl.textContent = ""; errEl.style.color = "";
  if (!emp) { errEl.textContent = "Неверные ФИО или PIN"; return; }

  // Проверка на удаленного сотрудника
  const isDeleted = (data.deleted?.employees || []).includes(String(emp.id));
  if (isDeleted) {
    errEl.textContent = "Этот сотрудник был удалён. Вход запрещён.";
    return;
  }

  setAuthSession(emp); showApp();
}

function showApp() {
  document.getElementById("login_screen").style.display = "none";
  document.getElementById("login_screen").classList.add("hidden");
  document.getElementById("app_main").style.display = "block";
  const user = getCurrentUser();
  applyRoleRestrictions(user);


  const nameEl = document.getElementById("current_user_name");
  const avatarEl = document.getElementById("current_user_avatar");
  if (nameEl && user) nameEl.textContent = user.name;
  if (avatarEl && user) avatarEl.innerHTML = getAvatarHtml(user, 32);

  if (typeof renderAll === "function") renderAll();
  if (typeof renderEmployees === "function") renderEmployees();
  if (typeof renderNotifications === "function") renderNotifications();
  if (typeof refreshRusichPushButton === 'function') refreshRusichPushButton();
  if (typeof openPendingRusichPush === 'function') setTimeout(openPendingRusichPush, 0);

  // Показываем напоминание сразу после входа, не ожидая фоновой синхронизации.
  if (typeof checkShiftStart === 'function') checkShiftStart();

  // НОВОЕ: Проверка обеда сразу при входе
  setTimeout(() => {
    const user = getCurrentUser();
    if (!user) return;
    // Проверяем, включен ли контроль смены для сотрудника
    if (user.shift_settings?.enabled === false) return;

    const now = new Date();
    const currentTime = now.getHours().toString().padStart(2,'0') + ":" + now.getMinutes().toString().padStart(2,'0');
    const companyShiftSettings = data.settings[0] || {};
    const lunchStart = user.shift_settings?.lunch_start || companyShiftSettings.lunch_start || "13:00";
    const lunchEnd = user.shift_settings?.lunch_end || companyShiftSettings.lunch_end || "13:45";
    const today = localDateKey(now);

    // Показываем уведомление об обеде ТОЛЬКО при открытой смене
    const myShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");
    if (!myShift) return;

    if (currentTime >= lunchStart && currentTime < lunchEnd && !myShift.lunch_done && !myShift.lunch_notified) {
      showToast("🍲 Сейчас обед (с " + lunchStart + " до " + lunchEnd + "). Отдохните!", "info");
      myShift.lunch_notified = true;
      save();
    }
  }, 1500);
} // <-- ВОТ ЭТА СКОБКА ЗАКРЫВАЕТ ФУНКЦИЮ showApp

function hideApp() {
  document.getElementById("login_screen").style.display = "flex";
  document.getElementById("login_screen").classList.remove("hidden");
  document.getElementById("app_main").style.display = "none";
  document.body.classList.remove("is-master", "is-admin");
}

function doLogout() {
  if (!confirm("Выйти из приложения?")) return;
  if (typeof detachRusichPushOnLogout === 'function') detachRusichPushOnLogout();
  if (window._realtimeChannel) {
    window._realtimeChannel.unsubscribe();
    window._realtimeChannel = null;
  }
  clearAuthSession();
  document.getElementById("login_name").value = "";
  document.getElementById("login_pin").value = "";
  document.getElementById("login_error").textContent = "";
  hideApp();
}

function checkSession() {
  const session = getAuthSession();
  if (session && session.id) {
    const empExists = (data.employees || []).some(e => String(e.id) === String(session.id));
    if (!empExists && data.employees.length > 0) {
      clearAuthSession();
      console.warn("Сессия удалённого сотрудника сброшена.");
    }
  }

  let user = getCurrentUser();
  if (!user) {
    const session = getAuthSession();
    if (session && session.id) { user = session; }
  }

  // Прячем экран загрузки
  const splash = document.getElementById("splash_screen");
  if (splash) {
    splash.style.opacity = "0";
    setTimeout(() => { splash.remove(); }, 300); // Удаляем из DOM через 0.3 сек
  }

  if (user) {
    showApp();
  } else {
    hideApp();
  }
}
