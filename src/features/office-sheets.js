const officeSheets = (() => {
  const account = () => getCurrentUser()?.authUserId || getCurrentUser()?.id;
  const columns = 16;
  const rows = 60;
  const label = cell => String.fromCharCode(64 + cell.column_no) + cell.row_no;

  async function rpc(owner, op, args = {}) {
    if (!owner || account() !== owner || !tabAllowed('documents')) throw Error('DENIED');
    const sb = await initCloud();
    const response = await sb.rpc('rusich_sheet', { op, args });
    if (account() !== owner || !tabAllowed('documents')) throw Error('DENIED');
    if (response.error) throw Error(response.error.message);
    return response.data;
  }

  function button(title, click) {
    const item = document.createElement('button');
    item.className = 'action';
    item.type = 'button';
    item.textContent = title;
    item.onclick = click;
    return item;
  }

  function xlsxOperation(operation, options, transfer = []) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('src/features/office-xlsx-worker.js');
      const timer = setTimeout(() => finish(null, Error('Не удалось обработать книгу за 8 секунд.')), 8000);
      function finish(result, error) {
        clearTimeout(timer);
        worker.terminate();
        if (error) reject(error); else resolve(result);
      }
      worker.onmessage = event => finish(event.data, event.data.error ? Error(event.data.error) : null);
      worker.onerror = () => finish(null, Error('Редактор не смог обработать книгу.'));
      worker.postMessage({ operation, ...options }, transfer);
    });
  }

  function panel(title, onClose) {
    const dialog = document.createElement('dialog');
    dialog.className = 'doc-modal office-sheets';
    dialog.setAttribute('aria-label', title);
    const header = document.createElement('header');
    const heading = document.createElement('strong');
    heading.textContent = title;
    header.append(heading, button('Закрыть', () => dialog.close()));
    const body = document.createElement('section');
    const status = document.createElement('p');
    status.setAttribute('role','status');
    dialog.append(header, body, status);
    document.body.append(dialog);
    dialog.onclose = () => { onClose?.(); dialog.remove(); };
    dialog.showModal();
    return { dialog, body, status };
  }

  async function open() {
    const owner = account();
    const view = panel('Совместные таблицы');
    const title = document.createElement('input');
    title.maxLength = 150;
    title.setAttribute('aria-label', 'Название новой таблицы');
    title.placeholder = 'Название таблицы';
    const list = document.createElement('div');
    const create = button('Создать таблицу', async () => {
      if (!title.value.trim()) return title.focus();
      create.disabled = true;
      try {
        const sheet = await rpc(owner, 'create', { title: title.value.trim() });
        if (!view.dialog.open) return;
        view.dialog.close();
        await edit(owner, sheet.id, sheet.title);
      } catch {
        view.status.textContent = 'Не удалось создать таблицу.';
      } finally { create.disabled = false; }
    });
    view.body.append(title, create, list);
    try {
      const sheets = await rpc(owner, 'list');
      if (!sheets.length) list.textContent = 'Доступных таблиц пока нет.';
      for (const sheet of sheets) list.append(button(sheet.title, () => {
        view.dialog.close();
        return edit(owner, sheet.id, sheet.title);
      }));
    } catch { view.status.textContent = 'Не удалось загрузить список таблиц.'; }
  }

  async function edit(owner, id, title) {
    let interval;
    const view = panel(title, () => clearInterval(interval));
    const values = new Map(), inputs = new Map(), drafts = new Map();
    const writes = new Set();
    let permission, reading = false, fault = false;
    const toolbar = document.createElement('div');
    toolbar.className = 'row';
    const table = document.createElement('table');
    const wrap = document.createElement('div');
    wrap.className = 'office-sheet-grid';
    wrap.append(table);
    view.body.append(toolbar, wrap);
    const key = item => item.row_no + ':' + item.column_no;
    const empty = { value: '', revision: 0 };
    const put = cell => {
      const address = key(cell);
      if ((values.get(address)?.revision || 0) > cell.revision) return;
      values.set(address, cell);
      const input = inputs.get(address);
      if (input && !drafts.has(address) && !writes.has(address)) input.value = cell.value;
    };
    async function refresh() {
      if (!view.dialog.open || reading || document.hidden) return;
      reading = true;
      try {
        const sheet = await rpc(owner, 'read', {id});
        if (!view.dialog.open) return;
        if (permission !== sheet.permission) {
          permission = sheet.permission;
          inputs.forEach(input => { input.readOnly = permission === 'read'; });
          share.hidden = permission !== 'owner';
          importFile.hidden = permission === 'read';
        }
        sheet.cells.forEach(put);
        if (!fault && !writes.size) view.status.textContent = permission === 'read' ? 'Только просмотр' : 'Изменения синхронизируются';
      } catch (error) {
        if (error.message === 'DENIED') {
          clearInterval(interval);
          view.body.replaceChildren();
          view.status.textContent = 'Доступ к таблице закрыт.';
        } else view.status.textContent = 'Связь потеряна. Введённые значения остаются в открытой таблице.';
      } finally { reading = false; }
    }

    async function commit(input, cell) {
      const address = key(cell);
      if (!drafts.has(address) || writes.has(address) || input.readOnly) return;
      const draft = drafts.get(address);
      const value = input.value;
      if (value === (values.get(address) || empty).value) { drafts.delete(address); return; }
      writes.add(address);
      input.readOnly = true;
      try {
        const saved = await rpc(owner, 'cell', {id, ...cell, value, revision: draft.revision});
        drafts.delete(address);
        put(saved);
        fault = false;
        view.status.textContent = 'Сохранено · ' + label(cell);
      } catch (error) {
        fault = true;
        if (error.message === 'CELL_CHANGED') {
          try { (await rpc(owner, 'read', {id})).cells.forEach(put); } catch { /* The draft remains in the field. */ }
          if (!view.dialog.open || !inputs.get(address)?.isConnected) return;
          const current = values.get(address) || empty;
          drafts.set(address, current);
          view.status.textContent = label(cell) + ' изменили. В таблице сейчас «' + current.value.slice(0, 100) +
            '». Ваш вариант оставлен в поле. Нажмите Enter, чтобы применить его, или Escape, чтобы принять сохранённое значение.';
          input.focus();
        } else view.status.textContent = 'Ячейка не сохранилась. Оставьте таблицу открытой и повторите Enter.';
      } finally {
        writes.delete(address);
        input.readOnly = permission === 'read';
      }
    }

    async function saveRange(origin, matrix) {
      if (!['owner','edit'].includes(permission) || writes.size) return;
      const entries = matrix.flatMap((line, r) =>
        line.map((value, c) => ({row_no: origin.row_no + r, column_no: origin.column_no + c, value})));
      if (entries.some(cell => !inputs.has(key(cell)) || cell.value.length > 2000)) {
        view.status.textContent = 'Диапазон не помещается в таблицу или содержит слишком длинную ячейку.';
        return;
      }
      if (entries.some(cell => drafts.has(key(cell)) && inputs.get(key(cell)).value !== (values.get(key(cell)) || empty).value)) {
        view.status.textContent = 'Перед вставкой сохраните текущий ввод.';
        return;
      }
      const changes = entries.filter(cell => cell.value !== (values.get(key(cell)) || empty).value)
        .map(cell => ({...cell, revision: drafts.get(key(cell))?.revision ?? values.get(key(cell))?.revision ?? 0}));
      if (!changes.length) return;
      for (const cell of changes) {
        writes.add(key(cell));
        inputs.get(key(cell)).readOnly = true;
      }
      try {
        const saved = await rpc(owner, 'cells', {id,cells:changes});
        for (const cell of saved) {
          drafts.delete(key(cell));
          writes.delete(key(cell));
          put(cell);
        }
        fault = false;
        view.status.textContent = 'Ячеек сохранено · ' + saved.length;
      } catch {
        fault = true;
        view.status.textContent = 'Диапазон не сохранён. Другой сотрудник мог изменить ячейки. Проверьте таблицу и повторите вставку.';
      } finally {
        for (const cell of changes) {
          writes.delete(key(cell));
          inputs.get(key(cell)).readOnly = permission === 'read';
        }
      }
    }

    const share = button('Доступ', () => void shareSheet(owner, id, title));
    share.hidden = true;
    const history = button('История', async () => {
      const log = panel('История изменений');
      try {
        const entries = await rpc(owner, 'history', {id});
        log.body.textContent = entries.length ? '' : 'Изменений пока нет.';
        for (const entry of entries) {
          const row = document.createElement('p');
          const author = (data.employees || []).find(person => String(person.id) === String(entry.employee_id));
          row.textContent = label(entry) + ' · ' + (author?.name || 'Сотрудник') + ' · ' +
            new Date(entry.changed_at).toLocaleString('ru-RU') + ' · ' + (entry.value || 'Пусто');
          log.body.append(row);
        }
      } catch { log.status.textContent = 'Не удалось загрузить историю.'; }
    });
    const download = button('Скачать CSV', () => {
      const csv = Array.from({length: rows}, (_, r) => Array.from({length: columns}, (_, c) => {
        let value = values.get((r + 1) + ':' + (c + 1))?.value || '';
        if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
        return '"' + value.replaceAll('"','""') + '"';
      }).join(';')).join('\r\n');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['\ufeff', csv], {type:'text/csv;charset=utf-8'}));
      link.download = title.replace(/[\\/:*?"<>|]/g,'-') + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    });
    const exportFile = button('Скачать Excel', async () => {
      exportFile.disabled = true;
      try {
        const matrix = Array.from({length: rows}, (_, r) => Array.from({length: columns}, (_, c) =>
          values.get((r + 1) + ':' + (c + 1))?.value || ''));
        const saved = await xlsxOperation('write', { matrix });
        if (!view.dialog.open || account() !== owner) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([saved.data], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        }));
        link.download = title.replace(/[\\/:*?"<>|]/g,'-') + '.xlsx';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      } catch (error) { view.status.textContent = error.message; }
      finally { exportFile.disabled = false; }
    });
    const chooser = document.createElement('input');
    chooser.type = 'file';
    chooser.hidden = true;
    chooser.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const importFile = button('Импорт Excel', () => chooser.click());
    importFile.hidden = true;
    chooser.onchange = async () => {
      const file = chooser.files[0];
      chooser.value = '';
      if (!file || !['owner','edit'].includes(permission)) return;
      if (file.size > 4 * 1024 * 1024) { view.status.textContent = 'Файл Excel должен быть до 4 МБ.'; return; }
      importFile.disabled = true;
      try {
        const buffer = await file.arrayBuffer();
        const workbook = await xlsxOperation('read', { buffer }, [buffer]);
        if (!view.dialog.open || account() !== owner) return;
        const detail = workbook.additional ? ' Остальные листы книги не будут импортированы.' : '';
        if (!confirm('Импортировать значения листа «' + workbook.first + '» в текущую таблицу начиная с A1?' + detail)) return;
        await saveRange({ row_no: 1, column_no: 1 }, workbook.cells);
      } catch (error) { view.status.textContent = error.message; }
      finally { importFile.disabled = false; }
    };
    toolbar.append(share, history, chooser, importFile, exportFile, download, button('Список таблиц', () => {
      view.dialog.close();
      return open();
    }));
    const head = table.createTHead().insertRow();
    for (let c = 0; c <= columns; c++) {
      const th = document.createElement('th');
      th.textContent = c ? String.fromCharCode(64 + c) : '';
      head.append(th);
    }
    const grid = table.createTBody();
    for (let r = 1; r <= rows; r++) {
      const row = grid.insertRow();
      row.insertCell().textContent = String(r);
      for (let c = 1; c <= columns; c++) {
        const cell = { row_no: r, column_no: c };
        const address = key(cell);
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 2000;
        input.readOnly = true;
        input.setAttribute('aria-label', label(cell));
        input.onfocus = () => {
          if (!input.readOnly && !drafts.has(address)) drafts.set(address, values.get(address) || empty);
        };
        input.oninput = () => {
          if (!drafts.has(address)) drafts.set(address, values.get(address) || empty);
        };
        input.onpaste = event => {
          const text = event.clipboardData?.getData('text/plain') || '';
          if (!input.readOnly && /[\r\n\t]/.test(text)) {
            event.preventDefault();
            const matrix = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
            void saveRange(cell, matrix);
          }
        };
        input.onblur = () => {
          if (fault && drafts.has(address)) return;
          void commit(input, cell);
        };
        input.onkeydown = event => {
          if (event.key === 'Enter') { event.preventDefault(); void commit(input, cell); }
          if (event.key === 'Escape' && drafts.has(address)) {
            event.preventDefault();
            input.value = (values.get(address) || empty).value;
            drafts.delete(address);
            fault = false;
          }
        };
        row.insertCell().append(input);
        inputs.set(address, input);
      }
    }
    await refresh();
    if (view.dialog.open && view.body.isConnected) interval = setInterval(refresh, 5000);
  }

  async function shareSheet(owner, id, title) {
    const view = panel('Доступ · ' + title);
    try {
      const members = await rpc(owner, 'members', {id});
      if (!members.length) view.body.textContent = 'Других активных сотрудников нет.';
      for (const person of members) {
        const line = document.createElement('label');
        line.className = 'production-field';
        line.textContent = person.name;
        const access = document.createElement('select');
        for (const [value,name] of [['none','Нет доступа'],['read','Просмотр'],['edit','Редактирование']])
          access.add(new Option(name,value));
        access.value = person.permission || 'none';
        access.onchange = async () => {
          access.disabled = true;
          try {
            await rpc(owner, 'share', {id, employee_id:person.id, permission:access.value});
            person.permission = access.value;
            view.status.textContent = 'Доступ обновлён.';
          } catch {
            access.value = person.permission || 'none';
            view.status.textContent = 'Не удалось изменить доступ.';
          } finally { access.disabled = false; }
        };
        line.append(access);
        view.body.append(line);
      }
    } catch { view.status.textContent = 'Не удалось загрузить список сотрудников.'; }
  }
  return { open };
})();
