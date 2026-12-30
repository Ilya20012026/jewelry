// Android transfers a message port only to the HTTPS origin of this app.
(() => {
  let port, pending, permission, pushProvider;
  const apple = () => window.webkit?.messageHandlers?.rusichApple;
  function receive(value) {
    if (value === 'notifications-granted' || value === 'notifications-denied') {
      permission = value === 'notifications-granted' ? 'granted' : 'denied';
      window.dispatchEvent(new Event('rusich-native-notification-state'));
    } else if (value === 'native-push:fcm' || value === 'native-push:rustore') {
      pushProvider = value.split(':')[1];
      window.dispatchEvent(new Event('rusich-native-notification-state'));
    } else if (typeof value === 'string' && /^chat:[a-z0-9_:\-]{1,100}$/i.test(value)) {
      pending = value.slice(5);
      window.RusichNative.openPending();
    }
  }
  const ready = event => {
    if (event.source || event.data !== 'rusich-android' || event.ports.length !== 1) return;
    port?.close();
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      receive(data);
      if (typeof data === 'string' && /^native-push-(device:|unavailable$)/.test(data)) {
        window.dispatchEvent(new CustomEvent('rusich-native-push-device', { detail: data }));
      }
    };
    port.postMessage('ready');
    window.dispatchEvent(new Event('rusich-native-notification-state'));
  };
  window.RusichNative = Object.freeze({
    platform: () => port ? 'Android' : apple() ? 'Apple' : '',
    permission: () => permission,
    pushProvider: () => pushProvider,
    send: value => port ? port.postMessage(value) : apple()?.postMessage(value),
    receiveApple: value => { if (apple()) receive(value); },
    openPending() {
      if (!pending || typeof getCurrentUser !== 'function' || !getCurrentUser() ||
          typeof data === 'undefined' || !data.chats?.some(chat => String(chat.id) === pending)) return;
      const chat = pending;
      pending = null;
      openChat(chat);
    }
  });
  window.addEventListener('message', ready);
})();
