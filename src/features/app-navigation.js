function applyRoleRestrictions(user) {
  const isMaster = user && user.role === "master";
  const isAdmin = user && user.role === "admin";
  document.body.classList.remove("is-master", "is-admin");
  if (isMaster) document.body.classList.add("is-master");
  if (isAdmin) document.body.classList.add("is-admin");

  syncAccessUI(user);
  setupAccessEditor('emp_', {role:'master'});
}

function showMain(mainId, btn) {
  const routes=availableRoutes(mainId);
  if(!routes.length) return;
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
  const first=routes[0][2];
  if(mainId==='company' && !tabAllowed('calendar')) return showCompanyTab(first);
  if(mainId==='production' && !tabAllowed('products')) return showTab(first);
  if(mainId==='service' && !tabAllowed('sku')) return ['backup','archive_chats','shift_settings'].includes(first)?showServiceTab(first):showTab(first);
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
  if(!tabAllowed(id)) return;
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
  if(!tabAllowed(id)) return;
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
  if (id === "refs") renderProductionRate();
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

// Keep screen details in memory only. Browser history stores a session marker and index.
(function mobileBack(){
  if(typeof window==='undefined'||!window.history?.pushState||!window.MutationObserver)return;
  const app=document.getElementById('app_main');
  if(!app)return;
  const mobile=matchMedia('(max-width:900px), (pointer:coarse)');
  const modals=['task_modal','product_modal','employee_modal','contractor_modal',
    'archived_supply_modal','shift_emp_modal','seo_card_modal'];
  const stack=[];
  let session,account,index=0,pending=false;
  function screen(){
    if(!mobile.matches||app.style.display==='none'||!window.__rusichAppUser)return null;
    const main=app.querySelector('.main-section.active');
    if(!main)return null;
    const section=main.id.slice(5);
    const tab=main.querySelector(':scope > .tab.active')?.id.replace(/^(company-|service-)/,'')||'';
    const chat=tab==='chat'&&typeof _currentChatId!=='undefined'?_currentChatId:null;
    const wb=tab==='analytics'?main.querySelector('#company-analytics .tab.active')?.id.slice(3):null;
    const category=section==='contractors'&&typeof _currentCategoryId!=='undefined'?_currentCategoryId:null;
    const folder=tab==='documents'&&typeof documentsHub!=='undefined'?documentsHub.currentFolder():null;
    const route={section,tab,chat,wb,category,folder};
    const modal=modals.map(id=>document.getElementById(id)).find(el=>el&&el.style.display!=='none'&&el.getClientRects().length);
    const layer=Array.from(document.querySelectorAll('dialog[open]')).at(-1)||modal||
      (document.body.classList.contains('navigation-open')?document.getElementById('navigation_close'):null);
    return {route,key:JSON.stringify(route),layer};
  }
  function write(view,push){
    if(push){
      index++;
      stack.length=index;
      // Do not keep detached dialogs and form contents alive indefinitely.
      if(index>60)delete stack[index-61];
    }
    stack[index]=view;
    history[push?'pushState':'replaceState']({...history.state,rusichBack:{session,index}},'');
  }
  function same(a,b){return a?.key===b.key&&a.layer===b.layer}
  function sync(){
    if(pending)return;
    const view=screen();
    if(!view){stack.length=0;session=null;return}
    if(!session||account!==window.__rusichAppUser.id){
      account=window.__rusichAppUser.id;
      session=Date.now()+'-'+Math.random();
      index=0;
      stack.length=0;
      // One extra step on the landing screen. A second Back is left to the browser.
      write({...view,layer:null,exit:true},false);
      write({...view,layer:null},true);
      if(view.layer)write(view,true);
      return;
    }
    const last=stack[index];
    if(same(last,view))return;
    // A close button and the system Back gesture consume the same entry.
    if(index && same(stack[index-1],view) && (last.layer||last.route.chat||last.route.category||last.route.folder)){
      pending=true;
      history.back();
      return;
    }
    // Choosing a menu item replaces the open drawer, never replay it on Back.
    const replace=last.layer&&!view.layer || last.route.chat&&view.route.chat&&last.key!==view.key;
    if(view.route.chat && last.route.tab!=='chat'){
      const route={...view.route,chat:null};
      write({route,key:JSON.stringify(route),layer:null},!replace);
      write(view,true);
    }else write(view,!replace);
  }
  function dismiss(el){
    if(el.tagName==='DIALOG'){
      if(el.requestClose)el.requestClose();
      else if(el.dispatchEvent(new Event('cancel',{cancelable:true})))el.close();
    }else if(el.id==='navigation_close')el.click();
    else if(el.id==='shift_emp_modal')el.style.display='none';
    else el.querySelector('button[onclick^="close"]')?.click();
  }
  function restore(route){
    const {section,tab,chat,wb,category,folder}=route;
    if(!tabAllowed(tab||section))return;
    const now=screen()?.route;
    if(now?.section!==section||now?.tab!==tab){
      const button=Array.from(document.querySelectorAll('.workspace-route')).find(b=>b.dataset.main===section&&b.dataset.tab===tab);
      if(!button)return;
      button.click();
    }
    if(tab==='chat'){
      if(!chat)closeChatWindow();
      else if(data.chats?.some(c=>String(c.id)===String(chat)&&canOpenWorkspaceChat(c,getCurrentUser())))openChat(chat);
    }
    if(wb&&tabAllowed('wb-'+wb))showWbTab(wb);
    if(section==='contractors'){
      const row=data.contractor_categories?.find(c=>String(c.id)===String(category));
      if(row)openCategory(row.id,row.name);
      else backToCategories();
    }
    if(tab==='documents')documentsHub.restoreFolder(folder);
  }
  window.addEventListener('popstate',event=>{
    const target=event.state?.rusichBack;
    pending=false;
    const view=screen();
    if(!view||!session||account!==window.__rusichAppUser.id||target?.session!==session||!stack[target.index])return;
    const next=stack[target.index];
    index=target.index;
    if(view.layer&&view.layer!==next.layer){
      dismiss(view.layer);
      if(screen()?.layer===view.layer){write(view,true);return}
    }
    if(view.key!==next.key)restore(next.route);
    const actual=screen();
    if(actual)write(actual,false);
    if(next.exit && typeof showToast==='function')showToast('Вы на первом экране. Ещё раз «Назад» — выход из приложения.','info');
  });
  const observer=new MutationObserver(records=>{
    if(!mobile.matches)return;
    for(const change of records){
      const el=change.target;
      if(change.type==='childList'){
        if(el===document.body||el.id==='company-documents'||stack[index]?.layer?.isConnected===false)return sync();
      }else if(el===app||el===document.body||el.matches('.main-section,.tab,dialog,#contractors-list-view')||modals.includes(el.id)){
        return sync();
      }
    }
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','open']});
  mobile.addEventListener('change',sync);
  sync();
})();
