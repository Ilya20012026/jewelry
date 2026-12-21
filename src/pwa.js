// Updates never write to employee data or reload an active workspace.
(() => {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const initial = sw.controller;
  const bridge = document.documentElement.hasAttribute('data-update-bridge');
  let phase = 'starting', registration, checking, version = '', pending = false;
  let lastCheck = 0, message = 'Проверить обновления';
  const controls = () => document.querySelectorAll('[data-release-check]');
  function paint(text = message) {
    message = text;
    for (const button of controls()) {
      button.hidden = false;
      button.textContent = [version, text].filter(Boolean).join(' · ');
      button.setAttribute('aria-label', button.textContent);
      button.title = button.textContent;
    }
  }
  function bind() {
    controls().forEach(b => b.addEventListener('click', () => check(true)));
    paint();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  function identify(worker) {
    if (!worker) return;
    const channel = new MessageChannel();
    const timeout = setTimeout(() => channel.port1.close(), 3000);
    channel.port1.onmessage = event => {
      clearTimeout(timeout);
      channel.port1.close();
      if (worker === sw.controller && /^jewelry-v[0-9]+$/.test(event.data)) {
        version = event.data.slice(8);
        paint();
      }
    };
    try { worker.postMessage('rusich:version', [channel.port2]); } catch {}
  }
  identify(initial);

  function untouchedLogin() {
    const form = document.getElementById('app_auth_form');
    return form?.getClientRects().length && document.getElementById('login_setup')?.hidden &&
      document.getElementById('login_profile_link')?.hidden && !location.hash && !location.search &&
      !document.getElementById('login_submit')?.disabled && !form.contains(document.activeElement) &&
      !Array.from(form.querySelectorAll('input')).some(input => input.value);
  }
  function activated() {
    if (bridge || phase === 'leaving' || !sw.controller) return;
    if (!initial || initial === sw.controller) return identify(sw.controller);
    pending = true;
    const starting = phase === 'starting' && !Array.from(document.querySelectorAll('#app_auth_form input')).some(input=>input.value);
    if (starting || untouchedLogin()) {
      phase = 'leaving';
      location.reload(); // keep the entire invitation fragment in this tab
      return;
    }
    const note = 'Обновление готово. Сохраните работу и откройте приложение заново.';
    paint(note);
    if (typeof showToast === 'function') showToast(note, 'info');
  }
  sw.addEventListener('controllerchange', activated);

  function installed(worker) {
    if (!worker) return Promise.resolve();
    paint('Скачиваем обновление…');
    return new Promise((resolve,reject) => {
      const changed = () => {
        if (!['activated','redundant'].includes(worker.state)) return;
        worker.removeEventListener('statechange',changed);
        if (worker.state === 'activated') resolve();
        else reject(Error('installation failed'));
      };
      worker.addEventListener('statechange',changed);
      changed();
    });
  }
  function check(manual = false) {
    if (pending) {
      if (untouchedLogin()) activated();
      return Promise.resolve(true);
    }
    if (checking) return checking;
    if (!navigator.onLine) {
      paint('Нет связи · повторить');
      return Promise.resolve(false);
    }
    if (!manual && Date.now()-lastCheck < 60000) return Promise.resolve(false);
    lastCheck = Date.now();
    checking = (async () => {
      if (manual) paint('Проверяем…');
      const first = !registration;
      registration ||= await sw.register('sw.js',{updateViaCache:'none'});
      if (!registration.installing && !registration.waiting && (!first || initial || bridge))
        await registration.update();
      await installed(registration.installing || registration.waiting);
      if (bridge) {
        if (!registration.active) throw Error('no active release');
        const next = new URL('./', location.href);
        next.hash = location.hash;
        next.search = location.search;
        location.replace(next.href);
      } else if (!pending) {
        identify(sw.controller);
        paint(manual ? 'Версия актуальна' : 'Проверить обновления');
      }
      return true;
    })().catch(()=>{
      registration = null;
      paint('Обновить не удалось · повторить');
      return false;
    }).finally(()=>{ checking=null; });
    return checking;
  }

  window.rusichUpdateReady = Promise.race([
    check(), new Promise(resolve=>setTimeout(resolve,2500))
  ]).then(()=>{
    if (phase === 'leaving') return new Promise(()=>{});
    phase = 'running';
  });
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) check(); });
  window.addEventListener('online',()=>check(true));
  setInterval(()=>{ if (!document.hidden) check(); }, 15*60*1000);
})();
