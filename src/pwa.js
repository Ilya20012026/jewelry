  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').then(reg => console.log('✅ SW зарегистрирован:', reg.scope)).catch(err => console.error('❌ Ошибка SW:', err));
    });
  }
