/* ============================================================
   СИСТЕМА КОНТРАГЕНТОВ
   ============================================================ */
async function addCategory() {
    const user = getCurrentUser();
    if (!user || user.role !== 'admin') {
        showToast('Только администратор может добавлять категории', 'error');
        return;
    }

    const name = document.getElementById("category_name").value.trim();
    if (!name) {
        showToast('Введите название категории', 'warn');
        return;
    }

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const newCategory = {
            name: name
        };

               const { data: newCategoryRow, error } = await sb
            .from('contractor_categories')
            .insert(newCategory)
            .select()
            .single();

        if (error) throw error;

        // Добавляем в локальные данные
        if (!data.contractor_categories) data.contractor_categories = [];
        data.contractor_categories.push(newCategoryRow);

        document.getElementById("category_name").value = "";
        save();
        renderCategories();
        showToast('✅ Категория добавлена', 'success');

    } catch (error) {
        console.error('Ошибка добавления категории:', error);
        showToast('❌ Ошибка добавления категории: ' + error.message, 'error');
    }
}

async function addContractor() {
    const user = getCurrentUser();
    if (!user || user.role !== 'admin') {
        showToast('Только администратор может добавлять контрагентов', 'error');
        return;
    }

    const name = document.getElementById("contractor_name").value.trim();
    const category_id = document.getElementById("current_category_id").value;
    const address = document.getElementById("contractor_address").value.trim();
    const phone = document.getElementById("contractor_phone").value.trim();
    const status = document.getElementById("contractor_status").value;
    const email = document.getElementById("contractor_email").value.trim();
    const contact_person = document.getElementById("contractor_contact_person").value.trim();
    const inn = document.getElementById("contractor_inn").value.trim();
    const notes = document.getElementById("contractor_notes").value.trim();

    if (!name) {
        showToast('Введите название контрагента', 'warn');
        return;
    }

    if (!category_id) {
        showToast('Категория не выбрана', 'warn');
        return;
    }

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const newContractor = {
            name: name,
            category_id: category_id,
            address: address,
            phone: phone,
            status: status,
            email: email,
            contact_person: contact_person,
            inn: inn,
            notes: notes
        };

                const { data: newContractorRow, error } = await sb
            .from('contractors')
            .insert(newContractor)
            .select()
            .single();

        if (error) throw error;

        // Добавляем в локальные данные
        if (!data.contractors) data.contractors = [];
        data.contractors.push(newContractorRow);

        // Очищаем форму
        document.getElementById("contractor_name").value = "";
        document.getElementById("contractor_address").value = "";
        document.getElementById("contractor_phone").value = "";
        document.getElementById("contractor_status").value = "active";
        document.getElementById("contractor_email").value = "";
        document.getElementById("contractor_contact_person").value = "";
        document.getElementById("contractor_inn").value = "";
        document.getElementById("contractor_notes").value = "";
        // Не очищаем current_category_id, чтобы можно было добавлять несколько контрагентов в одну категорию

        save();
        renderContractorsInCategory();
        showToast('✅ Контрагент добавлен', 'success');

    } catch (error) {
        console.error('Ошибка добавления контрагента:', error);
        showToast('❌ Ошибка добавления контрагента: ' + error.message, 'error');
    }
}

async function renderCategories() {
    const listEl = document.getElementById("categories_list");
    if (!listEl) return;

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const { data: categories, error } = await sb
            .from('contractor_categories')
            .select(`
                *,
                contractors (id)
            `)
            .order('name');

        if (error) throw error;

        // Сохраняем в локальные данные
        data.contractor_categories = categories || [];

        const unassigned = (data.contractors || []).filter(c => !c.category_id);
        const groups = [...data.contractor_categories];
        if (unassigned.length) groups.push({id:'',name:'Без категории',contractors:unassigned});
        if (!groups.length) {
            listEl.innerHTML = '<p class="hint">Категорий пока нет. Добавьте первую!</p>';
            return;
        }

        const user = getCurrentUser();
        const isAdminUser = user && user.role === 'admin';

        listEl.innerHTML = groups.map(category => {
            const contractorsCount = category.contractors ? category.contractors.length : 0;
            const deleteButton = isAdminUser && category.id ? `
                <button class="action danger master-hidden" onclick="deleteCategory('${category.id}')" style="padding: 4px 8px; font-size: 12px;">× Удалить</button>
            ` : '';

            return `
                <div class="card" style="margin-bottom: 12px; cursor: pointer;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <h4 style="margin: 0; flex: 1;" data-id="${escapeHtml(category.id)}" data-name="${escapeHtml(category.name)}" onclick="openCategory(this.dataset.id, this.dataset.name)">${escapeHtml(category.name)}</h4>
                        ${deleteButton}
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <span style="font-size: 12px; color: #666;">
                            ${contractorsCount} контрагентов
                        </span>
                        <button class="action" data-id="${escapeHtml(category.id)}" data-name="${escapeHtml(category.name)}" onclick="openCategory(this.dataset.id, this.dataset.name)" style="padding: 4px 12px; font-size: 12px;">Открыть</button>
                    </div>
                </div>
            `;
        }).join('');

    } catch (error) {
        console.error('Ошибка загрузки категорий:', error);
        listEl.innerHTML = '<p class="hint" style="color: #c53030;">Ошибка загрузки категорий</p>';
    }
}

let contractorRequest = 0;
async function renderContractors(categoryId = _currentCategoryId) {
    const request = ++contractorRequest;
    const tableEl = document.getElementById("contractors_table");
    if (!tableEl) return;

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const query = sb
            .from('contractors')
            .select(`
                *,
                contractor_categories (name)
            `);

        const { data: rows, error } = await query.order('name');
        if (request !== contractorRequest) return;
        if (error) throw error;

        // Справочник общий для поставок, помощника и резервной копии.
        data.contractors = rows || [];
        const contractors = categoryId == null ? data.contractors :
            data.contractors.filter(row => String(row.category_id ?? '') === String(categoryId));

        if (!contractors || contractors.length === 0) {
            if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('contractors', [], 'В категории пока нет контрагентов');
            tableEl.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; padding: 40px; color: #888;">
                        Контрагентов не найдено
                    </td>
                </tr>
            `;
            return;
        }

        const sortedContractors = [...contractors].sort(sortByArticle);
        if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('contractors', sortedContractors.map(c => `
          <article class="workspace-entity">
            <div class="entity-heading"><span class="entity-symbol">◈</span><div><h4>${escapeHtml(c.name)}</h4><small>${c.status === 'active' ? 'Активный' : c.status === 'inactive' ? 'Неактивный' : 'Заблокирован'}</small></div></div>
            <div class="entity-meta"><span>Контакт</span><b>${escapeHtml(c.contact_person || '—')}</b></div>
            <div class="entity-meta"><span>Телефон</span><b>${escapeHtml(c.phone || '—')}</b></div>
            <div class="entity-meta"><span>Email</span><b>${escapeHtml(c.email || '—')}</b></div>
            ${getCurrentUser()?.role === 'admin' ? `<div class="entity-actions"><button class="action" onclick="editContractor('${escapeHtml(c.id)}')">Редактировать</button>
            <button class="action danger" onclick="deleteContractor('${escapeHtml(c.id)}')">Удалить</button></div>` : ''}
          </article>`), 'В категории пока нет контрагентов');
        tableEl.innerHTML = sortedContractors.map(contractor => {
            const category = contractor.contractor_categories;
            const statusClass = contractor.status === 'active' ? 'badge-done' :
                              contractor.status === 'inactive' ? 'badge-wait' : 'badge-active';
            const statusText = contractor.status === 'active' ? 'Активный' :
                             contractor.status === 'inactive' ? 'Неактивный' : 'Заблокирован';

            const user = getCurrentUser();
            const isAdmin = user && user.role === 'admin';
            const actionButtons = isAdmin ? `
                <button class="action master-hidden" onclick="editContractor('${contractor.id}')" style="padding: 4px 8px; font-size: 12px;">✏️</button>
                <button class="action danger master-hidden" onclick="deleteContractor('${contractor.id}')" style="padding: 4px 8px; font-size: 12px;">×</button>
            ` : '';

            return `
                <tr>
                    <td>${escapeHtml(contractor.name)}</td>
                    <td>${escapeHtml(contractor.contact_person) || '—'}</td>
                    <td>${escapeHtml(contractor.phone) || '—'}</td>
                    <td>${escapeHtml(contractor.email) || '—'}</td>
                    <td><span style="padding: 2px 8px; border-radius: 4px; font-weight: bold; color: white; background: ${contractor.status === 'active' ? '#2f855a' : contractor.status === 'inactive' ? '#b7791f' : '#c53030'};">${statusText}</span></td>
                    <td style="display: flex; gap: 4px;">${actionButtons}</td>
                </tr>
            `;
        }).join('');

    } catch (error) {
        if (typeof renderWorkspaceCards === 'function') renderWorkspaceCards('contractors', [], 'Не удалось загрузить контрагентов');
        console.error('Ошибка загрузки контрагентов:', error);
        tableEl.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 40px; color: #c53030;">
                    Ошибка загрузки контрагентов
                </td>
            </tr>
        `;
    }
}

async function loadCategoriesToSelects() {
    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const { data: categories, error } = await sb
            .from('contractor_categories')
            .select('*')
            .order('name');

        if (error) throw error;

        data.contractor_categories = categories || [];

        // Заполняем все селекты с категориями
        const categorySelects = ['filter_category'];

        categorySelects.forEach(selectId => {
            const select = document.getElementById(selectId);
            if (select) {
                const currentValue = select.value;
                select.innerHTML = `
                    <option value="">Все категории</option>
                    ${(categories || []).map(cat => `
                        <option value="${cat.id}">${escapeHtml(cat.name)}</option>
                    `).join('')}
                `;
                if (currentValue) select.value = currentValue;
            }
        });

    } catch (error) {
        console.error('Ошибка загрузки категорий для селектов:', error);
    }
}

let _currentCategoryId = null;
let _currentCategoryName = null;

async function openCategory(categoryId, categoryName) {
    _currentCategoryId = categoryId;
    _currentCategoryName = categoryName;
    document.querySelector('#contractors-list-view details').hidden = !categoryId;

    // Записываем ID категории в скрытое поле
    document.getElementById('current_category_id').value = categoryId;

    // Скрываем список категорий, показываем список контрагентов
    document.getElementById('contractors-categories-view').style.display = 'none';
    document.getElementById('contractors-list-view').style.display = 'block';

    // Устанавливаем заголовок
    document.getElementById('current_category_title').textContent = `Контрагенты в категории: ${categoryName}`;

    // Загружаем контрагентов этой категории
    await renderContractors(categoryId);
}

function backToCategories() {
    // Возвращаемся к списку категорий
    document.getElementById('contractors-categories-view').style.display = 'block';
    document.getElementById('contractors-list-view').style.display = 'none';
    _currentCategoryId = null;
    _currentCategoryName = null;
}

async function renderContractorsInCategory() {
    if (_currentCategoryId == null) return;
    await renderContractors(_currentCategoryId);
}

async function deleteCategory(categoryId) {
    const user = getCurrentUser();
    if (!user || user.role !== 'admin') {
        showToast('Только администратор может удалять категории', 'error');
        return;
    }

    if (!confirm('Удалить эту категорию? Все контрагенты в ней останутся без категории.')) return;

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        // PostgreSQL clears category_id in the same transaction as the deletion.
        const { error } = await sb
            .from('contractor_categories')
            .delete()
            .eq('id', categoryId).select('id').single();

        if (error) throw error;

        // Обновляем локальные данные
        for (const row of data.contractors || []) {
            if (String(row.category_id) === String(categoryId)) row.category_id = null;
        }
        data.contractor_categories = (data.contractor_categories || []).filter(c => String(c.id) !== String(categoryId));
        save();

        renderCategories();

        // Обновляем селект контрагентов в форме поставки, если находимся на вкладке поставок
        const suppliesTab = document.getElementById('supplies');
        if (suppliesTab && suppliesTab.classList.contains('active')) {
            const categorySelect = document.getElementById("sup_category");
            if (categorySelect && categorySelect.value === categoryId) {
                categorySelect.value = '';
            }
            await loadContractorsToSupplySelect(null);
        }
        showToast('✅ Категория удалена', 'success');

    } catch (error) {
        console.error('Ошибка удаления категории:', error);
        showToast('❌ Ошибка удаления категории: ' + error.message, 'error');
    }
}

async function deleteContractor(contractorId) {
    const user = getCurrentUser();
    if (!user || user.role !== 'admin') {
        showToast('Только администратор может удалять контрагентов', 'error');
        return;
    }

    if (!confirm('Удалить этого контрагента?')) return;

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const { error } = await sb
            .from('contractors')
            .delete()
            .eq('id', contractorId).select('id').single();

        if (error) throw error;

        // Удаляем из локальных данных
        data.contractors = (data.contractors || []).filter(c => String(c.id) !== String(contractorId));
        save();

        renderContractorsInCategory();

        // Обновляем селект контрагентов в форме поставки, если находимся на вкладке поставок
        const suppliesTab = document.getElementById('supplies');
        if (suppliesTab && suppliesTab.classList.contains('active')) {
            const categorySelect = document.getElementById("sup_category");
            if (categorySelect) {
                await loadContractorsToSupplySelect(categorySelect.value);
            }
        }
        showToast('✅ Контрагент удален', 'success');

    } catch (error) {
        console.error('Ошибка удаления контрагента:', error);
        showToast('❌ Ошибка удаления контрагента: ' + error.message, 'error');
    }
}


async function editContractor(contractorId) {
    const contractor = data.contractors.find(c => String(c.id) === String(contractorId));
    if (!contractor) {
        showToast('Контрагент не найден', 'error');
        return;
    }

    const category = document.getElementById('edit_contractor_category');
    category.replaceChildren(new Option('Без категории', ''), ...(data.contractor_categories || [])
        .map(row => new Option(row.name, row.id)));
    if (contractor.category_id && !Array.from(category.options).some(o => o.value === String(contractor.category_id)))
        category.add(new Option('Текущая категория', contractor.category_id));
    category.value = contractor.category_id || '';
    // Заполняем поля модального окна
    document.getElementById('edit_contractor_id').value = contractor.id;
    document.getElementById('edit_contractor_name').value = contractor.name || '';
    document.getElementById('edit_contractor_address').value = contractor.address || '';
    document.getElementById('edit_contractor_phone').value = contractor.phone || '';
    document.getElementById('edit_contractor_email').value = contractor.email || '';
    document.getElementById('edit_contractor_contact_person').value = contractor.contact_person || '';
    document.getElementById('edit_contractor_inn').value = contractor.inn || '';
    document.getElementById('edit_contractor_status').value = contractor.status || 'active';
    document.getElementById('edit_contractor_notes').value = contractor.notes || '';

    // Открываем модальное окно
    document.getElementById('contractor_modal').style.display = 'flex';
}

function closeContractorModal() {
    document.getElementById('contractor_modal').style.display = 'none';
    // Очищаем поля
    document.getElementById('edit_contractor_id').value = '';
    document.getElementById('edit_contractor_name').value = '';
    document.getElementById('edit_contractor_address').value = '';
    document.getElementById('edit_contractor_phone').value = '';
    document.getElementById('edit_contractor_email').value = '';
    document.getElementById('edit_contractor_contact_person').value = '';
    document.getElementById('edit_contractor_inn').value = '';
    document.getElementById('edit_contractor_status').value = 'active';
    document.getElementById('edit_contractor_notes').value = '';
}

async function saveContractorFromModal() {
    if (getCurrentUser()?.role !== 'admin') return showToast('Нужны права руководителя', 'warn');
    const contractorId = document.getElementById('edit_contractor_id').value;
    if (!contractorId) return showToast('Ошибка: ID контрагента не найден', 'error');

    const contractor = data.contractors.find(c => String(c.id) === String(contractorId));
    if (!contractor) return showToast('Контрагент не найден', 'error');

    const updatedContractor = {
        category_id: document.getElementById('edit_contractor_category').value || null,
        name: document.getElementById('edit_contractor_name').value.trim(),
        address: document.getElementById('edit_contractor_address').value.trim(),
        phone: document.getElementById('edit_contractor_phone').value.trim(),
        email: document.getElementById('edit_contractor_email').value.trim(),
        contact_person: document.getElementById('edit_contractor_contact_person').value.trim(),
        inn: document.getElementById('edit_contractor_inn').value.trim(),
        status: document.getElementById('edit_contractor_status').value,
        notes: document.getElementById('edit_contractor_notes').value.trim()
    };

    if (!updatedContractor.name) return showToast('Введите название контрагента', 'warn');

    try {
        const sb = await initCloud();
        if (!sb) throw new Error('Нет подключения к Supabase');

        const { error } = await sb.from('contractors').update(updatedContractor).eq('id', contractorId).select('id').single();
        if (error) throw error;

        const latest = data.contractors.find(row => String(row.id) === String(contractorId));
        if (latest) Object.assign(latest, updatedContractor);
        save();
        closeContractorModal();
        if (typeof renderContractorsInCategory === 'function') renderContractorsInCategory();
        else if (typeof renderContractors === 'function') renderContractors();

        showToast('✅ Данные контрагента обновлены', 'success');
    } catch (error) {
        console.error('Ошибка сохранения контрагента:', error);
        showToast('❌ Ошибка сохранения: ' + error.message, 'error');
    }
}


// --- СИСТЕМА СМЕН ---

// 1. Сохранение настроек
