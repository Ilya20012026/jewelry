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
    <div class="ai-tabs"><button type="button" data-ai-tab="chat">Чат</button><button type="button" data-ai-tab="operations">Действия</button><button type="button" data-ai-tab="inbox">События</button><button type="button" data-ai-tab="settings">Сервисный режим</button></div>
    <div class="ai-body" data-ai-body></div>`;
  root.append(launcher, dialog);
  const body = dialog.querySelector('[data-ai-body]');
  let history = [], currentTab = 'chat', busy = false, lastAnswer = '', ownerId = '';
  const operations=window.RusichOperations?.bind({body,dialog,el,button,routeButton,request,renderTab,actionEditor,owner:()=>ownerId,assistantDay});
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
        chat_unavailable: 'Чат недоступен или вопрос ещё не синхронизирован.',
        assistant_unavailable: 'ИИ сейчас не ответил. Попробуйте ещё раз.',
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
  window.askRusichChat=id=>request('mention',{message_id:id});
  window.rusichTeamName=async()=>(await request('team_name')).name;
  async function ensureOwner() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (user?.role !== 'admin') throw new Error('Помощник доступен руководителю.');
    if (ownerId !== String(user.id)) {
      history = []; lastAnswer = ''; ownerId = String(user.id); currentTab = 'chat';
    }
    const status = await request('status');
    if(status.employee_id!=null&&String(status.employee_id)!==ownerId) throw Error('Сменился пользователь. Обновите страницу.');
    dialog.querySelector('.ai-header strong').textContent = status.name || 'ИИ-помощник';
  }
  function loginForm() {
    body.replaceChildren();
    notice('Сессия завершена. Войдите в РУСИЧЪ по ссылке из письма, затем откройте помощника снова.');
    body.append(button('Обновить вход', () => location.reload()));
  }
// Match only help requests. Operational data always comes from the authenticated endpoint.
  const guides = [
    [/контрагент|поставщик/, 'contractors','Выберите категорию и откройте нужную карточку контрагента.'],
    [/видео|конференц/, 'video','Откройте видеоконференцию и выберите параметры подключения.'],
    [/опок|прокалк|справочник/, 'refs','В справочниках доступны размеры опок и циклы прокалки.'],
    [/архив.*операц/, 'archive','Откройте архив для просмотра прошлых операций.'],
    [/архив.*чат|восстанов.*чат/, 'archive_chats','Выберите нужную переписку и нажмите «Восстановить».'],
    [/папк|перенес.*чат|перемест.*чат/, 'chat','В «Сообщениях» откройте «Папки». Выберите существующую папку или создайте новую, отметьте нужные чаты и сохраните. Для переноса откройте исходную папку, нажмите «···» у чата, выберите другую папку и нажмите «Перенести».'],
    [/сообщен|чат/, 'chat','Для поиска введите название чата или текст сообщения. Для создания чата выберите папку и нажмите «Новый чат».'],
    [/канбан|доск|перенес.*задач|перемест.*задач/, 'boards','Откройте доску. Под текстом задачи нажмите «Переместить…» и выберите этап. Для новой задачи введите название внизу нужного этапа и нажмите «+».'],
    [/журнал|движени|истори.*материал/, 'journal','Введите материал, номер партии или документа в поиске. Выберите период. Кнопка CSV выгрузит отфильтрованные строки.'],
    [/инвентар|пересч[её]т/, 'sku','Откройте «Инвентаризация» в материалах или готовой продукции. Введите фактическое количество и основание. Пустая строка пропускается, ноль полностью списывает остаток. Проверьте разницу перед подтверждением.'],
    [/себестоим|затрат.*парти/, 'stock','В «Партии и затраты» раскройте партию. Работа и прочие расходы вводятся при упаковке. Затраты распределяются на годные изделия.'],
    [/материал|сырь/, 'sku','Для нового материала раскройте «Добавить материал». Для пополнения выберите «Приход», для расхода — «Списание». Введите количество и основание.'],
    [/готов.*продукц|оприход|склад.*издел|списа.*издел/, 'stock','Выберите партию для списания. Для поступления вне производства нажмите «Оприходовать партию» и укажите документ, количество и цену.'],
    [/индивидуальн|бо.?10/, 'individual-orders','Раскройте «Создать индивидуальный заказ», заполните данные заказчика и изделия. Добавьте расход материалов и нажмите «Создать БО‑10».'],
    [/парти|производственн.*задан/, 'batches','В форме производственного задания выберите изделие и количество. Для группы нажмите «+ Ещё изделие». Проверьте данные и нажмите «Создать».'],
    [/издели/, 'products','Откройте «Добавить изделие» и заполните карточку с нормативами материалов.'],
    [/поставк/, 'supplies','В форме поставки выберите партии готовых изделий и количество. Списание произойдёт при завершении поставки.'],
    [/сотрудник/, 'employees','Раскройте «Добавить сотрудника». Приглашённый сотрудник создаст логин и пароль по ссылке из письма.'],
    [/смен/, 'shift_settings','Откройте настройки смен, чтобы проверить график работы.'],
    [/резерв|бэкап|бекап/, 'backup','Откройте раздел резервного копирования в настройках.'],
    [/аналитик|wildberries|вб|\bwb\b/, 'analytics','В разделе аналитики выберите нужный отчёт и период. Открытия, заказы и выкупы — разные показатели.'],
    [/календар|задач/, 'calendar','Для задач по датам откройте календарь. Для работы по этапам выберите «Доски задач».'],
  ];
  function routeButton(id) {
    return Array.from(document.querySelectorAll('#workspace_routes .workspace-route')).find(b=>
      (b.dataset.tab||b.dataset.main)===(id==='journal'?'sku':id)&&!b.hidden && !b.disabled);
  }
  function guide(question) {
    const q=question.toLowerCase().replace(/ё/g,'е');
    if(/^(?:создай|добавь|заведи|оформи|открой форму)\s/.test(q)) {
      const forms=[
        [/индивидуальн.*заказ|бо.?10/,'individual-orders','io_item'],
        [/папк/,'chat','folder'],[/чат/,'chat','chat_new_title'],[/доск/,'boards','board_title'],
        [/категори.*контрагент/,'contractors','category_name'],
        [/сотрудник/,'employees','emp_name'],[/опок/,'refs','o_name'],[/прокалк/,'refs','c_name'],
        [/материал/,'sku','m_name'],[/изделие/,'products','p_name']
      ];
      const entry=forms.find(([pattern])=>pattern.test(q));
      if(entry&&routeButton(entry[1])) return {answer:'Проверьте поля и подтвердите создание в разделе «'+routeButton(entry[1]).textContent.trim()+'».',
        route:entry[1],editor:entry[2],initial:question.match(/[«"]([^»"]+)[»"]|:\s*(.+)$/)?.slice(1).find(Boolean)||''};
    }
    if(/^(?:что ты умеешь|как (?:пользоваться|работать в) русич|помощь по русич|как устроен русич)/.test(q)) {
      return {answer:'Могу проверить данные и подготовить поручение. Изменения подтверждаете вы.\n\n• Добавь поставку на завтра\n• Создай партию К-002 5 шт\n• Добавь задачу на доску\n• Напиши в общий чат: Проверим заказы утром\n• Напиши СМС\n• Найди в РУСИЧЪ «Воск»\n• Открой контрагентов\n• Продажи WB К-002 за неделю\n\nСМС отправляется через приложение телефона.',sources:['Подсказка РУСИЧЪ']};
    }
    if(!/(?:^|\s)(?:как (?:мне |в русичъ? )?(?:добав|перен|перемест|созда|откр|спис|посмотр|прове|настро|восстанов|найти|сдела|оприход|рассчит|счита|пополн|приглас)|где (?:в русичъ? |мне )?(?:найти|откры|смотр|посмотр|созд|добав|наход|журнал|доск|архив|настро|раздел|папк|можно)|открой |куда нажать)/.test(q)) return null;
    const direct=Array.from(document.querySelectorAll('#workspace_routes .workspace-route')).find(b=>
      !b.hidden&&!b.disabled&&normalize(b.textContent)===q.replace(/^открой (?:раздел )?/,'').replace(/[.!?]$/,''));
    if(direct) return {answer:direct.textContent.trim(),route:direct.dataset.tab||direct.dataset.main};
    const match=guides.find(([pattern])=>pattern.test(q));
    if(!match) return null;
    let [,route,explanation]=match;
    if(/инвентар|пересчет/.test(q)&&/готов|издел/.test(q)) route='stock';
    const target=routeButton(route);
    if(!target) return null;
    const title=target.closest('section')?.querySelector('h2')?.textContent;
    const path=[title,target.textContent.trim(),route==='journal'?'Журнал движений':''].filter(Boolean).join(' → ');
    return {answer:path+'\n'+explanation,route,sources:['Подсказка РУСИЧЪ']};
  }
  // Model output may suggest an editor, but cannot submit it.
  const normalize = value => String(value || '').toLowerCase().replace(/ё/g,'е').replace(/[‑–—]/g,'-').trim();
  // Keep contact details, searches and drafts out of the conversation sent to the model.
  function workspaceSearch(question) {
    const q=normalize(question);
    const search=q.match(/^(?:найди|поиск)(?: в| по)? русич[ъь]?\s*[: ]\s*(.+)$/);
    const contact=q.match(/^(?:(?:покажи|найди|дай|какой) )?(телефон|адрес|почта|email|контакты)\s+(?:(?:контрагента|сотрудника|у)\s+)?(.+)$/);
    if(!search&&!contact) return null;
    const term=(search?.[1]||contact[2]).replace(/[«»"?]/g,'').trim();
    if(term.length<2) return {answer:'Введите хотя бы два символа.'};
    const sections=[
      ['employees','employees','Сотрудники','name role'],
      ['contractors','contractors','Контрагенты','name contact_person'],
      ['materials','sku','Материалы','name brand stock unit type'],
      ['products','products','Изделия','article name category'],
      ['stock','stock','Склад','productName batchId remaining'],
      ['archive','archive','Архив','date productName batchId channel'],
      ['groups','batches','Задания','title responsible note'],
      ['batches','batches','Партии','id productName responsible note'],
      ['individual_orders','individual-orders','Заказы','receiptNo item status dueDate customer metal work note'],
      ['individual_order_archive','individual-orders','Списания по заказам','receiptNo item date totalCost'],
      ['contractor_categories','contractors','Категории контрагентов','name'],
      ['supplies','supplies','Поставки','title counterparty_name date responsible wbArticle'],
      ['tasks','calendar','Календарь','title product_name responsible date_start note'],
      ['boards','boards','Доски','title'],['board_tasks','boards','Задачи','title responsible note'],
      ['cycles','refs','Прокалка','name hours'],['opokas','refs','Опоки','name mass'],
      ['shifts','employees','Смены','employee_name date'],
      ['chats','chat','Чаты','title'],['messages','chat','Сообщения','sender_name text file_name'],
      ['notifications','chat','Мои уведомления','title text'],
      ['wb_cards','analytics','WB','vendor_code nm_id title'],
      ['wb_promotions','analytics','Акции WB','name start_date end_date description']
    ];
    const hits=[];
    for(const [table,route,label,fields] of contact?sections.slice(0,2):sections) {
      if(!routeButton(route)) continue;
      for(const row of data[table]||[]) {
        if(table==='notifications'&&String(row.user_id)!==String(getCurrentUser().id)) continue;
        const product = (table==='stock'||table==='archive'||table==='batches') && routeButton('products')
          ? (data.products || []).find(item => row.productId != null && String(item.id) === String(row.productId)) : null;
        const info=[product?.article,...fields.split(' ').map(k=>row[k])].filter(v=>v!=null&&v!=='').join(' · ');
        if(!normalize(info).includes(term)) continue;
        if(table==='messages'||table==='chats') {
          const c=table==='chats'?row:data.chats?.find(c=>String(c.id)===String(row.chat_id));
          if(!c||c.archived||!canOpenWorkspaceChat(c,getCurrentUser())) continue;
        }
        const details=contact?[row.phone,row.email,row.address].filter(Boolean).join(' · '):'';
        hits.push({route,text:label+' · '+info.slice(0,180)+(contact?' · '+(details||'контакты не указаны'):'')});
        if(hits.length>10) break;
      }
      if(hits.length>10) break;
    }
    return {answer:hits.length?hits.slice(0,10).map(r=>r.text).join('\n')+(hits.length>10?'\nПоказаны первые 10 совпадений. Уточните запрос.':''):'В загруженных записях совпадений нет.',
      route:hits[0]?.route,sources:['РУСИЧЪ · данные на устройстве']};
  }
  function commandKind(question) {
    const q=normalize(question).replace(/^(?:пожалуйста,?\s+|можешь\s+|прошу\s+|давай\s+)*/,'');
    if (/^(?:напиши|напипши|написать|составь|подготовь|отправь|пошли|пришли|набери|создай|смс|sms)/.test(q)) {
      if (/смс|\bsms\b/.test(q)) return 'sms';
      if (/сообщени|в (?:общий )?чат|в объявлен|^напиши в /.test(q)) return 'message';
    }
    if (!/^(?:создай|создать|добавь|добавить|запланируй|оформи|заведи|поставь|запусти|сделай|запиши|подготовь)\s/.test(q)) return '';
    if (/задач[ауи]|карточку/.test(q) && /доск|канбан/.test(q)) return 'card';
    if (/задачу|напоминани/.test(q)) return '';
    if (/поставк/.test(q) && !/импорт|fbs|фбс/.test(q)) return 'supply';
    if (/парти[юяи]|производственное задание|в производство/.test(q)) return 'batch';
    return '';
  }
  function assistantDay(q) {
    const now=new Date();
    const explicit=q.match(/\b(\d{4}-\d\d-\d\d)\b/)?.[1];
    if(explicit) return explicit;
    const d=q.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?\b/);
    if(d) return [d[3]||now.getFullYear(),d[2].padStart(2,'0'),d[1].padStart(2,'0')].join('-');
    if(/завтра/.test(q)) now.setDate(now.getDate()+(/послезавтра/.test(q)?2:1));
    else if(/понедельник|вторник|среду|четверг|пятниц|суббот|воскресень|\d+\s+[а-я]+[яа]/.test(q)) return '';
    return localDateKey(now);
  }
  function actionEditor(kind,question) {
    const author=ownerId;
    const authorized=()=>getCurrentUser()?.role==='admin' && String(getCurrentUser().id)===author && ownerId===author;
    const q=normalize(question);
    const titles={message:'Сообщение в чат',sms:'СМС',supply:'Новая поставка',batch:'Производственное задание',card:'Задача на доске'};
    const form=el('form',undefined,'ai-form ai-editor');
    const error=el('p','','ai-warning');
    const cancel=button('Отмена',()=>finish('Отменено. Изменений нет.'));
    const submit=el('button',({message:'Отправить в чат',sms:'Открыть СМС на телефоне',supply:'Создать поставку',batch:'Создать партию',card:'Добавить задачу'})[kind]);
    submit.type='submit';
    form.append(el('strong',titles[kind]),el('small','Проверьте данные перед подтверждением.'));
    let apply, working=false;
    function finish(content,route) {
      if(!authorized()) return dialog.close();
      history.push({role:'assistant',content,route,local:true});
      if(currentTab==='chat') renderChat();
    }
    function field(name,type='text',value='',parent=form) {
      const wrap=el('label',name);
      const node=el(type==='select'||type==='textarea'?type:'input');
      if(node.tagName==='INPUT') node.type=type;
      node.required=true;node.value=value;
      wrap.append(node);parent.append(wrap);return node;
    }
    function choose(name,rows,display,suggest,parent=form) {
      const select=field(name,'select','',parent);
      select.add(new Option('Выберите из списка',''));
      for(const row of rows) select.add(new Option(display(row),String(row.id)));
      const matches=suggest?rows.filter(suggest):[];
      if(matches.length===1) select.value=String(matches[0].id);
      return select;
    }
    function selected(source,sel,label) {
      const row=(data[source]||[]).find(r=>String(r.id)===sel.value);
      if(!row || label(row)!==sel.selectedOptions[0]?.text) throw Error('Список изменился. Откройте поручение заново.');
      return row;
    }
    function stop(content,route) {finish(content,route);return;}
    const name=r=>r.name;
    const words=value=>' '+normalize(value).replace(/[^а-яa-z0-9]+/g,' ').trim()+' ';
    const mentioned=value=>normalize(value).length>1&&words(q).includes(words(value));
    const afterColon=question.match(/(?<!\d)[:：]\s*([\s\S]+)$/)?.[1]?.trim()||question.match(/[:：]\s+([\s\S]+)$/)?.[1]?.trim()||'';
    const quoted=question.match(/[«"]([^»"]+)[»"]/)?.[1]||'';
    if(kind==='sms'||kind==='message') {
      const sms=kind==='sms';
      let chat, phone;
      const chatLabel=c=>c.title||'Чат '+c.id;
      if(sms) {
        const contacts=[...(data.employees||[]),...(data.contractors||[])].filter(r=>r.phone)
          .map((r,i)=>({id:i,name:r.name,phone:r.phone}));
        const address=question.split(/[:：]|,?\s+что\s+/i)[0];
        const contact=choose('Контакт (необязательно)',contacts,r=>r.name+' · '+r.phone,r=>r.name&&words(address).includes(words(r.name)));
        contact.required=false;
        const number=address.match(/\+?\d[\d ()-]{5,19}\d/)?.[0];
        if(number) contact.value='';
        phone=field('Номер телефона','tel',number||contacts[contact.value]?.phone||'');
        contact.onchange=()=>{phone.value=contacts[contact.value]?.phone||''};
        phone.oninput=()=>{contact.value=''};
      } else {
        const chats=(data.chats||[]).filter(c=>!c.archived&&canOpenWorkspaceChat(c,getCurrentUser()));
        if(!chats.length) return stop('Нет доступных чатов. Сначала создайте чат.','chat');
        const address=normalize(question.split(/[:：]/)[0]);
        chat=choose('Чат получателя',chats,chatLabel,c=>{
          const title=normalize(c.title).replace(/^[^а-яa-z0-9]+/,'');
          return title && words(address).includes(words(title)) || c.type==='general'&&address.includes('общий чат');
        });
      }
      const initial=afterColon||question.match(/(?:смс|sms|сообщение|общий чат)\s+[«"]([^»"]+)[»"]/i)?.[1]||
        question.match(/(?:[, ]+что\s+|общий чат[, ]+|(?:смс|sms)\s+\+?\d[\d ()-]{5,19}\d[, ]+)([\s\S]+)$/i)?.[1]?.trim()||'';
      const text=field('Текст сообщения','textarea',initial);text.rows=4;text.maxLength=4000;
      text.placeholder='Введите текст или кратко опишите, что сказать';
      const rewrite=button('Сформулировать вежливо',async()=>{
        if(!authorized()||working) return;
        const original=text.value.trim();
        if(!original) {error.textContent='Укажите, о чём написать.';return;}
        working=true;rewrite.disabled=submit.disabled=true;
        try {
          const r=await request('compose',{text:original});
          if(!form.isConnected||!authorized()||original!==text.value.trim()) return;
          if(!r.answer) throw Error('Текст не получен.');
          text.value=r.answer;error.textContent='Проверьте новый текст и получателя.';
        } catch(e) {error.textContent=e.message}
        finally {working=false;rewrite.disabled=submit.disabled=false}
      });
      form.append(rewrite);
      if(sms) {
        form.append(button('Скопировать текст',async()=>{
          if(!authorized()||!text.value.trim()) return;
          try {await navigator.clipboard.writeText(text.value.trim());error.textContent='Текст скопирован.'}
          catch {text.select();error.textContent='Скопируйте выделенный текст.'}
        }),el('small','Отправку подтверждаете в приложении СМС. На компьютере можно скопировать текст.'));
      }
      apply=()=>{
        const body=text.value.trim();
        if(!body||body.length>4000) throw Error('Проверьте текст сообщения.');
        if(sms) {
          const to=phone.value.replace(/[\s()-]/g,'');
          if(!/^\+?\d{5,15}$/.test(to)) throw Error('Проверьте номер телефона.');
          const sep=/iPhone|iPad|iPod/.test(navigator.userAgent)?'&':'?';
          location.href='sms:'+to+sep+'body='+encodeURIComponent(body);
          return;
        }
        const target=selected('chats',chat,chatLabel), user=getCurrentUser();
        if(target.archived||!canOpenWorkspaceChat(target,user)) throw Error('Чат больше недоступен.');
        const stamp=new Date().toISOString();
        const msg={id:'m_'+crypto.randomUUID(),chat_id:String(target.id),sender_id:String(user.id),
          sender_name:user.name+' (админ)',text:body,created_at:stamp,updatedAt:stamp,
          file_url:null,file_name:null,file_type:null,reply_to:null};
        return async()=>[await persistChatMessage(msg)?'Отправлено в чат «'+chatLabel(target)+'».':
          'Сообщение сохранено на устройстве. Отправка в «'+chatLabel(target)+'» ожидает синхронизации.','chat'];
      };
    } else if(kind==='card') {
      const label=c=>[(data.boards||[]).find(b=>String(b.id)===String(c.board_id))?.title,c.name].join(' → ');
      const columns=(data.columns||[]).filter(c=>(data.boards||[]).some(b=>String(b.id)===String(c.board_id)));
      if(!columns.length) return stop('Сначала создайте доску и этап.','boards');
      const column=choose('Доска и этап',columns,label,c=>label(c).split(' → ').every(mentioned));
      const title=field('Название задачи','text',afterColon||quoted);title.maxLength=160;
      apply=()=>{
        const dest=selected('columns',column,label), value=title.value.trim();
        if(!value) throw Error('Введите название задачи.');
        return ()=>write(()=>recordBoardTask(dest.id,value),renderBoards,'Задача добавлена.','boards');
      };
    } else {
      const supply=kind==='supply';
      const rows=supply?(data.stock||[]).filter(r=>Number(r.remaining)>0):data.products||[];
      if(!rows.length) return stop(supply?'На складе РУСИЧЪ нет готовых изделий для поставки. Сначала оприходуйте изделия или завершите партию. Остатки WB сюда не входят.':'Сначала добавьте изделие в каталог.',supply?'stock':'products');
      if(supply&&!data.contractors?.length) return stop('Для поставки нужен контрагент. Добавьте его в справочник.','contractors');
      const title=field('Название','text',afterColon||quoted||titles[kind]);title.maxLength=160;
      const date=field(supply?'Дата отгрузки':'Дата начала','date',assistantDay(q));
      const partner=supply&&choose('Получатель',data.contractors,name,r=>mentioned(r.name));
      const employee=choose('Ответственный (необязательно)',data.employees||[],name,r=>mentioned(r.name));
      employee.required=false;
      const carrier=supply&&choose('Транспортная компания',carrierOptions(),r=>r.group+' · '+r.name);
      const arrival=supply&&field('Прибытие на склад','date');
      const freight=supply&&field('Стоимость ТК, ₽','text');
      if(supply){
        carrier.required=arrival.required=freight.required=false;
        carrier.options[0].textContent='Без ТК';
        freight.inputMode='decimal';
      }
      const product=r=>supply?(data.products||[]).find(p=>r.productId!=null?String(p.id)===String(r.productId):p.name===r.productName):r;
      const label=r=>[product(r)?.article,supply?r.productName:r.name,supply?'партия '+(r.batchId||'—')+' · '+r.remaining+' шт.':''].filter(Boolean).join(' · ');
      const items=el('div');form.append(items);
      const lines=new Set();
      function add(first) {
        const group=el('div',undefined,'ai-item');items.append(group);
        const choice=choose(supply?'Партия со склада':'Изделие',rows,label,first?r=>{
          const article=product(r)?.article;
          return mentioned(article)||article&&words(q).replace(/k/g,'к').includes(words(article).replace(/k/g,'к'))||mentioned(product(r)?.name);
        }:null,group);
        const count=field('Количество, шт.','number',first?q.match(/(?:^|\s)(\d+)\s*(?:шт|штук)/)?.[1]||'':'',group);
        count.min='1';count.step='1';
        const line={choice,count};lines.add(line);
        if(!first) group.append(button('Убрать позицию',()=>{group.remove();lines.delete(line)}));
      }
      add(true);form.append(button('+ Ещё изделие',()=>add(false)),el('small',supply?'Появится задача в календаре. Склад спишет изделия при завершении поставки.':'Создам задание на пополнение и запись в календаре. Материалы сейчас не спишутся.'));
      apply=()=>{
        const responsible=employee.value?selected('employees',employee,name).name:'';
        const counterparty=supply&&selected('contractors',partner,name);
        const used=new Set();
        const list=Array.from(lines,({choice,count})=>{
          const row=selected(supply?'stock':'products',choice,label);
          const qty=Number(count.value);
          if(!Number.isSafeInteger(qty)||qty<1) throw Error('Количество должно быть целым и положительным.');
          if(used.has(choice.value)) throw Error('Позиция повторяется. Укажите общее количество в одной строке.');
          used.add(choice.value);
          if(supply&&!(Number(row.remaining)>=qty)) throw Error('Недостаточно изделий в выбранной партии.');
          return supply?{stockId:String(row.id),qty,productName:product(row)?.article||row.productName}:{productId:row.id,productName:row.name,qty};
        });
        const params={title:title.value.trim(),responsible,items:list};
        if(!params.title||!date.value) throw Error('Укажите название и дату.');
        if(supply) Object.assign(params,supplyTransport(date.value,carrier.value,arrival.value,freight.value));
        return supply?()=>write(()=>recordSupply({...params,date:date.value,counterparty}),renderSupplies,'Поставка создана.','supplies'):
          ()=>write(()=>recordProduction({...params,dateStart:date.value,dateEnd:date.value}),renderBatches,'Производственное задание создано.','batches');
      };
    }
    async function write(record,refresh,message,route) {
      record();
      const ok=await save(true);
      refresh();if(route!=='boards') renderCalendar();
      return [ok?message:'Не удалось подтвердить синхронизацию. Проверьте раздел перед повтором.',route];
    }
    const actions=el('div',undefined,'ai-actions');actions.append(cancel,submit);
    form.append(error,actions);
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!authorized()) return dialog.close();
      if(working||!form.isConnected) return;
      working=true;error.textContent='';
      let started=false;
      try {
        if(kind!=='sms') {
          const fields=Array.from(form.elements);
          fields.forEach(node=>node.disabled=true);
          try {
            const access=await request('status');
            if(access.employee_id!=null&&String(access.employee_id)!==author) return dialog.close();
          } finally {fields.forEach(node=>node.disabled=false)}
          if(!authorized()||!form.isConnected||!dialog.open) return;
        }
        const commit=apply();
        if(!commit) return;
        started=true;
        Array.from(form.elements).forEach(node=>node.disabled=true);
        const [result,route]=await commit();
        finish(result,route);
      } catch(e) {
        if(started) finish('Не удалось подтвердить результат. Проверьте раздел перед повтором.');
        else error.textContent=e.message;
      } finally {working=false}
    };
    form.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT') e.preventDefault()};
    body.replaceChildren(form);body.scrollTop=0;
  }
  function formatAnswer(text) {
    const lines=String(text).split(/\r?\n/), out=[];
    let headers=null;
    for(const line of lines) {
      const row=line.trim().replace(/^#{1,6}\s+|^>\s*/g,'').replace(/\*\*|__|\x60/g,'');
      if(/^\|.*\|$/.test(row)) {
        const cells=row.slice(1,-1).split('|').map(v=>v.trim());
        if(cells.every(v=>/^:?-+:?$/.test(v))) continue;
        if(!headers) {headers=cells;continue}
        out.push('• '+cells.map((c,i)=>i===0?c:(headers[i]||'')+' '+c).join(' · '));
        continue;
      }
      headers=null;
      out.push(row.replace(/^[-*]\s+/,'• '));
    }
    return out.join('\n').replace(/\n{3,}/g,'\n\n').trim();
  }
  function messageNode(m) {
    const bubble=el('div',m.content,'ai-message ai-'+m.role);
    if(m.incomplete) bubble.append(el('small','Часть данных не удалось проверить.','ai-sources'));
    if(m.sources?.length) bubble.append(el('small',m.sources.join(' · '),'ai-sources'));
    if(m.draft&&!m.draft.opened) {
      const d=m.draft, label=operations?.title(d.operation)||({supply:'Поставка',batch:'Партия',card:'Задача на доске',message:'Сообщение в чат',sms:'СМС'})[d.operation];
      if(label) bubble.append(button('Проверить · '+label,()=>{
        if(getCurrentUser()?.role!=='admin'||String(getCurrentUser().id)!==ownerId) return dialog.close();
        if(busy||d.opened) return;
        d.opened=true;
        if(operations?.title(d.operation)) return operations.editor(d.operation,d.target+' : '+d.title);
        actionEditor(d.operation,d.target+' : '+d.title);
      }));
    }
    const target=m.route&&routeButton(m.route);
    if(target) {
      const jump=button('Открыть · '+(m.route==='journal'?'Журнал движений':target.textContent.trim()),()=>{
        if(getCurrentUser()?.role!=='admin'||String(getCurrentUser().id)!==ownerId) return dialog.close();
        dialog.close();target.click();
        if(m.route==='journal') openLedger('journal');
        if(m.editor==='folder') {
          openChatFolderManager();editChatFolder('');
          if(m.initial) document.getElementById('chat_folder_name').value=m.initial.slice(0,60);
        } else if(m.editor) {
          if(m.editor==='chat_new_title') toggleChatComposer(true);
          const field=document.getElementById(m.editor);
          if(!field) return;
          const details=field.closest('details');
          if(details) details.open=true;
          if(!field.value&&m.initial) field.value=m.initial;
          field.scrollIntoView({block:'center'});field.focus();
        }
      });
      if(m.editor) jump.textContent='Открыть форму';
      jump.className='ai-jump';bubble.append(jump);
    }
    return bubble;
  }
  function renderChat() {
    body.replaceChildren();
    const log = el('div', undefined, 'ai-log'); log.setAttribute('aria-live', 'polite');
    if (!history.length) {
      log.append(el('p', 'Задайте вопрос о РУСИЧЪ или WB. Во вкладке «Действия» можно найти поручение и проверить его перед выполнением.', 'ai-notice'));
      for (const q of ['Добавь поставку','Создай партию','Напиши в общий чат: ','Напиши СМС','Добавь задачу на доску','Что сейчас в производстве?', 'Какие задачи просрочены?', 'Какие товары чаще открывали в этом месяце и какие заканчиваются?', 'Что ты умеешь?']) {
        log.append(button(q, () => { input.value = q; input.focus(); }));
      }
    }
    for (const m of history) log.append(messageNode(m));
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
      const author=ownerId;
      if(getCurrentUser()?.role!=='admin'||String(getCurrentUser().id)!==ownerId) return dialog.close();
      const local=workspaceSearch(question);
      if(local) {
        history.push({role:'user',content:question,local:true},{role:'assistant',content:local.answer,route:local.route,sources:local.sources,local:true});
        lastAnswer=local.answer;renderChat();return;
      }
      if(operations&&/^(?:все )?(?:действия|команды|список команд|поручения)$/i.test(question)) return renderTab('operations');
      const operation=operations?.intent(question);
      if(operation&&operations.available(operation)) {
        history.push({role:'user',content:question,local:true});
        operations.editor(operation,question);return;
      }
      const kind=commandKind(question);
      if(kind) {
        history.push({role:'user',content:question,local:true});
        actionEditor(kind,question);
        return;
      }
      const prior = history.filter(m=>!m.local).slice(-10).map(({role,content})=>({role,content}));
      history.push({ role: 'user', content: question }); busy = true; renderChat();
      try {
        const help=guide(question);
        const result = help || await request('chat', { question, history: prior });
        if(ownerId!==author||String(getCurrentUser()?.id)!==author) return;
        const content=formatAnswer(result.answer||'Нет ответа. Попробуйте уточнить вопрос.');
        const sources=Array.isArray(result.sources)?result.sources.filter(s=>typeof s==='string'):[];
        lastAnswer=[content,...sources].join('\n');
        history.push({role:'assistant',content,sources,route:result.route,incomplete:result.incomplete,draft:result.draft,editor:help?.editor,initial:help?.initial});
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
        if(ownerId!==author||String(getCurrentUser()?.id)!==author) return;
        history.push({ role: 'assistant', content: err.message });
        if (currentTab === 'chat') renderChat();
      } finally { busy = false; if (currentTab === 'chat') { const b = body.querySelector('.ai-compose button'); if (b) { b.disabled = false; b.textContent = 'Отправить'; } } }
    };
    if(history.length) log.scrollTop = log.scrollHeight;
    body.scrollTop=0;
  }
  async function renderTab(tab) {
    currentTab = tab;
    dialog.querySelectorAll('[data-ai-tab]').forEach(b => b.classList.toggle('active', b.dataset.aiTab === tab));
    if (tab === 'chat') { renderChat(); return; }
    if (tab === 'operations') { operations?.catalog();return; }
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
        try {
          await request('preferences', { preferences: { name: name.value, tone: tone.value, habits: habits.value } });
          dialog.querySelector('.ai-header strong').textContent=name.value.trim()||'Помощник';
          if(typeof loadChatAssistantName==='function') await loadChatAssistantName();
          notice('Настройки сохранены.');
        }
        catch (err) { notice(err.message); } finally { saveButton.disabled = false; }
      };
      body.append(button('Подключить push к моему профилю', async () => {
        const user = getCurrentUser();
        if (!user || user.role !== 'admin') return notice('Войдите как руководитель.');
        try {
          await request('link_push');
          if (!dialog.open || getCurrentUser()?.id !== user.id) return;
          if (typeof toggleRusichPush === 'function') {
            dialog.close();
            toggleRusichPush();
          } else notice('Профиль подключён. Откройте «Сообщения» и нажмите на колокольчик, чтобы подключить устройство.');
        }
        catch (err) { notice(err.message); }
      }));
    } catch (err) { body.replaceChildren(); notice(err.message); }
  }
  window.prepareAssistantQuestion = async question => {
    currentTab = 'chat';
    await launcher.onclick();
    const input = body.querySelector('.ai-compose textarea');
    if (!input || !dialog.open) return;
    input.value = question;
    input.focus();
  };
  function employeeChat(){
    const user=getCurrentUser();
    const log=el('div',undefined,'ai-messages');
    const form=el('form',undefined,'ai-compose');
    const input=el('textarea');
    input.maxLength=4000;
    input.placeholder='Спросите помощника…';
    const send=el('button','Отправить');
    send.type='submit';
    form.append(input,send);
    body.replaceChildren(log,form);
    log.append(el('div','Помогу с вопросами и текстами. Действия руководителя недоступны.','ai-message ai-assistant'));
    form.onsubmit=async event=>{
      event.preventDefault();
      const question=input.value.trim();
      if(!question||send.disabled||getCurrentUser()?.id!==user.id) return;
      input.value='';
      send.disabled=true;
      log.append(el('div',question,'ai-message ai-user'));
      const answer=el('div','Отвечаю…','ai-message ai-assistant');
      log.append(answer);
      log.scrollTop=log.scrollHeight;
      try{
        const result=await request('staff_chat',{question});
        answer.textContent=result.answer;
      }catch(error){answer.textContent=error.message;}
      finally{send.disabled=false;log.scrollTop=log.scrollHeight;}
    };
    input.focus();
  }
  launcher.onclick = async () => {
    const current=getCurrentUser();
    if(!current || !tabAllowed('ai',current)) return;
    const limited=current.role!=='admin'||(current.accessRole!=='owner'&&Array.isArray(current.tab_access));
    dialog.querySelector('.ai-tabs').style.display=limited?'none':'';
    if(limited){
      dialog.querySelector('.ai-header strong').textContent='ИИ-помощник';
      if(!dialog.open) dialog.showModal();
      return employeeChat();
    }
    if (!dialog.open) dialog.showModal();
    body.replaceChildren(el('p', 'Проверяем доступ…', 'ai-notice'));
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
    if(!tabAllowed('ai')||getCurrentUser()?.role!=='admin'||(getCurrentUser()?.accessRole!=='owner'&&Array.isArray(getCurrentUser()?.tab_access))) return;
    currentTab = 'inbox';
    if (!dialog.open) launcher.click();
    else await renderTab('inbox');
  });
})();
