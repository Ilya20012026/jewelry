// Navigation routes reuse the existing screens and their loading handlers.
(function workspaceNavigation() {
  const groups = [
    { title: 'Рабочее пространство', routes: [
      ['Календарь', 'company', 'calendar', 'calendar'],
      ['Доски задач', 'company', 'boards', 'board', true],
      ['Сообщения', 'company', 'chat', 'chat'],
      ['Видеоконференция', 'video', '', 'video'],
      ['Архив чатов', 'service', 'archive_chats', 'archive', true],
    ] },
    { title: 'Производство', routes: [
      ['Изделия', 'production', 'products', 'box'],
      ['Партии и задания', 'production', 'batches', 'layers'],
      ['Индивидуальные заказы', 'production', 'individual-orders', 'archive'],
      ['Поставки', 'production', 'supplies', 'truck'],
      ['Справочники', 'service', 'refs', 'settings', true],
    ] },
    { title: 'Склад и учёт', routes: [
      ['Материалы', 'service', 'sku', 'layers', true],
      ['Готовая продукция', 'service', 'stock', 'box', true],
      ['Архив операций', 'service', 'archive', 'archive', true],
    ] },
    { title: 'Компания', routes: [
      ['Сотрудники', 'company', 'employees', 'users', true],
      ['Контрагенты', 'contractors', '', 'users'],
      ['Аналитика WB', 'company', 'analytics', 'chart'],
    ] },
    { title: 'Настройки', routes: [
      ['Настройки смен', 'service', 'shift_settings', 'calendar', true],
      ['Резервная копия', 'service', 'backup', 'archive', true],
    ] },
  ];
  const icons = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    board: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16m6-16v16"/>',
    chat: '<path d="M20 11a7 7 0 0 1-7 7H8l-5 3V11a8 8 0 0 1 17 0Z"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
    box: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 5v8l9 5 9-5V8m-9 5v8"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
    truck: '<path d="M3 6h12v11H3zM15 10h4l3 4v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9m-10 4h6"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
    chart: '<path d="M4 20h17M7 16v-4m5 4V8m5 8V4"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  };
  const nav = document.getElementById('workspace_routes');
  const toggle = document.getElementById('navigation_toggle');
  const backdrop = document.getElementById('navigation_backdrop');
  if (!nav || !toggle) return;
  for (const group of groups) {
    const section = document.createElement('section');
    section.className = 'workspace-nav-group';
    const heading = document.createElement('h2');
    heading.textContent = group.title;
    section.append(heading);
    for (const [label, main, tab, icon, restricted] of group.routes) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'workspace-route';
      button.dataset.main = main;
      button.dataset.tab = tab;
      button.dataset.restricted = String(!!restricted);
      button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[icon]}</svg><span></span>`;
      button.querySelector('span').textContent = label;
      button.addEventListener('click', () => {
        if (main === 'video') {
          setMenu(false);
          if (typeof window.openRusichConference === 'function') window.openRusichConference();
          else window.alert('Видеоконференция ещё загружается. Повторите попытку.');
          return;
        }
        showMain(main);
        if (main === 'company') showCompanyTab(tab);
        else if (main === 'service' && ['backup', 'archive_chats', 'shift_settings'].includes(tab)) showServiceTab(tab);
        else if (tab) showTab(tab);
        setMenu(false);
        syncNavigation();
      });
      section.append(button);
    }
    nav.append(section);
  }
  function setMenu(open) {
    document.body.classList.toggle('navigation-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (open) document.getElementById('navigation_close').focus();
    else if (window.matchMedia('(max-width: 900px)').matches) toggle.focus();
  }
  toggle.addEventListener('click', () => setMenu(true));
  document.getElementById('navigation_close').addEventListener('click', () => setMenu(false));
  backdrop.addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('navigation-open')) setMenu(false);
  });
  function syncNavigation() {
    const main = document.querySelector('.main-section.active');
    if (!main) return;
    const mainId = main.id.replace('main-', '');
    const active = main.querySelector(':scope > .tab.active');
    const tabId = active?.id.replace(/^(company-|service-)/, '') || '';
    let selected;
    nav.querySelectorAll('.workspace-route').forEach(button => {
      const match = button.dataset.main === mainId && button.dataset.tab === tabId;
      button.classList.toggle('active', match);
      if (match) { button.setAttribute('aria-current', 'page'); selected = button; }
      else button.removeAttribute('aria-current');
    });
    if (selected) {
      document.getElementById('workspace_title').textContent = selected.textContent;
      document.getElementById('workspace_group').textContent = selected.closest('section').querySelector('h2').textContent;
    }
  }
  const observer = new MutationObserver(syncNavigation);
  observer.observe(document.getElementById('app_views'), { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
  syncNavigation();
})();
