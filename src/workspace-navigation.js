// The menu is also the catalogue for employee permissions.
function employeeLabel(emp){
  return (emp?.name||'Сотрудник')+(emp?.job_title?' ('+emp.job_title+')':'');
}
function tabAllowed(key,user=window.__rusichAppUser){
  if(!user || user.accessRole==='owner') return true;
  if(key==='finance' && user.role!=='admin') return false;
  if(Array.isArray(user.tab_access)) return user.tab_access.includes(key);
  if(user.role==='admin') return true;
  return !['boards','employees','archive_chats','refs','sku','stock','archive','shift_settings','backup'].includes(key);
}
function availableRoutes(main){
  return window.employeeRoutes.flatMap(g=>g.routes).filter(([,m,t])=>m===main && tabAllowed(t||m));
}
function setupAccessEditor(prefix,emp){
  const host=document.getElementById(prefix+'access');
  if(!host) return;
  host.replaceChildren();
  const me=getCurrentUser();
  const owner=me?.accessRole==='owner';
  const self=emp.id && String(me?.id)===String(emp.id);
  document.getElementById(prefix+'role').disabled=!owner || !!self;
  if(!owner||self) return;
  const groups=[...window.employeeRoutes,{title:'Разделы WB',routes:Array.from(document.querySelectorAll('#company-analytics .tabs button[id^="wb_tab_"]'),el=>[el.textContent.trim(),el.id.replace('wb_tab_','wb-')])},{title:'Помощник',routes:[['ИИ в личном окне и через @ в чатах','ai']]}];
  const custom=Array.isArray(emp.tab_access);
  host.innerHTML='<details class="permission-box"><summary>Доступ к вкладкам и ИИ</summary>'+
    '<label><input type="checkbox" class="custom-access">Настроить индивидуально</label>'+
    '<p class="hint">Ограничивает разделы меню. Общие данные синхронизируются как прежде. Управление правами доступно только владельцу.</p>'+
    '<fieldset>'+groups.map(g=>'<h4>'+escapeHtml(g.title)+'</h4>'+g.routes.map(([title,m,t])=>{
      const key=t||m;
      return '<label><input type="checkbox" value="'+key+'">'+escapeHtml(title)+'</label>';
    }).join('')).join('')+'</fieldset></details>';
  const enabled=host.querySelector('.custom-access'),box=host.querySelector('fieldset');
  enabled.checked=custom;
  const checks=Array.from(box.querySelectorAll('input'));
  const wb=checks.find(el=>el.value==='analytics');
  const update=()=>{
    box.disabled=!enabled.checked;
    for(const el of checks) if(el.value.startsWith('wb-')) el.disabled=!wb.checked;
  };
  const defaults=()=>{
    for(const el of checks) el.checked=tabAllowed(el.value,{role:document.getElementById(prefix+'role').value,tab_access:emp.tab_access});
    update();
  };
  defaults();
  document.getElementById(prefix+'role').onchange=()=>{if(!enabled.checked)defaults();};
  enabled.onchange=update;
  wb.onchange=update;
}
function selectedTabAccess(prefix){
  const host=document.getElementById(prefix+'access');
  if(!host?.querySelector('.custom-access')?.checked) return null;
  const keys=Array.from(host.querySelectorAll('fieldset input:checked:not(:disabled)'),el=>el.value);
  if(keys.includes('analytics')&&!keys.some(k=>k.startsWith('wb-'))) keys.splice(keys.indexOf('analytics'),1);
  return keys;
}
function syncAccessUI(user){
  const set=(el,allowed)=>el?.classList.toggle('access-off',!allowed);
  for(const el of document.querySelectorAll('.workspace-route')){
    set(el,tabAllowed(el.dataset.tab||el.dataset.main,user));
  }
  for(const group of document.querySelectorAll('.workspace-nav-group')) set(group,group.querySelector('.workspace-route:not(.access-off)'));
  for(const [,main,tab] of window.employeeRoutes.flatMap(g=>g.routes)){
    const allowed=tabAllowed(tab||main,user);
    const id=tab ? (main==='company'?'company-': ['backup','shift_settings','archive_chats'].includes(tab)?'service-':'')+tab : 'main-'+main;
    set(document.getElementById(id),allowed);
    if(tab) set(document.querySelector('#'+main+'-tabs button[onclick*="\''+tab+'\'"]'),allowed);
  }
  for(const main of ['company','production','service','contractors']){
    const allowed=availableRoutes(main).length;
    set(document.querySelector('.main-tabs button[onclick*="\''+main+'\'"]'),allowed);
    set(document.getElementById('main-'+main),allowed);
  }
  for(const el of document.querySelectorAll('#company-analytics button[id^="wb_tab_"]')){
    const key=el.id.replace('wb_tab_','wb-');
    set(el,tabAllowed(key,user));set(document.getElementById(key),tabAllowed(key,user));
  }
  set(document.querySelector('.ai-launcher'),tabAllowed('ai',user));
  if(!tabAllowed('documents',user)&&typeof documentsHub!=='undefined') documentsHub.clear();
  if(!tabAllowed('chat',user)&&typeof closeChatWindow==='function' && typeof _currentChatId!=='undefined' && _currentChatId) closeChatWindow();
  if(!tabAllowed('video',user) && document.querySelector('#video_conference_dialog[open]')) window.leaveRusichConference?.();
  if(!tabAllowed('ai',user)) document.querySelector('.ai-dialog[open]')?.close();
  const current=document.querySelector('.main-section.active');
  const screen=current?.querySelector(':scope > .tab.active');
  const route=document.querySelector('.workspace-route:not(.access-off):not([data-main="video"])');
  let empty=document.getElementById('no_routes');
  if(!empty){
    empty=document.createElement('p');empty.id='no_routes';empty.className='hint';
    empty.textContent='Нет доступных вкладок. Обратитесь к владельцу для настройки доступа.';
    document.getElementById('app_views').append(empty);
  }
  empty.hidden=!!route;
  if(screen?.id==='company-analytics' && tabAllowed('analytics') && screen.querySelector('.tab.active.access-off')) showCompanyTab('analytics');
  if(route && (!current||current.classList.contains('access-off')||screen?.classList.contains('access-off'))) route.click();
}
// Navigation routes reuse the existing screens and their loading handlers.
(function workspaceNavigation() {
  const groups = [
    { title: 'Рабочее пространство', routes: [
      ['Календарь', 'company', 'calendar', 'calendar'],
      ['Доски задач', 'company', 'boards', 'board', true],
      ['Сообщения', 'company', 'chat', 'chat'],
      ['Документация', 'company', 'documents', 'folder'],
      ['Видеоконференция', 'video', '', 'video'],
      ['Архив чатов', 'service', 'archive_chats', 'archive', true],
    ] },
    { title: 'Производство', routes: [
      ['Изделия', 'production', 'products', 'box'],
      ['Партии и задания', 'production', 'batches', 'layers'],
      ['Индивидуальные заказы', 'production', 'individual-orders', 'archive'],
      ['Поставки', 'production', 'supplies', 'truck'],
      ['Материалы', 'service', 'sku', 'layers', true],
      ['Готовая продукция', 'service', 'stock', 'box', true],
      ['Справочники', 'service', 'refs', 'settings', true],
    ] },
    { title: 'Wildberries', routes: [
      ['Аналитика WB', 'company', 'analytics', 'chart'],
    ] },
    { title: 'Учёт', routes: [
      ['Финансы', 'company', 'finance', 'chart', true],
      ['Архив операций', 'service', 'archive', 'archive', true],
    ] },
    { title: 'Компания', routes: [
      ['Сотрудники', 'company', 'employees', 'users', true],
      ['Контрагенты', 'contractors', '', 'users'],
    ] },
    { title: 'Настройки', routes: [
      ['Настройки смен', 'service', 'shift_settings', 'calendar', true],
      ['Резервная копия', 'service', 'backup', 'archive', true],
    ] },
  ];
  window.employeeRoutes=groups;
  const icons = {
    folder: '<path d="M3 5h7l2 3h9v12H3z"/>',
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
      button.title=label;button.setAttribute('aria-label',label);
      button.dataset.main = main;
      button.dataset.tab = tab;
      button.dataset.restricted = String(!!restricted);
      button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[icon]}</svg><span></span>`;
      button.querySelector('span').textContent = label;
      button.addEventListener('click', () => {
        if(!tabAllowed(tab||main)) return;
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
    toggle.setAttribute('aria-expanded', String(wide.matches?!document.body.classList.contains('nav-compact'):open));
    backdrop.hidden = !open;
    if (open) document.getElementById('navigation_close').focus();
    else if (window.matchMedia('(max-width: 900px)').matches) toggle.focus();
  }
  const wide=window.matchMedia('(min-width:901px)');
  function compact(value){
    document.body.classList.toggle('nav-compact',value);
    const expanded=wide.matches?!value:document.body.classList.contains('navigation-open');
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.title=wide.matches&&expanded?'Свернуть меню':'Открыть меню';
    toggle.setAttribute('aria-label',toggle.title);
  }
  try{compact(localStorage.getItem('rusich.nav.compact')==='1');}catch{compact(false);}
  wide.addEventListener('change',()=>{setMenu(false);compact(document.body.classList.contains('nav-compact'));});
  toggle.addEventListener('click',()=>{
    if(!wide.matches)return setMenu(true);
    const value=!document.body.classList.contains('nav-compact');
    compact(value);
    try{localStorage.setItem('rusich.nav.compact',value?'1':'0');}catch{}
  });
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

function refreshEmployeeAccess(rows){
  const me=window.__rusichAppUser;
  if(!me||!window.__rusichAppAuthReady) return;
  const fresh=rows.find(row=>String(row.id)===String(me.id));
  if(!fresh || !Object.hasOwn(fresh,'tab_access')) return;
  const changed=JSON.stringify(fresh.tab_access)!==JSON.stringify(me.tab_access);
  me.tab_access=fresh.tab_access;
  me.job_title=fresh.job_title;
  me.name=fresh.name;
  const label=document.getElementById('current_user_name');
  if(label) label.textContent=employeeLabel(me);
  if(changed) syncAccessUI(me);
}
