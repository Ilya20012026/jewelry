// Система уведомлений
function toggleNotifications() {
  const panel = document.getElementById("notifications_panel");
  if (!panel) return;
  const button = document.getElementById("notif_bell");

  if (_notificationsPanelVisible) {
    closeNotifications(true);
  } else {
    panel.style.display = "block";
    panel.setAttribute("aria-hidden", "false");
    _notificationsPanelVisible = true;
    button?.setAttribute("aria-expanded", "true");
    renderNotifications();
  }
}

function closeNotifications(restoreFocus = false) {
  const panel = document.getElementById("notifications_panel");
  const button = document.getElementById("notif_bell");
  if (panel) {
    panel.style.display = "none";
    panel.setAttribute("aria-hidden", "true");
  }
  _notificationsPanelVisible = false;
  button?.setAttribute("aria-expanded", "false");
  if (restoreFocus) button?.focus();
}

function getUnreadCount() {
  const user = getCurrentUser();
  if (!user) return 0;
  return (data.notifications || []).filter(n => String(n.user_id) === String(user.id) && !n.is_read).length;
}

function renderNotifications() {
  const user = getCurrentUser();
  if (!user) return;

  const listEl = document.getElementById("notifications_list");
  const emptyEl = document.getElementById("notifications_empty");
  const badgeEl = document.getElementById("notif_badge");

  if (!listEl || !emptyEl || !badgeEl) return;

  const notifications = (data.notifications || [])
    .filter(n => String(n.user_id) === String(user.id))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const unreadCount = getUnreadCount();

  // Обновляем бейдж
  if (unreadCount > 0) {
    badgeEl.textContent = unreadCount > 99 ? "99+" : unreadCount;
    badgeEl.style.display = "block";
    badgeEl.setAttribute("aria-label", `${unreadCount} непрочитанных уведомлений`);
  } else {
    badgeEl.style.display = "none";
    badgeEl.removeAttribute("aria-label");
  }

  // Рендерим список
  if (notifications.length === 0) {
    listEl.innerHTML = "";
    emptyEl.style.display = "block";
    return;
  }

  emptyEl.style.display = "none";
  listEl.innerHTML = notifications.map(n => {
    const timeAgo = getTimeAgo(new Date(n.created_at));
    return `
      <div class="notification-item ${n.is_read ? '' : 'unread'}" data-id="${escapeHtml(String(n.id))}" onclick="handleNotificationClick(this.dataset.id)">
        <div class="notification-title">${escapeHtml(n.title)}</div>
        <div class="notification-text">${escapeHtml(n.text)}</div>
        <div class="notification-time">${timeAgo}</div>
      </div>
    `;
  }).join("");
}

function getTimeAgo(date) {
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "только что";
  if (diffMins < 60) return `${diffMins} мин назад`;
  if (diffHours < 24) return `${diffHours} ч назад`;
  if (diffDays < 7) return `${diffDays} дн назад`;
  return date.toLocaleDateString("ru-RU");
}

async function addNotification(userId, type, title, text, link) {
  // Проверка на пустой userId
  if (!userId) return;

  const notification = {
    id: uid(),
    user_id: userId,
    type: type,
    title: title,
    text: text,
    link: link,
    is_read: false,
    created_at: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  data.notifications = data.notifications || [];
  data.notifications.push(notification);

  // Сохраняем локально и синхронизируем
  save(true);

  // Обновляем UI
  renderNotifications();

  // Показываем toast для новых уведомлений (кроме текущего пользователя)
  const currentUser = getCurrentUser();
  if (currentUser && String(userId) === String(currentUser.id)) {
    showToast("🔔 " + title, "info");
  }
}

async function markNotificationRead(id) {
  const notification = (data.notifications || []).find(n => String(n.id) === String(id));
  if (!notification) return;

  notification.is_read = true;
  if (notification.type==='chat_mention' && typeof refreshMentionJump==='function') {
    refreshMentionJump();
    renderChats();
  }
  notification.updatedAt = new Date().toISOString();

  save(true);

  renderNotifications();
}

async function markAllNotificationsRead() {
  const user = getCurrentUser();
  if (!user) return;

  const userNotifications = (data.notifications || []).filter(n => String(n.user_id) === String(user.id) && !n.is_read);

  for (const notification of userNotifications) {
    notification.is_read = true;
    notification.updatedAt = new Date().toISOString();
  }
  if (typeof refreshMentionJump==='function') { refreshMentionJump(); renderChats(); }

  save(true);

  renderNotifications();
}

function handleNotificationClick(notifId) {
  const notification = (data.notifications || []).find(n => String(n.id) === String(notifId));
  if (!notification || String(notification.user_id)!==String(getCurrentUser()?.id)) return;
  if(notification.type==='chat_mention' && notification.link?.startsWith('chat:') && notification.link.lastIndexOf(':')>4){
    closeNotifications();
    openChat(notification.link.slice(5,notification.link.lastIndexOf(':')));
    jumpToMention(notification);
    return;
  }

  // Помечаем прочитанным
  markNotificationRead(notifId);

  // Обрабатываем ссылку
  if (notification.link) {
    const [type, id] = notification.link.split(':');
    switch (type) {
      case 'chat':
        openChat(id);
        break;
      case 'task':
        // Находим задачу и открываем календарь на её дате
        const task = (data.tasks || []).find(t => String(t.id) === String(id));
        if (task) {
          showMain('company');
          showCompanyTab('calendar');
          selectDay(task.date_start);
        }
        break;
      case 'batch':
        showMain('production');
        showTab('batches');
        scrollToLinkedRecord('batch', id);
        break;
      case 'supply':
        showMain('production');
        showTab('supplies');
        scrollToLinkedRecord('supply', id);
        break;
      case 'calendar':
        showMain('company');
        showCompanyTab('calendar');
        selectDay(id);
        break;
    }
  }

  // Закрываем панель
  toggleNotifications();
}

function scrollToLinkedRecord(type, id) {
  const attr = type === 'batch' ? (String(id).startsWith('g_') ? 'data-group-id' : 'data-batch-id') : 'data-supply-id';
  requestAnimationFrame(() => {
    const target = Array.from(document.querySelectorAll(`[${attr}]`))
      .find(element => String(element.getAttribute(attr)) === String(id));
    if (!target) {
      showToast(type === 'batch' ? 'Партия больше не найдена.' : 'Поставка больше не найдена.', 'info');
      return;
    }
    if (target.matches('details')) target.open = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('notification-target');
    setTimeout(() => target.classList.remove('notification-target'), 2200);
  });
}

// Обработчики событий для уведомлений
document.addEventListener('click', function(e) {
  const panel = document.getElementById("notifications_panel");
  const bell = document.getElementById("notif_bell");

  if (panel && bell && !panel.contains(e.target) && !bell.contains(e.target)) {
    closeNotifications();
  }
});

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && _notificationsPanelVisible) closeNotifications(true);
});
