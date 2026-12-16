async function initApp() {
  try {
    // Shift prompt decisions wait until the first cloud sync has had a chance
    // to confirm whether today's shift already exists on another device.
    window.__shiftPromptSyncState = 'pending';
    let loaded = await migrateFromLocalStorage();
    if (!loaded) loaded = await loadData();
    data = loaded || JSON.parse(JSON.stringify(EMPTY_DATA));
    ensureDeletedStruct(data);
    stampUpdatedAt(data);
    const appAuthorized = await restoreRusichAppSession();
    checkSession();
    if (!appAuthorized) return;
    renderAll();
    if (typeof renderIndividualOrderMaterialSelect === 'function') renderIndividualOrderMaterialSelect();
    if (typeof renderIndividualOrders === 'function') renderIndividualOrders();
    if (typeof loadIndividualOrdersCloud === 'function') loadIndividualOrdersCloud();

    (async () => {
      try {
        const sb = await initCloud();
        if (sb) {
          const { data: remoteChats } = await sb.from('chats').select('*');
          const { data: remoteParts } = await sb.from('chat_participants').select('*');
          const { data: remoteCategories } = await sb.from('contractor_categories').select('*');
          const { data: remoteContractors } = await sb.from('contractors').select('*');
          const remoteDeleted = await pullDeleted();
          const deleted = remoteDeleted.ok ? remoteDeleted.data : (data.deleted || {});

          if (remoteChats) data.chats = remoteChats.filter(row => !(deleted.chats || []).includes(syncRowKey('chats', row)));
          if (remoteParts) data.chat_participants = remoteParts.filter(row => !(deleted.chat_participants || []).includes(syncRowKey('chat_participants', row)));
          if (remoteCategories) data.contractor_categories = remoteCategories;
          if (remoteContractors) data.contractors = remoteContractors;

          renderChats();
        }
      } catch(e) { console.error("Ошибка загрузки данных:", e); }
    })();

    renderEmployees();
    checkScheduledTasks();
    renderResponsibleSelect();
    renderCalendar();
    onTaskTypeChange();

    window.__scheduleAutosync = () => scheduleAutosync(() => data, (d) => { data = d; });
    setCloudIndicator(navigator.onLine ? 'online' : 'offline');
    // Показываем экран после локальной загрузки; облачная синхронизация идёт дальше в фоне.
    checkSession();

    initRealtime((table, payload) => {
      console.log(`Realtime-событие для таблицы ${table}`);
      const eventRow = payload?.new || payload?.old;
      const eventId = eventRow ? syncRowKey(table, eventRow) : null;
      if (payload && eventId != null) {
        if (!data[table]) data[table] = [];
        const idx = data[table].findIndex(x => syncRowKey(table, x) === String(eventId));
        if (payload.eventType === 'DELETE') {
          if (typeof markDeleted === 'function' && typeof AUTOSYNC_TABLES !== 'undefined' && AUTOSYNC_TABLES.includes(table)) {
            markDeleted(data, table, eventId);
            if (window.__scheduleAutosync) window.__scheduleAutosync();
          } else if (idx >= 0) data[table].splice(idx, 1);
        } else if (payload.new) {
          if (idx >= 0) data[table][idx] = payload.new;
          else data[table].push(payload.new);
        }
      }
      if (table === 'chat_reads') renderChats();
      if (table === 'chats') renderChats();
      if (table === 'board_tasks') renderBoards();
      if (table === 'messages' || table === 'chat_participants') {
        if (table === 'messages' && payload?.eventType === 'INSERT') notifyIncomingChatMessage(payload.new);
        if (typeof _currentChatId !== 'undefined' && _currentChatId) { renderChatMessages(_currentChatId); renderChatParticipants(_currentChatId); }
        renderChats();
      }
          if (table === 'notifications') {
        renderNotifications();

        // Показываем всплывашку, если пришло новое уведомление для нас
        if (payload.eventType === 'INSERT' && payload.new) {
          const currentUser = getCurrentUser();
          if (currentUser && String(payload.new.user_id) === String(currentUser.id)) {
            showToast("🔔 " + (payload.new.title || "Новое уведомление"), "info");
          }
        }
      }
      if (table === 'tasks') { renderCalendar(); if (typeof _calSelectedDay !== 'undefined' && _calSelectedDay) renderDayTasks(_calSelectedDay); }
      if (['batches', 'groups', 'employees'].includes(table)) { renderBatches(); renderBatchResponsibleSelect(); }
      if (['materials', 'products', 'cycles', 'opokas'].includes(table)) { renderMaterials(); renderProducts(); renderCycles(); renderOpokas(); renderAllMaterialSelects(); renderBatchProductSelect(); }
      if (['contractor_categories', 'contractors'].includes(table)) {
          if (typeof renderCategories === 'function') renderCategories();
          if (typeof renderContractors === 'function') renderContractors();
          if (typeof loadCategoriesToSelects === 'function') loadCategoriesToSelects();
      }
      if (table === 'stock' || table === 'archive') { renderStock(); renderArchive(); }
    });

    setTimeout(async () => {
      try {
        if (navigator.onLine) {
          await runAutosync(() => data, (d) => { data = d; renderAll(); });
          if (typeof refreshWbArchiveFromCloud === 'function') await refreshWbArchiveFromCloud();
          if (typeof openPendingRusichPush === 'function') openPendingRusichPush();
        }
      } catch (error) {
        console.warn('Первая синхронизация не завершилась; смена проверяется по локальным данным:', error.message);
      } finally {
        // Release the queued decision exactly once, whether online or offline.
        window.__shiftPromptSyncState = 'ready';
        const user = getCurrentUser();
        const today = localDateKey();
        const existingShift = user && (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && ['active', 'closed', 'passing'].includes(s.status));
        if (existingShift) {
          const prompt = document.getElementById('shift_start_modal');
          if (prompt) prompt.style.display = 'none';
        } else if (user && typeof checkShiftStart === 'function') {
          checkShiftStart();
        }
      }
    }, 0);

    setInterval(() => { checkScheduledTasks(); }, 60000);

    // Realtime delivers new messages immediately; this low-frequency fetch
    // remains as a reconnect/fallback path. Avoid polling Postgres every 1.5 s.
    setInterval(async () => {
      if (typeof _currentChatId !== 'undefined' && _currentChatId && navigator.onLine) {
        try {
          const sb = await initCloud(); if (!sb) return;
          const { data: latestMessages, error } = await sb.from('messages').select('*').eq('chat_id', _currentChatId).order('created_at', { ascending: false }).limit(50);
          if (!error && latestMessages) {
            latestMessages.reverse(); let hasNew = false;
            latestMessages.forEach(msg => {
              const exists = (data.messages || []).find(m => String(m.id) === String(msg.id));
              if (!exists) { data.messages.push(msg); hasNew = true; notifyIncomingChatMessage(msg); }
            });
            if (hasNew) { renderChatMessages(_currentChatId); renderChats(); setTimeout(() => { renderChatMessages(_currentChatId); }, 100); }
          }
        } catch (e) { console.error('❌ Ошибка таймера чата:', e); }
      }
    }, 15000);

    // Загружаем категории контрагентов при старте
    if (typeof loadCategoriesToSelects === 'function') {
        await loadCategoriesToSelects();
    }
    if (typeof loadCategoriesToSupplySelect === 'function') {
        await loadCategoriesToSupplySelect();
    }

    console.log("✅ Приложение запущено.");
    if (typeof importWbFbsOrders === 'function') {
      importWbFbsOrders();
      setInterval(importWbFbsOrders, 5 * 60 * 1000);
    }

  } catch (e) {
    console.error("Критическая ошибка инициализации:", e);
    showToast("⚠️ Ошибка облака, работаем локально", "warn");
    window.__shiftPromptSyncState = 'ready';
    checkSession();
  }
}
