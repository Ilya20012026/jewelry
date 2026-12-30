async function initApp() {
  try {
    // Shift prompt decisions wait until the first cloud sync has had a chance
    // to confirm whether today's shift already exists on another device.
    window.__shiftPromptSyncState = 'pending';
    if (typeof offlineWorkspace!=='undefined' && await offlineWorkspace.beforeInit()) return;
    let loaded = await migrateFromLocalStorage();
    if (!loaded) loaded = await loadData();
    data = loaded || JSON.parse(JSON.stringify(EMPTY_DATA));
    ensureDeletedStruct(data);
    if (!data._syncBase && loaded && !await dbGet('pre-v2')) {
      const checkpoint = syncCopy(loaded);
      for (const employee of checkpoint.employees || []) delete employee.pin;
      await dbSet('pre-v2',checkpoint);
    }
    const appAuthorized = await restoreRusichAppSession();
    checkSession();
    if (!appAuthorized) return;
    void personalCalendar.start();
    renderAll();
    renderEmployees();

    // Only schedule production from a successfully synchronized calendar.
    const afterSync = d => {
      data = d;
      if (typeof offlineWorkspace!=='undefined')
        void offlineWorkspace.remember(d,getCurrentUser()).catch(()=>{});
      renderAll();
      if(_currentChatId)renderChatMessages(_currentChatId);
      if (getCurrentUser()) checkScheduledTasks();
    };
    window.__scheduleAutosync = () => {
      if (getCurrentUser()) scheduleAutosync(() => data, afterSync);
    };
    setCloudIndicator(navigator.onLine ? 'online' : 'offline');
    // Показываем экран после локальной загрузки; облачная синхронизация идёт дальше в фоне.
    checkSession();

    initRealtime((table, payload) => {
      console.log(`Realtime-событие для таблицы ${table}`);
      if (table === 'deleted' || table === 'contractors' || table === 'contractor_categories' || ATOMIC_TABLES.has(table)) {
        if (table==='notifications' && payload?.eventType==='INSERT' && String(payload.new?.user_id)===String(getCurrentUser()?.id)) {
          showToast('🔔 '+payload.new.title,'info');
        }
        window.__scheduleAutosync?.();
        return;
      }
      if(table==='messages' && ['UPDATE','DELETE'].includes(payload?.eventType)){
        const row=payload.eventType==='DELETE'?payload.old:payload.new;
        if(row?.id && (payload.eventType==='DELETE'||data.messages?.some(m=>m.id===row.id))){
          applyMessageChange(row.id,payload.eventType==='DELETE'?null:row);
          window.__scheduleAutosync?.();
          return;
        }
      }
      if(table==='messages'&&payload?.new?.id && (data.deleted?.messages||[]).includes(payload.new.id))return;
      const eventRow = payload?.eventType === 'DELETE' ? payload.old : payload.new;
      const eventId = eventRow ? syncRowKey(table, eventRow) : null;
      if (payload && eventId != null) {
        const original = data._syncBase?.[table]?.find(r=>syncRowKey(table,r) === eventId);
        const here = data[table]?.find(r=>syncRowKey(table,r) === eventId);
        if (here && !syncEqual(original,here)) {
          window.__scheduleAutosync?.();
          return;
        }
        if (data._syncBase?.[table]) {
          data._syncBase[table] = data._syncBase[table].filter(r=>syncRowKey(table,r)!==eventId);
          if (payload.eventType !== 'DELETE') data._syncBase[table].push(syncCopy(payload.new));
        }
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
        renderChats();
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
          await runAutosync(() => data, afterSync);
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

    setInterval(() => {
      if (navigator.onLine && getCurrentUser() && (data.tasks || []).some(t =>
        ['new_item','restock'].includes(t.type) && !t.done && !t.batch_created && t.product_id && t.date_start <= localDateKey()))
        window.__scheduleAutosync?.();
    }, 60000);
    // Fallback for tables outside the Realtime publication and dropped events.
    setInterval(() => {
      if (!document.hidden && navigator.onLine && getCurrentUser()) window.__scheduleAutosync?.();
    }, 120000);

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
              if((data.deleted?.messages||[]).includes(msg.id))return;
              const exists = (data.messages || []).find(m => String(m.id) === String(msg.id));
              if(exists && msg.edit_version>(exists.edit_version||0))applyMessageChange(msg.id,msg);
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
      const refreshFbs = () => {
        if (!document.hidden && getCurrentUser()) importWbFbsOrders();
      };
      setInterval(refreshFbs, 30000);
      document.addEventListener('visibilitychange', refreshFbs);
      window.addEventListener('online', refreshFbs);
    }

  } catch (e) {
    console.error("Критическая ошибка инициализации:", e);
    showToast(e.message, 'error');
    if (!window.__scheduleAutosync) return;
    window.__shiftPromptSyncState = 'ready';
    checkSession();
  }
}
