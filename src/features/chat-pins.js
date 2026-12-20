// Shared pins are fetched separately from the offline message history.
const roomPins=(()=>{
  let room='',ids=[],index=0,stamp=0,version=0;
  const preview=()=>document.getElementById('chat_pins');
  function paint(){
    const bar=preview();
    if(!bar || room!==String(_currentChatId))return;
    const available=ids.map(id=>data.messages.find(m=>String(m.id)===id&&String(m.chat_id)===room)).filter(Boolean);
    bar.hidden=!available.length;
    bar.replaceChildren();
    document.querySelectorAll('#chat_messages .pin-toggle').forEach(button=>{
      const pinned=ids.includes(button.dataset.id);
      button.textContent=pinned?'Открепить':'Закрепить';
      button.setAttribute('aria-pressed',String(pinned));
    });
    if(!available.length)return;
    index%=available.length;
    const item=available[index];
    const jump=document.createElement('button');
    const label=document.createElement('strong');
    label.textContent='Закреплено'+(available.length>1?' · '+(index+1)+' из '+available.length:'');
    const text=document.createElement('span');
    text.textContent=item.text||item.file_name||'Вложение';
    jump.append(label,text);
    jump.onclick=()=>jumpTo(String(item.id));
    bar.append(jump);
    if(available.length>1){
      const next=document.createElement('button');
      next.textContent='↓';next.setAttribute('aria-label','Следующее закрепление');
      next.onclick=()=>{index++;paint();};
      bar.append(next);
    }
    const remove=document.createElement('button');
    remove.textContent='×';remove.setAttribute('aria-label','Открепить сообщение для всех');
    remove.onclick=()=>sync(room,String(item.id));
    bar.append(remove);
  }
  async function sync(id,target){
    id=String(id);
    if(id!==String(_currentChatId)||!preview())return;
    if(room!==id){room=id;ids=[];index=stamp=0;paint();}
    if(!target&&Date.now()-stamp<12000)return;
    const remove=target&&ids.includes(target);
    if(remove&&!confirm('Открепить сообщение для всех участников?'))return;
    stamp=Date.now();
    const ticket=++version;
    try{
      const client=await initCloud();
      const {data:result,error}=await client.rpc('rusich_pins',{room_id:id,msg_id:target||null,pin:!remove});
      if(error||!Array.isArray(result))throw Error();
      if(!target && result.join()===ids.join())return;
      if(ticket!==version||room!==id)return;
      ids=result;
      if(target)index=0;
      paint();
    }catch{
      if(target)showToast('Не удалось изменить закрепление. Проверьте синхронизацию чата.','warn');
    }
  }
  setInterval(()=>{if(!document.hidden&&_currentChatId)void sync(_currentChatId);},15000);
  function jumpTo(id){
    const msg=Array.from(document.querySelectorAll('#chat_messages [data-msg]')).find(el=>el.dataset.msg===id);
    if(!msg)return;
    const pane=document.getElementById('chat_messages');
    pane.scrollTop+=msg.getBoundingClientRect().top-pane.getBoundingClientRect().top+(msg.offsetHeight-pane.clientHeight)/2;
    msg.animate([{outline:'2px solid #ef9daa'},{outline:'2px solid transparent'}],{duration:1800});
  }
  document.addEventListener('click',e=>{
    if(!e.target.closest('.chat-settings'))document.querySelector('.chat-settings[open]')?.removeAttribute('open');
  });
  return {sync,paint,jumpTo,reset(){room='';version++;}};
})();
