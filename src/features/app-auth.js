// Shared, allowlist-only email-link authentication for the whole application.
const RUSICH_APP_AUTH_VERSION = '20261216';
const RUSICH_APP_URL = 'https://ilya20012026.github.io/jewelry/';

function setRusichLoginStatus(message, isError = false) {
  const status = document.getElementById('login_error');
  if (!status) return;
  status.textContent = message || '';
  status.style.color = isError ? '#ef4444' : 'rgba(255,255,255,.72)';
}

async function requestRusichLogin(event) {
  event?.preventDefault?.();
  const input = document.getElementById('login_email');
  const button = document.getElementById('login_submit');
  const email = String(input?.value || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setRusichLoginStatus('Введите рабочий адрес электронной почты.', true);
    return;
  }
  if (button) button.disabled = true;
  setRusichLoginStatus('Отправляем одноразовую ссылку для входа…');
  try {
    const sb = await initCloud();
    if (!sb) throw new Error('Не удалось подключиться к службе входа. Повторите попытку позже.');
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: RUSICH_APP_URL },
    });
    if (error) throw error;
    if (input) input.value = '';
    setRusichLoginStatus('Письмо отправлено. Откройте ссылку из письма на этом устройстве и вернитесь в приложение. Ссылка действует один раз.');
  } catch (error) {
    const text = String(error?.message || '');
    const message = /rate.?limit|too many|429/i.test(text)
      ? 'Почтовый сервис временно ограничил отправку. Подождите и попробуйте позже.'
      : /user not found|no user|signup is disabled/i.test(text)
        ? 'Этот email ещё не приглашён руководителем.'
        : 'Не удалось отправить письмо. Проверьте адрес и настройки почты приложения.';
    setRusichLoginStatus(message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

async function restoreRusichAppSession() {
  window.__rusichAppAuthReady = false;
  window.__rusichAppUser = null;
  const sb = await initCloud();
  if (!sb?.auth) {
    setRusichLoginStatus('Не удалось подключиться к службе входа.', true);
    return false;
  }
  const { data: sessionData, error: sessionError } = await sb.auth.getSession();
  if (sessionError) {
    setRusichLoginStatus('Не удалось проверить сессию. Войдите по ссылке из письма.', true);
    return false;
  }
  const authUser = sessionData?.session?.user;
  if (!authUser?.id) return false;

  const { data: access, error: accessError } = await sb.from('rusich_app_access')
    .select('user_id,email,employee_id,access_role,active')
    .eq('user_id', authUser.id).maybeSingle();
  if (accessError) {
    setRusichLoginStatus('Не удалось проверить разрешение на вход. Обновление доступа ещё не завершено.', true);
    return false;
  }
  if (!access?.active || !['owner', 'manager', 'employee'].includes(access.access_role)) {
    await sb.auth.signOut();
    setRusichLoginStatus('Для этого email нет активного приглашения. Попросите руководителя выдать доступ.', true);
    return false;
  }

  // Pull employee records only through the PIN-filtering view. Old local
  // caches may still contain every employee's PIN, so never trust them for
  // an ordinary employee session.
  const { data: employeeRows, error: employeeRowsError } = await sb.from('employees_app').select('employee');
  if (employeeRowsError) {
    setRusichLoginStatus('Не удалось загрузить профиль сотрудников. Обновите приложение и войдите снова.', true);
    return false;
  }
  const remoteEmployees = (employeeRows || []).map(row => row.employee).filter(Boolean);
  const removed = new Set((data.deleted?.employees || []).map(String));
  if (access.access_role === 'employee') {
    data.employees = remoteEmployees.filter(employee => !removed.has(String(employee.id)));
  } else {
    const mergedEmployees = new Map((data.employees || []).filter(employee => !removed.has(String(employee.id)))
      .map(employee => [String(employee.id), employee]));
    for (const employee of remoteEmployees) {
      if (!removed.has(String(employee.id))) mergedEmployees.set(String(employee.id), employee);
    }
    data.employees = [...mergedEmployees.values()];
  }
  if (typeof saveData === 'function') await saveData(data);

  if (access.access_role === 'owner' && !access.employee_id) {
    showRusichOwnerProfileLinker(sb);
    return false;
  }
  let employee = (data?.employees || []).find(item => String(item.id) === String(access.employee_id));
  if (!employee) {
    await sb.auth.signOut();
    setRusichLoginStatus('Приглашение не связано с карточкой сотрудника. Руководителю нужно проверить доступ в разделе сотрудников.', true);
    return false;
  }

  const privileged = access.access_role === 'owner' || access.access_role === 'manager';
  window.__rusichAppUser = {
    ...employee,
    id: String(employee.id),
    name: employee.name || authUser.email || 'Сотрудник',
    role: privileged ? 'admin' : 'master',
    email: access.email || authUser.email || '',
    accessRole: access.access_role,
    authUserId: authUser.id,
  };
  window.__rusichAppAuthReady = true;
  setRusichLoginStatus('');
  return true;
}

function showRusichOwnerProfileLinker(sb) {
  const host = document.getElementById('login_profile_link');
  const submit = document.getElementById('login_submit');
  if (!host) {
    setRusichLoginStatus('Вход подтверждён. Привяжите учётную запись к карточке руководителя в обновлённом приложении.', true);
    return;
  }
  if (submit) submit.hidden = true;
  const admins = (data?.employees || []).filter(employee => employee.role === 'admin');
  host.hidden = false;
  host.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = 'Привяжите аккаунт к карточке руководителя';
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = 'Выберите свою карточку из списка. Это связывает email-вход с задачами, сменами и сообщениями.';
  const select = document.createElement('select');
  select.id = 'login_profile_employee';
  select.required = true;
  select.setAttribute('aria-label', 'Карточка руководителя');
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = admins.length ? 'Выберите карточку' : 'Карточки руководителя не найдены';
  select.append(placeholder);
  for (const employee of admins) {
    const option = document.createElement('option');
    option.value = String(employee.id);
    option.textContent = employee.name || String(employee.id);
    select.append(option);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'action';
  button.textContent = 'Продолжить';
  button.disabled = !admins.length;
  button.addEventListener('click', async () => {
    if (!select.value) {
      setRusichLoginStatus('Выберите карточку руководителя.', true);
      return;
    }
    button.disabled = true;
    setRusichLoginStatus('Привязываем профиль…');
    try {
      const { data: result, error } = await sb.rpc('rusich_app_link_owner_employee', { p_employee_id: select.value });
      if (error || !result?.ok) throw error || new Error('Не удалось сохранить привязку.');
      location.reload();
    } catch {
      setRusichLoginStatus('Не удалось привязать карточку руководителя. Проверьте, что у выбранного сотрудника роль «Руководитель».', true);
      button.disabled = false;
    }
  });
  host.append(title, note, select, button);
}

async function inviteRusichEmployee(employeeId, email, statusNode) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!employeeId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Введите корректный email сотрудника.');
  }
  const sb = await initCloud();
  if (!sb) throw new Error('Нет соединения с Supabase.');
  const { data, error } = await sb.functions.invoke('invite-rusich-employee', {
    body: { employee_id: String(employeeId), email: cleanEmail },
  });
  if (error) {
    let code = '';
    try { code = (await error.context?.json?.())?.code || ''; } catch { /* keep a safe fallback */ }
    const messages = {
      MANAGER_REQUIRED: 'Приглашать сотрудников может только руководитель.',
      OWNER_REQUIRED_FOR_MANAGER: 'Назначить другого руководителя может только владелец приложения.',
      EMPLOYEE_NOT_FOUND: 'Карточка сотрудника не найдена в облаке. Сначала сохраните её и повторите приглашение.',
      EMPLOYEE_ALREADY_LINKED: 'К этой карточке уже привязан другой email. Сначала отзовите старый доступ.',
      EMAIL_ALREADY_AUTHORIZED: 'Этот email уже привязан к другому сотруднику.',
      ALREADY_AUTHORIZED: 'Для этого сотрудника такой email уже авторизован.',
      EMAIL_DELIVERY_LIMIT: 'Почтовая отправка Supabase ограничена. Приглашение не отправлено; настройте SMTP и попробуйте позже.',
      INVITE_SENT_ACCESS_PENDING: 'Письмо ушло, но доступ не сохранился. Нужна проверка Supabase.',
      INVITE_FAILED: 'Supabase не смог отправить приглашение. Проверьте SMTP и шаблон письма.',
    };
    throw new Error(messages[code] || 'Не удалось пригласить сотрудника. Проверьте подключение и настройки почты.');
  }
  const message = data?.status === 'invited'
    ? `Приглашение отправлено на ${cleanEmail}. Сотрудник войдёт по ссылке из письма.`
    : `Аккаунт ${cleanEmail} связан с карточкой сотрудника; повторное письмо не отправлялось.`;
  if (statusNode) statusNode.textContent = message;
  return data;
}

async function sendRusichEmployeeInvite(employeeId, emailInputId = 'edit_emp_email', statusId = 'edit_emp_invite_status') {
  const input = document.getElementById(emailInputId);
  const status = document.getElementById(statusId);
  const email = input?.value || '';
  try {
    if (status) status.textContent = 'Сохраняем email и отправляем приглашение…';
    const employee = (data.employees || []).find(item => String(item.id) === String(employeeId));
    if (!employee) throw new Error('Сотрудник не найден.');
    employee.email = String(email).trim().toLowerCase();
    employee.updatedAt = new Date().toISOString();
    await saveData(data);
    const sync = await pushAll(data);
    if (!sync.ok) throw new Error('Не удалось сохранить email сотрудника в облаке. Исправьте синхронизацию и повторите приглашение.');
    await inviteRusichEmployee(employeeId, employee.email, status);
  } catch (error) {
    if (status) status.textContent = error.message || 'Не удалось отправить приглашение.';
  }
}

async function revokeRusichEmployeeAccess(employeeId, statusNode) {
  if (!employeeId) throw new Error('Не выбран сотрудник.');
  const sb = await initCloud();
  if (!sb) throw new Error('Нет соединения с Supabase.');
  const { data, error } = await sb.rpc('rusich_app_revoke_employee', { p_employee_id: String(employeeId) });
  if (error) throw new Error('Не удалось отозвать email-доступ. Проверьте права руководителя.');
  if (statusNode) statusNode.textContent = data?.revoked
    ? 'Доступ отозван. Сотрудник потеряет доступ к приложению при следующем запросе.'
    : 'У этой карточки не было привязанного email-доступа.';
  return data;
}
