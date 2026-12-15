// Shared list controls keep the detailed tables available for comparison.
function renderWorkspaceCards(key, itemsHtml, emptyText) {
  const grid = document.getElementById(key + '_cards');
  if (!grid) return;
  grid.innerHTML = itemsHtml.length ? itemsHtml.join('') : `<div class="workspace-empty">${escapeHtml(emptyText)}</div>`;
  const toolbar = document.querySelector('[data-collection-tools="' + key + '"]');
  if (toolbar) filterWorkspaceCards(key, toolbar.querySelector('input').value);
}

function filterWorkspaceCards(key, query) {
  const grid = document.getElementById(key + '_cards');
  const table = document.querySelector('[data-collection-table="' + key + '"]');
  const needle = query.trim().toLocaleLowerCase('ru-RU');
  for (const element of [...(grid?.querySelectorAll('.workspace-entity') || []), ...(table?.querySelectorAll('tbody tr') || [])]) {
    element.hidden = !!needle && !element.textContent.toLocaleLowerCase('ru-RU').includes(needle);
  }
}

function setWorkspaceCollectionView(key, mode) {
  const grid = document.getElementById(key + '_cards');
  const table = document.querySelector('[data-collection-table="' + key + '"]');
  const toolbar = document.querySelector('[data-collection-tools="' + key + '"]');
  if (!grid || !table || !toolbar) return;
  grid.hidden = mode !== 'cards';
  table.hidden = mode !== 'table';
  toolbar.querySelectorAll('button').forEach(button => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  try { localStorage.setItem('rusich_view_' + key, mode); } catch {}
}

function initWorkspaceCollections() {
  for (const [key, tableId, placeholder] of [
    ['products', 'p_table', 'Поиск по названию или артикулу'],
    ['materials', 'm_table', 'Поиск материала'],
    ['stock', 'stock_table', 'Поиск готового изделия'],
    ['employees', 'employees_table', 'Поиск сотрудника'],
    ['contractors', 'contractors_table', 'Поиск контрагента'],
  ]) {
    const table = document.getElementById(tableId)?.closest('table')?.parentElement;
    if (!table || document.getElementById(key + '_cards')) continue;
    table.dataset.collectionTable = key;
    const toolbar = document.createElement('div');
    toolbar.className = 'workspace-collection-tools';
    toolbar.dataset.collectionTools = key;
    toolbar.innerHTML = `<input type="search" aria-label="${placeholder}" placeholder="${placeholder}">
      <div class="workspace-view-switch" role="group" aria-label="Вид списка">
        <button type="button" data-mode="cards">Карточки</button><button type="button" data-mode="table">Таблица</button>
      </div>`;
    const grid = document.createElement('div');
    grid.id = key + '_cards';
    grid.className = 'workspace-entity-grid';
    table.before(toolbar, grid);
    toolbar.querySelector('input').addEventListener('input', event => {
      filterWorkspaceCards(key, event.target.value);
    });
    toolbar.querySelectorAll('button').forEach(button => button.addEventListener('click', () => setWorkspaceCollectionView(key, button.dataset.mode)));
  }
  document.querySelectorAll('[data-collection-tools]').forEach(toolbar => {
    const key = toolbar.dataset.collectionTools;
    let mode = 'cards';
    try { if (localStorage.getItem('rusich_view_' + key) === 'table') mode = 'table'; } catch {}
    setWorkspaceCollectionView(key, mode);
  });
}
initWorkspaceCollections();
