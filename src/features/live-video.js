// Private, token-gated shared video room for authenticated РУСИЧЪ employees.
(function rusichLiveVideo() {
  const SDK_URL = 'https://cdn.jsdelivr.net/npm/livekit-client@2.26.3/dist/livekit-client.umd.min.js';
  const dialog = document.getElementById('video_conference_dialog');
  const status = document.getElementById('video_conference_status');
  const grid = document.getElementById('video_conference_grid');
  if (!dialog || !status || !grid) return;

  let sdkPromise = null;
  let room = null;
  let connecting = false;
  let generation = 0;
  let micOn = false;
  let cameraOn = false;
  let screenOn = false;
  const tiles = new Map();

  function setStatus(message, state = '') {
    status.textContent = message;
    status.dataset.state = state;
  }
  function buttonState(id, label, active, available = true) {
    const button = document.getElementById(id);
    button.disabled = !available;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = label;
  }
  function reflectControls() {
    buttonState('video_mic_toggle', micOn ? 'Микрофон включён' : 'Микрофон выключен', micOn, !!room && !connecting);
    buttonState('video_camera_toggle', cameraOn ? 'Камера включена' : 'Камера выключена', cameraOn, !!room && !connecting);
    buttonState('video_screen_toggle', screenOn ? 'Остановить показ' : 'Показать экран', screenOn,
      !!room && !connecting && !!navigator.mediaDevices?.getDisplayMedia);
  }
  function participantTile(participant) {
    const identity = participant.identity;
    let tile = tiles.get(identity);
    if (tile) return tile;
    tile = document.createElement('article');
    tile.className = 'video-participant';
    tile.dataset.identity = identity;
    const placeholder = document.createElement('div');
    placeholder.className = 'video-participant-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.textContent = String(participant.name || identity || '?').trim().slice(0, 1).toUpperCase();
    const name = document.createElement('span');
    name.className = 'video-participant-name';
    name.textContent = participant.name || identity;
    tile.append(placeholder, name);
    grid.append(tile);
    tiles.set(identity, tile);
    return tile;
  }
  function attachTrack(track, participant) {
    if (!participant || (participant.isLocal && track.kind === LivekitClient.Track.Kind.Audio)) return;
    const tile = participantTile(participant);
    const element = track.attach();
    element.autoplay = true;
    if (element instanceof HTMLVideoElement) {
      element.playsInline = true;
      element.muted = !!participant.isLocal;
      element.setAttribute('aria-label', 'Видео: ' + (participant.name || participant.identity));
      // Keep the camera attached underneath a screen share so it resumes immediately.
      const screen = track.source === LivekitClient.Track.Source.ScreenShare;
      element.dataset.screen = String(screen);
      const share = tile.querySelector('video[data-screen="true"]');
      tile.insertBefore(element, !screen && share ? share : tile.querySelector('.video-participant-name'));
      tile.classList.add('has-video');
    } else {
      element.muted = false;
      element.setAttribute('aria-label', 'Аудио: ' + (participant.name || participant.identity));
      tile.append(element);
    }
  }
  function removeTrack(track) {
    for (const element of track.detach()) {
      const tile = element.parentElement;
      element.remove();
      if (tile && !tile.querySelector('video')) tile.classList.remove('has-video');
    }
  }
  function removeParticipant(participant) {
    const tile = tiles.get(participant.identity);
    if (tile) tile.remove();
    tiles.delete(participant.identity);
  }
  function friendlyError(error) {
    const message = String(error?.message || '');
    if (/AUTH_REQUIRED|UNAUTHORIZED|FORBIDDEN/i.test(message)) return 'Войдите в РУСИЧЪ заново и повторите подключение.';
    if (/SDK_UNAVAILABLE/i.test(message)) return 'Не загрузился модуль видеосвязи. Проверьте подключение и повторите вход в зал.';
    if (/BROWSER_UNSUPPORTED/i.test(message)) return 'Видеосвязь не поддерживается этим браузером.';
    if (/NotAllowed|Permission|denied/i.test(message)) return 'Браузер не разрешил доступ к камере или микрофону. Разрешите его для РУСИЧЪ и повторите вход.';
    if (/NotFound|DevicesNotFound/i.test(message)) return 'Камера или микрофон не найдены. Проверьте устройства; можно остаться в зале без них.';
    if (/SERVICE_UNAVAILABLE|VIDEO_UNAVAILABLE|functions.?http/i.test(message)) return 'Видеозал пока не настроен. Для подключения ещё нужны параметры медиасервера.';
    return 'Не удалось подключиться к видеозалу. Проверьте интернет и повторите попытку.';
  }
  function loadSdk() {
    if (window.LivekitClient) return Promise.resolve(window.LivekitClient);
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SDK_URL;
      script.async = true;
      script.onload = () => window.LivekitClient ? resolve(window.LivekitClient) : reject(new Error('SDK_UNAVAILABLE'));
      script.onerror = () => reject(new Error('SDK_UNAVAILABLE'));
      document.head.append(script);
    }).catch(error => { sdkPromise = null; throw error; });
    return sdkPromise;
  }
  async function connect() {
    if (connecting || room) return;
    connecting = true;
    const attempt = ++generation;
    let session;
    const current = () => generation === attempt && dialog.open;
    reflectControls();
    setStatus('Подключаемся к общему залу…');
    try {
      const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
      if (!user || !window.__rusichAppAuthReady) throw new Error('AUTH_REQUIRED');
      const client = await loadSdk();
      if (!current()) return;
      if (!client.isBrowserSupported()) throw new Error('BROWSER_UNSUPPORTED');
      const sb = await initCloud();
      if (!current()) return;
      if (!sb) throw new Error('SERVICE_UNAVAILABLE');
      const { data, error } = await sb.functions.invoke('rusich-video-token', {
        body: { display_name: String(user.name || user.username || '').slice(0, 80) },
      });
      // Supabase's invoke() error message is generic for non-2xx responses;
      // prefer the function's explicit code so the UI can explain missing setup.
      let failureCode = data?.error;
      if (error && !failureCode && error.context && typeof error.context.json === 'function') {
        try { failureCode = (await error.context.json())?.error; } catch (_) { /* use the SDK error below */ }
      }
      if (error || !data?.server_url || !data?.token) throw new Error(failureCode || error?.message || 'VIDEO_UNAVAILABLE');

      if (!current()) return;
      if (!window.__rusichAppAuthReady || getCurrentUser()?.id !== user.id) throw new Error('AUTH_REQUIRED');
      session = new client.Room({ adaptiveStream: true, dynacast: true });
      room = session;
      const on = (event, fn) => session.on(event, (...args) => {
        if (current() && session === room) fn(...args);
      });
      const updateCount = () => {
        const count = tiles.size;
        setStatus('Общий зал · участников: ' + count);
      };
      on(client.RoomEvent.TrackSubscribed, (track, _publication, participant) => attachTrack(track, participant));
      on(client.RoomEvent.TrackUnsubscribed, removeTrack);
      on(client.RoomEvent.LocalTrackPublished, (publication, participant) => {
        if (publication.track) attachTrack(publication.track, participant);
      });
      on(client.RoomEvent.LocalTrackUnpublished, publication => {
        if (publication.track) removeTrack(publication.track);
        if (publication.source === client.Track.Source.ScreenShare) { screenOn = false; reflectControls(); }
      });
      on(client.RoomEvent.ParticipantConnected, participant => { participantTile(participant); updateCount(); });
      on(client.RoomEvent.ParticipantDisconnected, participant => { removeParticipant(participant); updateCount(); });
      on(client.RoomEvent.Disconnected, () => {
        resetRoom();
        setStatus('Соединение прервано. Выйдите и подключитесь снова.', 'error');
      });
      await session.connect(data.server_url, data.token);
      if (!current() || session !== room) { await session.disconnect(); return; }
      participantTile(session.localParticipant);
      for (const participant of session.remoteParticipants.values()) participantTile(participant);
      updateCount();
    } catch (error) {
      if (!current()) return;
      resetRoom();
      setStatus(friendlyError(error), 'error');
      if (session) await session.disconnect().catch(() => {});
    } finally {
      if (current()) { connecting = false; reflectControls(); }
    }
  }
  function resetRoom() {
    generation++;
    connecting = false;
    room = null;
    micOn = cameraOn = screenOn = false;
    tiles.clear();
    grid.replaceChildren();
    reflectControls();
  }
  async function leave() {
    const currentRoom = room;
    resetRoom();
    if (dialog.open) dialog.close();
    setStatus('Вы вышли из общего зала.');
    if (currentRoom) await currentRoom.disconnect().catch(() => {});
  }
  async function changeDevice(method, control, label) {
    const session = room;
    if (!session || connecting) return;
    const button = document.getElementById(control);
    if (button.disabled) return;
    button.disabled = true;
    const participant = session.localParticipant;
    const enable = !(method === 'setMicrophoneEnabled' ? micOn : method === 'setCameraEnabled' ? cameraOn : screenOn);
    try {
      await participant[method](enable);
      if (room !== session) {
        if (enable) await participant[method](false);
        return;
      }
      micOn = participant.isMicrophoneEnabled;
      cameraOn = participant.isCameraEnabled;
      screenOn = participant.isScreenShareEnabled;
      setStatus('Общий зал · участников: ' + tiles.size);
    } catch {
      if (room === session) setStatus(label, 'warning');
    } finally {
      if (room === session) reflectControls();
    }
  }
  const toggleMic = () => changeDevice('setMicrophoneEnabled', 'video_mic_toggle', 'Проверьте доступ к микрофону в браузере.');
  const toggleCamera = () => changeDevice('setCameraEnabled', 'video_camera_toggle', 'Проверьте доступ к камере в браузере.');
  const toggleScreen = () => changeDevice('setScreenShareEnabled', 'video_screen_toggle', 'Показ экрана отменён или не поддерживается этим браузером.');

  window.leaveRusichConference = leave;
  window.openRusichConference = () => {
    if(typeof tabAllowed==='function'&&!tabAllowed('video')) return;
    if (!window.__rusichAppAuthReady || !getCurrentUser()) {
      if (typeof showToast === 'function') showToast('Сначала войдите в РУСИЧЪ.', 'warn');
      return;
    }
    if (!dialog.open) dialog.showModal();
    connect();
  };
  document.getElementById('video_conference_close').addEventListener('click', leave);
  document.getElementById('video_leave').addEventListener('click', leave);
  document.getElementById('video_mic_toggle').addEventListener('click', toggleMic);
  document.getElementById('video_camera_toggle').addEventListener('click', toggleCamera);
  document.getElementById('video_screen_toggle').addEventListener('click', toggleScreen);
  dialog.addEventListener('cancel', event => { event.preventDefault(); leave(); });
})();
