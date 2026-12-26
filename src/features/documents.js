// Documents stay out of the offline store. Only the server resolves folder grants.
const documentsHub=(()=>{
  let items=[],folder=null,account='',query='',filter='all',timer,revision=0,uploading=false,session=0;
  const host=()=>document.getElementById('company-documents');
  const current=()=>getCurrentUser()?.authUserId||getCurrentUser()?.id;
  const byId=id=>items.find(row=>row.id===id);
  const titleOf=id=>byId(id)?.title||'Документация';
  const manager=()=>getCurrentUser()?.role==='admin';
  const icons={
    folder:'<path d="M2 6a2 2 0 0 1 2-2h6l3 3h7a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" fill="currentColor" stroke="none"/><path d="M3 10h18" stroke="#18181c" opacity=".3"/>',
    lock:'<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
    link:'<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
    file:'<path d="M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6M9 16h6"/>',
    sheet:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M10 9v12"/>'
  };
  const icon=key=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[key]+'</svg>';
  function classify(row){
    if(row.kind==='folder')return [row.locked?'lock':'folder',row.protected?(row.locked?'Под паролем':'Открыта временно'):'Папка'];
    if(row.kind==='file'){
      if(/\.(xlsx?|xlsm|csv|ods)$/i.test(row.title))return ['sheet','Таблица'];
      return ['file',row.title.includes('.')?row.title.split('.').pop().slice(0,8).toUpperCase():'Файл'];
    }
    let url;try{url=new URL(row.url);}catch{return ['link','Некорректная ссылка'];}
    if(url.hostname==='docs.google.com'&&url.pathname.startsWith('/spreadsheets/'))return ['sheet','Google Таблицы'];
    if(url.hostname==='docs.google.com'&&url.pathname.startsWith('/document/'))return ['file','Google Документы'];
    if(/\.(xlsx?|ods|csv)$/i.test(url.pathname)||url.hostname==='excel.cloud.microsoft')return ['sheet','Онлайн-таблица'];
    return ['link',url.hostname];
  }
  function path(id){
    const chain=[];
    for(let item=byId(id);item&&!chain.includes(item);item=byId(item.parent))chain.unshift(item);
    return chain;
  }
  function valid(){
    return !!account && current()===account && tabAllowed('documents');
  }
  function clear(){
    revision++;session++;uploading=false;
    clearTimeout(timer);
    items=[];folder=null;account='';query='';filter='all';
    document.querySelectorAll('dialog.doc-modal').forEach(el=>el.close());
    host()?.replaceChildren();
  }
  async function rpc(op,args={}){
    const id=account,token=session;
    if(!valid())throw Error('Нет доступа к документации');
    const client=await initCloud();
    if(token!==session||!valid())throw Error('Сеанс изменился');
    const {data:result,error}=await client.rpc('rusich_documents',{op,args});
    if(!valid()||id!==account||session!==token)throw Error('Сеанс изменился');
    const code=error?.message||result?.error;
    if(code){
      const messages={ALREADY_UPLOADED:'Файл уже загружен. Обновите список.',password:'Неверный пароль',limit:'Слишком много попыток. Повторите через 5 минут.',NOT_EMPTY:'Сначала перенесите содержимое папки.',DENIED:'Доступ закрыт. Обновите список или откройте папку заново.',INVALID_DESTINATION:'Папку нельзя переместить в себя или внутрь неё.',INVALID_PASSWORD:'Пароль должен содержать минимум 8 символов и не более 72 байт.',INVALID_URL:'Проверьте адрес ссылки.'};
      throw Error(messages[code]||'Не удалось выполнить операцию. Обновите список.');
    }
    return result;
  }
  function run(action){
    Promise.resolve().then(action).catch(e=>showToast(e.message||'Ошибка подключения','error'));
  }
  async function refresh(next=folder){
    const ticket=++revision;
    const rows=await rpc('list');
    if(ticket!==revision)return;
    items=Array.isArray(rows)?rows:[];
    folder=next&&!byId(next)?.locked&&byId(next)?next:null;
    clearTimeout(timer);
    const expiry=Math.min(...items.filter(r=>r.expires).map(r=>Date.parse(r.expires)));
    if(Number.isFinite(expiry))timer=setTimeout(()=>{clear();if(host()?.classList.contains('active'))open();},Math.max(500,expiry-Date.now()+200));
    draw();
  }
  // A failed list request does not mean that the preceding write failed.
  async function afterSave(next=folder){
    const token=session;
    try{await refresh(next);}
    catch{
      if(token!==session)return;
      items=[];
      host().innerHTML='<div class="card">Изменения сохранены. Не удалось обновить список. <button class="action">Повторить обновление</button></div>';
      host().querySelector('button').onclick=open;
    }
  }
  async function open(){
    if(!tabAllowed('documents')||!current())return clear();
    if(account!==current())clear();
    account=current();
    host().textContent='Загружаем документы…';
    try{await refresh();}
    catch(e){
      if(!valid())return;
      host().innerHTML='<div class="card">Документы недоступны. Проверьте подключение. <button class="action">Повторить</button></div>';
      host().querySelector('button').onclick=open;
    }
  }
  function button(text,fn,cls=''){
    const el=document.createElement('button');
    el.type='button';el.textContent=text;el.className=cls;el.onclick=()=>run(fn);return el;
  }
  function dialog(title,content,submit,accept='Сохранить'){
    const modal=document.createElement('dialog');
    modal.className='doc-modal';modal.setAttribute('aria-label',title);
    modal.innerHTML='<form><header><strong>'+escapeHtml(title)+'</strong><button type="button" aria-label="Закрыть">×</button></header>'+content+
      '<output role="alert"></output>'+(submit?'<button class="action" type="submit">'+accept+'</button>':'')+'</form>';
    document.body.append(modal);
    modal.onclose=()=>modal.remove();
    modal.querySelector('header button').onclick=()=>modal.close();
    const form=modal.querySelector('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!submit)return;
      const save=form.querySelector('button[type=submit]');
      save.disabled=true;
      try{await submit(Object.fromEntries(new FormData(form)));modal.close();}
      catch(err){form.querySelector('output').textContent=err.message;save.disabled=false;}
    };
    modal.showModal();
    modal.querySelector('input')?.focus();
    return modal;
  }
  const password='<label>Пароль<input type="password" autocomplete="new-password" name="password" minlength="8" placeholder="Минимум 8 символов"></label>';
  const nameInput=value=>'<label>Название<input name="title" maxlength="180" required value="'+escapeHtml(value)+'"></label>';
  function unlock(item,after){
    dialog(item.title,'<label>Пароль папки<input type="password" name="password" autocomplete="off" required></label><small>Доступ на 15 минут в этом сеансе</small>',async values=>{
      await rpc('unlock',{id:item.id,password:values.password});
      await refresh();
      after();
    },'Открыть');
  }
  function navigate(id){
    const row=byId(id);
    if(row?.locked)return unlock(row,()=>navigate(id));
    folder=id;filter='all';query='';draw();
  }
  const urlField='<label>Адрес<input type="url" required name="url" placeholder="https://docs.google.com/…"></label>';
  function validate(values){
    values.title=values.title.trim();
    if(!values.title)throw Error('Укажите название');
    if(values.url!==undefined){
      let url;
      try{url=new URL(values.url);}catch{throw Error('Проверьте адрес ссылки.');}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Нужна ссылка HTTP или HTTPS без пароля.');
      values.url=url.href;
    }
  }
  function create(kind){
    const parent=folder;
    dialog(kind==='folder'?'Новая папка':'Добавить ссылку',nameInput('')+(kind==='link'?urlField:
      manager()?password+'<small>Оставьте пароль пустым для обычной папки.</small>':''),async values=>{
      validate(values);
      await rpc('create',{kind,parent,...values});
      query='';filter='all';await afterSave(parent);
    },'Добавить');
  }
  function move(item){
    const folders=items.filter(row=>row.kind==='folder'&&!path(row.id).some(f=>f.id===item.id));
    const modal=dialog('Куда переместить?', '<p></p><div class="doc-options"></div>');
    modal.querySelector('p').textContent=item.title;
    const options=modal.querySelector('.doc-options');
    for(const dest of [{id:null,title:'Документация'},...folders]){
      if(dest.id===item.parent)continue;
      options.append(button((dest.locked?'🔒 ':'')+(dest.id?path(dest.id).map(f=>f.title).join(' / '):dest.title),async()=>{
        if(dest.locked){modal.close();return unlock(dest,()=>move(item));}
        const target=path(dest.id);
        if(path(item.parent).some(f=>f.protected&&!target.some(t=>t.id===f.id))&&!confirm('Объект выйдет из защищённой папки. Продолжить?'))return;
        await rpc('move',{id:item.id,parent:dest.id});
        modal.close();await afterSave();showToast('Перенесено в «'+dest.title+'»','success');
      }));
    }
    if(!options.childElementCount)options.textContent='Создайте другую папку для переноса.';
  }
  function actions(item){
    const modal=dialog(item.title,'<div class="doc-options"></div>');
    const add=(name,action)=>modal.querySelector('.doc-options').append(button(name,()=>{modal.close();return action();}));
    const id=item.id;
    if(item.pending){
      add('Проверить загрузку',()=>refresh());
      if((item.mine||manager())&&!uploading)add('Убрать незавершённую загрузку',async()=>{
        if(!confirm('Убрать незавершённую загрузку «'+item.title+'»? Убедитесь, что передача файла не продолжается на другом устройстве.'))return;
        await rpc('discard',{id});await afterSave();
      });
      return;
    }
    if(item.locked){add('Открыть по паролю',()=>navigate(id));return;}
    if(item.kind==='link')add('Копировать ссылку',async()=>{await navigator.clipboard.writeText(item.url);showToast('Ссылка скопирована','success');});
    if(item.kind!=='folder'||manager()||item.mine)add('Переместить',()=>move(item));
    if(item.mine||manager()){
      const label=item.kind==='link'?'Изменить ссылку':'Переименовать';
      add(label,()=>{
        const editor=dialog(label,nameInput(item.title)+(item.kind==='link'?urlField:''),async values=>{
          validate(values);
          await rpc('rename',{id,...values});await afterSave();
        });
        if(item.kind==='link')editor.querySelector('[name=url]').value=item.url;
      });
    }
    if(manager()&&item.kind==='folder')add(item.protected?'Изменить пароль':'Установить пароль',()=>dialog('Защита папки',password+'<small>Пустое поле снимает защиту.</small>',async values=>{
      if(!values.password&&!confirm('Снять защиту с папки?'))return;
      await rpc('password',{id,password:values.password});await afterSave();
    }));
    if(item.mine||manager())add('Убрать из документации',async()=>{
      if(!confirm('Убрать «'+item.title+'» из документации для всех?'))return;
      await rpc('remove',{id});await afterSave();
    });
  }
  function progress(text=''){
    const status=host()?.querySelector('.doc-progress');
    if(status){status.textContent=text;status.hidden=!text;}
    const button=host()?.querySelector('.doc-upload');
    if(button)button.disabled=uploading;
  }
  async function upload(files){
    if(!files.length)return;
    if(uploading)return showToast('Дождитесь окончания загрузки','info');
    const parent=folder,token=session;
    let done=0;
    uploading=true;
    progress('Подготовка файлов…');
    try{
      const client=await initCloud();
      for(const [i,file] of files.entries()){
        if(token!==session||!valid())return;
        progress('Загрузка '+(i+1)+' из '+files.length+' · '+file.name);
        try{
          if(file.size>52428800||!file.size||file.name.length>180)throw Error('Нужен непустой файл до 50 МБ с названием до 180 символов.');
          const row=await rpc('create',{kind:'file',title:file.name,parent});
          const {error}=await client.storage.from('rusich-docs').upload(row.key,file,{cacheControl:'0',upsert:false,contentType:'application/octet-stream'});
          if(error)throw Error('Проверьте загрузку в списке файлов.');
          done++;
        }catch(e){if(token===session)showToast(file.name+' · '+e.message,'error');}
      }
    }finally{
      if(token===session){
        uploading=false;
        progress();
        if(done)showToast('Загружено файлов — '+done,'success');
        if(folder===parent){query='';filter='all';}
        await afterSave();
      }
    }
  }
  async function download(row){
    const token=session;
    const client=await initCloud();
    const {data:blob,error}=await client.storage.from('rusich-docs').download(row.key);
    if(error||!valid()||token!==session)throw Error('Файл недоступен. Проверьте доступ к папке.');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download=row.title;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  function list(){
    const area=host().querySelector('.doc-list');
    area.replaceChildren();
    const selected=items.filter(row=>(query?row.title.toLowerCase().includes(query):row.parent===folder)
      &&(filter==='all'||filter===row.kind||(filter==='sheet'&&classify(row)[0]==='sheet')));
    for(const row of selected){
      const [type,info]=classify(row);
      const line=document.createElement('div');line.className='doc-row';
      const link=row.kind==='link';
      if(row.pending)line.classList.add('doc-pending');
      const main=link?document.createElement('a'):button('',()=>row.pending?actions(row):row.kind==='folder'?navigate(row.id):download(row));
      if(link){
        if(!/^https?:\/\//i.test(row.url))continue;
        main.href=row.url;main.target='_blank';main.rel='noopener noreferrer';
      }
      main.innerHTML='<span class="doc-icon '+type+'">'+icon(type)+(link?'<i>'+icon('link')+'</i>':'')+'</span><span><b></b><small></small></span>';
      main.querySelector('b').textContent=row.title;
      main.querySelector('small').textContent=(row.pending?'Загрузка не завершена':info)+(query?' · '+(path(row.parent).map(f=>f.title).join(' / ')||'Документация'):'');
      const more=button('•••',()=>actions(row),'doc-more');
      more.setAttribute('aria-label','Действия — '+row.title);
      line.append(main,more);area.append(line);
    }
    if(!selected.length)area.innerHTML='<p class="hint">'+(filter!=='all'||query?'Ничего не найдено':'Здесь пока пусто. Создайте папку, добавьте ссылку или перетащите файлы сюда.')+'</p>';
  }
  function draw(){
    const panel=host();
    panel.innerHTML='<section class="docs-panel"><nav aria-label="Путь к папке"></nav><div class="doc-tools"><input type="search" placeholder="Поиск по доступным папкам" aria-label="Поиск в документации"><input type="file" multiple hidden></div><div class="doc-filters"></div><div class="doc-progress" role="status" hidden></div><div class="doc-list"></div></section>';
    const nav=panel.querySelector('nav'),tools=panel.querySelector('.doc-tools'),filters=panel.querySelector('.doc-filters');
    nav.append(button('Документация',()=>navigate(null)));
    for(const item of path(folder))nav.append(document.createTextNode(' / '),button(item.title,()=>navigate(item.id)));
    const search=tools.querySelector('[type=search]'),file=tools.querySelector('[type=file]');
    search.value=query;
    search.oninput=()=>{query=search.value.trim().toLowerCase();list();};
    file.onchange=()=>run(()=>upload(Array.from(file.files)));
    tools.append(button('Совместные таблицы',()=>officeSheets.open()),button('+ Папка',()=>create('folder')),button('+ Ссылка',()=>create('link')),button('↑ Загрузить',()=>file.click(),'doc-upload'));
    for(const [key,name] of Object.entries({all:'Все',folder:'Папки',sheet:'Таблицы',file:'Файлы',link:'Ссылки'})){
      const opt=button(name,()=>{filter=key;draw();});
      opt.setAttribute('aria-pressed',String(filter===key));filters.append(opt);
    }
    filters.append(button('Обновить',()=>refresh(),'doc-refresh'));
    if(items.some(row=>row.protected&&!row.locked))filters.append(button('Закрыть доступ',async()=>{await rpc('lock');clear();await open();}));
    if(uploading)progress('Загрузка файлов…');
    panel.ondragover=e=>{e.preventDefault();};
    panel.ondrop=e=>{e.preventDefault();const files=Array.from(e.dataTransfer.files);run(()=>upload(files));};
    list();
  }
  function restoreFolder(id){
    if(!valid())return;
    const row=byId(id);
    navigate(row?.kind==='folder'&&!row.locked?id:null);
  }
  return {open,clear,classify,currentFolder:()=>folder,restoreFolder};
})();
