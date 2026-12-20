function applyRoleRestrictions(user) {
  const isMaster = user && user.role === "master";
  const isAdmin = user && user.role === "admin";
  document.body.classList.remove("is-master", "is-admin");
  if (isMaster) document.body.classList.add("is-master");
  if (isAdmin) document.body.classList.add("is-admin");

  const serviceBtn = document.querySelector(".main-tabs button[onclick*='service']");
  if (serviceBtn) serviceBtn.style.display = isMaster ? "none" : "";
    const archiveBtn = document.querySelector("#main-service .tabs button[onclick*='archive']");
  if (archiveBtn) archiveBtn.style.display = isMaster ? "none" : "";
  const empBtn = document.querySelector("#company-tabs button[onclick*='employees']");
  if (empBtn) empBtn.style.display = isMaster ? "none" : "";

  const boardsBtn = document.querySelector("#company-tabs button[onclick*='boards']");
  if (boardsBtn) boardsBtn.style.display = isMaster ? "none" : "";

  if (isMaster) {
    const activeMain = document.querySelector(".main-section.active");
    if (activeMain && activeMain.id === "main-service") {
      const prodBtn = document.querySelector(".main-tabs button[onclick*='production']");
      if (prodBtn) showMain("production", prodBtn);
    }

    const activeCompanyTab = document.querySelector("#main-company .tab.active");
    if (activeCompanyTab) {
      if (activeCompanyTab.id === "company-employees") {
        const calBtn = document.querySelector("#company-tabs button[onclick*='calendar']");
        if (calBtn) showCompanyTab("calendar", calBtn);
      }
      if (activeCompanyTab.id === "company-boards") {
        const calBtn = document.querySelector("#company-tabs button[onclick*='calendar']");
        if (calBtn) showCompanyTab("calendar", calBtn);
      }
    }
  }
}

function showMain(mainId, btn) {
  if (mainId === 'service' && document.body.classList.contains('is-master')) return;
  if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo({ top: 0, behavior: 'instant' });
  const mainButtons = Array.from(document.querySelectorAll(".main-tabs button"));
  if (!btn) btn = mainButtons.find(button => button.getAttribute("onclick")?.includes(`'${mainId}'`));
  // 1. Убираем активность со всех главных разделов
  document.querySelectorAll(".main-section").forEach(s => s.classList.remove("active"));

  // 2. Прячем окно чата
  const chatWindow = document.getElementById("chat_window");
  if (chatWindow) chatWindow.style.display = "none";
  if (_currentChatId && typeof closeChatWindow === 'function') closeChatWindow();
  else _currentChatId = null;

  // 3. Скрываем все вкладки в верхней панели
  document.querySelectorAll(".top-bar-wrapper .tabs").forEach(t => t.style.display = "none");

  // 4. Показываем нужные вкладки для активного раздела
  const tabsId = mainId + "-tabs";
  const activeTabs = document.getElementById(tabsId);
  if (activeTabs) activeTabs.style.display = "flex";

  // 5. Включаем нужный раздел
  const section = document.getElementById("main-" + mainId);
  if (section) section.classList.add("active");

  // 6. Подсвечиваем кнопку в главном меню
  mainButtons.forEach(b => { b.classList.remove("active"); b.removeAttribute("aria-current"); });
  if (btn) { btn.classList.add("active"); btn.setAttribute("aria-current", "page"); }

  // 7. Сбрасываем внутренние вкладки
  document.querySelectorAll(".main-section").forEach(section => {
    const tabs = section.querySelectorAll(":scope > .tab");
    const tabButtons = section.querySelectorAll(":scope > .tabs > button");
    tabs.forEach(t => t.classList.remove("active"));
    tabButtons.forEach(b => b.classList.remove("active"));
  });

  // 8. Включаем правильную вкладку по умолчанию
  if (mainId === "production") {
    const prodTab = document.getElementById("products");
    const prodBtn = document.querySelector("#production-tabs button[onclick*='products']");
    if (prodTab) prodTab.classList.add("active");
    if (prodBtn) prodBtn.classList.add("active");
  }
  else if (mainId === "company") {
    const compTab = document.getElementById("company-calendar");
    const compBtn = document.querySelector("#company-tabs button[onclick*='calendar']");
    if (compTab) compTab.classList.add("active");
    if (compBtn) compBtn.classList.add("active");
    const chatShell = document.querySelector("#company-chat .messenger-shell");
    if (chatShell) chatShell.style.display = "grid";
  }
  else if (mainId === "service") {
    const servTab = document.getElementById("sku");
    const servBtn = document.querySelector("#service-tabs button[onclick*='sku']");
    if (servTab) servTab.classList.add("active");
    if (servBtn) servBtn.classList.add("active");
  }
  else if (mainId === "contractors") {
    if (typeof backToCategories === 'function') backToCategories();
    const catView = document.getElementById("contractors-categories-view");
    const listView = document.getElementById("contractors-list-view");
    if (catView) catView.style.display = "block";
    if (listView) listView.style.display = "none";
    if (typeof renderCategories === 'function') renderCategories();
  }
}

function showServiceTab(id, btn) {
  if (document.body.classList.contains('is-master')) return;
  const mainService = document.getElementById('main-service');
  if (!mainService) return;

  // Скрываем все вкладки внутри Сервиса
  const tabs = mainService.querySelectorAll(":scope > .tab");
  tabs.forEach(t => t.classList.remove("active"));

  // Снимаем активность с кнопок
  const serviceTabs = document.getElementById('service-tabs');
  if (serviceTabs) {
    serviceTabs.querySelectorAll('button').forEach(b => b.classList.remove('active'));
  }

  // Показываем нужную вкладку
  const targetTab = document.getElementById("service-" + id);
  if (targetTab) targetTab.classList.add("active");
  if (btn) btn.classList.add("active");

  // Вызываем рендеры
  if (id === "archive_chats" && typeof renderArchivedChats === 'function') renderArchivedChats();

  if (id === "shift_settings") {
    try {
      if (typeof renderShiftSettings === 'function') renderShiftSettings();
      renderShiftSettingsEmployees();
      const empSelect = document.getElementById("shift_filter_emp");
      if (empSelect && data.employees) {
        empSelect.innerHTML = '<option value="">Все сотрудники</option>' +
          data.employees.map(e => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join("");
      }
      if (typeof renderShiftsHistory === 'function') renderShiftsHistory();
    } catch (e) {
      console.warn("Ошибка при открытии настроек смен:", e);
    }
  }
}

function showTab(id, btn) {
  const activeMainSection = document.querySelector('.main-section.active');
  if (!activeMainSection) return;

  // 1. Скрываем все вкладки внутри активного раздела
  activeMainSection.querySelectorAll(":scope > .tab").forEach(t => t.classList.remove("active"));

  // 2. Снимаем активность с кнопок в верхней панели для этого раздела
  const mainId = activeMainSection.id.replace('main-', '');
  const tabsContainer = document.getElementById(mainId + '-tabs');
  if (tabsContainer) {
    if (!btn) btn = Array.from(tabsContainer.querySelectorAll('button'))
      .find(button => button.getAttribute('onclick')?.includes(`'${id}'`));
    tabsContainer.querySelectorAll('button').forEach(b => b.classList.remove('active'));
  }

  // 3. Показываем нужную вкладку и активируем кнопку
  const targetTab = document.getElementById(id);
  if (targetTab) targetTab.classList.add("active");
  if (btn) btn.classList.add("active");

  // 4. Загрузка данных (без изменений)
  if (id === "stock") renderStock();
  if (id === "supplies") {
    const respSelect = document.getElementById("sup_responsible");
    if (respSelect) {
      const selected = respSelect.value;
      respSelect.innerHTML = `<option value="">— Ответственный —</option>` +
        (data.employees || []).map(e => `<option value="${escapeHtml(e.name)}">${escapeHtml(e.name)}</option>`).join("");
      if (selected) respSelect.value = selected;
    }
    renderSupplyStockSelect();
    if(typeof loadCategoriesToSupplySelect === 'function') {
        loadCategoriesToSupplySelect().then(() => {
          const categorySelect = document.getElementById("sup_category");
          if (categorySelect && categorySelect.value) {
            loadContractorsToSupplySelect(categorySelect.value);
          } else {
            loadContractorsToSupplySelect(null);
          }
        });
    }
    renderSupplies();
  }
  if (id === "archive") {
    renderArchive();
    if (typeof refreshWbArchiveFromCloud === 'function') refreshWbArchiveFromCloud();
  }
  if (id === "batches") renderBatches();
  if (id === "individual-orders") {
    renderIndividualOrderMaterialSelect();
    renderIndividualOrders();
  }
}
