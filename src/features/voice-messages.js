// The existing attachment bucket is public. Only ciphertext goes into storage.
let voiceDraft=null;
const voiceEl=id=>document.getElementById('voice_'+id);
const voiceTime=seconds=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
const voiceBytes=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const voiceDecode=text=>Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
function voiceAllowed(d) {
  const user=getCurrentUser();
  return d===voiceDraft && d.chat===_currentChatId && user?.id===d.owner &&
    canOpenWorkspaceChat(data.chats.find(c=>String(c.id)===d.chat),user);
}
function releaseVoice(d) {
  clearInterval(d.timer);
  d.stream?.getTracks().forEach(t=>t.stop());
}
function cancelVoice(force=false) {
  const d=voiceDraft;
  if(!d || (d.sending && !force)) return;
  voiceDraft=null;
  releaseVoice(d);
  const audio=voiceEl('preview');
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if(d.url) URL.revokeObjectURL(d.url);
  voiceEl('dialog').close();
}
function stopVoice() {
  const d=voiceDraft;
  if(d?.recorder?.state==='recording') {
    d.recorder.stop();
    releaseVoice(d);
    voiceEl('stop').hidden=true;
  }
}
async function startVoice() {
  const user=getCurrentUser();
  if(voiceDraft || !user || !_currentChatId) return;
  const d={owner:user.id,chat:_currentChatId};
  voiceDraft=d;
  if(!voiceAllowed(d)) {voiceDraft=null;return}
  const status=voiceEl('status');
  voiceEl('title').textContent='Голосовое · '+document.getElementById('chat_title').textContent;
  voiceEl('send').hidden=voiceEl('preview').hidden=voiceEl('stop').hidden=true;
  voiceEl('cancel').disabled=voiceEl('send').disabled=false;
  voiceEl('dialog').showModal();
  status.textContent='Разрешите доступ к микрофону';
  if(!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.crypto?.subtle) {
    status.textContent='Запись недоступна. Откройте сайт по HTTPS в современном браузере.';
    return;
  }
  try {
    d.stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(!voiceAllowed(d)) return releaseVoice(d);
    const mimeType=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
    const recorder=d.recorder=new MediaRecorder(d.stream,mimeType?{mimeType}:{});
    const chunks=[];
    recorder.ondataavailable=e=>{if(e.data.size) chunks.push(e.data)};
    recorder.onerror=()=>{d.failed=true;releaseVoice(d)};
    recorder.onstop=()=>{
      releaseVoice(d);
      if(!voiceAllowed(d)) return;
      voiceEl('stop').hidden=true;
      const type=(chunks[0]?.type||recorder.mimeType).split(';')[0];
      d.blob=new Blob(chunks,{type});
      if(d.failed || !d.blob.size || d.blob.size>20*1024*1024 || !type.startsWith('audio/')) {
        status.textContent='Не удалось записать звук. Повторите запись.';
        return;
      }
      d.duration=voiceTime(Math.ceil((performance.now()-d.start)/1000));
      d.url=URL.createObjectURL(d.blob);
      voiceEl('preview').src=d.url;
      voiceEl('preview').hidden=voiceEl('send').hidden=false;
      status.textContent='Записано '+d.duration+' · Можно прослушать перед отправкой';
    };
    recorder.start();
    d.start=performance.now();
    voiceEl('stop').hidden=false;
    const tick=()=>{
      const seconds=Math.floor((performance.now()-d.start)/1000);
      status.textContent='Идёт запись · '+voiceTime(seconds)+' из 3:00';
      if(seconds>=180) stopVoice();
    };
    d.timer=setInterval(tick,250);
    tick();
  } catch {
    releaseVoice(d);
    if(d===voiceDraft) status.textContent='Проверьте микрофон и разрешение на запись для этого сайта.';
  }
}
window.addEventListener('pagehide',()=>cancelVoice(true));
document.addEventListener('visibilitychange',()=>{if(document.hidden) stopVoice()});

async function sendVoice() {
  const d=voiceDraft;
  if(!d?.blob || !voiceAllowed(d) || d.sending) return;
  d.sending=true;
  voiceEl('preview').pause();
  voiceEl('cancel').disabled=voiceEl('send').disabled=true;
  voiceEl('status').textContent='Отправляем…';
  try {
    if(!d.msg) {
      const raw=crypto.getRandomValues(new Uint8Array(32)), iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,await d.blob.arrayBuffer());
      const bucket=(await initCloud()).storage.from('chat-files');
      if(!voiceAllowed(d)) return cancelVoice(true);
      const path='voice_'+crypto.randomUUID()+'.bin';
      const {error}=await bucket.upload(path,encrypted,{contentType:'application/octet-stream',upsert:false});
      if(error) throw error;
      if(!voiceAllowed(d)) return cancelVoice(true);
      const user=getCurrentUser(), now=new Date().toISOString();
      d.msg={id:'m_'+crypto.randomUUID(),chat_id:d.chat,sender_id:String(user.id),
        sender_name:user.name+(user.role==='admin'?' (админ)':''),text:null,
        file_name:'Голосовое · '+d.duration,file_type:d.blob.type,
        file_url:bucket.getPublicUrl(path).data.publicUrl+'#voice-v1.'+voiceBytes(raw)+'.'+voiceBytes(iv),
        created_at:now,updatedAt:now,reply_to:_chatReplyTo?.chatId===d.chat?_chatReplyTo.id:null};
    }
    const sent=await persistChatMessage(d.msg);
    if(!voiceAllowed(d)) return;
    if(d.msg.reply_to===_chatReplyTo?.id) cancelChatReply();
    cancelVoice(true);
    if(!sent) showToast('Запись сохранена на устройстве. Отправим при синхронизации.','info');
  } catch {
    if(d!==voiceDraft) return;
    if(d.msg && data.messages.includes(d.msg)) {
      cancelVoice(true);
      showToast('Не удалось подтвердить сохранение. Проверьте синхронизацию чата.','error');
      return;
    }
    d.sending=false;
    voiceEl('cancel').disabled=voiceEl('send').disabled=false;
    voiceEl('status').textContent='Не удалось отправить. Проверьте соединение и повторите.';
  }
}

async function playVoice(button) {
  const m=data.messages.find(m=>String(m.id)===button.dataset.id && String(m.chat_id)===_currentChatId);
  if(!m || button.disabled) return;
  button.disabled=true;
  button.textContent='Загрузка…';
  try {
    const url=rusichStorageUrl(m.file_url);
    if(url.origin!==new URL(SUPABASE_URL).origin || !url.pathname.startsWith('/storage/v1/object/public/chat-files/voice_')) throw Error();
    const [,secret,nonce]=url.hash.split('.');
    url.hash='';
    const response=await fetch(url,{redirect:'error'});
    if(!response.ok) throw Error();
    const key=await crypto.subtle.importKey('raw',voiceDecode(secret),'AES-GCM',false,['decrypt']);
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:voiceDecode(nonce)},key,await response.arrayBuffer());
    if(!button.isConnected || String(m.chat_id)!==_currentChatId) return;
    const audio=document.createElement('audio');
    audio.dataset.voice=String(m.id);
    audio.controls=true;
    audio.src=URL.createObjectURL(new Blob([bytes],{type:m.file_type}));
    button.replaceWith(audio);
    const observer=new MutationObserver(()=>{
      if(audio.isConnected) return;
      audio.pause();
      URL.revokeObjectURL(audio.src);
      observer.disconnect();
    });
    observer.observe(document.body,{childList:true,subtree:true});
    audio.play().catch(()=>{});
  } catch {
    button.disabled=false;
    button.textContent='Не удалось открыть · Повторить';
  }
}
