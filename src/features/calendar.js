let _calYear = new Date().getFullYear();
let _calMonth = new Date().getMonth();
let _calSelectedDay = null;
const MONTH_NAMES = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];

function onTaskTypeChange() {
  const selector = document.getElementById("task_type");
  if (selector.dataset?.privacy==='personal' && selector.value!=='personal' &&
      ['task_title','task_note'].some(id=>document.getElementById(id)?.value) &&
      !confirm('Название и комментарий будут видны коллегам после добавления. Перейти к общему плану?')) {
    selector.value='personal';
  }
  const type=selector.value;
  if(selector.dataset) selector.dataset.privacy=type;
  const productSel = document.getElementById("task_product");
  const qtyInput = document.getElementById("task_qty");
  const repeat = document.getElementById("task_repeat");
  const personal = type === 'personal';
  const responsible = document.getElementById('task_responsible');
  if (responsible) responsible.hidden = responsible.disabled = personal;
  const hint = document.getElementById('calendar_plan_hint');
  if (hint) {
    hint.textContent = personal ? '🔒 Только вы видите эту задачу. Для сохранения нужен интернет.' : 'Пополнение и новая позиция автоматически создадут партию в производстве.';
    hint.classList?.toggle('personal-hint',personal);
  }
  const add = document.getElementById('calendar_add');
  if (add) add.textContent = personal ? 'Добавить личную' : 'ДОБАВИТЬ';
  repeat.disabled = type !== "task" && !personal;
  repeat.title = repeat.disabled ? "Производственный план создаёт одну партию" : "";
  if (repeat.disabled) repeat.value = "none";
  if (type === "task" || personal) {
    productSel.style.display = "none"; qtyInput.style.display = "none";
  } else {
    productSel.style.display = "inline-block"; qtyInput.style.display = "inline-block";
    const selected = productSel.value;
    productSel.innerHTML = '<option value="">Выберите изделие</option>' + data.products.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${p.article ? " ("+escapeHtml(p.article)+")" : ""}</option>`).join("");
    productSel.value = selected;
  }
}

function changeMonth(delta) {
  _calMonth += delta;
  if (_calMonth > 11) { _calMonth = 0; _calYear++; }
  if (_calMonth < 0)  { _calMonth = 11; _calYear--; }
  _calSelectedDay = null;
  document.getElementById("day_tasks_card").style.display = "none";
  renderCalendar();
}

function calendarMarker(task) {
  if (task.done) return 'dot-done';
  if (task.type==='personal') return 'dot-personal';
  if (task.type==='restock') return 'dot-restock';
  if (task.type==='new_item') return 'dot-new';
  if (task.type==='production_task') return 'dot-production';
  if (task.type==='supply_task') return 'dot-supply';
  return task.repeat && task.repeat!=='none' ? 'dot-regular' : 'dot-task';
}

function calendarDays(year,month,length) {
  const days=[];
  const maxDots=3;
  for(let d=1;d<=length;d++){
    const date=localDateKey(new Date(year,month,d));
    const tasks=calendarTasksForDay(date).sort((a,b)=>Number(!!a.done)-Number(!!b.done)||
      String(a.date_start).localeCompare(String(b.date_start))||
      String(b.date_end||'').localeCompare(String(a.date_end||''))||
      String(a.id).localeCompare(String(b.id)));

    const single=[], ranges=[];
    for(const task of tasks){
      if ((task.repeat && task.repeat!=='none') || !(task.date_end>task.date_start)) single.push(task);
      else if(d===1 || new Date(year,month,d).getDay()===1 || date===task.date_start) ranges.push(task);
    }
    days.push({date,ranges,dots:single.slice(0,maxDots),count:tasks.length,extra:Math.max(0,single.length-maxDots)});
  }
  return days;
}

function calendarPeriods(entries) {
  if(!entries.length) return '';
  const short=date=>Number(date.slice(8))+' '+['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'][Number(date.slice(5,7))-1];
  const items=entries.filter(item=>item.lane<2).map(({task,date,start,end,lane})=>{
    const from=task.date_start, to=task.date_end;
    const period=from.slice(0,7)===to.slice(0,7)?Number(from.slice(8))+'–'+short(to):short(from)+' – '+short(to);
    const title=escapeHtml(task.title||task.product_name||'Без названия');
    return '<button type="button" class="cal-period '+calendarMarker(task)+(from<date?' carry':'')+'" style="grid-column:'+start+'/'+(end+1)+';--lane:'+lane+'" aria-label="'+title+' '+escapeHtml(period)+'" data-task="'+escapeHtml(String(task.id))+'" data-open="'+date+'" data-until="'+escapeHtml(to)+'" title="'+title+'">'+
      '<span class="cal-name">'+title+'</span><b>'+escapeHtml(period)+'</b></button>';
  });
  return items.join('');
}

function openCalendarDay(date) {
  selectDay(date);
  const panel=document.getElementById('day_tasks_card');
  if(panel && panel.getBoundingClientRect().top>window.innerHeight-135)
    panel.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}

function calendarTaskNoun(n){
  if(n%100>=11 && n%100<=14) return 'задач';
  return n%10===1?'задача':n%10>=2 && n%10<=4?'задачи':'задач';
}

function bindCalendarPreview(grid) {
  grid.closePreview?.();
  let active, popup, timer;
  function close(){
    clearTimeout(timer);
    active=null;
    popup?.remove();
    popup=null;
    window.removeEventListener('scroll',onScroll,true);
    window.removeEventListener('resize',close);
    document.removeEventListener('keydown',onKey);
  }
  function onScroll(e){ if(!popup?.contains(e.target)) close(); }
  function onKey(e){ if(e.key==='Escape') close(); }
  function show(cell){
    if(!cell.isConnected || !cell.getClientRects().length) return close();
    const date=cell.dataset.date;
    const tasks=calendarTasksForDay(date);
    if(!tasks.length) return;
    popup=document.createElement('div');
    popup.className='cal-preview';
    popup.setAttribute('role','tooltip');
    const day=parseLocalDateKey(date);
    const heading=day.toLocaleDateString('ru-RU',{day:'numeric',month:'long'});
    const weekday=day.toLocaleDateString('ru-RU',{weekday:'long'});
    popup.innerHTML='<header><strong>'+heading+'</strong><span>'+tasks.length+' '+calendarTaskNoun(tasks.length)+'</span><small>'+weekday+'</small></header>'+tasks.map(task=>{
      const name=escapeHtml(task.title||task.product_name||'Без названия');
      const short=value=>parseLocalDateKey(value)?.toLocaleDateString('ru-RU',{day:'numeric',month:'short'})||value;
      const range=task.date_end>task.date_start && (!task.repeat || task.repeat==='none')
        ? '<small>'+escapeHtml((task.date_start.slice(0,7)===task.date_end.slice(0,7)?Number(task.date_start.slice(8)):short(task.date_start))+'–'+short(task.date_end))+'</small>':'';
      return '<div><i class="dot '+calendarMarker(task)+'"></i><span>'+name+range+'</span></div>';
    }).join('');
    document.body.append(popup);
    const r=cell.getBoundingClientRect();
    const x=r.right+popup.offsetWidth<innerWidth-8?r.right:r.left-popup.offsetWidth;
    popup.style.left=Math.max(4,x)+'px';
    popup.style.top=Math.max(6,Math.min(r.top,innerHeight-popup.offsetHeight-8))+'px';
    popup.onmouseleave=e=>{if(!cell.contains(e.relatedTarget)) close();};
    popup.onclick=()=>{close();openCalendarDay(date);};
    window.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',close);
    document.addEventListener('keydown',onKey);
  }
  grid.closePreview=close;
  grid.onpointermove=e=>{
    if(e.pointerType!=='mouse' || !matchMedia('(hover:hover) and (min-width:801px)').matches) return;
    const cell=e.target.closest('[data-date]') || calendarCellAt(e.target.closest('.cal-period'),e.clientX);
    if(active===cell) return;
    close();
    if(cell){
      active=cell;
      timer=setTimeout(()=>show(cell),220);
    }
  };
  grid.onpointerleave=e=>{if(!popup?.contains(e.relatedTarget)) close();};
}

function calendarCellAt(period,x){
  return period && Array.from(period.parentElement.querySelectorAll('[data-date]')).find(el=>{
    const rect=el.getBoundingClientRect();
    return x>=rect.left && x<=rect.right;
  });
}

function renderCalendar() {
  const title = document.getElementById("calendar_title");
  if (!title) return;
  title.textContent = MONTH_NAMES[_calMonth] + " " + _calYear;
  const grid = document.getElementById("calendar_grid");
  if (!grid) return;

  const firstDay = new Date(_calYear, _calMonth, 1);
  const startWeekday = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(_calYear, _calMonth + 1, 0).getDate();
  const today = new Date();
  const todayStr = localDateKey(today);

  let html = "";
  ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].forEach(d => { html += `<div class="day-name">${d}</div>`; });

  const days=calendarDays(_calYear,_calMonth,daysInMonth);
  let week=[],ends=[];
  days.forEach(({date,dots,count,extra},i)=>{
    const weekday=(startWeekday+i)%7;
    if(i===0 || weekday===0){
      week=[];
      ends=[];
      const last=Math.min(days.length-1,i+6-weekday);
      for(let j=i;j<=last;j++){
        for(const task of days[j].ranges){
          const start=weekday+1+j-i;
          let end=start;
          while(end<weekday+1+last-i && days[j+end-start+1].date<=task.date_end) end++;
          let lane=ends.findIndex(col=>col<start);
          if(lane<0) lane=ends.length;
          ends[lane]=end;
          week.push({task,date:days[j].date,start,end,lane});
        }
      }
      html+='<div class="cal-week">';
    }
    const hidden=week.filter(item=>item.lane>=2 && item.start<=weekday+1 && item.end>=weekday+1).length;
    const today=date===todayStr, selected=date===_calSelectedDay;
    const label=t=>escapeHtml(t.title||t.product_name||'Без названия');
    const marks=dots.map(t=>'<span class="dot '+calendarMarker(t)+'" title="'+label(t)+'"></span>').join('');
    const more=extra+hidden;
    const noun=calendarTaskNoun(more);
    const aria=new Date(_calYear,_calMonth,i+1).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})+
      ', задач '+count+(more?', ещё '+more+' скрыто':'');
    html+='<div role="button" tabindex="0" style="grid-column:'+(weekday+1)+'" data-date="'+date+'" aria-label="'+aria+'" aria-pressed="'+selected+'" '+
      (today?'aria-current="date" ':'')+'class="day'+(today?' today':'')+(selected?' selected':'')+'">'+
      '<span class="day-number">'+(i+1)+'</span>'+
      '<span class="cal-foot"><span class="dots">'+marks+'</span>'+
      (more?'<span class="cal-extra">+'+more+'<span> '+noun+'</span></span>':'')+
      '</span></div>';

    if(weekday===6 || i===days.length-1){
      html+=calendarPeriods(week)+'</div>';
      week=[];
    }
  });
  const focusDate=grid.contains(document.activeElement)?document.activeElement.dataset.date:null;
  grid.innerHTML=html;
  bindCalendarPreview(grid);
  const preview=event=>{
    const period=event.target.closest('.cal-period');
    for(const cell of grid.querySelectorAll('[data-date]')){
      cell.classList.toggle('in-period',!!period && cell.dataset.date>=period.dataset.open && cell.dataset.date<=period.dataset.until);
    }
  };
  grid.onmouseover=grid.onfocusin=preview;
  grid.onmouseleave=grid.onfocusout=()=>preview({target:grid});
  grid.onclick=event=>{
    grid.closePreview();
    const period=event.target.closest('.cal-period');
    if(period){
      const cell=event.detail && calendarCellAt(period,event.clientX);
      selectDay(cell?.dataset.date||period.dataset.open);
      const entry=Array.from(document.querySelectorAll('#day_tasks_list [data-task]')).find(el=>el.dataset.task===period.dataset.task);
      entry?.focus({preventScroll:true});
      entry?.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
      return;
    }
    const day=event.target.closest('[data-date]');
    if(day) openCalendarDay(day.dataset.date);
  };
  grid.onkeydown=event=>{
    if(event.target.dataset.date && (event.key==='Enter'||event.key===' ')){
      event.preventDefault();
      openCalendarDay(event.target.dataset.date);
    }
  };
  if(focusDate) grid.querySelector('[data-date="'+focusDate+'"]')?.focus({preventScroll:true});
}

function calendarTasksForDay(dateStr) {
  const own = typeof personalCalendar==='undefined' ? [] : personalCalendar.rows();
  return getTasksForDay(dateStr, (data.tasks || []).concat(own));
}

function getTasksForDay(dateStr, source=data.tasks || []) {
  const targetDate = parseLocalDateKey(dateStr);
  if (!targetDate) return [];
  const targetDayOfWeek = targetDate.getDay(); // 0 (воскресенье) - 6 (суббота)
  const targetDayOfMonth = targetDate.getDate(); // 1-31

  return source.filter(t => {
    const start = t.date_start;
    const end = t.date_end || t.date_start;

    // Если задача без повторения - проверяем вхождение в диапазон
    if (!t.repeat || t.repeat === 'none') {
      return dateStr >= start && dateStr <= end;
    }

    // Если дата начала задачи еще не наступила - пропускаем
    if (dateStr < start) return false;

    // Для еженедельных повторений
    if (t.repeat === 'weekly') {
      const startDate = parseLocalDateKey(start);
      if (!startDate) return false;
      const startDayOfWeek = startDate.getDay();
      return targetDayOfWeek === startDayOfWeek;
    }

    // Для ежемесячных повторений
    if (t.repeat === 'monthly') {
      const startDate = parseLocalDateKey(start);
      if (!startDate) return false;
      const startDayOfMonth = startDate.getDate();
      return targetDayOfMonth === startDayOfMonth;
    }

    return false;
  }).map(t => {
    // Создаем копию задачи для этой даты с правильным флагом выполнения
    const taskCopy = {...t};

    // Для регулярных задач определяем выполнение по массиву дат
    if (t.repeat && t.repeat !== 'none') {
      if (t.completed_dates && t.completed_dates.includes(dateStr)) {
        taskCopy.done = true;
      } else {
        taskCopy.done = false;
      }
    }
    // Для обычных задач оставляем исходный флаг done

    return taskCopy;
  });
}

function selectDay(dateStr) {
  const day = parseLocalDateKey(dateStr);
  if (!day) return;
  _calMonth = day.getMonth();
  _calYear = day.getFullYear();
  _calSelectedDay = dateStr;
  renderCalendar();
  renderDayTasks(dateStr);
}

function renderDayTasks(dateStr) {
  const card = document.getElementById("day_tasks_card");
  const title = document.getElementById("day_tasks_title");
  const list = document.getElementById("day_tasks_list");
  if (!card || !list) return;

  const tasks = calendarTasksForDay(dateStr);
  const [y, m, d] = dateStr.split("-");
  title.textContent = `${d}.${m}.${y} · Задачи (${tasks.length})`;

  if (tasks.length === 0) {
    list.innerHTML = `<p class="hint">На этот день задач нет.</p>`;
  } else {
    list.innerHTML = tasks.map(t => {
      let typeLabel = t.type==='personal' ? "🔒 ЛИЧНАЯ" : "ЗАДАЧА";
      if (t.type === "restock")  { typeLabel = "ПОПОЛНЕНИЕ"; }
      if (t.type === "new_item") { typeLabel = "НОВАЯ ПОЗИЦИЯ"; }
      if (t.type === "production_task") { typeLabel = "ПРОИЗВОДСТВО"; }
      if (t.type === "supply_task") { typeLabel = "ПОСТАВКА"; }
      const done = t.done ? "text-decoration:line-through;opacity:0.5;" : "";
      let repeatText = "";
      if (t.repeat && t.repeat !== "none") {
        if (t.repeat === "monthly") repeatText = " (Регулярно: каждый месяц)";
        else if (t.repeat === "weekly") repeatText = " (Регулярно: каждую неделю)";
      }

      // Определяем текст кнопки в зависимости от типа задачи и статуса
      let buttonText = '';
      const linked = isSupplyPlan(t);
      if (linked) {
        buttonText = `<button class="action" onclick="showMain('production');showTab('supplies')">К поставкам</button>`;
      } else if (t.repeat && t.repeat !== 'none') {
        // Для регулярных задач показываем "Выполнено" или "Вернуть" в зависимости от статуса для этой даты
        buttonText = !t.done ?
          `<button class="action ok" onclick="toggleTaskDone('${t.id}', '${dateStr}')">✔ Выполнено</button>` :
          `<button class="action" onclick="toggleTaskDone('${t.id}', '${dateStr}')">↩ Вернуть</button>`;
      } else {
        // Для обычных задач используем старую логику
        buttonText = !t.done ?
          `<button class="action ok" onclick="toggleTaskDone('${t.id}')">✔ Выполнено</button>` :
          `<button class="action" onclick="toggleTaskDone('${t.id}')">↩ Вернуть</button>`;
      }

      return `<div class="stage" tabindex="-1" data-task="${escapeHtml(String(t.id))}" style="${done}">
        <div class="stage-title"><span class="dot ${calendarMarker(t)}"></span> ${typeLabel}: ${escapeHtml(t.title || t.product_name || "Без названия")}${repeatText} ${t.qty ? " × " + t.qty + " шт" : ""}</div>
        <div class="stage-info">${t.date_start}${t.date_end && t.date_end !== t.date_start ? " — " + t.date_end : ""} ${t.responsible ? " • Ответственный: " + escapeHtml(t.responsible) : ""}</div>
        ${t.note ? `<div class="stage-info">💬 ${escapeHtml(t.note)}</div>` : ""}
        ${t.batch_created ? `<div class="stage-info">📦 Партия создана в производстве</div>` : ""}
        <div class="row" style="margin-top:8px"> ${t.type==='personal'?'':`<button class="action" data-link="${escapeHtml(t.id)}" data-title="${escapeHtml(t.title || t.product_name)}" onclick="openTaskChat(this.dataset.link, this.dataset.title)">💬 Обсудить</button>`} ${buttonText} ${linked ? '' : `<button class="action danger ${t.type==="personal"?"":"master-hidden"}" data-id="${escapeHtml(t.id)}" onclick="delTask(this.dataset.id)">× Удалить</button>`} </div>
      </div>`;
    }).join("");
  }
  card.style.display = "block";
}

function addTask() {
  const type = document.getElementById("task_type").value;
  const title = document.getElementById("task_title").value.trim();
  const dateStart = document.getElementById("task_date_start").value;
  let dateEnd = document.getElementById("task_date_end").value;
  const responsible = document.getElementById("task_responsible").value;
  const repeat = (type === "task" || type === "personal") ? document.getElementById("task_repeat").value : "none";
  const note = document.getElementById("task_note").value.trim();

  if (!dateStart) return alert("Укажите дату начала");
  if (!dateEnd) dateEnd = dateStart;
  if (dateEnd < dateStart) return alert("Дата окончания не может быть раньше начала");
  if ((type === "task" || type === "personal") && !title) return alert("Введите название задачи");
  if (type==='personal') {
    if (repeat!=='none' && dateStart!==dateEnd) return alert('Для повтора выберите только дату начала.');
    if (title.length>300 || note.length>4000) return alert('До 300 символов в названии и до 4000 в комментарии.');
    return personalCalendar.add({title, note, date_start:dateStart, date_end:dateEnd, repeat});
  }

  let productId = null, productName = null, qty = null;
  if (type === "restock" || type === "new_item") {
    productId = document.getElementById("task_product").value;
    const product = data.products.find(p => String(p.id) === String(productId));
    if (!product) return alert("Выберите изделие");
    productName = product.name;
    qty = +document.getElementById("task_qty").value || 0;
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 2147483647) return alert("Укажите целое количество изделий больше нуля");
  }

  data.tasks = data.tasks || [];
  const task = {
    id: uid(), type, title: title || (productName ? `${productName} × ${qty}` : ""),
    product_id: productId, product_name: productName, qty,
    date_start: dateStart, date_end: dateEnd, responsible, repeat, note,
    batch_created: false, batch_id: null, done: false,
    updatedAt: new Date().toISOString(),
  };
  data.tasks.push(task);

  // Уведомление ответственному
  if (task.responsible && task.responsible.trim() !== "") {
    const responsibleEmp = (data.employees || []).find(e => e.name === task.responsible);
    const currentUser = getCurrentUser();
    if (responsibleEmp && currentUser && String(responsibleEmp.id) !== String(currentUser.id)) {
      addNotification(
        responsibleEmp.id,
        'task_assigned',
        'Новая задача назначена',
        `Вас назначили ответственным в задаче "${task.title}" на ${task.date_start}`,
        `task:${task.id}`
      );
    }
  }

  ["task_title","task_date_start","task_date_end","task_note","task_qty"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  document.getElementById("task_repeat").value = "none";

  save(true); renderCalendar();
  if (_calSelectedDay === dateStart) renderDayTasks(dateStart);
  showToast("✅ План добавлен", "success");
}

function isSupplyPlan(task) {
  return task?.type === 'supply_task' && task.supplyId != null &&
    (data.supplies || []).some(row => String(row.id) === String(task.supplyId));
}

function delTask(id) {
  if (String(id).startsWith('private:')) return personalCalendar.change(id,null,true);
  if (isSupplyPlan(data.tasks.find(row => String(row.id) === String(id))))
    return showToast("Измените связанную поставку в разделе «Поставки»", "info");
  if (!confirm("Удалить план?")) return;
  markDeleted(data, "tasks", id);
  save(true); renderCalendar();
  if (_calSelectedDay) renderDayTasks(_calSelectedDay);
}

function toggleTaskDone(id, dateStr = null) {
  if (String(id).startsWith('private:')) return personalCalendar.change(id,dateStr,false);
  const t = (data.tasks || []).find(x => String(x.id) === String(id));
  if (!t) return;

  if (isSupplyPlan(t)) return showToast("Статус изменится при завершении поставки", "info");
  // Для регулярных задач используем массив выполненных дат
  if (t.repeat && t.repeat !== 'none') {
    if (!dateStr) {
      // Если дата не передана, используем текущую выбранную дату
      dateStr = _calSelectedDay;
    }
    if (!dateStr) return alert("Не удалось определить дату для выполнения");

    // Инициализируем массив выполненных дат, если его нет
    if (!t.completed_dates) t.completed_dates = [];

    // Проверяем, выполнена ли задача для этой даты
    const index = t.completed_dates.indexOf(dateStr);
    if (index >= 0) {
      // Удаляем дату из массива (отмечаем как невыполненную)
      t.completed_dates.splice(index, 1);
    } else {
      // Добавляем дату в массив (отмечаем как выполненную)
      t.completed_dates.push(dateStr);
    }

    t.updatedAt = new Date().toISOString();
  } else {
    // Для обычных задач используем старую логику
    t.done = !t.done;
    t.updatedAt = new Date().toISOString();
    const chat = (data.chats || []).find(c => String(c.linked_id) === String(t.id));
    if (chat) {
      if (t.done) { chat.archived = true; showToast("📦 Чат задачи перенесён в архив", "success"); }
      else { chat.archived = false; }
      chat.updatedAt = new Date().toISOString();
    }

    // НОВОЕ: Уведомление руководителям о выполнении задачи
    if (t.done) {
      const currentUser = getCurrentUser();
      if (currentUser) {
        const admins = (data.employees || []).filter(e => e.role === 'admin');
        admins.forEach(admin => {
          if (String(admin.id) !== String(currentUser.id)) {
            addNotification(
              admin.id,
              'task_completed',
              'Задача выполнена',
              `${currentUser.name} выполнил(а) задачу "${t.title || 'Без названия'}"`,
              `task:${t.id}`
            );
          }
        });
      }
    }
  }

  save(true); renderCalendar();
  if (_calSelectedDay) renderDayTasks(_calSelectedDay);
}

const invalidScheduledRecipes=new Map();
function checkScheduledTasks() {
  if (!data.tasks || !data.batches) return;
  const now = new Date();
  const msk = new Date(now.getTime() + (3 * 60 * 60 * 1000) + (now.getTimezoneOffset() * 60 * 1000));
  const today = localDateKey(msk);
  let created = 0;

  for (const task of data.tasks) {
    if (task.type !== "restock" && task.type !== "new_item") continue;
    if (task.done || task.batch_created || task.batch_id) continue;
    if (!task.date_start || task.date_start > today) continue;
    if (!task.product_id || !Number.isSafeInteger(Number(task.qty)) || task.qty <= 0 || task.qty > 2147483647) continue;

    const product = data.products.find(p => String(p.id) === String(task.product_id));
    if (!product) continue;
    const problem=typeof batchRecipeError==='function' && batchRecipeError(product,task.qty);
    if(problem) {
      if(invalidScheduledRecipes.get(task.id)!==problem) showToast('Партия по плану не запущена. '+problem,'error');
      invalidScheduledRecipes.set(task.id,problem);
      continue;
    }
    invalidScheduledRecipes.delete(task.id);

    const batch = {
      id: uid(), productId: product.id, productName: product.name, qty: Number(task.qty),
      created: new Date().toLocaleString(), stage: 1,
      stages: { 1:{done:false,waxUsed:null}, 2:{done:false,opokaId:null}, 3:{done:false,cycleId:null}, 4:{done:false,metalUsed:null,metalReturned:null}, 5:{done:false}, 6:{done:false}, 7:{done:false}, 8:{done:false} },
      stageCosts: {}, totalCost: 0, fromTaskId: task.id,
    };
    if(typeof batchRecipe==='function') batch.stages[1].recipe=batchRecipe(product);
    data.batches.push(batch);
    task.batch_created = true; task.batch_id = batch.id; task.updatedAt = new Date().toISOString();
    created++;
  }
  if (created > 0) {
    save(true); renderBatches();
    if (_calSelectedDay) renderDayTasks(_calSelectedDay);
    showToast(`📦 Создано партий по плану: ${created}`, "success");
  }
}

function renderResponsibleSelect() {
  const sel = document.getElementById("task_responsible");
  if (!sel) return;
  const list = data.employees || [];
  const selected = sel.value;
  sel.innerHTML = `<option value="">— Ответственный —</option>` + list.map(e => `<option value="${escapeHtml(e.name)}">${escapeHtml(e.name)}${e.role ? " ("+escapeHtml(e.role)+")" : ""}</option>`).join("");
  if (selected) sel.value = selected;
}

/* ЧАТ */
