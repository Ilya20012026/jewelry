const offlineWorkspace = (() => {
  const marker = 'rusich-offline-account';
  const lease = 24 * 60 * 60 * 1000;
  const sections = {
    products:['Изделия','products',r=>[r.article,r.name]],
    batches:['Партии','batches',r=>[r.productName,[r.qty==null?'':r.qty+' шт.',r.finished?'Завершена':r.stage==null?'':'Этап '+(Number(r.stage)+1)].filter(Boolean).join(' · ')]],
    supplies:['Поставки','supplies',r=>[r.title,[r.date,({new:'Черновик',box:'Собрана',sent:'Отправлена',transit:'В пути',done:'Завершена'})[r.status]].filter(Boolean).join(' · ')]],
    sku:['Материалы','materials',r=>[r.name,r.infinite?'Безлимит':r.stock==null?'':String(r.stock)+' '+(r.unit||'')]],
    stock:['Готовая продукция','stock',r=>[r.productName,r.remaining==null?'':r.remaining+' шт.']],
    calendar:['Календарь','tasks',r=>[r.title||r.product_name,[r.date_start,r.date_end!==r.date_start?r.date_end:''].filter(Boolean).join(' — ')]],
  };
  let restricted=false, cache, dialog, panel, selected='drafts', form, dirty=false, reading=0, probing=false;
  let epoch=0;
  const currentId=()=>getCurrentUser()?.authUserId;
  const owner=()=>restricted?cache?.owner:currentId();
  const field=value=>String(value??'');
  const allowed=(key,user)=>tabAllowed(key,user);
  const permissions=user=>JSON.stringify([user.role,user.accessRole,user.tab_access??null]);

  function snapshot(source,user) {
    const confirmed=source._syncBase;
    const groups={};
    for (const [access,[title,key,project]] of Object.entries(sections)) {
      if (!allowed(access,user)) continue;
      const deleted=new Set((source.deleted?.[key]||[]).map(String));
      const rows=(confirmed?.[key]||source[key]||[]).filter(row=>!deleted.has(String(row.id)));
      groups[access]={title,rows:rows.map(project).map(row=>row.map(field))};
    }
    if (allowed('chat',user)) {
      const memberships=confirmed?.chat_participants||source.chat_participants||[];
      const removedMembers=new Set([...(source.deleted?.chat_participants||[]),...(source._syncRemovedMembers||[])]);
      const memberIds=new Set(memberships.filter(p=>String(p.employee_id)===String(user.id)&&
        !removedMembers.has(JSON.stringify([String(p.chat_id),String(p.employee_id)]))).map(p=>String(p.chat_id)));
      const removedChats=new Set((source.deleted?.chats||[]).map(String));
      const removedMessages=new Set((source.deleted?.messages||[]).map(String));
      const chats=(confirmed?.chats||source.chats||[]).filter(chat=>!chat.archived&&!removedChats.has(String(chat.id))&&
        (user.role==='admin'||['general','announcements'].includes(chat.type)||memberIds.has(String(chat.id))));
      const names=new Map(chats.map(chat=>[String(chat.id),chat.title||chat.name||'Чат']));
      const messages=(confirmed?.messages||source.messages||[]).filter(m=>names.has(String(m.chat_id))&&!removedMessages.has(String(m.id))&&m.text)
        .sort((a,b)=>field(b.created_at).localeCompare(field(a.created_at))).slice(0,200);
      groups.chat={title:'Сообщения',rows:messages.map(m=>[field(names.get(String(m.chat_id))),field(m.text).slice(0,2000)])};
    }
    return {owner:user.authUserId,employee:user.name,permissions:permissions(user),when:Date.now(),groups};
  }

  async function verifyUser(user) {
    const saved=await savedSnapshot();
    if (saved && (saved.owner!==user.authUserId||saved.permissions!==permissions(user))) lock();
  }

  async function remember(source,user) {
    if (!user?.authUserId || restricted) return;
    const revision=epoch;
    await dbSet('offline-access',snapshot(source,user));
    if (revision===epoch && currentId()===user.authUserId)
      localStorage.setItem(marker,user.authUserId);
  }

  function lock() {
    epoch++;
    localStorage.removeItem(marker);
    dismiss();
  }

  function dismiss() {
    cache=null;
    restricted=false;
    dirty=false;
    if (dialog?.open) dialog.close();
  }

  async function savedSnapshot() {
    const value=await dbGet('offline-access');
    const elapsed=Date.now()-value?.when;
    return value?.owner && value.owner===localStorage.getItem(marker) &&
      elapsed>=0 && elapsed<=lease ? value : null;
  }

  async function reachable() {
    if (navigator.onLine===false) return false;
    try {
      const response=await fetch(SUPABASE_URL+'/auth/v1/health',{
        cache:'no-store',headers:{apikey:SUPABASE_KEY},signal:AbortSignal.timeout(4500)
      });
      return response.ok;
    } catch { return false; }
  }

  async function enter() {
    if (restricted) return;
    restricted=true;
    try { cache=await savedSnapshot(); } catch { cache=null; }
    if (currentId()&&cache?.owner!==currentId()) cache=null;
    document.getElementById('splash_screen')?.remove();
    if (dialog?.open) render();
    else open();
  }

  async function beforeInit() {
    try { cache=await savedSnapshot(); } catch { cache=null; }
    if (!cache || await reachable()) return false;
    await enter();
    return true;
  }

  async function recover() {
    if (!restricted||probing) return;
    probing=true;
    try {
      if (cache && !await savedSnapshot()) { cache=null; dirty=false; render(); }
      if (await reachable() && restricted && !dirty) location.reload();
    } finally { probing=false; }
  }

  async function connectionFailed() {
    if (currentId()&&!restricted&&!await reachable()) await enter();
  }

  function control(label,action) {
    const b=document.createElement('button');
    b.type='button';
    b.textContent=label;
    b.onclick=()=>Promise.resolve().then(action).catch(error=>showToast(error.message,'error'));
    return b;
  }

  function open() {
    if (!restricted&&!currentId()) return;
    if (!dialog) {
      dialog=document.createElement('dialog');
      dialog.className='offline-workspace';
      dialog.setAttribute('aria-label','Офлайн и черновики');
      dialog.innerHTML='<header><div><h2></h2><p data-offline-status></p></div><div class="offline-actions"></div></header>'+
        '<nav aria-label="Данные на устройстве"></nav><main></main>';
      dialog.addEventListener('cancel',event=>{
        if (restricted||dirty) event.preventDefault();
      });
      document.body.append(dialog);
      panel=dialog.querySelector('main');
    }
    selected='drafts';
    form=null;
    dirty=false;
    if (!dialog.open) dialog.showModal();
    render();
    if (!restricted) void offlineDrafts.sync();
  }

  function render() {
    if (!dialog?.open) return;
    dialog.querySelector('h2').textContent=restricted?'РУСИЧЪ офлайн':'Черновики';
    const status=dialog.querySelector('[data-offline-status]');
    status.textContent=restricted
      ? cache?'Данные на '+new Date(cache.when).toLocaleString('ru-RU')+' · '+cache.employee:
        'Войдите с интернетом, чтобы получить свежую копию на этом устройстве.'
      : 'Личные черновики синхронизируются при подключении к серверу.';
    const actions=dialog.querySelector('.offline-actions');
    actions.replaceChildren();
    if (restricted) {
      actions.append(control('Проверить связь',async()=>{
        if (dirty) { showToast('Сохраните открытый черновик перед возвращением.','info'); return; }
        status.textContent='Проверяем связь…';
        await recover();
        if (restricted) render();
      }),control('Выйти',async()=>{
        if (dirty && !confirm('Закрыть несохранённый черновик и выйти?')) return;
        lock();
        await doOfflineLogout();
      }));
    } else {
      actions.append(control('Закрыть',()=>{
        if (!dirty||confirm('Закрыть несохранённый черновик?')) dialog.close();
      }));
    }
    const nav=dialog.querySelector('nav');
    nav.replaceChildren();
    if (owner()) {
      for (const [key,label] of [['drafts','Черновики'],...Object.entries(restricted?cache?.groups||{}:{}).map(([k,g])=>[k,g.title])]) {
        const button=control(label,()=>{
          if (dirty&&!confirm('Закрыть несохранённый черновик?')) return;
          selected=key; form=null; dirty=false; render();
        });
        button.setAttribute('aria-pressed',String(key===selected));
        nav.append(button);
      }
    }
    if (!owner()) { panel.replaceChildren(); return; }
    if (selected==='drafts') { if (!form) void showDrafts(); }
    else showRows(cache.groups[selected]);
  }

  async function doOfflineLogout() {
    // Drop local Auth immediately. A remote logout is unavailable in this mode.
    const key='sb-'+new URL(SUPABASE_URL).hostname.split('.')[0]+'-auth-token';
    localStorage.removeItem(key);
    // A configured gateway changes the SDK storage key.
    const directKey='sb-'+new URL(RUSICH_PROJECT_ORIGIN).hostname.split('.')[0]+'-auth-token';
    localStorage.removeItem(directKey);
    clearAuthSession();
    location.reload();
  }

  function showRows(group) {
    reading++;
    const search=document.createElement('input');
    search.type='search';
    search.placeholder='Найти в сохранённых данных';
    search.setAttribute('aria-label',search.placeholder);
    const rows=document.createElement('ul');
    const counter=document.createElement('p');
    const update=()=>{
      const query=search.value.toLowerCase().trim();
      const items=group.rows.filter(row=>row.join(' ').toLowerCase().includes(query));
      rows.replaceChildren(...items.slice(0,100).map(([title,summary])=>{
        const item=document.createElement('li');
        const strong=document.createElement('strong');
        strong.textContent=title||'Без названия';
        const details=document.createElement('span');
        details.textContent=summary;
        item.append(strong,details);
        return item;
      }));
      counter.textContent=items.length>100?'Первые 100 из '+items.length+'. Уточните поиск.':
        items.length?'':'В сохранённых данных ничего не найдено.';
    };
    search.oninput=update;
    update();
    panel.replaceChildren(search,counter,rows);
  }

  async function showDrafts() {
    const account=owner();
    const ticket=++reading;
    let rows;
    try { rows=Object.values(await offlineDrafts.read(account)); }
    catch {
      if(ticket===reading) panel.textContent='Не удалось открыть хранилище черновиков.';
      return;
    }
    if (ticket!==reading||account!==owner()||selected!=='drafts'||form||!dialog.open) return;
    panel.replaceChildren(control('Новый черновик',()=>editDraft(account)));
    const list=document.createElement('ul');
    for (const row of rows.filter(row=>!row.deleted||row.conflict)) {
      const item=document.createElement('li');
      const state=row.conflict?'Есть другая версия':row.pending.length?'Ожидает синхронизации':'Синхронизирован';
      item.append(control(row.title||'Удаление черновика',()=>editDraft(account,row)));
      const detail=document.createElement('span');
      detail.textContent=offlineDrafts.kinds[row.kind]+' · '+state;
      item.append(detail);
      list.append(item);
    }
    if (list.childElementCount) panel.append(list);
    else {
      const empty=document.createElement('p');
      empty.textContent='Черновиков пока нет.';
      panel.append(empty);
    }
  }

  function editDraft(account,row) {
    if (account!==owner()) return;
    reading++;
    form=document.createElement('form');
    form.innerHTML='<label>Тип<select name="kind"></select></label><label>Название<input name="title" maxlength="160" required></label>'+
      '<label>Текст<textarea name="body" maxlength="12000" rows="8"></textarea></label><div class="offline-actions"></div>';
    const current=form;
    const select=current.elements.kind;
    for(const [key,title] of Object.entries(offlineDrafts.kinds)) select.add(new Option(title,key));
    select.value='note';
    if(row) {
      select.value=row.kind;
      current.elements.title.value=row.title;
      current.elements.body.value=row.body;
    }
    current.oninput=()=>{dirty=true;};
    const back=()=>{
      form=null;dirty=false;
      void showDrafts();
      if (restricted) void recover();
    };
    const actions=current.querySelector('.offline-actions');
    const cancel=control('К списку',()=>{if(!dirty||confirm('Закрыть несохранённый черновик?'))back();});
    if(row?.conflict) {
      for(const field of current.elements) field.disabled=true;
      const remote=row.conflict.current;
      const summary=document.createElement('p');
      summary.textContent=remote&&!remote.deleted?'Версия в облаке: '+remote.title+' · '+remote.body:'В облаке черновик удалён.';
      current.insertBefore(summary,actions);
      actions.append(control('Оставить свою версию',async()=>{if(account!==owner())return;await offlineDrafts.resolve(account,row.id,true);back();}),
        control('Принять версию из облака',async()=>{if(account!==owner())return;await offlineDrafts.resolve(account,row.id,false);back();}),cancel);
    } else {
      const save=document.createElement('button');
      save.textContent='Сохранить черновик';
      save.type='submit';
      actions.append(save,cancel);
      if(row) actions.append(control('Удалить',async()=>{
        if(account!==owner()||!confirm('Удалить черновик?'))return;
        await offlineDrafts.save(account,{...row,deleted:true},row);back();
      }));
      current.onsubmit=async event=>{
        event.preventDefault();
        if (account!==owner()) return;
        save.disabled=true;
        try {
          await offlineDrafts.save(account,{...Object.fromEntries(new FormData(current)),id:row?.id},row);
          back();
        } catch(error) {
          showToast(error.message,'error');
          save.disabled=false;
        }
      };
    }
    panel.replaceChildren(current);
  }

  window.addEventListener('offline',()=>{if(currentId())void enter();});
  window.addEventListener('online',()=>{if(restricted)void recover();else void offlineDrafts.sync();});
  window.addEventListener('storage',event=>{
    if(event.key===marker&&restricted&&cache?.owner!==event.newValue) { cache=null;form=null;dirty=false;render(); }
    if(event.key===null&&restricted) { cache=null;form=null;dirty=false;render(); }
  });
  window.addEventListener('rusich-drafts-updated',()=>{if(dialog?.open&&selected==='drafts'&&!form)void showDrafts();});
  setInterval(()=>{if(restricted)void recover();else if(!document.hidden)void offlineDrafts.sync();},20000);
  return { beforeInit, remember, verifyUser, lock, open, connectionFailed, restricted:()=>restricted };
})();
