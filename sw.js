const CACHE_NAME = 'jewelry-v100';
const FILES_TO_CACHE = [
  './',
  './index.html',
  './src/vendor/supabase-2.120.1/supabase.js',
  './src/styles.css',
  './src/workspace.css',
  './src/ai-assistant.css',
  './src/workspace-navigation.js',
  './src/features/workspace-cards.js',
  './src/features/workspace-sections.js',
  './src/bootstrap.js',
  './src/features/production-preview.js',
  './src/features/batch-return.js',
  './src/pwa.js',
  './src/native-shell.js',
  './src/views/production.html',
  './src/views/company.html',
  './src/views/contractors.html',
  './src/views/service.html',
  './src/views/modals.html',
  './src/domain/accounting.js',
  './src/domain/wb-ledger.js',
  './src/features/core.js',
  './src/features/offline-drafts.js',
  './src/features/offline-workspace.js',
  './src/features/app-auth.js',
  './src/features/calendar.js',
  './src/features/personal-calendar.js',
  './src/features/chat-pins.js',
  './src/features/documents.js',
  './src/features/chats.js',
  './src/features/message-editor.js',
  './src/features/mobile-push.js',
  './src/features/personal-settings.js',
  './src/features/assistant-operations.js',
  './src/features/ai-assistant.js',
  './src/features/live-video.js',
  './src/features/chat-workspace.js',
  './src/features/voice-messages.js',
  './src/features/boards.js',
  './src/features/notifications.js',
  './src/features/section-navigation.js',
  './src/features/employees.js',
  './src/features/app-navigation.js',
  './src/features/catalog.js',
  './src/features/material-appearance.js',
  './src/features/batches.js',
  './src/features/individual-orders.js',
  './src/features/ledger.js',
  './src/features/inventory.js',
  './src/features/marketplace.js',
  './src/features/wb-order-feed.js',
  './src/features/private-wb-analytics.js',
  './src/features/app-init.js',
  './src/features/contractors.js',
  './src/features/shifts.js',
  './src/features/marketplace-details.js',
  './src/features/supplies.js',
  './src/features/finance-periods.js',
  './src/vendor/sheetjs-0.20.3/xlsx.mini.min.js',
  './src/features/shift-actions.js',
  './src/features/startup.js',
  './db.js',
  './cloud.js',
  './autosync.js',
  './manifest.json'
];

self.addEventListener('message', event => {
  if (event.data === 'rusich:push-check') event.ports[0]?.postMessage({push:!!self.registration.pushManager});
  if (event.data === 'rusich:version') event.ports[0]?.postMessage(CACHE_NAME);
});

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => Promise.all(FILES_TO_CACHE.map(async path => {
      // Use a fresh CDN key per release, but keep canonical paths for offline use.
      const url = new URL(path, self.registration.scope);
      url.searchParams.set('release', CACHE_NAME);
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok || response.redirected ||
          (path.endsWith('.js') && !/javascript|ecmascript/i.test(response.headers.get('content-type')||'')) ||
          (path.endsWith('.css') && !/text\/css/i.test(response.headers.get('content-type')||'')))
        throw new Error('Не удалось обновить ' + path);
      await cache.put(path, response);
    }))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k.startsWith('jewelry-v') && k !== CACHE_NAME).map(k => caches.delete(k))
    ))
  );
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch (_) {}
  event.waitUntil((async () => {
    let shown=false;
    try {
      await self.registration.showNotification(payload.title || 'РУСИЧЪ', {
        body: payload.body || 'Новое уведомление',
        icon: new URL('icon-192.png', self.registration.scope).href,
        data: { link: typeof payload.link === 'string' ? payload.link : '' }
      });
      shown=true;
    } finally {
      if (payload.testId) {
        const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
        for (const tab of tabs) if (tab.url.startsWith(self.registration.scope))
          tab.postMessage({type:'rusich-push-test',id:payload.testId,shown});
      }
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const chatId = event.notification.data?.chatId;
  const link = event.notification.data?.link || (chatId ? 'chat:' + chatId : '');
  if (!link) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(windowClient => windowClient.url.startsWith(self.registration.scope));
    if (client) {
      await client.focus();
      client.postMessage({ type: 'open-rusich-push', link });
    } else {
      const url = new URL(self.registration.scope);
      url.searchParams.set('rusichPush', link);
      await self.clients.openWindow(url.href);
    }
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === new URL('./refresh.html', self.registration.scope).pathname) return;
  // Use one version of the app shell for installed shortcuts and notification links.
  const root = new URL(self.registration.scope);
  if (!url.pathname.startsWith(root.pathname)) return;
  // Keep API responses out of Cache Storage even with a same-origin gateway.
  if (/^(auth|rest|realtime|storage|functions)\/v1(?:\/|$)/.test(url.pathname.slice(root.pathname.length))) return;
  if (event.request.mode === 'navigate' && (url.pathname === root.pathname || url.pathname === root.pathname + 'index.html')) {
    event.respondWith(caches.match('./index.html', {cacheName:CACHE_NAME}).then(page=>page || fetch(event.request)));
    return;
  }

  event.respondWith(
    caches.match(event.request, { cacheName: CACHE_NAME }).then(cached =>
      cached || fetch(event.request).then(response => {
        if (event.request.method === 'GET' && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return response;
      }).catch(() => event.request.mode === 'navigate'
        ? caches.match('./index.html', { cacheName: CACHE_NAME })
        : new Response('', { status: 503, statusText: 'Offline' }))
    )
  );
});
