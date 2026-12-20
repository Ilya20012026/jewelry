// Isolated browser audit. No application sessions or production requests.
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try {
 for(const width of [320,390,768,1280]){
  const context=await browser.newContext({viewport:{width,height:width===320?640:844},isMobile:width<500,hasTouch:width<800,serviceWorkers:'block'});
  const p=await context.newPage(),errors=[];
  p.setDefaultTimeout(3500);
  p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  const html='<meta name="viewport" content="width=device-width, initial-scale=1"><div id="app_main">'+fs.readFileSync('src/views/company.html','utf8')+'</div>';
  await context.route('**/*',r=>r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
  await p.goto('https://rusich.test');
  for(const path of ['src/styles.css','src/workspace.css','src/ai-assistant.css']) await p.addStyleTag({path});
  await p.evaluate(()=>{
    document.body.className='is-admin';
    document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
    document.getElementById('company-boards').classList.add('active');
    window.data={boards:[{id:1,title:'Предложения по улучшению'}],
      columns:Array.from({length:6},(_,i)=>({id:i+1,name:'Этап '+(i+1)+' Производство и ремонт',board_id:1})),
      board_tasks:Array.from({length:14},(_,i)=>({id:i+1,title:'Перенести гальванику в цех — '+ 'Я'.repeat(65),responsible:'Р'.repeat(56),column_id:1})),
      chats:[{id:'general',type:'general',title:'Общий чат'},{id:'a',title:'Вопрос по литью'},{id:'b',title:'Проверка воска'}],
      chat_participants:[],messages:[],employees:[]};
    window.escapeHtml=String;window.localDateKey=()=> '2026-12-19';
    window.getCurrentUser=()=>({id:1,role:'admin'});window.save=window.showToast=()=>{};
    window.initCloud=async()=>({rpc:async(method,args)=>{
      if(args) window.saved=structuredClone(args.p_preferences);
      return {data:{ok:true,preferences:window.saved||{pins:[],folders:[]}}};
    }});
  });
  for(const name of ['workspace-sections','boards','chat-workspace','chats','voice-messages']) await p.addScriptTag({path:'src/features/'+name+'.js'});
  await p.evaluate(()=>renderBoards());
  const layout=await p.evaluate(()=>{
    const card=document.querySelector('.kanban-task');
    const box=sel=>card.querySelector(sel).getBoundingClientRect();
    const col=card.closest('.kanban-column');
    return [box('.kanban-task-title').bottom<=box('select').top,box('.kanban-task-owner').bottom<=box('select').top,
      card.scrollWidth<=card.clientWidth+1,col.scrollWidth<=col.clientWidth+1,document.documentElement.scrollWidth<=innerWidth+1];
  });
  assert.ok(layout.every(Boolean),width+' layout '+layout);
  if(process.env.WORKSPACE_PREVIEW && width===390) await p.screenshot({path:process.env.WORKSPACE_PREVIEW+'-board.png'});
  await p.locator('.kanban-task select').first().selectOption('6');
  assert.equal(await p.locator('[data-column-id="6"] .kanban-task').count(),1);
  await p.evaluate(()=>{
    document.getElementById('company-boards').classList.remove('active');
    document.getElementById('company-chat').classList.add('active');
    window.markChatRead=()=>{};
    renderChats();
  });
  await p.click('.chat-folder-manage');
  await p.fill('#chat_folder_name','Цех');
  if(process.env.WORKSPACE_PREVIEW && width===390) await p.screenshot({path:process.env.WORKSPACE_PREVIEW+'-create.png'});
  assert.ok(await p.locator('#chat_folders_dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await p.locator('#folder_editor select').count(),0);
  await p.fill('#chat_folder_search','литью');
  assert.equal(await p.locator('#chat_folder_members label:visible').count(),1);
  await p.check('#chat_folder_members label:visible input');
  await p.click('#folder_submit');
  await p.click('.chat-folder-manage');
  await p.click('#folder_create');
  await p.fill('#chat_folder_name','Офис');
  await p.click('#folder_submit');
  const folder=name=>p.locator('#chat_folder_tabs button').filter({hasText:name}).click();
  await folder('Цех');
  assert.equal(await p.locator('#chats_list .chat-item').count(),1);
  await p.click('.chat-more');
  await p.getByRole('button',{name:'Перенести',exact:true}).click();
  assert.equal(await p.locator('#chats_list .chat-item').count(),0);
  await folder('Офис');
  if(process.env.WORKSPACE_PREVIEW && width===390) await p.screenshot({path:process.env.WORKSPACE_PREVIEW+'-chat.png'});
  // Another device adds a folder before this one saves its next change.
  await p.evaluate(async()=>{await chatWorkspaceSaveChain;window.saved.folders.push({id:'remote',name:'Телефон',chatIds:['b']})});
  await p.click('.chat-more');
  assert.equal(await p.locator('.chat-move-dialog select option:checked').innerText(),'Цех');
  await p.click('.chat-folder-add');
  await p.click('#chat_folder_tools button:last-child');
  await p.fill('#chat_new_title','Новый вопрос');
  await p.click('#chat_new_form button');
  await p.evaluate(()=>{closeChatWindow();return chatWorkspaceSaveChain});
  assert.equal(await p.locator('#chats_list .chat-item').count(),2);
  assert.deepEqual(await p.evaluate(()=>saved.folders.map(f=>f.chatIds.length)),[1,2,1]);
  await folder('Телефон');
  assert.match(await p.locator('#chats_list').innerText(),/Проверка воска/);
  await p.click('.chat-more');
  await p.click('.chat-folder-others');
  await p.locator('#chat_folder_members label').filter({hasText:'Вопрос по литью'}).locator('input').check();
  await p.click('#folder_submit');
  assert.equal(await p.locator('#chats_list .chat-item').count(),2);
  await p.locator('[data-chat-id="a"] .chat-more').click();
  await p.getByText('Чат уже во всех ваших папках.').waitFor();
  await p.getByRole('button',{name:'Закрыть',exact:true}).click();
  await p.click('.chat-folder-manage');
  await p.locator('#folder_choices button').filter({hasText:'Телефон'}).click();
  if(process.env.WORKSPACE_PREVIEW && width===320) await p.screenshot({path:process.env.WORKSPACE_PREVIEW+'-edit.png'});
  await p.locator('#chat_folder_members label').first().locator('input').uncheck();
  await p.getByRole('button',{name:'Отмена',exact:true}).click();
  assert.equal(await p.locator('#chats_list .chat-item').count(),2);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await p.evaluate(()=>{
    window.getAvatarHtml=()=>'';
    window.saveData=async()=>{};
    const cloud=window.initCloud;
    window.initCloud=async()=>({...await cloud(),from:()=>({upsert:async()=>({})})});
    window.rusichTeamName=async()=>'Мастер Плюс';
    window.askRusichChat=id=>new Promise(resolve=>{window.finishQuestion=()=>resolve({message:{
      id:'ai_'+id,chat_id:'a',sender_id:'rusich_ai',sender_name:'Мастер Плюс',text:'Ответ получен',reply_to:id,created_at:new Date().toISOString()
    }})});
    openChat('a');
  });
  await p.fill('#chat_input','@Ма');
  await p.click('#chat_assistant_hint');
  assert.equal(await p.inputValue('#chat_input'),'@Мастер Плюс ');
  await p.fill('#chat_input','@Мастер Плюс как перенести чат?');
  await p.click('#chat_send_btn');
  await p.waitForFunction(()=>!!window.finishQuestion);
  await p.evaluate(()=>{openChat('b');window.finishQuestion()});
  await p.waitForFunction(()=>data.messages.some(m=>m.sender_id==='rusich_ai'));
  assert.doesNotMatch(await p.locator('#chat_messages').innerText(),/Ответ получен/);
  await p.evaluate(()=>openChat('a'));
  await p.locator('.chat-ai-answer').waitFor();
  assert.match(await p.locator('.chat-ai-answer .chat-message-quote').innerText(),/как перенести чат/);
  await p.evaluate(()=>{window.rusichTeamName=async()=>'Помощник';return loadChatAssistantName()});
  await p.click('.chat-ai-insert');
  assert.equal(await p.inputValue('#chat_input'),'@Помощник ');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await p.evaluate(()=>{
    data.chats.find(c=>c.id==='a').type='custom';
    data.chats.find(c=>c.id==='b').type='task';
    data.employees=[{id:2,name:'Иван Петров'}];
    window.chatParticipantKey=(a,b)=>JSON.stringify([String(a),String(b)]);
    window.clearDeleted=window.addNotification=()=>{};
    window.markDeleted=(d,t,k)=>{d[t]=d[t].filter(r=>chatParticipantKey(r.chat_id,r.employee_id)!==k)};
    window.confirm=()=>true;
    window.SUPABASE_URL=location.origin;
    window.initCloud=async()=>({
      rpc:async method=>({data:method==='rusich_restore_chat_member'?true:{ok:true}}),
      from:()=>({upsert:async()=>({}),delete:()=>({eq:()=>({eq:(_,key)=>{window.cleared=key;return {}}})})}),
      storage:{from:()=>({upload:async(path,bytes)=>{window.cipher=bytes;return {}},
        getPublicUrl:path=>({data:{publicUrl:location.origin+'/storage/v1/object/public/chat-files/'+path}})})}
    });
    window.fetch=async url=>new Response(String(url).includes('#')?null:window.cipher);
  });
  for(const chat of ['b','a']){
    await p.evaluate(chat=>openChat(chat),chat);
    await p.click('#chat_people_open');
    await p.fill('#chat_people_search','петр');
    const control=p.locator('#chat_participants_list button');
    await control.click();
    assert.equal(await control.innerText(),'Убрать');
    await control.click();
    assert.equal(await control.innerText(),'Добавить');
    await control.click();
    await p.click('#chat_people_dialog button:has-text("Готово")');
    assert.equal(await p.evaluate(chat=>data.chat_participants.filter(r=>r.chat_id===chat&&r.employee_id==='2').length,chat),1);
  }
  assert.equal(await p.evaluate(()=>window.cleared),'["b","2"]');
  for(const action of ['cancel','send']){
    await p.click('#chat_voice_start');
    await p.waitForSelector('#voice_stop');
    await p.waitForTimeout(500);
    await p.click('#voice_stop');
    await p.waitForSelector('#voice_send');
    assert.equal(await p.evaluate(()=>voiceDraft.stream.getTracks()[0].readyState),'ended');
    await p.click('#voice_'+action);
    await p.waitForSelector('#voice_dialog',{state:'hidden'});
    if(action==='cancel') assert.equal(await p.locator('.voice-play').count(),0);
  }
  await p.click('.voice-play');
  await p.waitForFunction(()=>document.querySelector('#chat_messages audio')?.readyState>=2);
  await p.addScriptTag({path:'src/features/notifications.js'});
  await p.evaluate(()=>{
    window.uid=()=>crypto.randomUUID();
    data.employees.push({id:3,name:'Иван Петрович'});
    data.notifications=[];
    document.querySelector('#chat_input').value='';
  });
  await p.click('.chat-ai-insert');
  assert.equal(await p.locator('#chat_person_hints button').count(),1);
  await p.click('#chat_person_hints button');
  assert.equal(await p.inputValue('#chat_input'),'@Иван Петров ');
  await p.fill('#chat_input','@Иван Петров, проверьте @Иван Петров!');
  await p.click('#chat_send_btn');
  await p.waitForFunction(()=>data.notifications.length===1);
  await p.evaluate(()=>{
    for(let i=0;i<40;i++)data.messages.push({id:'next'+i,chat_id:'a',sender_id:1,text:'Далее '+i,created_at:new Date(Date.now()+1000+i).toISOString()});
    window.getCurrentUser=()=>({id:2,role:'master'});
    openChat('a');
  });
  assert.equal(await p.locator('.mention-badge').count(),1);
  await p.click('#chat_mention_jump');
  assert.match(await p.locator('article.mention-focus').innerText(),/проверьте/);
  assert.equal(await p.locator('.mention-badge').count(),0);
  assert.ok(await p.evaluate(()=>{
    const rect=document.querySelector('article.mention-focus').getBoundingClientRect();
    const pane=document.querySelector('#chat_messages').getBoundingClientRect();
    return data.notifications[0].is_read && rect.top<pane.bottom && rect.bottom>pane.top;
  }));
  await p.evaluate(()=>{
    for(const i of [5,31]) data.notifications.push({...data.notifications[0],id:'note'+i,is_read:false,
      created_at:new Date(Date.now()+i).toISOString(),link:'chat:a:next'+i});
    renderChats();
  });
  assert.match(await p.locator('#chat_mention_jump').innerText(),/2$/);
  await p.click('#chat_mention_jump');
  assert.equal(await p.locator('article.mention-focus').getAttribute('data-msg'),'next5');
  assert.equal(await p.locator('.mention-badge').count(),1);
  await p.evaluate(()=>handleNotificationClick('note31'));
  assert.equal(await p.locator('article.mention-focus').getAttribute('data-msg'),'next31');
  assert.equal(await p.locator('.mention-badge').count(),0);
  assert.ok(await p.locator('#chat_mention_jump').isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS '+width+'px');
  await context.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
