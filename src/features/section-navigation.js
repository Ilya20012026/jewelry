function showCompanyTab(id, btn) {
  // Защита от прямого вызова для досок
  if (id === 'boards' && getCurrentUser()?.role !== 'admin') {
    showToast('Доступ к доскам только для руководителя', 'error');
    return;
  }

  const mainCompany = document.getElementById('main-company');
  if (!mainCompany) return;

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
    renderChats();
    if (!_currentChatId) {
      document.getElementById("chat_window").style.display = "none";
      document.querySelector("#company-chat > .card").style.display = "block";
    }
  } else if (id === "analytics") {
    // Показываем вкладку "Остатки" внутри аналитики
    const wbStocksBtn = document.querySelector('#company-analytics .tabs button[onclick*="stocks"]');
    if (wbStocksBtn) {
      showWbTab('stocks', wbStocksBtn);
    }
  } else {
    document.getElementById("chat_window").style.display = "none";
    _currentChatId = null;
  }
}

function showWbTab(id, btn) {
  // Находим родительский контейнер аналитики через кнопку
  const analyticsSection = btn.closest('#company-analytics');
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
  document.getElementById('wb-' + id).classList.add('active');
  if (btn) btn.classList.add('active');

  // Загружаем данные для выбранной вкладки
  switch(id) {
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
