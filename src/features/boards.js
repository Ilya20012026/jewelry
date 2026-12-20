function addBoard(draft) {
  const title = typeof draft==='string'?draft.trim():document.getElementById("board_title").value.trim();
  if (!title) return alert("Введите название доски");
  data.boards = data.boards || [];
  data.columns = data.columns || [];
  const boardId = uid();
  const now = new Date().toISOString();
  data.boards.push({ id: boardId, title: title.slice(0, 100), createdAt: now, updatedAt: now });
  ["К выполнению", "В работе", "Готово"].forEach(name => {
    data.columns.push({ id: uid(), board_id: boardId, name, createdAt: now, updatedAt: now });
  });
  if(typeof draft!=='string') document.getElementById("board_title").value = "";
  save(); renderBoards(); showToast("✅ Доска создана", "success");
}

function renderBoards() {
  const listEl = document.getElementById("boards_list");
  if (!listEl) return;

  const boards = data.boards || [];
  const search = (document.getElementById("board_search")?.value || "").trim().toLocaleLowerCase("ru");
  const allTasks = data.board_tasks || [];
  const visibleTasks = search ? allTasks.filter(task =>
    [task.title, task.note, task.responsible].some(value => String(value || "").toLocaleLowerCase("ru").includes(search))
  ) : allTasks;
  const countEl = document.getElementById("boards_task_count");
  if (countEl) countEl.textContent = search ? `Найдено задач: ${visibleTasks.length}` : `Всего задач: ${allTasks.length}`;
  if (boards.length === 0) {
    listEl.innerHTML = `<p class="hint">Пока нет досок. Создайте первую!</p>`;
    return;
  }

  const positions = new Map();
  for (const board of listEl.querySelectorAll?.('.kanban-board') || []) {
    positions.set('board:'+board.dataset.boardId, board.querySelector('.kanban-columns').scrollLeft);
    for (const col of board.querySelectorAll('.kanban-column')) {
      positions.set('column:'+col.dataset.columnId, col.querySelector('.kanban-column-cards').scrollTop);
      const input = col.querySelector('.kanban-quick-add input');
      if (input?.value || input === document.activeElement) {
        positions.set('input:'+col.dataset.columnId, {value:input.value,focused:input===document.activeElement});
      }
    }
  }
  listEl.innerHTML = boards.map(board => {
    const boardColumns = (data.columns || []).filter(column => String(column.board_id) === String(board.id));
    const boardColumnIds = new Set(boardColumns.map(column => String(column.id)));
    const boardTaskCount = visibleTasks.filter(task => boardColumnIds.has(String(task.column_id))).length;
    return `<section class="kanban-board" data-board-id="${escapeHtml(String(board.id))}">
      <header class="kanban-board-header">
        <div><h3 class="kanban-board-title">${escapeHtml(board.title || "Без названия")}</h3><span class="kanban-board-count">Задач ${boardTaskCount} · Этапов ${boardColumns.length}</span></div>
        <details class="kanban-manage">
          <summary>Настроить доску</summary>
          <div class="kanban-board-actions">
          <button class="action" onclick="addColumn(this.closest('.kanban-board').dataset.boardId)">+ Этап</button>
          <button class="action" onclick="renameBoard(this.closest('.kanban-board').dataset.boardId)" title="Переименовать доску">Переименовать</button>
          <button class="action danger" onclick="deleteBoard(this.closest('.kanban-board').dataset.boardId)">Удалить</button>
          </div>
        </details>
      </header>
      ${boardColumns.length>1 ? `<select class="kanban-jump" aria-label="Перейти к этапу" onchange="jumpBoardColumn(this)">
        <option value="">Перейти к этапу…</option>
        ${boardColumns.map(c=>`<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${visibleTasks.filter(t=>String(t.column_id)===String(c.id)).length})</option>`).join('')}
      </select>` : ''}
      <div class="kanban-columns">${renderColumns(board.id, visibleTasks)}</div>
    </section>`;
  }).join("");
  for (const board of listEl.querySelectorAll?.('.kanban-board') || []) {
    board.querySelector('.kanban-columns').scrollLeft = positions.get('board:'+board.dataset.boardId) || 0;
    for (const col of board.querySelectorAll('.kanban-column')) {
      col.querySelector('.kanban-column-cards').scrollTop = positions.get('column:'+col.dataset.columnId) || 0;
      const draft = positions.get('input:'+col.dataset.columnId);
      if (draft) {
        const input = col.querySelector('.kanban-quick-add input');
        input.value = draft.value;
        if (draft.focused) input.focus({preventScroll:true});
      }
    }
  }
}

function jumpBoardColumn(select) {
  const column = [...select.closest('.kanban-board').querySelectorAll('.kanban-column')]
    .find(el=>el.dataset.columnId===select.value);
  select.value='';
  column?.scrollIntoView({block:'nearest',inline:'start'});
}

function renderColumns(boardId, visibleTasks = data.board_tasks || []) {
  const cols = (data.columns || []).filter(c => String(c.board_id) === String(boardId));
  const isSearching = !!(document.getElementById("board_search")?.value || "").trim();
  if (cols.length === 0) return `<div class="kanban-empty"><p>У доски пока нет этапов.</p><button class="action" onclick="addColumn(this.closest('.kanban-board').dataset.boardId)">Добавить первый этап</button></div>`;

  return cols.map(c => {
    const colTasks = visibleTasks.filter(task => String(task.column_id) === String(c.id));
    const now = new Date();
    const today = localDateKey(now);
    const cardsHTML = colTasks.map(task => {
      const due = task.date || "";
      const dueClass = due && due < today ? " overdue" : "";
      const description = String(task.note || "").trim();
      const descriptionPreview = description.length > 150 ? `${description.slice(0, 150)}…` : description;
      return `<article class="kanban-task" data-task-id="${escapeHtml(String(task.id))}" draggable="true" tabindex="0" role="button"
        onclick="openTaskModal(this.dataset.taskId)"
        onkeydown="if(event.target===this&&(event.key==='Enter'||event.key===' ')){event.preventDefault();openTaskModal(this.dataset.taskId)}"
        ondragstart="startBoardTaskDrag(event,this)" ondragend="this.classList.remove('is-dragging')">
        ${task.photo ? `<img class="kanban-task-photo" src="${escapeHtml(task.photo)}" alt="Обложка задачи">` : ""}
        <strong class="kanban-task-title">${escapeHtml(task.title || "Без названия")}</strong>
        ${descriptionPreview ? `<p class="kanban-task-note">${escapeHtml(descriptionPreview)}</p>` : ""}
        <div class="kanban-task-meta">
          ${due ? `<span class="kanban-task-due${dueClass}" title="Срок выполнения">◷ ${escapeHtml(due)}</span>` : ""}
          ${task.responsible ? `<span class="kanban-task-owner">${escapeHtml(task.responsible)}</span>` : ""}
        </div>
        <div class="kanban-task-actions" onclick="event.stopPropagation()" ondragstart="event.preventDefault()">
          ${cols.length>1 ? `<select aria-label="Переместить задачу" onchange="if(this.value)moveBoardTaskToColumn(this.closest('.kanban-task').dataset.taskId,this.value)">
            <option value="">Переместить…</option>
            ${cols.filter(other=>other!==c).map(other=>`<option value="${escapeHtml(other.id)}">${escapeHtml(other.name)}</option>`).join('')}
          </select>` : ''}
          <button class="action danger" aria-label="Удалить задачу" title="Удалить задачу" onclick="event.stopPropagation();deleteBoardTask(this.closest('.kanban-task').dataset.taskId)">×</button>
        </div>
      </article>`;
    }).join("");

    return `<section class="kanban-column" data-column-id="${escapeHtml(String(c.id))}"
      ondragover="allowBoardTaskDrop(event)" ondragleave="this.classList.remove('is-drop-target')" ondrop="dropBoardTask(event,this)">
      <header class="kanban-column-header">
        <button class="kanban-column-name" onclick="renameColumn(this.closest('.kanban-column').dataset.columnId)" title="Переименовать этап">${escapeHtml(c.name)}</button>
        <span class="kanban-column-count">${colTasks.length}</span>
        <button class="kanban-column-delete" onclick="deleteColumn(this.closest('.kanban-column').dataset.columnId)" title="Удалить этап и его задачи" aria-label="Удалить этап">×</button>
      </header>
      <div class="kanban-column-cards">${cardsHTML || `<p class="kanban-empty-column">${isSearching ? "Совпадений нет" : "Перетащите сюда задачу или создайте новую"}</p>`}</div>
      <div class="kanban-quick-add"><input type="text" maxlength="160" placeholder="Новая задача…" aria-label="Название новой задачи"
        onkeydown="if(event.key==='Enter'){event.preventDefault();addBoardTask(this.closest('.kanban-column').dataset.columnId,this)}">
        <button class="action" onclick="addBoardTask(this.closest('.kanban-column').dataset.columnId,this.previousElementSibling)" aria-label="Добавить задачу">+</button>
      </div>
    </section>`;
  }).join("");
}

function addColumn(boardId,draft) {
  const name = draft??prompt("Название колонки (например, 'Новые заказы'):");
  if (!name || !name.trim()) return;
  data.columns = data.columns || [];
  data.columns.push({ id: uid(), board_id: boardId, name: name.trim(), updatedAt: new Date().toISOString() });
  save(); renderBoards(); showToast("✅ Колонка добавлена", "success");
  const column=[...(document.querySelectorAll?.('.kanban-column')||[])].find(el=>el.dataset.columnId===String(data.columns.at(-1).id));
  column?.scrollIntoView({block:'nearest',inline:'end'});
}

function renameBoard(boardId,draft) {
  const board = (data.boards || []).find(item => String(item.id) === String(boardId));
  if (!board) return;
  const title = draft??prompt("Название доски:", board.title || "");
  if (!title || !title.trim()) return;
  board.title = title.trim().slice(0, 100);
  board.updatedAt = new Date().toISOString();
  save(); renderBoards();
}

function renameColumn(columnId,draft) {
  const column = (data.columns || []).find(item => String(item.id) === String(columnId));
  if (!column) return;
  const name = draft??prompt("Название этапа:", column.name || "");
  if (!name || !name.trim()) return;
  column.name = name.trim().slice(0, 60);
  column.updatedAt = new Date().toISOString();
  save(); renderBoards();
}

function deleteBoard(boardId) {
  const cols = (data.columns || []).filter(c => String(c.board_id) === String(boardId));
  const columnIds = new Set(cols.map(column => String(column.id)));
  const taskCount = (data.board_tasks || []).filter(task => columnIds.has(String(task.column_id))).length;
  if (!confirm(`Удалить доску, её этапы и задачи (${taskCount})?`)) return;
  cols.forEach(column => {
    (data.board_tasks || []).filter(task => String(task.column_id) === String(column.id))
      .forEach(task => markDeleted(data, "board_tasks", task.id));
    markDeleted(data, "columns", column.id);
  });
  markDeleted(data, "boards", boardId);
  save(); renderBoards();
}

function deleteColumn(colId) {
  const taskCount = (data.board_tasks || []).filter(task => String(task.column_id) === String(colId)).length;
  if (!confirm(`Удалить этап и находящиеся в нём задачи (${taskCount})?`)) return;
  (data.board_tasks || []).filter(task => String(task.column_id) === String(colId))
    .forEach(task => markDeleted(data, "board_tasks", task.id));
  markDeleted(data, "columns", colId);
  save(); renderBoards();
}

function addBoardTask(columnId, inputOrTitle) {
  const input = inputOrTitle && typeof inputOrTitle !== "string" ? inputOrTitle : null;
  const title = input ? input.value.trim() : (typeof inputOrTitle === "string" ? inputOrTitle.trim() : prompt("Название задачи:"));
  if (!title || !title.trim()) return;

  recordBoardTask(columnId,title);
  if (input) input.value = "";
  save();
  renderBoards();
  showToast("✅ Задача добавлена", "success");
}

function recordBoardTask(columnId,title) {
  data.board_tasks = data.board_tasks || [];

  const newTask = {
    id: uid(), // Убедимся, что id это число (uid возвращает число)
    column_id: Number(columnId),
    title: title.trim().slice(0, 160),
    note: "",
    date: "",
    responsible: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  data.board_tasks.push(newTask);
  return newTask;
}
function deleteBoardTask(taskId) {
  if (!confirm("Удалить задачу?")) return;
  markDeleted(data, "board_tasks", taskId);
  save(); renderBoards();
}

function moveBoardTask(taskId, direction) {
  const task = (data.board_tasks || []).find(t => String(t.id) === String(taskId));
  if (!task) return;
  const currentCol = (data.columns || []).find(c => String(c.id) === String(task.column_id));
  if (!currentCol) return;
  const boardCols = (data.columns || []).filter(c => String(c.board_id) === String(currentCol.board_id));
  const currentIndex = boardCols.findIndex(c => String(c.id) === String(currentCol.id));
  let newIndex = currentIndex;
  if (direction === "right") newIndex++;
  if (direction === "left") newIndex--;
  if (newIndex < 0 || newIndex >= boardCols.length) return;
  task.column_id = boardCols[newIndex].id;
  task.updatedAt = new Date().toISOString();
  save(); renderBoards();
}

function moveBoardTaskToColumn(taskId, columnId) {
  const task = (data.board_tasks || []).find(item => String(item.id) === String(taskId));
  const target = (data.columns || []).find(item => String(item.id) === String(columnId));
  if (!task || !target || String(task.column_id) === String(target.id)) return;
  const source = (data.columns || []).find(item => String(item.id) === String(task.column_id));
  if (!source || String(source.board_id) !== String(target.board_id)) return;
  task.column_id = target.id;
  task.updatedAt = new Date().toISOString();
  save(); renderBoards();
  const moved = [...(document.querySelectorAll?.('.kanban-task') || [])].find(el=>el.dataset.taskId===String(taskId));
  moved?.scrollIntoView({block:'nearest',inline:'nearest'});
  moved?.focus({preventScroll:true});
}

function startBoardTaskDrag(event, element) {
  const taskId = element?.dataset.taskId;
  if (!taskId || !event.dataTransfer) return;
  event.dataTransfer.setData("text/plain", taskId);
  event.dataTransfer.effectAllowed = "move";
  element.classList.add("is-dragging");
}

function allowBoardTaskDrop(event) {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  event.currentTarget?.classList.add("is-drop-target");
}

function dropBoardTask(event, columnElement) {
  event.preventDefault();
  document.querySelectorAll(".kanban-column.is-drop-target").forEach(column => column.classList.remove("is-drop-target"));
  const taskId = event.dataTransfer?.getData("text/plain");
  if (taskId && columnElement?.dataset.columnId) moveBoardTaskToColumn(taskId, columnElement.dataset.columnId);
}

/* ---------- МОДАЛЬНОЕ ОКНО ЗАДАЧИ ---------- */
let _currentTaskId = null;

function openTaskModal(taskId) {
  const task = (data.board_tasks || []).find(t => String(t.id) === String(taskId));
  if (!task) return;
  _currentTaskId = taskId;
  for (const id of ['modal_task_photo','modal_task_file']) {
    const field = document.getElementById(id);
    if (field) field.value = '';
  }

  document.getElementById("modal_task_title").value = task.title || "";
  document.getElementById("modal_task_note").value = task.note || "";

  document.getElementById("modal_task_date").value = task.date || "";

  const respSelect = document.getElementById("modal_task_responsible");
  respSelect.innerHTML = '<option value="">— Без ответственного —</option>' +
    (data.employees || []).map(e => `<option value="${escapeHtml(e.name)}">${escapeHtml(e.name)}</option>`).join("");
  if (task.responsible) respSelect.value = task.responsible;

  const preview = document.getElementById("modal_task_photo_preview");
  if (task.photo) {
    preview.innerHTML = '<img src="' + escapeHtml(task.photo) + '" style="max-height:150px; border-radius:4px;">';
  } else {
    preview.innerHTML = "";
  }

  const filesList = document.getElementById("modal_task_files_list");
  if (task.files && task.files.length > 0) {
    filesList.innerHTML = task.files.map(f => '<div>📎 <a href="' + escapeHtml(f.url) + '" target="_blank">' + escapeHtml(f.name) + '</a></div>').join("");
  } else {
    filesList.innerHTML = "<span style='color:#888;'>Файлов нет</span>";
  }

  document.getElementById("task_modal").style.display = "flex";
}

function closeTaskModal() {
  _currentTaskId = null;
  document.getElementById("task_modal").style.display = "none";
}

function saveTaskFromModal() {
  if (!_currentTaskId) return;
  const task = (data.board_tasks || []).find(t => String(t.id) === String(_currentTaskId));
  if (!task) return;

  const title = document.getElementById("modal_task_title").value.trim();
  if (!title) return showToast("Введите название задачи", "error");
  task.title = title.slice(0, 160);
  task.note = document.getElementById("modal_task_note").value;
  task.date = document.getElementById("modal_task_date").value;
  task.responsible = document.getElementById("modal_task_responsible").value;
  task.updatedAt = new Date().toISOString();

  save();
  renderBoards();
  closeTaskModal();
  showToast("✅ Задача сохранена", "success");
}

async function uploadTaskPhoto(input) {
  const taskId = _currentTaskId;
  const file = input.files[0]; if (!file || !taskId) return;
  const preview = document.getElementById("modal_task_photo_preview");
  preview.innerHTML = "Загрузка...";

  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента Supabase");
    const ext = file.name.split('.').pop() || 'jpg';
    const fileName = "task_" + Date.now() + "." + ext;
    const { error } = await sb.storage.from('product-photos').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('product-photos').getPublicUrl(fileName);

    const task = (data.board_tasks || []).find(t => String(t.id) === String(taskId));
    if (task) {
      task.photo = urlData.publicUrl;
      task.updatedAt = new Date().toISOString();
      save();
      renderBoards();
      if (String(_currentTaskId) === String(taskId)) preview.innerHTML = `<img src="${escapeHtml(task.photo)}" style="max-height:150px; border-radius:4px;">`;
      showToast("✅ Фото обновлено", "success");
    }
  } catch (e) { console.error(e); showToast("❌ Ошибка загрузки фото", "error"); }
}

async function uploadTaskFile(input) {
  const taskId = _currentTaskId;
  const file = input.files[0]; if (!file || !taskId) return;
  const filesList = document.getElementById("modal_task_files_list");

  try {
    const sb = await initCloud(); if (!sb) throw new Error("Нет клиента Supabase");
    const ext = file.name.split('.').pop() || 'bin';
    const fileName = "doc_" + Date.now() + "." + ext;
    const { error } = await sb.storage.from('chat-files').upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = sb.storage.from('chat-files').getPublicUrl(fileName);

    const task = (data.board_tasks || []).find(t => String(t.id) === String(taskId));
    if (task) {
      task.files = task.files || [];
      task.files.push({ url: urlData.publicUrl, name: file.name });
      task.updatedAt = new Date().toISOString();
      save();
      if (String(_currentTaskId) === String(taskId)) filesList.innerHTML = task.files.map(f => `<div>📎 <a href="${escapeHtml(f.url)}" target="_blank">${escapeHtml(f.name)}</a></div>`).join("");
      showToast("✅ Файл прикреплен", "success");
    }
  } catch (e) { console.error(e); showToast("❌ Ошибка загрузки файла", "error"); }
}

function sendTaskToCalendar() {
  if (!_currentTaskId) return;
  const task = (data.board_tasks || []).find(t => String(t.id) === String(_currentTaskId));
  if (!task) return;

  const dateVal = document.getElementById("modal_task_date").value || localDateKey();
  const respVal = document.getElementById("modal_task_responsible").value;

  const title = document.getElementById("modal_task_title").value.trim().slice(0,160);
  if (!title) return showToast("Введите название задачи", "warn");
  const note = document.getElementById("modal_task_note").value;
  if (data.tasks?.some(t => !t.done && t.type === "task" && t.title === title && t.date_start === dateVal &&
      (t.responsible || "") === respVal && (t.note || "") === note) &&
      !confirm("Такая задача уже есть в календаре на эту дату. Добавить ещё одну?")) return;
  const newTask = {
    id: uid(),
    type: "task",
    title,
    date_start: dateVal,
    date_end: dateVal,
    responsible: respVal,
    note,
    done: false,
    updatedAt: new Date().toISOString()
  };

  data.tasks = data.tasks || [];
  data.tasks.push(newTask);
  save();
setTimeout(() => { renderCalendar(); }, 150);
  showToast("📅 Задача отправлена в календарь на " + dateVal, "success");
}
