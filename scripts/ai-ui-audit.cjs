const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route('**/*',r=>r.fulfill({contentType:'text/css',body:''}));
    await page.setContent('<div id="app_main"><nav id="workspace_routes"><section><h2>Склад и учёт</h2><button class="workspace-route" data-tab="sku" onclick="window.clicked=true">Материалы</button></section></nav></div>');
    for (const path of ['src/styles.css','src/workspace.css','src/ai-assistant.css']) await page.addStyleTag({path});
    await page.evaluate(() => {
      if (!crypto.randomUUID) crypto.randomUUID = () => '123e4567-e89b-12d3-a456-426614174000';
      window.getCurrentUser = () => ({ id: '1', role: 'admin', pin: '1234' });
      window.initCloud = async () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test' } } }) } });
      window.SUPABASE_URL = 'https://example.test'; window.SUPABASE_KEY = 'public';
      window.fetch = async (_, options) => {
        const data = JSON.parse(options.body);
        const result = data.action === 'status' ? { configured: true, name: 'Мастер' }
          : data.action === 'chat' ? { answer: '**Остаток 2**\n|Код|Остаток|\n|---|---|\n|К-002|2|', sources:['Обновлённые данные WB'], proposals: [{ kind: 'reminder', title: 'Проверить', details: 'Материал', due_at: '2030-01-01T10:00:00Z' }] }
          : data.action === 'inbox' ? { preferences: { name: 'Мастер' }, events: [], reminders: [], requests: [] }
          : { ok: true };
        return new Response(JSON.stringify(result));
      };
    });
    await page.evaluate(()=>{window.openLedger=mode=>window.ledgerMode=mode});
    await page.addScriptTag({ path: 'src/features/ai-assistant.js' });
    await page.getByRole('button', { name: 'Открыть ИИ-помощника' }).click();
    await page.getByPlaceholder('Спросите помощника…').fill('Что заканчивается?');
    await page.getByRole('button', { name: 'Отправить' }).click();
    await page.getByText('Остаток 2').waitFor();
    await page.getByText('Обновлённые данные WB').waitFor();
    assert.doesNotMatch(await page.locator('.ai-assistant').textContent(),/[*|]/);
    await page.getByRole('button', { name: 'Подтвердить' }).click();
    await page.getByText('Сохранено.').waitFor();
    await page.getByRole('button', { name: 'Сервисный режим' }).click();
    assert.equal(await page.getByLabel('Имя помощника').inputValue(), 'Мастер');
    await page.getByLabel('Привычки и формат ответов').fill('Всегда указывать период');
    await page.getByRole('button', { name: 'Сохранить настройки' }).click();
    await page.getByText('Настройки сохранены.').waitFor();
    await page.getByRole('button', { name: 'События' }).click();
    await page.getByText('Пока нет событий.').waitFor();
    await page.locator('[data-ai-tab=chat]').click();
    await page.getByPlaceholder('Спросите помощника…').fill('Где журнал движений?');
    await page.getByRole('button',{name:'Отправить'}).click();
    await page.getByRole('button',{name:'Открыть · Журнал движений'}).click();
    assert.equal(await page.evaluate(()=>window.clicked&&window.ledgerMode),'journal');
page.setDefaultTimeout(4500);
    const errors=[];
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
    for(const feature of ['chat-workspace','chats','boards','batches','supplies']) await page.addScriptTag({path:'src/features/'+feature+'.js'});
    await page.evaluate(()=>{
      document.querySelector('#workspace_routes section').insertAdjacentHTML('beforeend','<button class="workspace-route" data-main="contractors" data-tab="">Контрагенты</button>');
      window.data={supplies:[],tasks:[],employees:[],products:[{id:1,name:'Крест',article:'К-002'}],stock:[],
        groups:[],batches:[],chats:[{id:'a',title:'Общий чат',type:'general'},{id:'b',title:'Архив',archived:true}],
        contractors:[{id:4,name:'Склад',phone:'+70000000000'}],boards:[{id:2,title:'Работа'}],columns:[{id:1,name:'Новые',board_id:2}]};
      let seq=0;
      window.uid=()=>++seq;
      window.localDateKey=()=> '2030-01-03';
      window.save=async()=>true;
      window.saveData=async()=>{};
      window.initCloud=async()=>({auth:{getSession:async()=>({data:{session:{access_token:'test'}}})},from:()=>({upsert:async msg=>{window.sent=msg;return {}}})});
      for(const f of ['renderChats','renderSupplies','renderCalendar','renderBatches','renderBoards']) window[f]=()=>{};
      window.getCurrentUser=()=>({id:'1',name:'Тест',role:window.denied?'employee':'admin'});
      const mock=window.fetch;
      window.fetch=async (url,options)=>{
        const body=JSON.parse(options.body);
        if(body.action==='compose') return Response.json({answer:'Добрый день! Проверьте заказ.'});
        if(body.action==='chat') window.lastSent=body;
        return mock(url,options);
      };
    });
    const ask=async text=>{
      await page.getByPlaceholder('Спросите помощника…').fill(text);
      await page.locator('.ai-compose button').click();
    };
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await click('Открыть ИИ-помощника');
    await ask('Добавь поставку');
    await page.getByText(/нет готовых изделий/).waitFor();
    await page.evaluate(()=>data.stock.push({id:9,productId:1,productName:'Крест',batchId:3,remaining:2}));
    await page.setViewportSize({width:320,height:640});
    await ask('Добавь поставку К-002 3 шт для Склад');
    const checkWidth=async()=>assert.equal(await page.locator('.ai-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    await checkWidth();
    await click('Создать поставку');
    await page.getByText('Недостаточно изделий в выбранной партии.').waitFor();
    await click('Отмена');
    assert.equal(await page.evaluate(()=>data.supplies.length),0);
    await ask('Добавь поставку К-002 2 шт для Склад');
    await click('Создать поставку');
    await page.getByText('Поставка создана.').waitFor();
    assert.deepEqual(await page.evaluate(()=>[data.supplies.length,data.supplies[0].items[0].qty,data.tasks[0].supplyId===data.supplies[0].id,data.stock[0].remaining]),[1,2,true,2]);
    await ask('Создай партию K-002 5 шт');
    await click('Создать партию');
    await page.getByText('Производственное задание создано.').waitFor();
    assert.deepEqual(await page.evaluate(()=>[data.batches.length,data.batches[0].qty,data.batches[0].stage,data.groups.length,data.tasks.length]),[1,5,1,1,2]);
    await ask('Добавь задачу на доску Работа в Новые: Позвонить');
    await click('Добавить задачу');
    await page.getByText('Задача добавлена.').waitFor();
    assert.equal(await page.evaluate(()=>data.board_tasks[0].title),'Позвонить');
    await ask('Напиши в общий чат: Проверить заказ');
    await checkWidth();
    assert.equal(await page.locator('.ai-editor select option').count(),2);
    await click('Сформулировать вежливо');
    await page.getByText('Проверьте новый текст и получателя.').waitFor();
    await click('Отправить в чат');
    await page.getByText('Отправлено в чат «Общий чат».').waitFor();
    assert.deepEqual(await page.evaluate(()=>[sent.chat_id,sent.text,data.messages.length]),['a','Добрый день! Проверьте заказ.',1]);
    await ask('Напиши СМС Склад: Проверить цену');
    await checkWidth();
    assert.equal(await page.getByLabel('Номер телефона').inputValue(),'+70000000000');
    await click('Отмена');
    await ask('Телефон контрагента Склад');
    await page.getByText(/Контрагенты · Склад/).waitFor();
    await ask('Посмотри продажи');
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(lastSent)),/70000000000|Проверить цену|Проверить заказ/);
    await page.locator('.ai-proposal button').waitFor();
    await ask('Напиши в общий чат: Не отправлять');
    await page.locator('.ai-editor').waitFor();
    await page.evaluate(()=>window.denied=true);
    await click('Отправить в чат');
    assert.equal(await page.evaluate(()=>data.messages.length),1);
    assert.deepEqual(errors,[]);
    console.log('AI mobile UI: passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
