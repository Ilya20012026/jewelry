// Shared pins are fetched separately from the offline message history.
const roomPins=(()=>{
  let room='',ids=[],index=0,stamp=0,version=0;
  const pane=document.getElementById('chat_messages');
  const latest=document.getElementById('chat_latest');
  const atBottom=()=>pane.scrollHeight-pane.scrollTop-pane.clientHeight<48;
  function refreshJump(){
    latest.hidden=pane.scrollHeight-pane.scrollTop-pane.clientHeight<100;
  }
  pane.addEventListener('scroll',refreshJump,{passive:true});
  new ResizeObserver(refreshJump).observe(pane);
  latest.onclick=()=>{pane.scrollTop=pane.scrollHeight;refreshJump();};
  let writing=false;
  const preview=()=>document.getElementById('chat_pins');
  function paint(){
    const bar=preview();
    if(!bar || room!==String(_currentChatId))return;
    const pinned=new Set(ids);
    const messages=new Map();
    if(ids.length)for(const m of data.messages||[]){
      if(String(m.chat_id)===room&&pinned.has(String(m.id)))messages.set(String(m.id),m);
    }
    const available=ids.map(id=>messages.get(id)).filter(Boolean);
    const follow=atBottom();
    bar.hidden=!available.length;
    bar.replaceChildren();
    document.querySelectorAll('#chat_messages .pin-toggle').forEach(button=>{
      const active=pinned.has(button.dataset.id);
      button.textContent=active?'Открепить':'Закрепить';
      button.setAttribute('aria-pressed',String(active));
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
    if(follow)pane.scrollTop=pane.scrollHeight;
  }
  async function sync(id,target){
    id=String(id);
    if(id!==String(_currentChatId)||!preview())return;
    if(room!==id){room=id;ids=[];index=stamp=0;writing=false;paint();}
    if(writing||(!target&&Date.now()-stamp<12000))return;
    const remove=target&&ids.includes(target);
    if(remove&&!confirm('Открепить сообщение для всех участников?'))return;
    writing=!!target;
    stamp=Date.now();
    const ticket=++version;
    try{
      const client=await initCloud();
      const {data:result,error}=await client.rpc('rusich_pins',{room_id:id,msg_id:target||null,pin:!remove});
      if(error||!Array.isArray(result))throw Error();
      if(!target&&result.length===ids.length&&result.every((value,i)=>value===ids[i]))return;
      if(ticket!==version||room!==id)return;
      ids=result;
      if(target)index=0;
      paint();
    }catch{
      if(ticket===version && target)showToast('Не удалось изменить закрепление. Проверьте синхронизацию чата.','warn');
    }finally{
      if(ticket===version)writing=false;
    }
  }
  setInterval(()=>{if(!document.hidden&&_currentChatId)void sync(_currentChatId);},15000);
  function jumpTo(id){
    const msg=Array.from(document.querySelectorAll('#chat_messages [data-msg]')).find(el=>el.dataset.msg===id);
    if(!msg)return;
    pane.scrollTop+=msg.getBoundingClientRect().top-pane.getBoundingClientRect().top+(msg.offsetHeight-pane.clientHeight)/2;
    refreshJump();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)msg.animate([{outline:'2px solid #ef9daa'},{outline:'2px solid transparent'}],{duration:1800});
  }
  document.addEventListener('click',e=>{
    if(!e.target.closest('.chat-settings'))document.querySelector('.chat-settings[open]')?.removeAttribute('open');
  });
  return {sync,paint,jumpTo,refreshJump,reset(){room='';version++;}};
})();
