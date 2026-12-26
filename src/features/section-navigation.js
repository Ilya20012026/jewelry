function showCompanyTab(id, btn) {
  if(typeof tabAllowed==='function' && !tabAllowed(id)) return;
  const mainCompany = document.getElementById('main-company');
  if (!mainCompany) return;
  if (id !== 'chat' && _currentChatId && typeof closeChatWindow === 'function') closeChatWindow();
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

  if (id === "documents") void documentsHub.open();
  if (id === "finance") void openFinancePeriod();
  if (id === "employees") renderEmployees();
  if (id === "boards") renderBoards();

  if (id === "chat") {
    if(enteringChat && typeof chatWorkspaceCloudStarted!=='undefined') chatWorkspaceCloudStarted=false;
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
    const first=['overview','stocks','seo','prices','reports'].find(key=>typeof tabAllowed!=='function'||tabAllowed('wb-'+key));
    const wbOverviewBtn = document.getElementById('wb_tab_'+first);
    if (wbOverviewBtn) {
      showWbTab(first, wbOverviewBtn);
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
  if(typeof tabAllowed==='function' && (!tabAllowed('analytics')||!tabAllowed('wb-'+id))) return;
  // Находим родительский контейнер аналитики через кнопку
  const analyticsSection = btn?.closest('#company-analytics') || document.getElementById('company-analytics');
  if (!analyticsSection) return;

  // The WB panels and their buttons live inside the analytics card.
  const tabs = analyticsSection.querySelectorAll(':scope > .card > .tab');
  const tabButtons = analyticsSection.querySelectorAll(':scope > .card > .tabs > button');
  const target = Array.from(tabs).find(tab => tab.id === 'wb-' + id);
  if (!target) return;

  tabs.forEach(tab => {
    tab.classList.remove('active');
    tab.hidden = true;
  });

  // Убираем активный класс со всех кнопок вкладок внутри раздела
  tabButtons.forEach(b => {
    b.classList.remove('active');
    b.setAttribute('aria-pressed', 'false');
  });

  // Показываем выбранную вкладку и активируем кнопку
  target.hidden = false;
  target.classList.add('active');
  if (!btn) btn = Array.from(tabButtons).find(button => button.id === 'wb_tab_' + id);
  if (btn) { btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true'); }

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
