// Isolated browser smoke audit. Install playwright-core and set PLAYWRIGHT_CORE_PATH if needed.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
  });
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH, headless: true });
  let failures = 0;
  const invoked = new Set();
  function fail() { failures++; console.error('FAIL', new Error().stack.split('\n')[2]); }
  const sources = ['index.html', ...fs.readdirSync(path.join(root,'src'), {recursive:true})
    .filter(name => /\.(html|js)$/.test(name)).map(name => 'src/'+name.replaceAll('\\','/'))].sort();
  const handlers = {};
  for (const file of sources) {
    const source = fs.readFileSync(path.join(root,file),'utf8');
    // Include secondary calls inside compound event handlers, ignoring template expressions.
    const calls = [...source.matchAll(/\bon\w+=(["'])(.*?)\1/g)].flatMap(m =>
      [...m[2].replace(/\x24\{[^}]*\}/g,'').matchAll(/(?<![.\w])(\w+)\s*\(/g)]
        .map(call => call[1]).filter(name => !['if','String'].includes(name)));
    const names = [...new Set(calls)].sort();
    if (names.length) handlers[file] = names;
  }
  const names = [...new Set(Object.values(handlers).flat())];
  if (process.env.QA_MAP) fs.writeFileSync(process.env.QA_MAP, Object.entries(handlers).map(([file,list]) =>
    '### '+file+' ('+list.length+')\n\n'+list.map(n=>'«'+n+'»').join(', ')).join('\n\n')+'\n');
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 768, height: 1024 }, { width: 320, height: 640 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(4500);
      const errors = [];
      page.on('pageerror', e => {errors.push(e.message);console.error(e.message)});
      page.on('dialog', d => d.accept());
      if (process.env.QA_MAP) await page.coverage.startJSCoverage({resetOnNavigation:false});
      await page.goto(url);
      await page.waitForFunction(() => typeof initApp === 'function' && !document.getElementById('splash_screen'));
      assert.equal(await page.locator('#contractor_modal #edit_contractor_category').count(), 1);
      assert.equal(await page.locator('#edit_contractor_category').isVisible(), false);
      await page.evaluate(async () => {
        const fixture = structuredClone(EMPTY_DATA);
        fixture.employees = [{ id: 'audit-user', name: 'Тестовый руководитель', role: 'admin', shift_settings: { enabled: false } }];
        fixture.chats = Array.from({ length: 35 }, (_, i) => ({ id: `audit-chat-${i}`, title: `Тестовый чат ${i}`, type: 'custom' }));
        fixture.messages = [{ id: 'audit-msg', chat_id: 'audit-chat-20', sender_id: 'audit-user', sender_name: 'Тест', text: 'Проверка', created_at: new Date().toISOString() }];
        fixture.stock = [{ id: 'audit-stock', productId: 'p1', productName: 'Кольцо', batchId: 'b1', remaining: 5, remainingValue: 500, costPerUnit: 100 }];
        fixture.contractor_categories = [{id:'cat-1',name:"О'Брайен & Ко"},{id:'cat-2',name:'Другая категория'}];
        fixture.contractors = [{ id: 'audit-contractor', category_id:'cat-1',name: 'Тестовый контрагент' },
          {id:'other',category_id:'cat-2',name:'Другой'},{id:'lost',category_id:null,name:'Без группы'}];
        fixture.supplies = [{ id: 'audit-supply', title: 'Тестовая поставка', status: 'new', items: [{ stockId: 'audit-stock', qty: 2, productName: 'Кольцо' }] }];
        await saveData(fixture);
        // Exercise the current session restore with an isolated Supabase adapter.
        const fakeAccess={active:true,employee_id:'audit-user',access_role:'owner',username:'audit'};
        window.initCloud=async()=>({
          auth:{signOut:async opts=>{window.logoutScope=opts.scope;return {};},getSession:async()=>({data:{session:{user:{id:'qa'}}}})},
          from(table){
            const rows=table==='employees_app'?fixture.employees.map(employee=>({employee})):structuredClone(fixture[table]||[]);
            const result={data:rows,error:null};
            result.eq = (key,id) => {
              if (table==='contractors') result.data = rows.filter(row=>String(row[key])===String(id));
              return query;
            };
            const query=new Proxy(result,{get:(target,k)=>k==='then'?undefined:k==='maybeSingle'?()=>({data:table==='rusich_app_access'?fakeAccess:result.data[0]||null}):k==='single'?()=>({data:result.data[0],error:null}):k in target?target[k]:()=>query});
            return query;
          },
          rpc:async(name,args)=>{
            if(name==='rusich_chat_preferences_save')window.prefs=args.p_preferences;
            return {data:{ok:true,preferences:window.prefs||{folders:[],pins:[]}}};
          }
        });
        window.fixtureCloud=window.initCloud;
        window.initRealtime=window.runAutosync=window.scheduleAutosync=()=>{};
        window.pushAll=async()=>({ok:true});
        await initApp();
      });
      await page.waitForFunction(() => document.getElementById('app_main').style.display !== 'none');
      if(viewport.width<=390){
        const back=async predicate=>{
          await page.goBack();
          await page.waitForFunction(predicate);
          assert.equal(await page.evaluate(()=>getCurrentUser()?.id),'audit-user');
        };
        const initial=await page.evaluate(()=>history.state.rusichBack.index);
        await page.locator('#navigation_toggle').click();
        await back(()=>!document.body.classList.contains('navigation-open'));
        await page.locator('#navigation_toggle').click();
        await page.locator('.workspace-route[data-tab="supplies"]').click();
        await page.locator('#supplies_active_list .delivery-edit').first().click();
        await back(()=>!document.querySelector('.delivery-dialog[open]')&&document.querySelector('#supplies.active'));
        await page.locator('#navigation_toggle').click();
        await page.locator('.workspace-route[data-tab="chat"]').click();
        await page.evaluate(()=>openChat('audit-chat-20'));
        await page.locator('#chat_input').fill('Несохранённый черновик');
        await back(()=>!_currentChatId&&document.querySelector('#company-chat.active'));
        await back(()=>document.querySelector('#supplies.active'));
        await page.goForward();
        await page.waitForFunction(()=>document.querySelector('#company-chat.active'));
        await page.evaluate(()=>openChat('audit-chat-20'));
        assert.equal(await page.locator('#chat_input').inputValue(),'Несохранённый черновик');
        await page.locator('#chat_input').fill('');
        await page.evaluate(()=>closeChatWindow());
        await page.waitForFunction(i=>history.state?.rusichBack?.index===i+2,initial);
        await back(()=>document.querySelector('#supplies.active'));
        await back(()=>history.state.rusichBack.index===1);
        await back(()=>history.state.rusichBack.index===0);
        assert.equal(await page.locator('#app_main').isVisible(),true);
        console.log('Mobile back passed',viewport.width);
      }
      const missing = await page.evaluate(names => names.filter(n => typeof window[n] !== 'function'), names);
      console.log('Handlers', names.length, 'missing', missing);
      if (missing.length) fail();
      const personalSettings = page.getByRole('dialog', { name: 'Настройки', exact: true });
      await page.getByRole('button', { name: 'Настройки', exact: true }).click();
      assert.equal(await personalSettings.isVisible(), true);
      assert.ok(await personalSettings.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1));
      await personalSettings.getByLabel('Тема').selectOption('light');
      assert.equal(await page.locator('html').getAttribute('data-rusich-theme'), 'light');
      await personalSettings.getByRole('button', { name: 'Настроить уведомления' }).click();
      const notifications = page.getByRole('dialog', { name: 'Настройка push-уведомлений' });
      assert.equal(await notifications.isVisible(), true);
      await notifications.getByRole('button', { name: 'Закрыть', exact: true }).click();
      await personalSettings.getByRole('button', { name: 'Закрыть настройки' }).click();
      await page.getByRole('button', { name: 'Настройки', exact: true }).click();
      assert.equal(await personalSettings.getByLabel('Тема').inputValue(), 'light');
      await personalSettings.getByLabel('Тема').selectOption('dark');
      await personalSettings.getByRole('button', { name: 'Закрыть настройки' }).click();
      console.log('Personal settings passed', viewport.width);
      if (viewport.width === 1280 || viewport.width === 390) {
        await page.evaluate(() => {
          const adapter = window.initCloud;
          let link;
          const statement = { net_revenue: 500, cost_of_sales: 97, marketplace_cost: 93, shipping_cost: 30.01, operating_cost: 10 };
          window.initCloud = async () => {
            const client = await adapter();
            return { ...client, from(table) {
              if (table === 'rusich_wb_fbo_links') return {
                select: () => ({ in: async () => ({ data: link ? [link] : [] }) }),
                insert: row => ({ select: () => ({ maybeSingle: async () => {
                  link = row;
                  return { data: row };
                } }) })
              };
              if (table === 'wb_finance_details') return { select: () => ({ in: () => ({ order: () => ({
                range: async () => ({ data: [
                  { rrd_id: '1', report_id: '101', wb_gi_id: '501', wb_report_type: 1, wb_currency: 'RUB',
                    document_type: 'Продажа', wb_operation: 'Продажа', quantity: 6, retail_amount: 600, for_pay: 540,
                    wb_reward: 40, wb_reward_vat: 8, acquiring_fee: 12 },
                  { rrd_id: '2', report_id: '101', wb_gi_id: '501', wb_report_type: 1, wb_currency: 'RUB',
                    document_type: 'Возврат', wb_operation: 'Возврат', quantity: 1, retail_amount: 100, for_pay: 90,
                    wb_reward: 6, wb_reward_vat: 2, acquiring_fee: 2, delivery_service: 20 },
                ] })
              }) }) }) };
              if (table === 'rusich_finance_periods') {
                const records = [{ ...statement, month: '2026-12-01' }, { ...statement, month: '2027-01-01' }];
                return { select: () => ({
                  eq: () => ({ maybeSingle: async () => ({ data: records[0] }) }),
                  gte: () => ({ lte: async () => ({ data: records }) })
                }) };
              }
              return client.from(table);
            } };
          };
          data.supplies.push({ id: 'finance-fixture', title: 'Поставка для сверки', status: 'done',
            fulfillment: 'fbo', shippedAt: '2026-12-15T12:00:00Z', items: [{ qty: 5 }],
            goods_cost: 97, transport_cost: 30.01 });
          showMain('company');
          showCompanyTab('finance');
          document.getElementById('finance_period').value = '2026-12';
          document.getElementById('finance_from').value = '2026-12';
          document.getElementById('finance_to').value = '2027-01';
          void openFinancePeriod();
          window.restoreFinanceFixture = () => {
            window.initCloud = adapter;
            data.supplies = data.supplies.filter(row => row.id !== 'finance-fixture');
          };
        });
        await page.waitForFunction(() => document.getElementById('finance_range_result').textContent.includes('539,98'));
        await page.getByRole('button', { name: 'Привязать номер WB' }).click();
        const form = page.locator('#finance_fbo_link_form');
        await form.locator('[name="wb_gi_id"]').fill('501');
        await form.getByRole('button', { name: 'Сохранить привязку' }).click();
        await page.waitForFunction(() => {
          const summary = document.getElementById('finance_shipments').textContent;
          return summary.includes('302,99') && summary.includes('60,6') && summary.includes('WB 101');
        });
        await page.evaluate(() => window.restoreFinanceFixture());
        console.log('Finance passed', viewport.width);
      }
      await page.evaluate(async()=>{
        const owner=getCurrentUser();
        const staff={id:'preview',role:'master',name:'Иван'};
        data.employees.push(staff);
        openEmployeeModal(staff.id);
        const box=document.querySelector('#edit_emp_access');
        box.querySelector('summary').click();
        box.querySelector('.custom-access').click();
        const inputs=box.querySelectorAll('fieldset input');
        if(inputs.length!==26) throw Error('Expected 20 routes, WB and AI, got '+inputs.length);
        for(const input of inputs) input.checked=['stock','ai'].includes(input.value);
        document.getElementById('edit_emp_job').value='Менеджер по продажам';
        await saveEmployeeFromModal();
        if(employeeLabel(staff)!=='Иван (Менеджер по продажам)'||staff.tab_access.join()!=='stock,ai') throw Error('Access save');
        window.__rusichAppUser=staff;
        applyRoleRestrictions(staff);
        showCompanyTab('employees');showMain('company');showTab('products');
        if(!document.querySelector('#stock.active')||document.querySelectorAll('.workspace-route:not(.access-off)').length!==1) throw Error('Route isolation');
        staff.tab_access=['analytics','wb-seo'];
        applyRoleRestrictions(staff);
        showWbTab('prices');
        if(!document.querySelector('#wb-seo.active')||!document.querySelector('.ai-launcher.access-off')) throw Error('WB/AI permissions');
        staff.tab_access=[];
        applyRoleRestrictions(staff);
        if(document.getElementById('no_routes').hidden) throw Error('Empty state');
        window.__rusichAppUser=owner;
        data.employees=data.employees.filter(e=>e.id!==staff.id);
        applyRoleRestrictions(owner);
        showMain('company');showCompanyTab('calendar');
      });
      await require('./workspace-audit.cjs')(page,viewport.width);
      if (process.env.UI_AUDIT_WORKSPACE_ONLY) {
        assert.deepEqual(errors,[]);
        console.log('Workspace passed',viewport.width);
        await context.close();
        continue;
      }
      await page.evaluate(()=>openLedger('goods'));
      const revision=page.locator('dialog.goods-revision');
      await revision.locator('[data-i="0"]').fill('3');
      assert.match(await revision.locator('[role=status]').innerText(),/недостача −2/);
      await revision.locator('[type=search]').fill('нет такой партии');
      assert.equal(await revision.locator('[data-i="0"]').isVisible(),false);
      await revision.locator('[type=search]').fill('b1');
      assert.equal(await revision.locator('[data-i="0"]').inputValue(),'3');
      assert.ok(await revision.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await revision.getByRole('button',{name:'Закрыть'}).click();
      assert.equal(await page.evaluate(()=>data.stock[0].remaining),5);
      const checks = [];
      if (process.env.UI_AUDIT_SCREENSHOTS) {
        fs.mkdirSync(process.env.UI_AUDIT_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.UI_AUDIT_SCREENSHOTS, 'workspace-' + viewport.width + '.png') });
      }
      const routes = page.locator('.workspace-route');
      assert.equal(await routes.count(),20);
      for (let i = 0; i < await routes.count(); i++) {
        if (viewport.width <= 900) await page.locator('#navigation_toggle').click();
        const button = routes.nth(i);
        try {
          await button.click({ timeout: 5000 });
          if(await button.getAttribute('data-main')==='video'){
            await page.locator('#video_conference_close').click();
            checks.push('OK video');continue;
          }
          await page.waitForFunction(el => el.getAttribute('aria-current') === 'page', await button.elementHandle());
          const route = await button.evaluate(b=>b.dataset.tab || b.dataset.main);
          const invalid = await page.evaluate(() => {
            const ids = [...document.querySelectorAll('[id]')].map(e=>e.id);
            return [...new Set(ids.filter((id,i)=>id && ids.indexOf(id)!==i))];
          });
          if(invalid.length) throw Error('Duplicate ids '+invalid.join(','));
          const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
          if(overflow>2) throw Error(route+' page overflow '+overflow);
          checks.push('OK ' + route);
        } catch (error) {
          console.error(error.message.slice(0,200));
          checks.push('FAIL route ' + i + ': ' + error.message.split('\n')[0]);
          fail();
        }
      }
      await page.evaluate(() => { showMain('company'); showCompanyTab('calendar'); });
      await page.locator('#company-calendar details > summary').first().click();
      await page.fill('#task_title',"Сверка О'Брайен & Ко");
      await page.fill('#task_date_start','2030-01-02');
      await page.fill('#task_date_end','2030-01-01');
      await page.click('[onclick="addTask()"]');
      assert.equal(await page.evaluate(()=>data.tasks.length),0);
      await page.fill('#task_date_end','2030-01-02');
      await page.selectOption('#task_repeat','weekly');
      await page.click('[onclick="addTask()"]');
      await page.evaluate(()=>selectDay('2030-01-02'));
      const taskButton = page.locator('#day_tasks_list button[onclick^="toggleTaskDone"]');
      await taskButton.click();
      assert.deepEqual(await page.evaluate(()=>['2030-01-02','2030-01-09'].map(d=>getTasksForDay(d)[0]?.done)),[true,false]);
      await taskButton.click();
      assert.equal(await page.evaluate(()=>getTasksForDay('2030-01-02')[0].done),false);
      await page.evaluate(()=>{window.originalChat=openTaskChat;window.openTaskChat=(id,title)=>window.testTitle=title;});
      await page.locator('#day_tasks_list [data-link]').click();
      assert.equal(await page.evaluate(()=>window.testTitle),"Сверка О'Брайен & Ко");
      await page.evaluate(()=>{window.openTaskChat=window.originalChat;showMain('contractors');});
      await page.click('#categories_list button[data-id="cat-1"]');
      await page.waitForFunction(()=>document.getElementById('contractors_table').textContent.includes('Тестовый контрагент'));
      assert.equal(await page.evaluate(()=>data.contractors.length),3);
      assert.equal(await page.locator('#contractors_table tr').count(),1);
      assert.ok((await page.textContent('#current_category_title')).includes("О'Брайен & Ко"));
      await page.click('[onclick="backToCategories()"]');
      await page.click('#categories_list button[data-id=""]');
      await page.waitForFunction(()=>document.getElementById('contractors_table').textContent.includes('Без группы'));
      await page.evaluate(()=>editContractor('lost'));
      await page.selectOption('#edit_contractor_category','cat-2');
      await page.evaluate(()=>closeContractorModal());
      await page.evaluate(() => { showMain('company'); showCompanyTab('analytics'); });
      for (const tab of ['overview', 'stocks', 'seo', 'prices', 'reports']) {
        await page.evaluate(id => showWbTab(id, document.getElementById('wb_tab_' + id)), tab);
        const visibleWbTabs = await page.locator('#company-analytics .card > .tab:visible').evaluateAll(nodes => nodes.map(node => node.id));
        if (visibleWbTabs.length !== 1 || visibleWbTabs[0] !== 'wb-' + tab) fail();
      }
      await page.evaluate(() => { showMain('service'); showTab('sku'); window.open = () => null; });
      await page.locator('#sku .workspace-form-details > summary').click();
      await page.locator('#m_name').fill('Тестовый металл');
      await page.locator('#m_price').fill('50');
      await page.locator('#m_stock').fill('10');
      await page.locator('#m_min_stock').fill('3');
      await page.locator('#material_new_appearance [data-icon="ingot"]').click();
      await page.locator('#material_new_appearance [data-color="#d6a64b"]').click();
      await page.locator('#sku button[onclick="addMaterial()"]').click();
      const materialTools = page.locator('[data-collection-tools="materials"]');
      await materialTools.locator('input').fill('Тестовый металл');
      if (!(await page.locator('#materials_cards .workspace-entity').first().isVisible())) fail();
      await page.locator('#materials_cards button[onclick^="editMaterialAppearance"]').first().click();
      await page.locator('#material_edit_picker [data-icon="ring"]').click();
      await page.locator('#material_edit_picker [data-color="#5b8fe8"]').click();
      await page.locator('#material_appearance_save').click();
      const appearance = await page.evaluate(() => ({ key: data.materials[0].iconKey, color: data.materials[0].iconColor }));
      if (appearance.key !== 'ring' || appearance.color !== '#5b8fe8') fail();
      await materialTools.locator('[data-mode="table"]').click();
      if (!(await page.locator('#m_table').isVisible())) fail();
      await materialTools.locator('[data-mode="cards"]').click();
      await materialTools.locator('input').fill('');
      await page.evaluate(() => { showMain('production'); showTab('individual-orders'); });
      await page.locator('#individual-orders details > summary').click();
      await page.locator('#io_customer').fill('Тестовый заказчик');
      await page.locator('#io_item').fill('Тестовое кольцо');
      await page.locator('#io_total').fill('500');
      await page.locator('#io_prepay').fill('100');
      await page.locator('#io_material').selectOption({ label: 'Тестовый металл · г' });
      await page.locator('#io_material_qty').fill('2');
      await page.locator('button[onclick="addIndividualOrderMaterial()"]').click();
      await page.locator('button[onclick="createIndividualOrder()"]').click();
      const individual = await page.evaluate(() => {
        const order = data.individual_orders[0];
        completeIndividualOrder(order.id);
        completeIndividualOrder(order.id);
        return { status: order.status, stock: data.materials[0].stock, archiveCount: data.individual_order_archive.length, cost: data.individual_order_archive[0]?.totalCost };
      });
      if (individual.status !== 'done' || individual.stock !== 8 || individual.archiveCount !== 1 || individual.cost !== 100) fail();
      await page.evaluate(() => { showMain('production'); showTab('supplies'); });
      await page.locator('#supplies details summary').click();
      await page.locator('#sup_title').fill('Поставка проверки');
      await page.selectOption('#sup_category','cat-1');
      await page.selectOption('#sup_counterparty','audit-contractor');
      await page.evaluate(()=>loadCategoriesToSelects());
      assert.equal(await page.inputValue('#sup_counterparty'),'audit-contractor');
      assert.equal(await page.locator('#sup_counterparty option').count(),2);
      await page.locator('.supply-stock-select').first().selectOption('audit-stock');
      await page.locator('.supply-qty').first().fill('2');
      await page.locator('#supplies button[onclick="addSupply()"]').click();
      const createdSupply = await page.evaluate(() => {
        const supply = data.supplies.find(s => s.title === 'Поставка проверки');
        return { id: supply?.id, calendar: (data.tasks || []).some(t => t.supplyId === supply?.id) };
      });
      if (!createdSupply.id || !createdSupply.calendar) fail();
      await page.evaluate(() => { showMain('company'); showCompanyTab('chat'); });
      await page.locator('#chat_notifications_button').click();
      if (!(await page.locator('#rusich_push_panel').isVisible())) fail();
      if (!(await page.locator('#rusich_push_panel').evaluate(panel => panel.matches(':modal')))) fail();
      const pushHeader = await page.locator('.messenger-sidebar-heading').evaluate(heading => {
        const title = heading.firstElementChild.getBoundingClientRect();
        const actions = heading.querySelector('.messenger-heading-actions').getBoundingClientRect();
        return { separated: title.right <= actions.left };
      });
      if (!pushHeader.separated) fail();
      if (!(await page.locator('#rusich_push_status').textContent()).trim()) fail();
      await page.locator('#rusich_push_panel button[onclick="closeRusichPushPanel()"]').click();
      await page.locator('.chat-folder-manage').click();
      if(await page.locator('#folder_create').isVisible()) await page.locator('#folder_create').click();
      await page.locator('#chat_folder_name').fill('Проект проверки');
      await page.locator('#chat_folder_members label').filter({ hasText: 'Тестовый чат 20' }).locator('input').check();
      await page.locator('#folder_submit').click();
      await page.locator('#chat_folder_tabs button').filter({ hasText: 'Проект проверки' }).click();
      if (await page.locator('#chats_list .chat-item').count() !== 1) fail();
      await page.locator('#chats_list .chat-list-action').first().click();
      if (!(await page.locator('#chats_list .chat-list-action').first().getAttribute('aria-label')).includes('Открепить')) fail();
      await page.locator('#chat_folder_tabs button').filter({ hasText: 'Все папки' }).click();
      const chatResult = await page.evaluate(() => {
        showMain('company'); showCompanyTab('chat');
        const list = document.getElementById('chats_list');
        list.scrollTop = 500;
        const before = list.scrollTop;
        openChat('audit-chat-20');
        return { before, after: list.scrollTop, title: document.getElementById('chat_title').textContent, messages: document.getElementById('chat_messages').textContent.includes('Проверка') };
      });
      const supply = await page.evaluate(id => {
        finishSupply(id);
        return { remaining: data.stock[0]?.remaining, archived: data.archive.filter(x => x.stockItemId === 'audit-stock').length, status: data.supplies.find(s => s.id === id)?.status };
      }, createdSupply.id);
      if (viewport.width > 900 && chatResult.before !== chatResult.after) fail();
      if (!chatResult.messages || supply.remaining !== 3 || supply.archived !== 1 || supply.status !== 'done') fail();
      const fbs = await page.evaluate(() => {
        const order = { id: 'audit-fbs', wbOrderId: '123', wbOrderKey: 'test-key', status: 'new', items: [{ stockId: null, qty: 1 }] };
        data.supplies.push(order);
        fbsChecks.set('123',{phase:'active',updated_at:new Date().toISOString()});
        order.items[0].productId='p1';
        setFbsSupplyStock(order.id, 0, 'audit-stock');
        const confirmOriginal = window.confirm;
        window.confirm = () => false;
        shipFbsSupply(order.id);
        const cancelled = order.status === 'new' && data.stock[0].remaining === 3;
        window.confirm = () => true;
        shipFbsSupply(order.id);
        window.confirm = confirmOriginal;
        return { cancelled, status: order.status, remaining: data.stock[0].remaining,
          linked: data.archive.some(row => row.wbOrderId === '123' && row.wbOrderKey === 'test-key') };
      });
      if (!fbs.cancelled || fbs.status !== 'done' || fbs.remaining !== 2 || !fbs.linked) fail();
      const restoredScroll = await page.evaluate(() => {
        closeChatWindow();
        const scroll = document.getElementById('chats_list').scrollTop;
        openChat('audit-chat-20');
        return scroll;
      });
      if (restoredScroll !== chatResult.before) fail();
      if (process.env.UI_AUDIT_SCREENSHOTS) {
        fs.mkdirSync(process.env.UI_AUDIT_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.UI_AUDIT_SCREENSHOTS, `chat-${viewport.width}.png`) });
      }
      await page.evaluate(() => { window.initCloud = async () => ({ from: () => ({ upsert: async () => ({ error: null }) }) }); });
      await page.evaluate(()=>{
        data.notifications.push({id:'local-mention',type:'chat_mention',user_id:'audit-user',created_at:new Date().toISOString(),
          link:'chat:audit-chat-20:audit-msg',title:'Упоминание',text:'Тест',is_read:false});
        renderChats();
      });
      await page.locator('#chat_mention_jump').click();
      assert.equal(await page.locator('article.mention-focus').getAttribute('data-msg'),'audit-msg');
      await page.locator('.chat-ai-insert').click();
      assert.match(await page.locator('#chat_input').inputValue(),/^@/);
      await page.locator('#chat_input').fill('Проверка отправки в изолированной среде');
      await page.locator('#chat_send_btn').click();
      await page.waitForFunction(() => document.getElementById('chat_messages').textContent.includes('Проверка отправки в изолированной среде'));
      await page.evaluate(()=>{
        window.pinClient=window.initCloud;
        window.initCloud=async()=>({rpc:async(name,args)=>({data:args.pin?[args.msg_id]:[]})});
      });
      await page.evaluate(()=>{
        const pane=document.getElementById('chat_messages');
        const start=Date.now()-120000;
        for(let i=0;i<24;i++) data.messages.push({id:'qa-history-'+i,chat_id:_currentChatId,sender_id:'audit-user',sender_name:'Тест',text:'Сообщение '+i,created_at:new Date(start+i*1000).toISOString()});
        renderChatMessages(_currentChatId);
        pane.scrollTop=pane.scrollHeight;
      });
      await page.locator('#chat_messages').evaluate(el=>{el.scrollTop=0;});
      await page.locator('#chat_latest').click();
      assert.ok(await page.locator('#chat_messages').evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<3));
      await page.evaluate(()=>{
        data.messages=data.messages.filter(m=>!String(m.id).startsWith('qa-history-'));
        renderChatMessages(_currentChatId);
      });
      await page.locator('#chat_messages .pin-toggle').last().click();
      await page.locator('#chat_pins:not([hidden])').waitFor();
      await page.locator('#chat_pins button').first().click();
      if(process.env.DOCS_PREVIEW)await page.locator('.messenger-shell').screenshot({path:process.env.DOCS_PREVIEW+'/chat-'+viewport.width+'.png'});
      await page.locator('#chat_pins button').last().click();
      await page.locator('#chat_pins').waitFor({state:'hidden'});
      await page.evaluate(()=>window.initCloud=window.pinClient);
      await page.locator('#chat_messages .chat-message-reply').last().click();
      if (!(await page.locator('#chat_reply_preview').isVisible())) fail();
      await page.locator('#chat_input').fill('Ответ проверки');
      await page.locator('#chat_send_btn').click();
      await page.waitForFunction(() => document.getElementById('chat_messages').textContent.includes('Ответ проверки'));
      if (!(await page.locator('#chat_messages .chat-message-quote').count())) fail();
      await page.evaluate(() => { window.initCloud = async () => ({ rpc: async () => ({ data: { ok: true }, error: null }) }); });
      await require('./message-ui-audit.cjs')(page,viewport.width);
      await page.evaluate(() => requestChatDestruction('clear'));
      await page.locator('#chat_confirm_dialog').waitFor();
      await page.locator('#chat_confirm_submit').click();
      await page.waitForFunction(() => !document.getElementById('chat_confirm_dialog').open);
      if (!(await page.evaluate(() => data.chats.some(c => c.id === 'audit-chat-20') && !data.messages.some(m => m.chat_id === 'audit-chat-20')))) fail();
      await page.evaluate(() => {
        closeChatWindow();
        data.chats.push({ id: 'audit-task-chat', type: 'task', title: 'Задача проверки', responsible_id: 'audit-user' });
        data.chats.push({ id: 'general', type: 'general', title: 'Общий чат', archived: true });
        data.chats.push({ id: 'announcements', type: 'announcements', title: 'Объявления' });
        togglePersonalChatPin('announcements');
        renderChats();
      });
      await page.locator('#chat_responsible_filter').selectOption('audit-user');
      const filteredIds = await page.locator('#chats_list .chat-item').evaluateAll(items => items.map(item => item.dataset.chatId));
      if (filteredIds.join(',') !== 'audit-task-chat') fail();
      await page.locator('#chat_responsible_filter').selectOption('');
      await page.evaluate(() => setChatFilter('pinned'));
      const pinnedIds = await page.locator('#chats_list .chat-item').evaluateAll(items => items.map(item => item.dataset.chatId));
      if (pinnedIds[0] !== 'announcements' || pinnedIds[1] !== 'general') fail();
      const fixed = page.locator('#chats_list .chat-item').first();
      if (await fixed.locator('.chat-fixed-pin').count() !== 1 || !await fixed.locator('.chat-more').isVisible()) fail();
      await page.evaluate(require('./workflow-actions.cjs'));
      await page.evaluate(()=>{closeChatWindow();showMain('company');showCompanyTab('calendar');window.__rusichAppUser.role='master';window.__rusichAppUser.accessRole='employee';applyRoleRestrictions(getCurrentUser());});
      const masterRestricted = await routes.evaluateAll(items=>items.filter(b=>b.dataset.restricted==='true' && getComputedStyle(b).display!=='none').map(b=>b.dataset.tab));
      assert.deepEqual(masterRestricted,[]);
      await page.evaluate(()=>{showMain('service');showServiceTab('backup');showCompanyTab('employees');});
      assert.ok(await page.locator('#company-calendar').isVisible());
      await page.evaluate(async()=>{window.initCloud=window.fixtureCloud;await doLogout();});
      assert.equal(await page.evaluate(()=>getCurrentUser()),null);
      if (process.env.QA_MAP) {
        for (const script of await page.coverage.stopJSCoverage()) {
          for (const fn of script.functions) if (fn.ranges[0].count) invoked.add(fn.functionName);
        }
      }
      if (errors.length) fail();
      console.log(JSON.stringify({ viewport, checks, individual, createdSupply, chatResult, restoredScroll, supply, fbs, errors }, null, 2));
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
  if (process.env.QA_MAP) {
    const other=names.filter(name=>!invoked.has(name));
    console.log('Other handlers',other.join(','));
    if (other.length) fail();
    fs.appendFileSync(process.env.QA_MAP,'\n## Покрытие основного прогона Edge\n\n'+
      'В scripts/ui-audit.cjs зафиксирован вызов '+(names.length-other.length)+' из '+names.length+
      ' имён. Считаются и вызовы с отказом или отменой. Отдельные прогоны производства, сообщений, помощника и модульные тесты сюда не входят.\n\n'+
      'Без зарегистрированного вызова в этом прогоне — '+(other.join(', ')||'нет')+'.\n');
  }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
