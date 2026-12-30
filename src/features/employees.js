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
  if(!isAdmin()||!tabAllowed('employees')) return;
  const name = document.getElementById("emp_name").value.trim();
  if (!name) return alert("Введите ФИО сотрудника");
  const email = (document.getElementById("emp_email")?.value || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return alert("Введите email сотрудника для приглашения.");
  if (data.employees?.some(row => String(row.email || '').trim().toLowerCase() === email))
    return alert("Сотрудник с такой почтой уже есть. Откройте его карточку для повторного приглашения.");
  const role = document.getElementById("emp_role").value;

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
  const employeeId = uid();
  data.employees.push({
    id: employeeId,
    job_title: document.getElementById('emp_job')?.value.trim()||'',
    tab_access: selectedTabAccess('emp_'),
    name,
    role,
    email,
    phone: document.getElementById("emp_phone").value.trim(),
    note: document.getElementById("emp_note").value.trim(),
    avatar_url,
    updatedAt: new Date().toISOString()
  });

  ["emp_name","emp_job","emp_email","emp_phone","emp_note","emp_avatar"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  document.getElementById("emp_avatar_preview").innerHTML = "";
  _pendingEmployeeAvatar = null;
  document.getElementById("emp_role").value = "master";
  setupAccessEditor("emp_",{role:"master"});
  await saveData(data);
  const sync = await pushAll(data);
  renderEmployees();
  try {
    if (!sync.ok) throw new Error("Профиль пока не синхронизирован с облаком. Повторите приглашение после синхронизации.");
    const saved = data.employees.find(row => String(row.id) === String(employeeId));
    if (saved?.email !== email) throw Error("После синхронизации профиль изменился. Проверьте карточку.");
    await inviteRusichEmployee(employeeId, email);
    showToast("Сотрудник добавлен, ссылка для входа отправлена на почту.", "success");
  } catch (error) {
    showToast("Профиль создан, но приглашение не отправлено: " + (error.message || "ошибка почты"), "warn");
  }
}

async function delEmployee(id) {
  if(!isAdmin()||!tabAllowed('employees')) return;
  if (String(getCurrentUser()?.id) === String(id)) return showToast("Нельзя удалить собственную учётную запись", "warn");
  const employee = (data.employees || []).find(item => String(item.id) === String(id));
  if (!confirm(`Уволить / удалить ${employee?.name || 'сотрудника'}? Карточка исчезнет из приложения, а вход в систему по его логину будет отозван.`)) return;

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

    const tombstones = await pushDeleted({employees:[String(id)]});
    if (!tombstones.ok) throw new Error("Не удалось сохранить запрет на восстановление: " + tombstones.error);

    const { data: deleteResult, error: deleteError } = await sb.rpc("rusich_app_delete_employee", { p_employee_id: String(id) });
    if (deleteError || !deleteResult?.ok) throw new Error(deleteError?.message || "Удаление не подтверждено сервером");

    const { data: remainingRows, error: verifyError } = await sb.from("employees_app").select("employee");
    if (verifyError) throw new Error("Не удалось проверить результат удаления: " + verifyError.message);
    if ((remainingRows || []).some(row => String(row.employee?.id) === String(id))) throw new Error("Сотрудник всё ещё присутствует в облачной базе");

    showToast("Сотрудник удалён из приложения и облака", "success");
  } catch (error) {
    console.error("Ошибка облачного удаления:", error);
    if (window.__scheduleAutosync) window.__scheduleAutosync();
    showToast("Сотрудник скрыт локально; удаление в облаке не подтверждено. Маркер сохранён, повтор синхронизации запланирован.", "warn");
  }
}

let _currentEditEmployeeId = null;

function openEmployeeModal(id) {
  if(!isAdmin()||!tabAllowed('employees')) return;
  const emp = (data.employees || []).find(e => String(e.id) === String(id));
  if (!emp) return showToast("Сотрудник не найден", "error");

  _currentEditEmployeeId = id;

  document.getElementById("edit_emp_name").value = emp.name || "";
  document.getElementById("edit_emp_role").value = emp.role || "master";
  document.getElementById('edit_emp_job').value=emp.job_title||'';
  setupAccessEditor('edit_emp_',emp);
  document.getElementById("edit_emp_email").value = emp.email || "";
  document.getElementById("edit_emp_invite_status").textContent = "";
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
  if(!isAdmin()||!tabAllowed('employees')) return;
  if (!_currentEditEmployeeId) return;
  const employeeIndex = (data.employees || []).findIndex(e => String(e.id) === String(_currentEditEmployeeId));
  if (employeeIndex < 0) return;
  const emp = data.employees[employeeIndex];
  const previous = { ...emp };

  const name = document.getElementById("edit_emp_name").value.trim();
  const email = (document.getElementById("edit_emp_email")?.value || "").trim().toLowerCase();
  const emailChanged = String(previous.email || '').trim().toLowerCase() !== email;

  if (!name) return alert("Введите ФИО");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return alert("Проверьте email сотрудника.");
  if (previous.email && emailChanged && !email) return alert("Чтобы сменить почту входа, укажите новый email сотрудника.");

  // Загрузка нового аватара, если есть
  if (_pendingEmployeeAvatar) {
    try {
      emp.avatar_url = await uploadEmployeeAvatar(_pendingEmployeeAvatar);
    } catch (e) {
      alert("Ошибка загрузки аватара: " + e.message);
      return;
    }
  }

  if (previous.email && emailChanged) {
    try {
      const sb = await initCloud();
      if (!sb) throw new Error('Нет соединения с Supabase.');
      const { data: available, error } = await sb.rpc('rusich_app_employee_email_available', {
        p_employee_id: String(emp.id), p_email: email
      });
      if (error || available !== true) throw new Error('Эта почта уже связана с другим сотрудником или доступна только владельцу.');
    } catch (error) { return showToast(error.message || 'Не удалось проверить новую почту.', 'error'); }
  }

  emp.job_title=document.getElementById('edit_emp_job').value.trim();
  if(getCurrentUser()?.accessRole==='owner' && String(emp.id)!==String(getCurrentUser().id)) emp.tab_access=selectedTabAccess('edit_emp_');
  emp.name = name;
  emp.role = document.getElementById("edit_emp_role").value;
  emp.email = email;
  delete emp.pin;
  emp.phone = document.getElementById("edit_emp_phone").value.trim();
  emp.note = document.getElementById("edit_emp_note").value.trim();
  emp.updatedAt = new Date().toISOString();

  await saveData(data);
  const sync = await pushAll(data);
  if (!sync.ok) {
    data.employees[employeeIndex] = previous;
    await saveData(data);
    return showToast('Не удалось сохранить сотрудника в облаке: ' + sync.error, 'error');
  }
  if (emailChanged && previous.email) {
    try {
      const sb = await initCloud();
      if (!sb) throw new Error('Нет соединения с Supabase.');
      const { error } = await sb.rpc('rusich_app_revoke_employee', { p_employee_id: String(emp.id) });
      if (error) throw new Error('Не удалось отозвать старый доступ. Измените почту только после проверки прав руководителя.');
    } catch (error) {
      data.employees[employeeIndex] = previous;
      await saveData(data);
      await pushAll(data);
      return showToast(error.message || 'Не удалось безопасно изменить почту.', 'error');
    }
  }
  renderEmployees();
  closeEmployeeModal();
  showToast(emailChanged && previous.email
    ? "Почта изменена, старый вход отозван. Откройте редактирование и отправьте сотруднику новое приглашение."
    : "✅ Данные сотрудника обновлены", emailChanged && previous.email ? "warn" : "success");
  _pendingEmployeeAvatar = null;
}

async function inviteCurrentEmployee() {
  if (!_currentEditEmployeeId) return;
  await sendRusichEmployeeInvite(_currentEditEmployeeId);
}

async function revokeCurrentEmployeeAccess() {
  if (String(getCurrentUser()?.id) === String(_currentEditEmployeeId)) return showToast("Нельзя отозвать собственный доступ", "warn");
  if (!_currentEditEmployeeId) return;
  if (!confirm('Отозвать email-доступ к приложению у этого сотрудника?')) return;
  const status = document.getElementById('edit_emp_invite_status');
  try { await revokeRusichEmployeeAccess(_currentEditEmployeeId, status); }
  catch (error) { if (status) status.textContent = error.message || 'Не удалось отозвать доступ.'; }
}

function renderEmployees() {
  const tbody = document.getElementById("employees_table");
  if (!tbody) return;
  const list = data.employees || [];
  if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('employees', list.map(e => `
    <article class="workspace-entity">
      <div class="entity-heading">${getAvatarHtml(e, 40)}<div><h4>${escapeHtml(employeeLabel(e))}</h4><small>${e.role === 'admin' ? 'Руководитель' : 'Сотрудник'}</small></div></div>
      <div class="entity-meta"><span>Email для входа</span><b>${escapeHtml(e.email || 'Не привязан')}</b></div>
      <div class="entity-meta"><span>Телефон</span><b>${escapeHtml(e.phone || '—')}</b></div>
      ${e.note ? `<p class="hint">${escapeHtml(e.note)}</p>` : ''}
      <div class="entity-actions"><button class="action" onclick="openEmployeeModal('${escapeHtml(e.id)}')">Редактировать</button>
      <button class="action danger" onclick="delEmployee('${escapeHtml(e.id)}')" title="Уволить сотрудника и отозвать вход">Уволить / удалить</button></div>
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
      <td>${escapeHtml(employeeLabel(e))}</td>
      <td><span class="badge ${roleClass}">${roleLabel}</span></td>
      <td>${escapeHtml(e.email) || "—"}</td>
      <td>${escapeHtml(e.phone) || "—"}</td>
      <td>${escapeHtml(e.note) || "—"}</td>
      <td style="display:flex; gap:4px;">
        <button class="action" onclick="openEmployeeModal('${e.id}')" style="padding:5px 10px; font-size:12px;">✏️</button>
        <button class="action danger" onclick="delEmployee('${escapeHtml(e.id)}')" title="Уволить сотрудника и отозвать вход" aria-label="Уволить или удалить ${escapeHtml(employeeLabel(e))}" style="padding:5px 10px; font-size:12px;">×</button>
      </td>
    </tr>`;
  }).join("");
}

const AUTH_KEY = "jewelry_auth";
function getAuthSession() { try { const raw = localStorage.getItem(AUTH_KEY); if (!raw) return null; return JSON.parse(raw); } catch (e) { return null; } }
function setAuthSession(emp) { localStorage.setItem(AUTH_KEY, JSON.stringify({ id: emp.id, name: emp.name, role: emp.role, loggedAt: new Date().toISOString() })); }
function clearAuthSession() { localStorage.removeItem(AUTH_KEY); }
function getCurrentUser() {
  if (window.__rusichAppAuthReady !== true) return null;
  const user = window.__rusichAppUser || null;
  if (!user) return null;
  if ((data.deleted?.employees || []).includes(String(user.id))) {
    window.__rusichAppAuthReady = false;
    window.__rusichAppUser = null;
    return null;
  }
  return user;
}
function isAdmin() { const user = getCurrentUser(); return user && user.role === "admin"; }

async function doLogin(event) {
  return requestRusichLogin(event);
}

function showApp() {
  document.getElementById("login_screen").style.display = "none";
  document.getElementById("login_screen").classList.add("hidden");
  document.getElementById("app_main").style.display = "block";
  const user = getCurrentUser();
  applyRoleRestrictions(user);
  if (typeof applyPersonalTheme === 'function') applyPersonalTheme();


  const nameEl = document.getElementById("current_user_name");
  const avatarEl = document.getElementById("current_user_avatar");
  if (nameEl && user) nameEl.textContent = employeeLabel(user);
  if (avatarEl && user) avatarEl.innerHTML = getAvatarHtml(user, 32);

  if (typeof renderAll === "function") renderAll();
  if (typeof renderEmployees === "function") renderEmployees();
  if (typeof renderNotifications === "function") renderNotifications();
  if (typeof refreshRusichPushButton === 'function') refreshRusichPushButton();
  if (typeof restoreRusichPush === 'function') void restoreRusichPush();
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
  document.querySelector('#personal_settings[open]')?.close();
  delete document.documentElement.dataset.rusichTheme;
  if (typeof personalCalendar!=='undefined') personalCalendar.clear();
  document.querySelector('.message-editor[open]')?.close();
  if(typeof documentsHub!=="undefined") documentsHub.clear();
  if(typeof roomPins!=="undefined") roomPins.reset();
  document.getElementById("login_screen").style.display = "flex";
  document.getElementById("login_screen").classList.remove("hidden");
  document.getElementById("app_main").style.display = "none";
  document.body.classList.remove("is-master", "is-admin");
}

async function endRusichSession(localOnly = false) {
  const sb = await initCloud();
  if (!sb?.auth) throw Error('Служба входа недоступна');
  const outgoingEmployee = getCurrentUser()?.id;
  if (window.RusichNative?.pushProvider?.() && typeof detachNativePush === 'function') {
    try { await detachNativePush(outgoingEmployee); }
    catch { /* The native receiver was disabled locally before the request. */ }
  }
  const {error} = await sb.auth.signOut({scope:localOnly ? 'local' : 'global'});
  if (error) throw Error('Не удалось завершить сеанс. Проверьте подключение.');
  if (typeof offlineWorkspace!=='undefined') offlineWorkspace.lock();
  window.__rusichAppAuthReady = false;
  window.__rusichAppUser = null;
  clearAuthSession();
  if (typeof _syncTimer !== 'undefined') clearTimeout(_syncTimer);
  if (typeof window.leaveRusichConference === 'function') void window.leaveRusichConference();
  if (typeof cancelVoice === 'function') cancelVoice(true);
  if (typeof _currentChatId !== 'undefined') _currentChatId = null;
  if (typeof detachRusichPushOnLogout === 'function') await detachRusichPushOnLogout(outgoingEmployee);
  if (window._realtimeChannel) {
    window._realtimeChannel.unsubscribe();
    window._realtimeChannel = null;
  }
  for (const id of ["login_username", "login_password", "setup_username", "setup_password", "setup_password_confirm"]) {
    const input = document.getElementById(id); if (input) input.value = "";
  }
  const status = document.getElementById("login_error"); if (status) status.textContent = "";
  hideApp();
}

async function doLogout() {
  if (!confirm("Выйти из приложения?")) return;
  try { await endRusichSession(); }
  catch { showToast('Не удалось выйти. Проверьте подключение и повторите попытку.', 'error'); }
}

function checkSession() {
  const user = getCurrentUser();
  if (!user) clearAuthSession();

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
  if (typeof switchChatDraft === 'function') {
    switchChatDraft(null);
    chatDrafts.clear();
    _pendingChatFile = null;
  }
