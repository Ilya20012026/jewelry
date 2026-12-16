// Handles Supabase password-recovery links before the user continues into the app.
(function initRusichAuthRecovery() {
  let formOpen = false;

  function recoveryMarkerPresent() {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return query.get('type') === 'recovery' || hash.get('type') === 'recovery'
      || query.get('auth_password_reset') === '1';
  }

  function clearRecoveryMarker() {
    const cleanUrl = new URL(window.location.href);
    const authParams = ['type', 'code', 'access_token', 'refresh_token', 'expires_at', 'expires_in', 'token_type', 'error', 'error_code', 'error_description', 'auth_password_reset'];
    authParams.forEach(key => cleanUrl.searchParams.delete(key));
    if (cleanUrl.hash) {
      const fragment = new URLSearchParams(cleanUrl.hash.slice(1));
      authParams.forEach(key => fragment.delete(key));
      cleanUrl.hash = fragment.toString() ? '#' + fragment.toString() : '';
    }
    window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }

  async function openPasswordForm() {
    if (formOpen) return;
    formOpen = true;
    const overlay = document.createElement('div');
    overlay.className = 'rusich-auth-recovery-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'rusich_recovery_title');
    overlay.innerHTML = `
      <form class="rusich-auth-recovery-card" id="rusich_recovery_form">
        <div class="rusich-auth-recovery-brand">РУСИЧЪ</div>
        <h1 id="rusich_recovery_title">Задайте новый пароль</h1>
        <p>Придумайте пароль для защищённого входа в аналитику WB и ИИ.</p>
        <label for="rusich_recovery_password">Новый пароль</label>
        <input id="rusich_recovery_password" type="password" autocomplete="new-password" minlength="10" required>
        <label for="rusich_recovery_confirm">Повторите пароль</label>
        <input id="rusich_recovery_confirm" type="password" autocomplete="new-password" minlength="10" required>
        <p class="rusich-auth-recovery-status" id="rusich_recovery_status" aria-live="polite">Не менее 10 символов.</p>
        <button class="action" id="rusich_recovery_submit" type="submit">Сохранить пароль</button>
      </form>`;
    document.body.appendChild(overlay);

    const form = overlay.querySelector('#rusich_recovery_form');
    const password = overlay.querySelector('#rusich_recovery_password');
    const confirm = overlay.querySelector('#rusich_recovery_confirm');
    const status = overlay.querySelector('#rusich_recovery_status');
    const submit = overlay.querySelector('#rusich_recovery_submit');
    password.focus();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (password.value.length < 10) {
        status.textContent = 'Пароль должен содержать не менее 10 символов.';
        password.focus();
        return;
      }
      if (password.value !== confirm.value) {
        status.textContent = 'Пароли не совпадают.';
        confirm.focus();
        return;
      }
      submit.disabled = true;
      status.textContent = 'Сохраняем новый пароль…';
      try {
        const sb = await initCloud();
        if (!sb?.auth) throw new Error('Не удалось подключиться к защищённому входу.');
        const { data: sessionData } = await sb.auth.getSession();
        if (!sessionData?.session) throw new Error('Ссылка восстановления устарела. Запросите новую.');
        const { error } = await sb.auth.updateUser({ password: password.value });
        if (error) throw error;
        password.value = '';
        confirm.value = '';
        clearRecoveryMarker();
        status.textContent = 'Пароль сохранён. Теперь используйте его для входа в защищённые разделы.';
        submit.textContent = 'Готово';
        submit.disabled = true;
        setTimeout(() => overlay.remove(), 1800);
      } catch (error) {
        password.value = '';
        confirm.value = '';
        status.textContent = error?.message || 'Не удалось сохранить пароль. Запросите новую ссылку восстановления.';
        submit.disabled = false;
      }
    });
  }

  window.addEventListener('rusich-password-recovery', openPasswordForm);
  if (recoveryMarkerPresent()) {
    // The query marker survives Supabase's redirect, so this also covers a
    // PASSWORD_RECOVERY event that fired while the client was initializing.
    initCloud().then(async sb => {
      if (!sb?.auth) return;
      const { data } = await sb.auth.getSession();
      if (data?.session) await openPasswordForm();
    }).catch(() => {});
  }
})();
