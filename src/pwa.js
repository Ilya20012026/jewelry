// Start the update independently of optional charts and fonts.
if ('serviceWorker' in navigator) {
  const hadController=!!navigator.serviceWorker.controller;
  if (hadController) navigator.serviceWorker.addEventListener('controllerchange',()=>{
    const login=document.getElementById('login_screen');
    const setup=document.getElementById('login_setup');
    const form=document.getElementById('app_auth_form');
    // Do not discard typed credentials, invitation links or unsaved work.
    if (login?.getClientRects().length && setup?.hidden && form && !location.search && !location.hash &&
        !document.getElementById('login_submit')?.disabled &&
        !form.contains(document.activeElement) && !Array.from(form.querySelectorAll('input')).some(input=>input.value)) {
      location.reload();
    } else if (typeof showToast==='function') {
      showToast('Обновление готово. Сохраните изменения и обновите страницу.', 'info');
    }
  },{once:true});
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
    console.log('✅ SW зарегистрирован:',reg.scope);
    if(hadController && navigator.onLine && !reg.installing) reg.update().catch(()=>{});
  }).catch(err=>console.error('❌ Ошибка SW:',err));
}
