// Edits and deletions are acknowledged by the server before changing local history.
function applyMessageChange(id,row){
  const key=String(id);
  const matches=m=>String(m.id)===key;
  const previous=data.messages?.find(matches);
  if(row){
    if((data.deleted?.messages||[]).includes(key)||!previous || (previous.edit_version||0)>(row.edit_version||0)) return;
    data.messages[data.messages.indexOf(previous)]=row;
  }else{
    markDeleted(data,'messages',id);
  }
  if(data._syncBase?.messages){
    data._syncBase.messages=data._syncBase.messages.filter(m=>!matches(m));
    if(row)data._syncBase.messages.push({...row});
  }
  if(previous){
    if(_chatReplyTo?.id===key){
      if(!row)cancelChatReply();
      else document.getElementById('chat_reply_text').textContent='Ответ для '+(row.sender_name||'сотрудника')+' · '+(row.text||row.file_name||'Вложение').slice(0,100);
    }
    if(String(_currentChatId)===String(previous.chat_id))renderChatMessages(_currentChatId);
    renderChats();
    renderNotifications();
  }
}

function openMessageEditor(id){
  const actor=getCurrentUser(), room=String(_currentChatId);
  const message=data.messages.find(m=>String(m.id)===id&&String(m.chat_id)===room);
  if(!actor||!tabAllowed('chat')||!message||(actor.role!=='admin'&&String(message.sender_id)!==String(actor.id)))return;
  const modal=document.createElement('dialog');
  modal.className='doc-modal message-editor';
  modal.setAttribute('aria-label','Изменить сообщение');
  modal.innerHTML='<form><header><strong>Изменить сообщение</strong><button type="button" aria-label="Закрыть">×</button></header>'+
    '<small></small><textarea rows="5"></textarea><p class="hint" hidden></p><output role="alert"></output>'+
    '<div class="message-buttons"><button type="button" class="erase">Удалить</button><button type="submit" class="action">Сохранить</button></div></form>';
  const form=modal.querySelector('form'),input=form.querySelector('textarea'),info=form.querySelector('p');
  const save=form.querySelector('[type=submit]'),remove=form.querySelector('.erase'),close=form.querySelector('header button');
  const error=form.querySelector('output');
  input.value=message.text||'';
  input.maxLength=Math.max(input.value.length,16000);
  input.placeholder=message.file_url?'Подпись к вложению':'Текст сообщения';
  input.setAttribute('aria-label',input.placeholder);
  form.querySelector('small').textContent=[message.sender_name,message.file_name].filter(Boolean).join(' · ');
  let deleting=false,busy=false,stale=false;
  function state(){
    form.querySelector('strong').textContent=deleting?'Удалить сообщение?':'Изменить сообщение';
    save.textContent=deleting?'Удалить для всех':'Сохранить';
    remove.textContent=deleting?'Отмена':'Удалить';
    input.readOnly=deleting||busy;
    info.hidden=!deleting;
    info.textContent='Сообщение исчезнет из чата у всех участников. Восстановить его нельзя.';
    modal.classList.toggle('deleting',deleting);
    save.disabled=busy||stale||(!deleting&&(input.value.trim()===(message.text||'')||(!message.file_url&&!input.value.trim())));
    remove.disabled=busy||stale;
    close.disabled=busy;
  }
  remove.onclick=()=>{deleting=!deleting;error.textContent='';state();};
  input.oninput=state;
  close.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.onclose=()=>modal.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled||busy)return;
    busy=true;state();error.textContent='Сохранение…';
    try{
      const client=navigator.onLine&&await initCloud();
      if(!client)throw Error('Для изменения сообщения нужен интернет.');
      if(actor.id!==getCurrentUser()?.id||!modal.open)return modal.close();
      const {data:result,error:failure}=await client.rpc('rusich_change_message',{
        p_room:room,p_message:id,p_version:message.edit_version||0,p_action:deleting?'delete':'edit',p_text:deleting?null:input.value.trim()
      });
      if(actor.id!==getCurrentUser()?.id)return modal.close();
      if(failure)throw Error(failure.message?.includes('MESSAGE_DENIED')?'Нет прав на это действие.':'Не удалось сохранить. Обновите чат и повторите попытку.');
      if(result?.error==='conflict'){
        stale=true;
        applyMessageChange(id,result.message);
        throw Error('Сообщение уже изменено. Скопируйте свой текст и откройте актуальную версию.');
      }
      if(result?.error==='missing')throw Error('Сообщение ещё не синхронизировано или уже удалено. Обновите чат.');
      if(!result?.ok||(deleting?result.deleted!==id:result.message?.id!==id))throw Error('Нет подтверждения от сервера.');
      applyMessageChange(id,result.message||null);
      modal.close();
      try{await saveData(data);}catch{showToast('Изменение принято сервером. Обновите страницу для синхронизации.','warn');}
      window.__scheduleAutosync?.();
    }catch(err){error.textContent=err.message;}
    finally{busy=false;state();}
  };
  document.body.append(modal);
  state();modal.showModal();input.focus();input.setSelectionRange(input.value.length,input.value.length);
}
