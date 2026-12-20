  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      const hadController = !!navigator.serviceWorker.controller;
      if (hadController) navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Never reload over an unsaved form.
        if (typeof showToast === 'function') showToast('Обновление готово. Сохраните изменения и обновите страницу.', 'info');
      }, { once: true });
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
        console.log('✅ SW зарегистрирован:', reg.scope);
        if (hadController && navigator.onLine && !reg.installing) reg.update().catch(() => {});
      }).catch(err => console.error('❌ Ошибка SW:', err));
    });
  }
