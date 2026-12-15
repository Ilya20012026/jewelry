// Isolated browser smoke audit. Install playwright-core and set PLAYWRIGHT_CORE_PATH if needed.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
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
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url);
      await page.waitForFunction(() => typeof saveData === 'function' && typeof EMPTY_DATA !== 'undefined' && document.getElementById('login_screen').style.display !== 'none');
      await page.evaluate(async () => {
        const fixture = structuredClone(EMPTY_DATA);
        fixture.employees = [{ id: 'audit-user', name: 'Тестовый руководитель', role: 'admin', pin: '1234', shift_settings: { enabled: false } }];
        fixture.chats = Array.from({ length: 35 }, (_, i) => ({ id: `audit-chat-${i}`, title: `Тестовый чат ${i}`, type: 'custom' }));
        fixture.messages = [{ id: 'audit-msg', chat_id: 'audit-chat-20', sender_id: 'audit-user', sender_name: 'Тест', text: 'Проверка', created_at: new Date().toISOString() }];
        fixture.stock = [{ id: 'audit-stock', productId: 'p1', productName: 'Кольцо', batchId: 'b1', remaining: 5, remainingValue: 500, costPerUnit: 100 }];
        fixture.contractors = [{ id: 'audit-contractor', name: 'Тестовый контрагент' }];
        fixture.supplies = [{ id: 'audit-supply', title: 'Тестовая поставка', status: 'new', items: [{ stockId: 'audit-stock', qty: 2, productName: 'Кольцо' }] }];
        await saveData(fixture);
        localStorage.setItem('jewelry_auth', JSON.stringify(fixture.employees[0]));
      });
      await page.reload();
      await page.waitForFunction(() => document.getElementById('app_main').style.display !== 'none');
      const checks = [];
      if (process.env.UI_AUDIT_SCREENSHOTS) {
        fs.mkdirSync(process.env.UI_AUDIT_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.UI_AUDIT_SCREENSHOTS, 'workspace-' + viewport.width + '.png') });
      }
      const routes = page.locator('.workspace-route');
      for (let i = 0; i < await routes.count(); i++) {
        if (viewport.width <= 900) await page.locator('#navigation_toggle').click();
        const button = routes.nth(i);
        try {
          await button.click({ timeout: 5000 });
          await page.waitForFunction(el => el.getAttribute('aria-current') === 'page', await button.elementHandle());
          checks.push('OK ' + await button.innerText());
        } catch (error) {
          checks.push('FAIL route ' + i + ': ' + error.message.split('\n')[0]);
          failures++;
        }
      }
      await page.evaluate(() => { showMain('company'); showCompanyTab('analytics'); });
      for (const tab of ['overview', 'stocks', 'seo', 'prices', 'reports']) {
        await page.evaluate(id => showWbTab(id, document.getElementById('wb_tab_' + id)), tab);
        const visibleWbTabs = await page.locator('#company-analytics .card > .tab:visible').evaluateAll(nodes => nodes.map(node => node.id));
        if (visibleWbTabs.length !== 1 || visibleWbTabs[0] !== 'wb-' + tab) failures++;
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
      if (!(await page.locator('#materials_cards .workspace-entity').first().isVisible())) failures++;
      await page.locator('#materials_cards button[onclick^="editMaterialAppearance"]').first().click();
      await page.locator('#material_edit_picker [data-icon="ring"]').click();
      await page.locator('#material_edit_picker [data-color="#5b8fe8"]').click();
      await page.locator('#material_appearance_save').click();
      const appearance = await page.evaluate(() => ({ key: data.materials[0].iconKey, color: data.materials[0].iconColor }));
      if (appearance.key !== 'ring' || appearance.color !== '#5b8fe8') failures++;
      await materialTools.locator('[data-mode="table"]').click();
      if (!(await page.locator('#m_table').isVisible())) failures++;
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
      if (individual.status !== 'done' || individual.stock !== 8 || individual.archiveCount !== 1 || individual.cost !== 100) failures++;
      await page.evaluate(() => { showMain('production'); showTab('supplies'); });
      await page.locator('#supplies details summary').click();
      await page.locator('#sup_title').fill('Поставка проверки');
      await page.evaluate(() => {
        const select = document.getElementById('sup_counterparty');
        select.replaceChildren(new Option('Тестовый контрагент', 'audit-contractor', true, true));
      });
      await page.locator('.supply-qty').first().fill('2');
      await page.locator('#supplies button[onclick="addSupply()"]').click();
      const createdSupply = await page.evaluate(() => {
        const supply = data.supplies.find(s => s.title === 'Поставка проверки');
        return { id: supply?.id, calendar: (data.tasks || []).some(t => t.supplyId === supply?.id) };
      });
      if (!createdSupply.id || !createdSupply.calendar) failures++;
      await page.evaluate(() => { showMain('company'); showCompanyTab('chat'); });
      await page.locator('#chat_notifications_button').click();
      if (!(await page.locator('#rusich_push_panel').isVisible())) failures++;
      if (!(await page.locator('#rusich_push_panel').evaluate(panel => panel.matches(':modal')))) failures++;
      const pushHeader = await page.locator('.messenger-sidebar-heading').evaluate(heading => {
        const title = heading.firstElementChild.getBoundingClientRect();
        const actions = heading.querySelector('.messenger-heading-actions').getBoundingClientRect();
        return { separated: title.right <= actions.left };
      });
      if (!pushHeader.separated) failures++;
      if (!(await page.locator('#rusich_push_status').textContent()).trim()) failures++;
      if (await page.locator('#rusich_push_submit').isEnabled()) {
        await page.locator('#rusich_push_pin').fill('12');
        await page.locator('#rusich_push_submit').click();
        if (!(await page.locator('#rusich_push_status').textContent()).includes('PIN')) failures++;
      }
      await page.locator('#rusich_push_panel button[onclick="closeRusichPushPanel()"]').click();
      await page.locator('.chat-folder-manage').click();
      await page.locator('#chat_folder_new_name').fill('Проект проверки');
      await page.locator('#chat_folders_dialog button[onclick="createChatFolder()"]').click();
      await page.locator('#chat_folder_members label').filter({ hasText: 'Тестовый чат 20' }).locator('input').check();
      await page.locator('#chat_folders_dialog button[onclick*=".close()"]').click();
      await page.locator('#chat_folder_tabs button').filter({ hasText: 'Проект проверки' }).click();
      if (await page.locator('#chats_list .chat-item').count() !== 1) failures++;
      await page.locator('#chats_list .chat-list-action').first().click();
      if (!(await page.locator('#chats_list .chat-list-action').first().getAttribute('aria-label')).includes('Открепить')) failures++;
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
      if (viewport.width > 900 && chatResult.before !== chatResult.after) failures++;
      if (!chatResult.messages || supply.remaining !== 3 || supply.archived !== 1 || supply.status !== 'done') failures++;
      const fbs = await page.evaluate(() => {
        const order = { id: 'audit-fbs', wbOrderId: '123', wbOrderKey: 'test-key', status: 'new', items: [{ stockId: null, qty: 1 }] };
        data.supplies.push(order);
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
      if (!fbs.cancelled || fbs.status !== 'done' || fbs.remaining !== 2 || !fbs.linked) failures++;
      const restoredScroll = await page.evaluate(() => {
        closeChatWindow();
        const scroll = document.getElementById('chats_list').scrollTop;
        openChat('audit-chat-20');
        return scroll;
      });
      if (restoredScroll !== chatResult.before) failures++;
      if (process.env.UI_AUDIT_SCREENSHOTS) {
        fs.mkdirSync(process.env.UI_AUDIT_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.UI_AUDIT_SCREENSHOTS, `chat-${viewport.width}.png`) });
      }
      await page.evaluate(() => { window.initCloud = async () => ({ from: () => ({ upsert: async () => ({ error: null }) }) }); });
      await page.locator('#chat_input').fill('Проверка отправки в изолированной среде');
      await page.locator('#chat_send_btn').click();
      await page.waitForFunction(() => document.getElementById('chat_messages').textContent.includes('Проверка отправки в изолированной среде'));
      await page.locator('#chat_messages .chat-message-reply').last().click();
      if (!(await page.locator('#chat_reply_preview').isVisible())) failures++;
      await page.locator('#chat_input').fill('Ответ проверки');
      await page.locator('#chat_send_btn').click();
      await page.waitForFunction(() => document.getElementById('chat_messages').textContent.includes('Ответ проверки'));
      if (!(await page.locator('#chat_messages .chat-message-quote').count())) failures++;
      await page.evaluate(() => { window.initCloud = async () => ({ rpc: async () => ({ data: { ok: true }, error: null }) }); });
      await page.evaluate(() => requestChatDestruction('clear'));
      await page.locator('#chat_confirm_pin').fill('12');
      await page.locator('#chat_confirm_submit').click();
      if (!(await page.locator('#chat_confirm_error').textContent()).includes('PIN')) failures++;
      await page.locator('#chat_confirm_pin').fill('1234');
      await page.locator('#chat_confirm_submit').click();
      await page.waitForFunction(() => !document.getElementById('chat_confirm_dialog').open);
      if (!(await page.evaluate(() => data.chats.some(c => c.id === 'audit-chat-20') && !data.messages.some(m => m.chat_id === 'audit-chat-20')))) failures++;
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
      if (filteredIds.join(',') !== 'announcements,general,audit-task-chat') failures++;
      if (await page.locator('#chats_list .chat-item').first().locator('button').count()) failures++;
      await page.locator('#chat_responsible_filter').selectOption('');
      await page.evaluate(() => setChatFilter('pinned'));
      const pinnedIds = await page.locator('#chats_list .chat-item').evaluateAll(items => items.map(item => item.dataset.chatId));
      if (pinnedIds[0] !== 'announcements' || pinnedIds[1] !== 'general') failures++;
      if (errors.length) failures++;
      console.log(JSON.stringify({ viewport, checks, individual, createdSupply, chatResult, restoredScroll, supply, fbs, errors }, null, 2));
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
