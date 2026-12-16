// Assistant data and actions are authorized by the Edge Function.
(function initAssistant() {
  const root = document.getElementById('app_main');
  if (!root) return;
  const launcher = document.createElement('button');
  launcher.type = 'button'; launcher.className = 'ai-launcher';
  launcher.textContent = '✦ ИИ-помощник'; launcher.setAttribute('aria-label', 'Открыть ИИ-помощника');
  const dialog = document.createElement('dialog');
  dialog.className = 'ai-dialog';
  dialog.innerHTML = `<div class="ai-header"><div><strong>ИИ-помощник</strong><small>РУСИЧЪ · помощник производства</small></div><button type="button" data-ai-close aria-label="Закрыть">×</button></div>
    <div class="ai-tabs"><button type="button" data-ai-tab="chat">Чат</button><button type="button" data-ai-tab="inbox">События</button><button type="button" data-ai-tab="settings">Сервисный режим</button></div>
    <div class="ai-body" data-ai-body></div>`;
  root.append(launcher, dialog);
  const body = dialog.querySelector('[data-ai-body]');
  let history = [], currentTab = 'chat', busy = false, lastAnswer = '', ownerId = '';
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function button(label, fn) {
    const b = el('button', label); b.type = 'button'; b.onclick = fn; return b;
  }
  function notice(message) { body.append(el('p', message, 'ai-notice')); }
  async function client() {
    const sb = await initCloud();
    if (!sb?.auth) throw new Error('Нет соединения с Supabase.');
    return sb;
  }
  async function request(action, payload = {}) {
    const sb = await client();
    const { data: session } = await sb.auth.getSession();
    const token = session?.session?.access_token;
    if (!token) throw new Error('Сессия приложения завершилась. Войдите в РУСИЧЪ по ссылке из письма.');
    const response = await fetch(SUPABASE_URL + '/functions/v1/rusich-assistant', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload })
    });
    let result;
    try { result = await response.json(); } catch (_) { throw new Error('Сервер помощника недоступен.'); }
    if (!response.ok || result.error) {
      const errors = {
        owner_required: 'Помощник доступен только руководителям приложения.',
        ai_provider_not_configured: 'На сервере не задан ключ выбранного ИИ-сервиса.',
        ai_provider_invalid: 'В настройках сервера указан неизвестный ИИ-сервис.',
        rate_limit: 'Достигнут часовой лимит запросов.',
        openai_auth_failed: 'ИИ-сервис отклонил сохранённый ключ (401). Проверьте соответствующий секрет в Supabase → Edge Functions → Secrets.',
        openai_access_denied: 'OpenAI отказал в доступе (403). Проверьте права ключа, проект и оплату API.',
        openai_model_unavailable: 'Модель помощника недоступна для этого API-проекта (404).',
        openai_quota_exceeded: 'ИИ-сервис ограничил запросы или исчерпал бесплатную квоту (429).',
        openai_bad_request: 'OpenAI отклонил параметры запроса (400). Обновите страницу и попробуйте ещё раз.'
      };
      if (result.error === 'openai_request_failed' || result.error === 'ai_provider_request_failed') {
        const statusErrors = {
          400: 'openai_bad_request', 401: 'openai_auth_failed', 403: 'openai_access_denied',
          404: 'openai_model_unavailable', 429: 'openai_quota_exceeded'
        };
        const providerName = result.provider === 'cloudflare' ? 'Cloudflare Workers AI' : result.provider === 'groq' ? 'Groq' : 'OpenAI';
        if (Number(result.status) === 429) throw new Error(`${providerName} ограничил запросы или исчерпал квоту. Попробуйте позже.`);
        const known = errors[statusErrors[result.status]];
        throw new Error(known
          ? known.replace('OpenAI', providerName)
          : `${providerName} вернул ошибку ${Number(result.status) || 'неизвестную'}. Проверьте ключ и выбранную модель.`);
      }
      const code = typeof result.error === 'string' ? result.error.replace(/[^a-z0-9_-]/gi, '').slice(0, 60) : '';
      throw new Error(errors[result.error] || (code
        ? `Сервер помощника вернул ошибку «${code}»${result.status ? ` (${Number(result.status)})` : ''}.`
        : 'Не удалось выполнить запрос. Проверьте подключение сервера.'));
    }
    return result;
  }
  async function ensureOwner() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (user?.role !== 'admin') throw new Error('Помощник доступен руководителю.');
    if (ownerId !== String(user.id)) {
      history = []; lastAnswer = ''; ownerId = String(user.id); currentTab = 'chat';
    }
    const status = await request('status');
    dialog.querySelector('.ai-header strong').textContent = status.name || 'ИИ-помощник';
    if (!status.configured) throw new Error(status.provider === 'cloudflare'
      ? 'Cloudflare Workers AI ещё не подключён: задайте Account ID и API token в секретах сервера.'
      : status.provider === 'groq'
        ? 'Ключ Groq ещё не настроен в секретах сервера.'
        : 'Ключ OpenAI ещё не настроен на сервере.');
  }
  function loginForm() {
    body.replaceChildren();
    notice('Сессия завершена. Войдите в РУСИЧЪ по ссылке из письма, затем откройте помощника снова.');
    body.append(button('Обновить вход', () => location.reload()));
  }
  function renderChat() {
    body.replaceChildren();
    const log = el('div', undefined, 'ai-log'); log.setAttribute('aria-live', 'polite');
    if (!history.length) {
      log.append(el('p', 'Спросите о товарах, остатках, финансах или задачах.', 'ai-notice'));
      for (const q of ['Какие товары чаще открывали в этом месяце и какие заканчиваются?', 'Собери отчёт по рекламе за последние 7 дней']) {
        log.append(button(q, () => { input.value = q; input.focus(); }));
      }
    }
    for (const m of history) log.append(el('div', m.content, 'ai-message ai-' + m.role));
    const form = el('form', undefined, 'ai-compose');
    const input = el('textarea'); input.placeholder = 'Спросите помощника…'; input.rows = 2; input.maxLength = 4000; input.required = true;
    const submit = el('button', busy ? 'Ожидайте…' : 'Отправить'); submit.type = 'submit'; submit.disabled = busy;
    form.append(input, submit); body.append(log, form);
    if (lastAnswer) body.append(button('Скачать последний ответ', () => {
      const url = URL.createObjectURL(new Blob([lastAnswer], { type: 'text/markdown;charset=utf-8' }));
      const a = el('a'); a.href = url; a.download = 'rusich-report.md'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }));
    form.onsubmit = async e => {
      e.preventDefault(); const question = input.value.trim(); if (!question || busy) return;
      const prior = history.slice(-10); history.push({ role: 'user', content: question }); busy = true; renderChat();
      try {
        const result = await request('chat', { question, history: prior });
        lastAnswer = result.answer || ''; history.push({ role: 'assistant', content: lastAnswer });
        if (currentTab !== 'chat') return;
        busy = false; renderChat();
        for (const p of result.proposals || []) {
          const card = el('div', undefined, 'ai-proposal');
          const requestId = crypto.randomUUID();
          card.append(el('strong', ({ task: 'Задача', reminder: 'Напоминание', code: 'Предложение по коду', invite: 'Приглашение сотруднику' })[p.kind] + ' · ' + p.title),
            el('p', p.details || ''), el('small', [p.due_at, p.responsible].filter(Boolean).join(' · ')));
          if (p.path && p.content) {
            const preview = el('details');
            preview.append(el('summary', 'Проверить файл · ' + p.path), el('pre', p.content));
            card.append(preview);
          }
          const confirm = button(p.kind === 'invite' ? 'Отправить приглашение' : 'Подтвердить', async () => {
            confirm.disabled = true;
            try {
              const r = await request('confirm', { proposal: p, request_id: requestId });
              card.append(el('p', r.note || 'Сохранено.'));
              if (r.ok === false) { confirm.disabled = false; return; }
              if (r.note?.includes('PR не создан')) confirm.disabled = false;
            }
            catch (err) { card.append(el('p', err.message)); confirm.disabled = false; }
          });
          card.append(confirm); body.append(card);
        }
      } catch (err) {
        history.push({ role: 'assistant', content: err.message });
        if (currentTab === 'chat') renderChat();
      } finally { busy = false; if (currentTab === 'chat') { const b = body.querySelector('.ai-compose button'); if (b) { b.disabled = false; b.textContent = 'Отправить'; } } }
    };
    log.scrollTop = log.scrollHeight;
  }
  async function renderTab(tab) {
    currentTab = tab;
    dialog.querySelectorAll('[data-ai-tab]').forEach(b => b.classList.toggle('active', b.dataset.aiTab === tab));
    if (tab === 'chat') { renderChat(); return; }
    body.replaceChildren(el('p', 'Загрузка…', 'ai-notice'));
    try {
      const inbox = await request('inbox'); if (currentTab !== tab) return;
      body.replaceChildren();
      if (tab === 'inbox') {
        body.append(el('h3', 'События и напоминания'));
        if (!inbox.events.length) notice('Пока нет событий.');
        for (const event of inbox.events) {
          const card = el('div', undefined, 'ai-proposal');
          card.append(el('strong', event.title), el('p', event.body), el('small', new Date(event.created_at).toLocaleString('ru-RU')));
          body.append(card);
        }
        body.append(el('h3', 'Запланировано'));
        for (const r of inbox.reminders.filter(r => !r.delivered_at))
          body.append(el('p', new Date(r.due_at).toLocaleString('ru-RU') + ' · ' + r.title));
        body.append(el('h3', 'Предложения по коду'));
        for (const r of (inbox.requests || []).filter(r => r.kind === 'code')) {
          const card = el('div', undefined, 'ai-proposal');
          card.append(el('strong', r.payload?.title || 'Предложение'), el('p', r.payload?.details || ''));
          body.append(card);
        }
        return;
      }
      const p = inbox.preferences || {};
      const form = el('form', undefined, 'ai-form');
      const field = (label, value, multiline = false) => {
        const wrap = el('label', label), input = el(multiline ? 'textarea' : 'input');
        input.value = value || ''; wrap.append(input); form.append(wrap); return input;
      };
      const name = field('Имя помощника', p.name || 'Помощник');
      const tone = field('Манера общения', p.tone || 'Кратко, профессионально, по-русски');
      const habits = field('Привычки и формат ответов', p.habits || '', true);
      const saveButton = el('button', 'Сохранить настройки'); saveButton.type = 'submit'; form.append(saveButton); body.append(form);
      form.onsubmit = async e => {
        e.preventDefault(); saveButton.disabled = true;
        try { await request('preferences', { preferences: { name: name.value, tone: tone.value, habits: habits.value } }); notice('Настройки сохранены.'); }
        catch (err) { notice(err.message); } finally { saveButton.disabled = false; }
      };
      body.append(button('Подключить push к моему профилю', async () => {
        const user = getCurrentUser();
        if (!user || user.role !== 'admin') return notice('Войдите как руководитель.');
        try { await request('link_push'); notice('Профиль уведомлений подключён. Проверьте push в настройках устройства.'); }
        catch (err) { notice(err.message); }
      }));
    } catch (err) { body.replaceChildren(); notice(err.message); }
  }
  launcher.onclick = async () => {
    dialog.showModal(); body.replaceChildren(el('p', 'Проверяем доступ…', 'ai-notice'));
    try { await ensureOwner(); await renderTab(currentTab); }
    catch (err) {
      const user = getCurrentUser();
      if (user?.role !== 'admin') { body.replaceChildren(); notice(err.message); }
      else if (err.message.includes('Войдите в учётную запись')) loginForm();
      else { body.replaceChildren(); notice(err.message); body.append(button('Повторить', () => launcher.click())); }
    }
  };
  dialog.querySelector('[data-ai-close]').onclick = () => dialog.close();
  dialog.querySelectorAll('[data-ai-tab]').forEach(b => b.onclick = () => renderTab(b.dataset.aiTab));
  window.addEventListener('rusich-open-assistant', async () => {
    currentTab = 'inbox';
    if (!dialog.open) launcher.click();
    else await renderTab('inbox');
  });
})();
