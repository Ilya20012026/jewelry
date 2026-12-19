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
    console.log('AI mobile UI: passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
