// Closed registry of application commands. Only callbacks defined here can run.
// No selectors, URLs, script or database operations supplied by the language model.
(function assistantOperations(){
  const registry=new Map();
  const byId=id=>document.getElementById(id);
  const norm=s=>String(s??'').toLowerCase().replace(/ё/g,'е').replace(/k(?=[-‑–—]\d)/g,'к').replace(/[^а-яa-z0-9]+/g,' ').trim();
  const has=(q,s)=>norm(s).length>1&&(' '+norm(q)+' ').includes(' '+norm(s)+' ');
  const get=(source,id)=>rows(source).find(r=>String(r.id)===String(id));
  const rows=s=>s==='folders'?chatWorkspaceEnsure()?.folders||[]:data[s]||[];
  const join=(...items)=>items.filter(x=>x!=null&&x!=='').join(' · ');
  function label(s,r){
    if(!r) return '';
    if(s==='columns') return join(get('boards',r.board_id)?.title,r.name);
    if(s==='board_tasks') return join(r.title,label('columns',get('columns',r.column_id)),r.responsible);
    if(s==='batches') return join(r.productName,'№ '+r.id,'этап '+r.stage,r.qty+' шт.');
    if(s==='stock') return join(r.productName,r.batchId,r.remaining+' шт.');
    if(s==='materials') return join(r.name,r.brand,r.infinite?'без лимита':r.stock+' '+(r.unit||''));
    if(s==='supplies') return join(r.title,r.date,r.counterparty_name);
    if(s==='tasks') return join(r.title||r.product_name,r.date_start,r.responsible);
    if(s==='individual_orders') return join(r.receiptNo,r.item,r.customer);
    if(s==='archive') return join(r.productName,r.date,r.qty,r.channel);
    return join(r.article,r.title||r.name||r.item||r.id);
  }
  const nouns={boards:'Доска',columns:'Этап',board_tasks:'Карточка',tasks:'Задача календаря',materials:'Материал',groups:'Задание',
    chats:'Чат',folders:'Папка',employees:'Сотрудник',supplies:'Поставка',products:'Изделие',batches:'Партия',stock:'Складская партия',
    contractors:'Контрагент',contractor_categories:'Категория',cycles:'Цикл',opokas:'Опока',individual_orders:'Заказ',archive:'Операция'};
  const section={boards:'Доски',calendar:'Календарь',sku:'Материалы',stock:'Склад',archive:'Архив',batches:'Производство',
    supplies:'Поставки',products:'Изделия',refs:'Справочники','individual-orders':'Индивидуальные заказы',contractors:'Контрагенты',
    employees:'Сотрудники',chat:'Сообщения',archive_chats:'Сообщения',analytics:'WB',shift_settings:'Смены',backup:'Сервис',video:'Видеосвязь'};
  const activeChat=r=>!r.archived&&canOpenWorkspaceChat(r,getCurrentUser());
  const ordinaryChat=r=>activeChat(r)&&systemChatRank(r)===2;
  const ordinaryTask=r=>r.type==='task'&&(!r.repeat||r.repeat==='none');
  const pending=r=>r.status!=='done' && r.status!=='cancelled';
  const liveBoardTask=r=>!!get('boards',get('columns',r.column_id)?.board_id);
  const material=r=>!r.infinite;
  const add=(id,route,title,match,source,run,options={})=>{
    registry.set(id,{id,route,title,match,source,run,...options});
  };
  function focus(id,initial=''){
    const node=byId(id);
    if(!node) throw Error('Форма недоступна.');
    for(let n=node.parentElement;n;n=n.parentElement) if(n.tagName==='DETAILS') n.open=true;
    if(initial&&!node.value) node.value=initial;
    node.scrollIntoView({block:'center'});node.focus();
  }
  const native={native:true};
  const danger={danger:true};
  const form=(id,route,title,re,field)=>add(id,route,title,re,'',(_,v)=>focus(field,v.name),{...native,text:'Название',optional:true});
  form('material_new','sku','Добавить материал',/^(добавь|заведи|создай).*материал/,'m_name');
  form('product_new','products','Добавить изделие',/^(добавь|заведи|создай).*изделие/,'p_name');
  form('order_new','individual-orders','Создать индивидуальный заказ',/^(оформи|создай|добавь).*(индивидуальн|бо 10)/,'io_item');
  form('cycle_new','refs','Добавить цикл прокалки',/^(создай|добавь).*цикл/,'c_name');
  form('flask_new','refs','Добавить опоку',/^(создай|добавь).*опок/,'o_name');
  form('employee_new','employees','Добавить сотрудника',/^(создай|добавь).*сотрудник(?!.*чат)/,'emp_name');
  form('category_new','contractors','Добавить категорию контрагентов',/^(создай|добавь).*категори.*контрагент/,'category_name');
  add('contractor_new','contractors','Добавить контрагента',/^(добавь|создай|заведи).*контрагент/,'contractor_categories',
    async(r,v)=>{await openCategory(r.id,r.name);focus('contractor_name',v.name)}, {...native,text:'Название',optional:true});
  add('calendar_new','calendar','Создать задачу в календаре',/^(создай|добавь|поставь).*задачу в календар/,'',(_,v)=>{
    if(!byId('task_date_start').value) byId('task_date_start').value=v.date;
    focus('task_title',v.name);
  },{...native,text:'Название',date:true});
  add('calendar_done','calendar','Завершить задачу календаря',/^(закрой|заверши|отметь.*выполн).*задач|^отметь задач.*выполн/,'tasks',r=>toggleTaskDone(r.id),
    {filter:r=>ordinaryTask(r)&&!r.done,note:'Связанный чат задачи будет перенесён в архив.'});
  add('calendar_reopen','calendar','Вернуть задачу в работу',/^(верни|открой заново|восстанови).*задач/,'tasks',r=>toggleTaskDone(r.id),
    {filter:r=>ordinaryTask(r)&&r.done,note:'Связанный чат задачи вернётся из архива.'});
  add('calendar_delete','calendar','Удалить задачу календаря',/^удали.*задач.*календар/,'tasks',r=>delTask(r.id),{...danger,filter:ordinaryTask});
  add('board_new','boards','Создать доску',/^(добавь|создай|заведи).*доск(?!.*задач[уы] на)/,'',(_,v)=>addBoard(v.name),{text:'Название доски',note:'Этапы «К выполнению», «В работе» и «Готово» будут созданы автоматически.'});
  add('board_rename','boards','Переименовать доску',/^переименуй.*доск/,'boards',(r,v)=>renameBoard(r.id,v.name),{text:'Новое название'});
  add('column_new','boards','Добавить этап доски',/^(создай|добавь).*(этап|колонк)/,'boards',(r,v)=>addColumn(r.id,v.name),{text:'Название этапа',length:60});
  add('column_rename','boards','Переименовать этап доски',/^переименуй.*(этап|колонк)/,'columns',(r,v)=>renameColumn(r.id,v.name),{text:'Новое название',length:60});
  add('card_move','boards','Переместить карточку',/^(перенеси|передвинь|перемести|переведи).*(задач|карточк)/,'board_tasks',(r,v)=>moveBoardTaskToColumn(r.id,v.other.id),
    {filter:liveBoardTask,other:'columns',allow:(r,c)=>String(get('columns',r.column_id)?.board_id)===String(c.board_id)&&String(c.id)!==String(r.column_id)});
  add('card_edit','boards','Изменить карточку и ответственного',/^(измени|отредактируй|назначь|поменяй).*(задач|карточк)/,'board_tasks',r=>openTaskModal(r.id),{...native,filter:liveBoardTask});
  add('card_calendar','boards','Добавить карточку в календарь',/^(добавь|перенеси|отправь).*(карточк|с доски).*календар/,'board_tasks',(r,v)=>{
    openTaskModal(r.id);byId('modal_task_date').value=v.date;sendTaskToCalendar();closeTaskModal();
  },{filter:liveBoardTask,date:true,note:'Будет создана отдельная запись календаря. Карточка останется на доске.'});
  add('card_delete','boards','Удалить карточку с доски',/^удали.*(карточк|задач.*доск)/,'board_tasks',r=>deleteBoardTask(r.id),{...danger,filter:liveBoardTask});
  add('column_delete','boards','Удалить этап вместе с задачами',/^удали.*(этап|колонк)/,'columns',r=>deleteColumn(r.id),danger);
  add('board_delete','boards','Удалить доску вместе с этапами и задачами',/^удали.*доск/,'boards',r=>deleteBoard(r.id),danger);
  add('folder_create','chat','Создать папку чатов',/^(создай|добавь).*папк(?!.*чат в)/,'',(_,v)=>{
    if(!newChatFolder(v.name)) return;
    chatWorkspaceSave();renderChats();
  },{text:'Название папки',length:60});
  add('folder_add','chat','Добавить чат в папку',/^добавь.*чат.*папк/,'chats',(r,v)=>{changeChatFolder(r.id,v.other.id,'add');renderChats()},
    {filter:activeChat,other:'folders',allow:(r,f)=>!f.chatIds.includes(String(r.id))});
  add('folder_move','chat','Перенести чат между папками',/^(перенеси|перемести).*чат.*папк/,'chats',(r,v)=>{changeChatFolder(r.id,v.other.id,'move',v.from.id);renderChats()},
    {filter:activeChat,from:true,other:'folders',allow:(r,f,from)=>from&&from.id!==f.id});
  add('folder_remove','chat','Убрать чат из папки',/^(убери|удали).*чат.*папк/,'chats',(r,v)=>{changeChatFolder(r.id,v.other.id,'remove');renderChats()},
    {filter:activeChat,other:'folders',allow:(r,f)=>f.chatIds.includes(String(r.id))});
  add('folder_edit','chat','Изменить состав или название папки',/^(переименуй|измени|открой|удали).*папк/,'folders',r=>openChatFolderManager(r.id),native);
  add('chat_new','chat','Создать чат',/^(создай|добавь).*чат/,'',(_,v)=>{toggleChatComposer(true);focus('chat_new_title',v.name)},{...native,text:'Название чата'});
  add('chat_restore','archive_chats','Вернуть чат из архива',/^(восстанови|верни|разархивируй).*чат/,'chats',r=>restoreChat(r.id),{filter:r=>r.archived&&systemChatRank(r)===2});
  add('chat_archive','chat','Перенести чат в архив',/^(заархивируй|архивируй).*чат|^перенеси.*чат.*архив/,'chats',r=>archiveChat(r.id),{filter:ordinaryChat});
  add('chat_pin','chat','Закрепить чат',/^закрепи.*чат/,'chats',r=>togglePersonalChatPin(r.id),{filter:r=>ordinaryChat(r)&&!chatWorkspaceIsPinned(r.id)});
  add('chat_unpin','chat','Открепить чат',/^открепи.*чат/,'chats',r=>togglePersonalChatPin(r.id),{filter:r=>ordinaryChat(r)&&chatWorkspaceIsPinned(r.id)});
  add('chat_open','chat','Открыть чат и участников',/^открой.*чат /,'chats',r=>openChat(r.id),{filter:activeChat,note:'Переписка будет отмечена прочитанной.'});
  add('participant_add','chat','Добавить участника в чат',/^(добавь|пригласи).*(сотрудник|участник|в чат)/,'chats',async(r,v)=>{
    openChat(r.id);byId('chat_add_participant').value=String(v.other.id);
    await addChatParticipant();
  },{filter:ordinaryChat,other:'employees',allow:(r,e)=>!(data.chat_participants||[]).some(p=>String(p.chat_id)===String(r.id)&&String(p.employee_id)===String(e.id)),
    note:'Сотрудник получит доступ к переписке.'});
  add('notifications_read','chat','Прочитать все уведомления',/^отметь.*уведомлен.*прочитан|^прочитай все уведомлен/,'',()=>markAllNotificationsRead());
  add('participant_remove','chat','Убрать участника из чата',/^(убери|удали).*(участник|сотрудник).*чат/,'chats',(r,v)=>{
    openChat(r.id);removeChatParticipant(r.id,v.other.id);
  },{filter:ordinaryChat,other:'employees',allow:(r,e)=>String(r.responsible_id)!==String(e.id)&&(data.chat_participants||[]).some(p=>String(p.chat_id)===String(r.id)&&String(p.employee_id)===String(e.id))});
  add('chat_clear','chat','Очистить сообщения для всех участников',/^очисти.*(чат|сообщени)/,'chats',r=>{
    openChat(r.id);requestChatDestruction('clear');
  },{...native,filter:activeChat,note:'В штатном окне потребуется подтвердить удаление переписки для всех участников.'});
  add('group_finish','batches','Закрыть готовое производственное задание',/^(заверши|закрой).*производственное задан/,'groups',r=>finishGroup(r.id),{
    filter:r=>{
      const pack=(data.batches||[]).filter(b=>String(b.groupId)===String(r.id));
      return pack.length>0&&pack.every(b=>b.finished&&Number(b.stage)===9);
    },note:'Только задания, в которых уже завершены все партии.'});
  for(const [id,title,re,source,filter] of [
    ['receipt','Оформить приход материала',/^(пополни|приход|оформи приход|оприходуй материал|добавь остаток)/,'materials',material],
    ['manual','Списать материал',/^(спиши|списать|оформи списание)/,'materials',material],
    ['count','Инвентаризация материалов',/^(проведи |начни |открой )?(инвентаризац|пересчет|пересчитай)/,'',null],
    ['goods','Инвентаризация готовой продукции',/^(проведи |начни |открой )?(инвентаризац|пересчет|пересчитай).*(издел|продукц|товар)/,'',null],
    ['opening_lot','Оприходовать готовые изделия',/^оприходуй|^оформи приход.*(издел|товар)/,'products',null],
    ['lots','Партии и затраты',/^открой.*(затрат|себестоим)/,'',null],
    ['journal','Журнал движений',/^открой.*журнал/,'',null]
  ]) add(id,['opening_lot','goods','lots'].includes(id)?'stock':'sku',title,re,source,
    (r,v)=>openLedger(id,r?String(r.id):'',v),{...native,filter,qty:!!source,integer:id==='opening_lot',reason:!!source});
  add('minimum','sku','Установить минимум материала',/^(измени|поменяй|задай|поставь|установи).*(миним|порог)/,'materials',(r,v)=>setMaterialMinStock(r.id,v.qty),
    {filter:material,qty:true,zero:true,note:'Ноль отключает контроль минимума по этой позиции.'});
  add('stock_issue','stock','Списать или продать готовое изделие',/^(спиши|продай|оформи продажу|подари).*(издел|товар|парти|готов|продаж)|^продай/,'stock',
    (r,v)=>{openWriteOff(r.id);byId('w_qty').value=v.qty;focus('w_qty')},{...native,qty:true,integer:true,filter:r=>r.remaining>0});
  add('batch_stage','batches','Провести этап производства',/^(заверши|проведи|закрой|открой).*(этап|парти)/,'batches',r=>{
    const group=get('groups',r.groupId);
    if(group?.collapsed) toggleGroupCollapsed(group.id);
    const card=Array.from(document.querySelectorAll('details[data-batch-id]')).find(el=>el.dataset.batchId===String(r.id));
    if(!card) throw Error('Откройте партию в производстве.');
    card.open=true;card.scrollIntoView({block:'start'});
  },{...native,filter:r=>!r.finished,note:'Проверьте фактический расход и подтвердите этап в карточке партии.'});
  add('order_finish','individual-orders','Завершить заказ и списать материалы',/^(заверши|закрой).*(индивидуальн|бо 10|заказ)/,'individual_orders',r=>completeIndividualOrder(r.id),{filter:pending,items:true});
  add('order_print','individual-orders','Распечатать БО-10',/^распечатай.*(заказ|бо 10)/,'individual_orders',r=>printIndividualOrder(r.id));
  add('supply_box','supplies','Отметить сборку поставки',/^(собери|отметь.*собран|упакуй).*поставк|^отметь поставк.*собран/,'supplies',r=>markSupplyBox(r.id),{filter:r=>!r.wbOrderId&&r.status==='new',items:true,note:'Потребуется выбрать фото.'});
  add('supply_send','supplies','Отметить поставку отправленной',/^отметь.*(поставк.*отправ|отправ.*поставк)/,'supplies',r=>markSupplySent(r.id),{filter:r=>r.status==='box'&&!r.wbOrderId,items:true});
  add('supply_receive_fbo','supplies','Подтвердить приёмку ФБО',/^(подтверди|отметь|закрой).*(приемк|принял).*?(фбо|поставк)|^(подтверди|отметь).*поставк.*(принят|приемк)/,'supplies',r=>receiveFboSupply(r.id),{
    filter:r=>r.fulfillment==='fbo'&&r.status==='transit',items:true,note:'Подтверждайте после полной приёмки на складе WB. Изделия уже списаны при передаче перевозчику.'
  });
  add('supply_finish','supplies','Завершить поставку со списанием',/^(заверши|закрой).*поставк/,'supplies',r=>r.wbOrderId?shipFbsSupply(r.id):finishSupply(r.id),{filter:r=>r.status==='sent'||(r.wbOrderId&&pending(r)),items:true,note:'Изделия будут списаны со склада. Операция попадёт в архив.'});
  add('supply_import','supplies','Загрузить заказы FBS',/^(загрузи|импортируй).*(fbs|фбс)/,'',()=>importWbFbsOrders(),{note:'Будут обработаны заказы FBS из WB и связанные поставки.'});
  add('supply_chat','supplies','Открыть чат поставки',/^открой чат поставк/,'supplies',r=>openSupplyChat(r.id,r.title),{note:'Если чата ещё нет, он будет создан.'});
  add('office_sheets','documents','Открыть документацию',/^открой.*(документаци|таблиц|внутренний офис|книг)/,'',()=>{});
  add('finance_open','finance','Открыть финансы РУСИЧЪ',/^открой.*(финанс|сверку.*wb)/,'',()=>{});
  for(const [id,route,title,re,source,run] of [
    ['employee_edit','employees','Карточка сотрудника и доступ',/^(измени|открой|отредактируй|отзови).*сотрудник/,'employees',r=>openEmployeeModal(r.id)],
    ['contractor_edit','contractors','Изменить контрагента',/^(измени|отредактируй|открой).*контрагент /,'contractors',r=>editContractor(r.id)],
    ['product_edit','products','Изменить изделие',/^(измени|отредактируй|открой).*изделие/,'products',r=>editProduct(r.id)],
    ['cycle_edit','refs','Изменить цикл прокалки',/^измени.*цикл/,'cycles',r=>editCycle(r.id)],
    ['flask_edit','refs','Изменить опоку',/^измени.*опок/,'opokas',r=>editOpoka(r.id)],
    ['shift_employee','shift_settings','Настроить смену сотрудника',/^(измени|настрой).*смен.*сотрудник/,'employees',r=>openShiftSettingsModal(r.id)],
    ['shift_hours','shift_settings','Настроить рабочие часы',/^(измени|настрой).*(рабочие часы|график|смен)/,'',()=>renderShiftSettings()],
    ['chat_people','chat','Участники и управление чатом',/^(измени|убери|удали).*(участник|из чата)/,'chats',r=>{openChat(r.id);openChatPeople()}],
    ['chat_delete','chat','Управление удалением чата',/^удали.*чат/,'chats',r=>{openChat(r.id);requestChatDestruction('delete')}],
    ['video','video','Открыть видеоконференцию',/^(создай|начни|открой).*видеоконференц/,'',()=>{}],
    ['import','backup','Восстановить из файла',/^(импортируй|восстанови).*копи/,'',()=>importData()],
    ['conflicts','backup','Проверить конфликты синхронизации',/^покажи.*конфликт/,'',()=>reviewSyncChanges()],
    ['archive','archive','Проверить архив операций',/^открой архив операц/,'',()=>resetFilters()]
  ]) add(id,route,title,re,source,run,{native:true,filter:source==='chats'?ordinaryChat:null});
  form('checklist','shift_settings','Добавить пункт чек-листа',/^добавь.*чек лист/,'new_checklist_item');
  add('download','backup','Скачать резервную копию устройства',/^(сделай|создай|скачай|выгрузи).*(резерв|бэкап|бекап)/,'',()=>exportData(),{note:'В файле будут рабочие данные. Сохраните его в защищённом месте.'});
  add('jobs','backup','Проверить автоматические задания',/^проверь.*(резерв|автоматическ|бэкап)/,'',()=>checkRusichJobs());
  add('sync','backup','Синхронизировать с облаком',/^(синхронизируй|запусти синхронизац)/,'',()=>uiFullSync(),{note:'Локальные изменения будут отправлены в облако.'});
  add('pull','backup','Получить изменения из облака',/^загрузи.*из облака/,'',()=>uiPullFromCloud());
  for(const [tab,title,re] of [
    ['overview','Обзор WB',/^открой обзор wb/],['seo','Воронка и поиск WB',/^открой.*воронк/],
    ['prices','Продажи, финансы и реклама WB',/^открой.*(финанс|реклам|продаж)/],
    ['stocks','Остатки WB',/^открой.*остатк.*(wb|вб)/]
  ]) add('wb_'+tab,'analytics',title,re,'',()=>byId('wb_tab_'+tab).click(),native);
  add('wb_report','analytics','Выгрузить Excel за период',/^(выгрузи|скачай|сформируй).*(excel|отчет.*wb|wb.*отчет)/,'',(_,v)=>{
    byId('wb_tab_reports').click();
    byId('wb-reports-from').value=v.date;byId('wb-reports-to').value=v.until;
    return generateWbReport();
  },{date:true,period:true});
  for(const [id,route,title,re,source,run] of [
    ['product_delete','products','Удалить изделие',/^удали.*изделие/,'products',r=>delProduct(r.id)],
    ['material_delete','sku','Удалить материал с нулевым остатком',/^удали.*материал/,'materials',r=>delMaterial(r.id)],
    ['batch_delete','batches','Удалить незапущенную партию',/^удали.*парти/,'batches',r=>deleteBatch(r.id)],
    ['supply_delete','supplies','Удалить поставку',/^удали.*поставк/,'supplies',r=>deleteSupply(r.id)],
    ['contractor_delete','contractors','Удалить контрагента',/^удали контрагент/,'contractors',r=>deleteContractor(r.id)],
    ['category_delete','contractors','Удалить категорию контрагентов',/^удали категори.*контрагент/,'contractor_categories',r=>deleteCategory(r.id)],
    ['archive_delete','archive','Удалить ручную строку архива',/^удали.*запис.*архив/,'archive',r=>delArchive(r.id)],
    ['employee_delete','employees','Удалить сотрудника',/^удали сотрудник/,'employees',r=>delEmployee(r.id)],
    ['local_clear','backup','Очистить локальную копию и выйти',/^очисти локальную копию/,'',()=>clearAll()]
  ]) add(id,route,title,re,source,run,{...danger,filter:r=>({
    materials:!r.infinite&&Number(r.stock)===0,batches:!r.finished&&Number(r.stage)===1&&!Object.keys(r.stageCosts||{}).length,
    supplies:pending(r),employees:String(r.id)!==String(getCurrentUser().id),archive:!r.stockItemId&&!r.wbOrderKey
  }[source]??true)});
  const shortcuts={supply:'Добавить поставку',batch:'Создать партию',card:'Добавить задачу на доску',message:'Написать в чат',sms:'Написать СМС'};
  function intent(question){
    const q=norm(question).replace(/^(пожалуйста |можешь |давай )/,'');
    if(registry.get('card_calendar').match.test(q)) return 'card_calendar';
    if(/^((добавь|создай).*(задачу|карточку).*доск|напиши|отправь сообщение|покажи|какие|сколько)/.test(q)) return;
    if(/^(создай|добавь|оформи).*(поставку|партию|производственное задание)/.test(q)) return;
    if(/^переименуй.*(этап|колонк)/.test(q)) return 'column_rename';
    if(/^удали.*(этап|колонк)/.test(q)) return 'column_delete';
    if(/^удали.*(карточк|задач).*доск/.test(q)) return 'card_delete';
    if(/^добавь.*чат.*папк/.test(q)) return 'folder_add';
    if(/^добавь.*в папк/.test(q)) return 'folder_add';
    if(/^перенеси.*из папк/.test(q)) return 'folder_move';
    if(/^(добавь|пригласи).*(участник|сотрудник).*чат/.test(q)) return 'participant_add';
    if(/^открой чат поставк/.test(q)) return 'supply_chat';
    if(/^(создай|добавь).*(колонк|этап)/.test(q)) return 'column_new';
    if(/^(оприходуй|оформи приход).*(издел|продукц|товар)/.test(q)) return 'opening_lot';
    if(registry.get('goods').match.test(q)) return 'goods';
    if(registry.get('stock_issue').match.test(q)) return 'stock_issue';
    if(registry.get('shift_employee').match.test(q)) return 'shift_employee';
    if(/^открой чат .*архив/.test(q)) return;
    if(/^добавь.*в чат/.test(q)) return 'participant_add';
    return [...registry.values()].find(op=>op.match.test(q))?.id;
  }
  function bind({body,dialog,el,button,routeButton,request,renderTab,actionEditor,owner,assistantDay}) {
    function catalog(){
      body.replaceChildren();
      const search=el('input');search.type='search';search.placeholder='Найти действие или раздел';
      const results=el('div',undefined,'ai-command-list');
      const panel=el('div',undefined,'ai-commands');
      panel.append(search,results);body.append(panel);
      search.oninput=()=>{
        results.replaceChildren();
        const matches=title=>norm(search.value).split(' ').every(w=>norm(title).includes(w));
        const append=(title,fn)=>results.append(button(title,fn));
        for(const [id,title] of Object.entries(shortcuts)) if(matches(title)) append(title,()=>{renderTab('chat');actionEditor(id,'')});
        for(const [route,title] of Object.entries(section)){
          if(!routeButton(route)) continue;
          const items=[...registry.values()].filter(op=>op.route===route&&matches(title+' '+op.title));
          if(!items.length) continue;
          results.append(el('strong',title));
          for(const op of items) append(op.title,()=>editor(op.id,''));
        }
        if(!results.childElementCount) results.append(el('p','Нет совпадений. Попробуйте название раздела.'));
      };
      search.oninput();body.scrollTop=0;
    }
    function editor(id,question){
      const op=registry.get(id),author=owner();
      const allowed=()=>author&&author===owner()&&String(getCurrentUser()?.id)===author&&getCurrentUser()?.role==='admin';
      if(!allowed()) return dialog.close();
      if(!op||!routeButton(op.route)) {catalog();return;}
      const form=el('form',undefined,'ai-form ai-editor');
      const warn=el('p','','ai-warning');warn.setAttribute('role','alert');
      const preview=el('div',undefined,'ai-review');
      const back=button('Отмена',()=>renderTab('chat'));
      const submit=el('button',op.native?'Открыть форму':'Проверить');submit.type='submit';
      form.append(el('strong',op.title),el('small',op.native?'Данные можно проверить в штатной форме раздела «'+section[op.route]+'».':'Раздел «'+section[op.route]+'». Изменения потребуют подтверждения.'));
      let review=null,working=false;
      const fields={};
      const reset=()=>{
        if(working) return;
        review=null;preview.replaceChildren();warn.textContent='';submit.textContent=op.native?'Открыть форму':'Проверить';
      };
      const field=(key,title,type,value='',required=true)=>{
        const wrap=el('label',title),node=el(type==='select'?'select':'input');
        if(type!=='select') node.type=type;
        node.value=value;node.required=required;node.addEventListener('input',reset);node.addEventListener('change',reset);
        fields[key]=node;wrap.append(node);form.append(wrap);return node;
      };
      const choices=new Map();
      function pick(key,source,options,title=nouns[source]){
        const sel=fields[key]||field(key,title,'select');
        sel.replaceChildren(new Option(options.length?'Выберите из списка':'Нет подходящих записей',''));
        const snapshot=new Map();choices.set(key,{source,snapshot});
        const found=[];
        for(const r of options){
          const value=String(r.id),caption=label(source,r);
          if(snapshot.has(value)) continue;
          snapshot.set(value,{caption,json:JSON.stringify(r)});
          sel.add(new Option(caption+' · № '+value,value));
          if([r.title,r.name,r.article,r.receiptNo,r.productName,value].some(s=>has(question,s))) found.push(value);
        }
        if(found.length===1) sel.value=found[0];
        return sel;
      }
      const main=op.source&&pick('main',op.source,rows(op.source).filter(op.filter||(()=>true)));
      const target=()=>main&&get(op.source,main.value);
      function refreshOther(){
        if(!op.other) return;
        const r=target(),from=fields.from&&get('folders',fields.from.value);
        pick('other',op.other,r?rows(op.other).filter(o=>op.allow(r,o,from)):[],op.other==='folders'&&op.from?'В папку':nouns[op.other]);
      }
      function refresh(){
        if(op.from){
          const r=target();
          const from=pick('from','folders',rows('folders').filter(f=>r&&f.chatIds.includes(String(r.id))),'Из папки');
          from.onchange=refreshOther;
        }
        refreshOther();
      }
      if(main) {main.onchange=refresh;refresh()}
      const quoted=Array.from(question.matchAll(/[«"]([^»"]+)[»"]/g),m=>m[1]);
      if(op.text) {
        const input=field('name',op.text,'text',question.split(/:\s+/).slice(1).join(': ')||quoted.at(-1)||'',!op.optional);
        input.maxLength=op.length||100;
      }
      if(op.date) field('date',op.period?'С':'Дата','date',assistantDay(question.toLowerCase()));
      if(id==='card_calendar'&&main) {
        const currentDate=()=>{if(target()?.date&&!/завтра|сегодня|\d\d[./-]\d\d/.test(question)) fields.date.value=target().date};
        currentDate();main.addEventListener('change',currentDate);
      }
      if(op.period) field('until','По','date',localDateKey());
      if(op.qty){
        const number=question.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:г|шт|кг|мл|л|метр|ед)(?=$|\s|[.,])/i)?.[1];
        const node=field('qty',op.zero?'Минимум':'Количество','number',number?.replace(',','.')||'');
        node.step=op.integer?'1':'0.001';node.min=op.zero?'0':node.step;
      }
      if(op.reason){
        if(id!=='manual'){
          const cost=field('price','Цена за единицу, ₽','number','',id==='opening_lot');cost.step='any';cost.min='0';
        }
        field('doc','Документ','text','',id==='opening_lot').maxLength=100;
        field('note','Основание','text','').maxLength=500;
      }
      if(op.note) form.append(el('small',op.note));
      if(op.danger) form.append(el('small','Удаление может быть необратимым. Проверьте выбранную запись.','ai-warning'));
      const footer=el('div',undefined,'ai-actions');footer.append(back,submit);form.append(warn,preview,footer);
      body.replaceChildren(form);body.scrollTop=0;
      function read(){
        const values={},summary=[];
        for(const [key,input] of Object.entries(fields)){
          const value=input.value.trim();
          if(!value&&input.required) throw Error('Заполните обязательные поля.');
          if(choices.has(key)){
            const {source,snapshot}=choices.get(key),r=get(source,value),before=snapshot.get(value);
            if(!r||!before||JSON.stringify(r)!==before.json||label(source,r)!==before.caption||
               (key==='main'&&op.filter&&!op.filter(r))||(key==='other'&&!op.allow(values.main,r,values.from)))
              throw Error('Запись уже изменилась. Откройте действие заново.');
            values[key]=r;
            summary.push(input.selectedOptions[0].text);
          }else{
            if(input.maxLength>0&&value.length>input.maxLength) throw Error('Сократите текст.');
            values[key]=value;
            if(value) summary.push(input.parentElement.firstChild.textContent+' — '+value);
          }
        }
        if(values.until&&values.until<values.date) throw Error('Проверьте даты периода.');
        if(op.items) for(const item of values.main.items||values.main.materials||[]) {
          const stock=get('stock',item.stockId);
          const mat=get('materials',item.materialId);
          summary.push(join(item.productName||item.name||item.materialName||mat?.name,stock?.batchId,item.qty+' '+(item.unit||mat?.unit||'шт.'),
            stock?'в наличии '+stock.remaining:mat&&!mat.infinite?'в наличии '+mat.stock:''));
        }
        return {values,summary};
      }
      form.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT') e.preventDefault()};
      form.onsubmit=async e=>{
        e.preventDefault();
        if(working||!form.isConnected) return;
        if(!allowed()) return dialog.close();
        try {
          const first=read(),signature=JSON.stringify(first);
          if(!op.native&&!review){
            review=signature;
            preview.replaceChildren(el('strong','Подтвердите действие'),el('p',[op.title,...first.summary,op.note].filter(Boolean).join('\n')));
            submit.textContent=op.danger?'Подтвердить удаление':'Подтвердить';
            preview.scrollIntoView({block:'nearest'});return;
          }
          working=true;Array.from(form.elements).forEach(f=>f.disabled=true);
          const status=await request('status');
          if(!allowed()||!form.isConnected||!dialog.open||status.employee_id!=null&&String(status.employee_id)!==author) return dialog.close();
          const fresh=read();
          if(JSON.stringify(fresh)!==(review||signature)) throw Error('Данные изменились. Проверьте ещё раз.');
          const link=routeButton(op.route);
          if(!link) throw Error('Раздел больше недоступен.');
          dialog.close();body.replaceChildren();link.click();
          await op.run(fresh.values.main,fresh.values);
        } catch(error) {
          if(!form.isConnected) return showToast(error.message,'warn');
          working=false;Array.from(form.elements).forEach(f=>f.disabled=false);reset();warn.textContent=error.message;
        }
      };
    }
    return {catalog,editor,intent,title:id=>registry.get(id)?.title,available:id=>registry.has(id)&&!!routeButton(registry.get(id).route)};
  }
  window.RusichOperations={bind,intent,commands:Object.fromEntries([...registry].map(([key,op])=>[key,op.title]))};
})();
