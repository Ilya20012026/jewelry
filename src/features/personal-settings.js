function applyPersonalTheme() {
  const employee = getCurrentUser();
  const value = employee && localStorage.getItem('rusich-theme:' + employee.id);
  const theme = value === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.rusichTheme = theme;
  document.getElementById('personal_theme').value = theme;
}

function setPersonalTheme(theme) {
  const employee = getCurrentUser();
  if (!employee || !['light', 'dark'].includes(theme)) return;
  localStorage.setItem('rusich-theme:' + employee.id, theme);
  applyPersonalTheme();
}

function openPersonalSettings() {
  const dialog = document.getElementById('personal_settings');
  if (!getCurrentUser() || dialog.open) return;
  applyPersonalTheme();
  document.getElementById('personal_sync_status').textContent = document.getElementById('cloud_dot').title;
  dialog.showModal();
}

async function syncFromPersonalSettings() {
  if (!getCurrentUser()) return;
  const button = document.getElementById('personal_sync_button');
  const status = document.getElementById('personal_sync_status');
  button.disabled = true;
  status.textContent = 'Синхронизация…';
  try {
    await uiFullSync();
    status.textContent = document.getElementById('sync_status')?.textContent ||
      document.getElementById('cloud_dot').title;
  } catch {
    status.textContent = 'Синхронизация не завершилась. Попробуйте ещё раз.';
  } finally {
    button.disabled = false;
  }
}
