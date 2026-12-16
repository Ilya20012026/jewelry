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
    buttonState('video_mic_toggle', micOn ? 'Микрофон включён' : 'Микрофон выключен', micOn, !!room);
    buttonState('video_camera_toggle', cameraOn ? 'Камера включена' : 'Камера выключена', cameraOn, !!room);
    buttonState('video_screen_toggle', screenOn ? 'Остановить показ' : 'Показать экран', screenOn,
      !!room && !!navigator.mediaDevices?.getDisplayMedia);
  }
  function participantTile(participant) {
    const identity = participant.identity;
    let tile = tiles.get(identity);
    if (tile) return tile;
    tile = document.createElement('article');
    tile.className = 'video-participant';
    tile.dataset.identity = identity;
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = participant.isLocal;
    video.setAttribute('aria-label', 'Видео: ' + (participant.name || identity));
    const placeholder = document.createElement('div');
    placeholder.className = 'video-participant-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.textContent = String(participant.name || identity || '?').trim().slice(0, 1).toUpperCase();
    const name = document.createElement('span');
    name.className = 'video-participant-name';
    name.textContent = participant.name || identity;
    tile.append(placeholder, video, name);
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
      const old = tile.querySelector('video');
      if (old) old.replaceWith(element);
      tile.classList.add('has-video');
    } else {
      element.muted = false;
      element.setAttribute('aria-label', 'Аудио: ' + (participant.name || participant.identity));
      tile.append(element);
    }
  }
  function removeTrack(track) {
    for (const element of track.detach()) element.remove();
  }
  function removeParticipant(participant) {
    const tile = tiles.get(participant.identity);
    if (tile) tile.remove();
    tiles.delete(participant.identity);
  }
  function friendlyError(error) {
    const message = String(error?.message || '');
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
    setStatus('Подключаемся к общему залу…');
    try {
      const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
      if (!user || !window.__rusichAppAuthReady) throw new Error('AUTH_REQUIRED');
      const client = await loadSdk();
      if (!client.isBrowserSupported()) throw new Error('BROWSER_UNSUPPORTED');
      const sb = await initCloud();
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

      room = new client.Room({ adaptiveStream: true, dynacast: true });
      room.on(client.RoomEvent.TrackSubscribed, (track, _publication, participant) => attachTrack(track, participant));
      room.on(client.RoomEvent.TrackUnsubscribed, track => removeTrack(track));
      room.on(client.RoomEvent.LocalTrackPublished, (publication, participant) => {
        if (publication.track) attachTrack(publication.track, participant);
      });
      room.on(client.RoomEvent.LocalTrackUnpublished, publication => {
        if (publication.track) removeTrack(publication.track);
      });
      room.on(client.RoomEvent.ParticipantConnected, participant => participantTile(participant));
      room.on(client.RoomEvent.ParticipantDisconnected, participant => removeParticipant(participant));
      room.on(client.RoomEvent.Disconnected, () => {
        if (room) setStatus('Соединение прервано. Выйдите и подключитесь снова.', 'error');
      });
      await room.connect(data.server_url, data.token);
      participantTile(room.localParticipant);
      for (const participant of room.remoteParticipants.values()) participantTile(participant);
      const count = room.numParticipants || 1;
      const countLabel = count === 1 ? 'участник' : count >= 2 && count <= 4 ? 'участника' : 'участников';
      setStatus(`Вы в общем зале. Сейчас ${count} ${countLabel}.`);
      reflectControls();
      try {
        await room.localParticipant.setMicrophoneEnabled(true);
        micOn = true;
      } catch { micOn = false; setStatus('Вы в зале. Разрешите микрофон в браузере, чтобы вас слышали.', 'warning'); }
      try {
        await room.localParticipant.setCameraEnabled(true);
        cameraOn = true;
      } catch {
        cameraOn = false;
        if (micOn) setStatus('Вы в зале с микрофоном. Камера недоступна или запрещена браузером.', 'warning');
        else setStatus('Вы в зале без камеры и микрофона. Разрешите доступ в настройках браузера.', 'warning');
      }
      reflectControls();
    } catch (error) {
      setStatus(friendlyError(error), 'error');
      if (room) { try { await room.disconnect(); } catch { /* disconnected */ } }
      room = null;
      reflectControls();
    } finally { connecting = false; }
  }
  async function leave() {
    const currentRoom = room;
    room = null;
    micOn = cameraOn = screenOn = false;
    if (currentRoom) { try { await currentRoom.disconnect(); } catch { /* disconnected */ } }
    tiles.clear();
    grid.replaceChildren();
    reflectControls();
    if (dialog.open) dialog.close();
    setStatus('Вы вышли из общего зала.');
  }
  async function toggleMic() {
    if (!room) return;
    try { await room.localParticipant.setMicrophoneEnabled(!micOn); micOn = !micOn; reflectControls(); }
    catch { setStatus('Не удалось изменить доступ к микрофону.', 'error'); }
  }
  async function toggleCamera() {
    if (!room) return;
    try { await room.localParticipant.setCameraEnabled(!cameraOn); cameraOn = !cameraOn; reflectControls(); }
    catch { setStatus('Не удалось изменить доступ к камере.', 'error'); }
  }
  async function toggleScreen() {
    if (!room) return;
    try { await room.localParticipant.setScreenShareEnabled(!screenOn); screenOn = !screenOn; reflectControls(); }
    catch { setStatus('Показ экрана отменён или не поддерживается этим браузером.', 'warning'); }
  }

  window.openRusichConference = () => {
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
