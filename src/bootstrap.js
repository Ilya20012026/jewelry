// Загружает разметку экранов и функциональные скрипты до запуска приложения.
// Скрипты остаются обычными classic scripts, чтобы не менять глобальные
// обработчики и inline-действия работающего интерфейса во время разбиения.
(async function bootstrapRusich() {
  await window.rusichUpdateReady;
  const viewFiles = [
    'src/views/production.html',
    'src/views/company.html',
    'src/views/contractors.html',
    'src/views/service.html',
  ];
  const featureFiles = [
    'src/domain/accounting.js',
    'src/domain/wb-ledger.js',
    'src/features/core.js',
    'src/features/offline-drafts.js',
    'src/features/offline-workspace.js',
    'src/features/app-auth.js',
    'src/features/workspace-cards.js',
    'src/features/workspace-sections.js',
    'src/features/calendar.js',
    'src/features/personal-calendar.js',
    'src/features/mobile-push.js',
    'src/features/personal-settings.js',
    'src/features/assistant-operations.js',
    'src/features/ai-assistant.js',
    'src/features/live-video.js',
    'src/features/chat-workspace.js',
    'src/features/voice-messages.js',
    'src/features/chat-pins.js',
    'src/features/documents.js',
    'src/features/chats.js',
    'src/features/message-editor.js',
    'src/features/boards.js',
    'src/features/notifications.js',
    'src/features/section-navigation.js',
    'src/features/employees.js',
    'src/features/app-navigation.js',
    'src/features/material-appearance.js',
    'src/features/catalog.js',
    'src/features/batches.js',
    'src/features/individual-orders.js',
    'src/features/ledger.js',
    'src/features/inventory.js',
    'src/features/marketplace.js',
    'src/features/wb-order-feed.js',
    'src/features/private-wb-analytics.js',
    'src/features/app-init.js',
    'src/features/contractors.js',
    'src/features/shifts.js',
    'src/features/marketplace-details.js',
    'src/features/supplies.js',
    'src/features/finance-periods.js',
    'src/features/production-preview.js',
    'src/features/batch-return.js',
    'src/features/shift-actions.js',
    'src/features/startup.js',
  ];

  async function getMarkup(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Не удалось загрузить ${path}: ${response.status}`);
    return response.text();
  }

  function loadClassicScript(path) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Не удалось загрузить ${path}`));
      document.body.appendChild(script);
    });
  }

  try {
    const viewMarkup = await Promise.all(viewFiles.map(getMarkup));
    document.getElementById('app_views').innerHTML = viewMarkup.join('\n');
    document.getElementById('app_modals').innerHTML = await getMarkup('src/views/modals.html');

    for (const path of featureFiles) await loadClassicScript(path);
    initNewMaterialPicker();
  } catch (error) {
    console.error('Не удалось запустить РУСИЧЪ:', error);
    document.getElementById('splash_screen')?.remove();
    const login = document.getElementById('login_screen');
    if (login) login.style.display = 'flex';
    const message = document.getElementById('login_error');
    if (message) message.textContent = 'Не удалось загрузить приложение. Обновите страницу.';
  }
})();
