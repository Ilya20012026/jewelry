function showCompanyTab(id, btn) {
  // Защита от прямого вызова для досок
  if (id === 'boards' && getCurrentUser()?.role !== 'admin') {
    showToast('Доступ к доскам только для руководителя', 'error');
    return;
  }

  const mainCompany = document.getElementById('main-company');
  if (!mainCompany) return;
  const enteringChat = id === 'chat' && !document.getElementById('company-chat')?.classList.contains('active');
  if (enteringChat && typeof window !== 'undefined' && window.scrollTo) window.scrollTo({ top: 0, behavior: 'instant' });

  // СБРОС инлайн-стилей display у всех вкладок (важно после openChat)
  mainCompany.querySelectorAll(":scope > .tab").forEach(t => {
    t.style.display = "";
  });

  // Скрываем все вкладки
  mainCompany.querySelectorAll(":scope > .tab").forEach(t => t.classList.remove("active"));

  // Снимаем active с кнопок в верхней панели
  const companyTabs = document.getElementById('company-tabs');
  if (companyTabs) {
    if (!btn) btn = Array.from(companyTabs.querySelectorAll('button'))
      .find(button => button.getAttribute('onclick')?.includes(`'${id}'`));
    companyTabs.querySelectorAll('button').forEach(b => b.classList.remove('active'));
  }

  // Показываем нужную вкладку
  document.getElementById("company-" + id).classList.add("active");
  if (btn) btn.classList.add("active");

  if (id === "employees") renderEmployees();
  if (id === "boards") renderBoards();

  if (id === "chat") {
    // showMain() hides the conversation window while switching sections.
    // Restore it before displaying the chat list or opening a conversation.
    const chatWindow = document.getElementById('chat_window');
    if (chatWindow) chatWindow.style.display = '';
    renderChats();
    if (!_currentChatId) {
      document.getElementById('chat_active_view').style.display = 'none';
      document.getElementById('chat_empty_state').style.display = 'flex';
      document.getElementById('company-chat').classList.remove('has-active-chat');
    }
  } else if (id === "analytics") {
    // При входе показываем сводный экран аналитики WB
    const wbOverviewBtn = document.getElementById('wb_tab_overview');
    if (wbOverviewBtn) {
      showWbTab('overview', wbOverviewBtn);
    }
  } else {
    const activeView = document.getElementById('chat_active_view');
    const emptyState = document.getElementById('chat_empty_state');
    if (activeView) activeView.style.display = 'none';
    if (emptyState) emptyState.style.display = 'flex';
    document.getElementById('company-chat')?.classList.remove('has-active-chat');
    _currentChatId = null;
  }
}

function showWbTab(id, btn) {
  // Находим родительский контейнер аналитики через кнопку
  const analyticsSection = btn?.closest('#company-analytics') || document.getElementById('company-analytics');
  if (!analyticsSection) return;

  // Скрываем все вкладки Wildberries только внутри этого раздела (только прямые дети)
  const tabs = analyticsSection.querySelectorAll(':scope > .tab');
  const tabButtons = analyticsSection.querySelectorAll(':scope > .tabs > button');

  tabs.forEach(tab => {
    tab.classList.remove('active');
  });

  // Убираем активный класс со всех кнопок вкладок внутри раздела
  tabButtons.forEach(b => {
    b.classList.remove('active');
  });

  // Показываем выбранную вкладку и активируем кнопку
  const target = document.getElementById('wb-' + id);
  if (!target) return;
  target.classList.add('active');
  if (btn) btn.classList.add('active');

  // Загружаем данные для выбранной вкладки
  switch(id) {
    case 'overview':
      renderWbOverview();
      renderWbOrderFeed();
      break;
    case 'stocks':
      renderWbStocks();
      break;
    case 'seo':
      loadWbSeo();
      break;
    case 'prices':
      loadWbPrices();
      break;
    case 'reports':
      loadWbReports();
      break;
  }
}
