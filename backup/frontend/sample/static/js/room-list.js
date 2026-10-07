(() => {
  const patchNotesModalElement = document.querySelector('#patchNotesModal');
  const patchNotesHideToday = document.querySelector('#patchNotesHideToday');
  const patchNotesContent = [
    ...document.querySelectorAll(
      [
        '#patchNotesModal #patchNotesTitle',
        '#patchNotesModal .patch-notes-content',
        '#patchNotesDetailModal #patchNotesDetailTitle',
        '#patchNotesDetailModal .patch-notes-detail-content'
      ].join(', ')
    )
  ];
  const PatchNotesModal = window.bootstrap?.Modal;
  const patchNotesStorageKey = 'mafiagame.patch-notes.preference';

  function getTodayKey() {
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const date = String(today.getDate()).padStart(2, '0');
    return `${today.getFullYear()}-${month}-${date}`;
  }

  function getPatchNotesFingerprint() {
    return patchNotesContent
      .map(element => element.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' | ');
  }

  function readPatchNotesPreference() {
    try {
      const storedPreference = window.localStorage.getItem(patchNotesStorageKey);
      return storedPreference ? JSON.parse(storedPreference) : null;
    } catch (error) {
      return null;
    }
  }

  function isHiddenToday() {
    const preference = readPatchNotesPreference();
    return preference?.date === getTodayKey()
      && preference?.content === getPatchNotesFingerprint();
  }

  function rememberPatchNotesPreference() {
    try {
      if (patchNotesHideToday?.checked) {
        window.localStorage.setItem(patchNotesStorageKey, JSON.stringify({
          date: getTodayKey(),
          content: getPatchNotesFingerprint()
        }));
      } else {
        window.localStorage.removeItem(patchNotesStorageKey);
      }
    } catch (error) {
      // Private browsing or a blocked storage area should not prevent the modal from closing.
    }
  }

  let patchNotesModal = null;
  if (patchNotesModalElement && PatchNotesModal && !isHiddenToday()) {
    patchNotesModal = PatchNotesModal.getOrCreateInstance(patchNotesModalElement);
    let patchNotesCloseRequested = false;

    // Bootstrap ignores hide() while the opening fade transition is running. Keep a close
    // request and replay it after shown.bs.modal so a fast click cannot leave the dialog open.
    patchNotesModalElement.addEventListener('shown.bs.modal', () => {
      if (patchNotesCloseRequested) {
        patchNotesCloseRequested = false;
        patchNotesModal.hide();
      }
    });
    patchNotesModalElement.addEventListener('hidden.bs.modal', rememberPatchNotesPreference);
    patchNotesModalElement.addEventListener('hidden.bs.modal', () => {
      patchNotesCloseRequested = false;
    });
    patchNotesModalElement.addEventListener('click', event => {
      const closeButton = event.target.closest?.('[data-bs-dismiss="modal"]');
      if (!closeButton || !patchNotesModalElement.contains(closeButton)) return;
      patchNotesCloseRequested = true;
      patchNotesModal.hide();
    }, true);
    window.setTimeout(() => patchNotesModal.show(), 150);
  }

  const patchNotesDetailButton = document.querySelector('#patchNotesDetailButton');
  const patchNotesDetailModalElement = document.querySelector('#patchNotesDetailModal');
  if (patchNotesDetailButton && patchNotesDetailModalElement && PatchNotesModal) {
    let patchNotesDetailModal = null;
    patchNotesDetailButton.addEventListener('click', () => {
      patchNotesDetailModal ??= PatchNotesModal.getOrCreateInstance(patchNotesDetailModalElement);
      const showDetailModal = () => patchNotesDetailModal.show();

      if (patchNotesModal && patchNotesModalElement.classList.contains('show')) {
        patchNotesModalElement.addEventListener('hidden.bs.modal', showDetailModal, { once: true });
        patchNotesModal.hide();
      } else {
        showDetailModal();
      }
    });
  }

  const cards = new Map(
    [...document.querySelectorAll('.room-card')]
      .map(card => [Number(card.dataset.roomId), card])
  );
  const roomList = document.querySelector('#roomList');
  const roomSearch = document.querySelector('#roomSearch');
  const roomFilter = document.querySelector('#roomFilter');
  const emptyRoomState = document.querySelector('#emptyState');
  const roomCount = document.querySelector('#roomCount');
  const pendingRoomCards = new Set();
  let applyingRoomCountSnapshot = false;
  let roomListRefreshQueued = false;
  let lobbyConnectionGeneration = 0;
  let onlineCountVersion = 0;

  function refreshRoomList() {
    const query = roomSearch?.value.trim().toLowerCase() || '';
    let visibleCount = 0;
    cards.forEach(card => {
      const show = (!roomFilter || roomFilter.value === 'all' || card.dataset.status === roomFilter.value)
        && `${card.dataset.title || ''} ${card.dataset.hostName || ''}`.toLowerCase().includes(query);
      card.hidden = !show;
      if (show) visibleCount += 1;
    });
    if (emptyRoomState) {
      emptyRoomState.hidden = visibleCount !== 0;
    }
    if (roomCount) {
      roomCount.textContent = String(cards.size);
    }
    const waitingCount = document.querySelector('#waitingCount');
    if (waitingCount) waitingCount.textContent = String([...cards.values()].filter(card => card.dataset.status === 'WAITING').length);
    document.querySelectorAll('[data-filter]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === (roomFilter?.value || 'all')));
    });
    [...(roomList?.querySelectorAll('.room-card') || [])].forEach((card, index) => {
      const number = card.querySelector('.room-number');
      if (number) number.textContent = String(index + 1).padStart(2, '0');
    });
  }

  roomSearch?.addEventListener('input', refreshRoomList);
  roomFilter?.addEventListener('change', refreshRoomList);
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
    if (roomFilter) roomFilter.value = button.dataset.filter;
    refreshRoomList();
  }));
  document.querySelector('#resetSearch')?.addEventListener('click', () => {
    if (roomSearch) roomSearch.value = '';
    if (roomFilter) roomFilter.value = 'all';
    refreshRoomList();
  });
  refreshRoomList();

  async function loadRoomCard(roomId) {
    if (!roomList || cards.has(roomId) || pendingRoomCards.has(roomId)
        || navigatingAway || !shouldReconnect) {
      return;
    }
    pendingRoomCards.add(roomId);
    const requestGeneration = lobbyConnectionGeneration;
    try {
      const response = await fetch(`/rooms/${encodeURIComponent(roomId)}/card`, {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'text/html' }
      });
      if (!response.ok) return;
      const markup = await response.text();
      const documentFragment = new DOMParser().parseFromString(markup, 'text/html');
      const card = documentFragment.querySelector('.room-card');
      const currentSummary = liveRooms.get(roomId);
      if (!card || !currentSummary || currentSummary.currentPlayers <= 0
          || requestGeneration !== lobbyConnectionGeneration
          || cards.has(roomId) || navigatingAway || !shouldReconnect) {
        return;
      }
      applyRoomSummary(card, currentSummary);
      const firstPlayingCard = card.dataset.status === 'WAITING'
        ? [...cards.values()].find(existingCard => existingCard.dataset.status === 'PLAYING')
        : null;
      roomList.insertBefore(card, firstPlayingCard || null);
      cards.set(roomId, card);
      refreshRoomList();
    } catch (error) {
      console.error('새 게임방 정보를 불러오지 못했습니다.', error);
    } finally {
      pendingRoomCards.delete(roomId);
    }
  }

  document.addEventListener('room:removed', () => {
    if (applyingRoomCountSnapshot) {
      roomListRefreshQueued = true;
      return;
    }
    refreshRoomList();
  });

  const socketUrl = (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws';
  const lobbyDestination = '/topic/rooms/presence';
  const onlinePlayerCount = document.querySelector('#onlinePlayerCount');
  const { createFrame, createFrameParser, startHeartbeat, createReconnectController } = window.MafiaStomp;
  const liveRooms = new Map();
  const roomVersions = new Map();
  const roomTombstones = new Map();
  let socket;
  let onlinePlayerTotal = 0;
  let navigatingAway = false;
  let shouldReconnect = true;
  let disconnectSent = false;
  let stopHeartbeat = () => {};
  const reconnectController = createReconnectController(connect);

  function updateOnlinePlayerCount() {
    if (onlinePlayerCount) {
      onlinePlayerCount.textContent = String(onlinePlayerTotal);
    }
  }

  function replaceOnlinePlayerCount(count, version = 0) {
    const normalizedCount = Number(count);
    if (!Number.isFinite(normalizedCount)) {
      return;
    }

    const normalizedVersion = Number(version) || 0;
    if (onlineCountVersion > 0 && normalizedVersion < onlineCountVersion) return;
    if (onlineCountVersion > 0 && normalizedVersion === 0) return;
    if (normalizedVersion > 0) onlineCountVersion = normalizedVersion;

    onlinePlayerTotal = Math.max(0, Math.trunc(normalizedCount));
    updateOnlinePlayerCount();
  }

  function applyRoomSummary(card, summary, refresh = true) {
    const countElement = card.querySelector('[data-room-player-count]');
    if (countElement) countElement.textContent = String(summary.currentPlayers);

    const previousStatus = card.dataset.status;
    const status = summary.status === 'PLAYING' ? 'PLAYING' : 'WAITING';
    card.dataset.status = status;
    if (Number.isFinite(Number(summary.capacity)) && Number(summary.capacity) > 0) {
      card.dataset.capacity = String(summary.capacity);
      const capacityElement = card.querySelector('[data-room-capacity]');
      if (capacityElement) capacityElement.textContent = String(summary.capacity);
    }
    card.dataset.locked = String(summary.locked === true);
    const lockIndicator = card.querySelector('[data-room-lock]');
    if (lockIndicator) lockIndicator.hidden = summary.locked !== true;
    const accessLabel = card.querySelector('[data-room-access]');
    if (accessLabel) accessLabel.textContent = summary.locked === true ? '비밀번호 필요' : '공개방';

    const statusBadge = card.querySelector('[data-room-status]');
    if (statusBadge) {
      const isPlaying = status === 'PLAYING';
      statusBadge.textContent = statusBadge.classList.contains('room-status-badge')
        ? (isPlaying ? 'PLAYING · 진행 중' : 'WAITING · 대기')
        : (isPlaying ? '게임 중' : '대기 중');
      statusBadge.classList.toggle('bg-success-subtle', !isPlaying);
      statusBadge.classList.toggle('text-success-emphasis', !isPlaying);
      statusBadge.classList.toggle('bg-secondary-subtle', isPlaying);
      statusBadge.classList.toggle('text-secondary-emphasis', isPlaying);
    }
    if (previousStatus !== status) {
      if (refresh) refreshRoomList();
      else roomListRefreshQueued = true;
    }
  }

  // 로비에서 다른 화면으로 이동하기 시작하면 예약된 목록 갱신이
  // 현재 이동과 경쟁하지 않도록 즉시 중단한다.
  function stopLobbyUpdates() {
    navigatingAway = true;
    shouldReconnect = false;
    reconnectController.cancel();
    stopHeartbeat();
    stopHeartbeat = () => {};
    if (!disconnectSent && socket && socket.readyState === WebSocket.OPEN) {
      disconnectSent = true;
      socket.send(createFrame('DISCONNECT'));
    }
  }

  function isPrimaryInternalLink(event) {
    if (!event || event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return false;
    }

    const anchor = event.target?.closest?.('a[href]');
    if (!anchor) {
      return false;
    }

    try {
      return new URL(anchor.href, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function updateRoomSummary(update) {
    if (!update || !Number.isFinite(Number(update.roomId))) {
      return;
    }

    const roomId = Number(update.roomId);
    const count = Math.max(0, Number(update.currentPlayers));
    if (!Number.isFinite(count)) {
      return;
    }

    const version = Number(update.version) || 0;
    const latestVersion = roomVersions.get(roomId) || 0;
    const tombstoneVersion = roomTombstones.get(roomId) || 0;
    if (version > 0 && latestVersion > 0 && version < latestVersion) {
      return;
    }

    const removed = update.removed === true || count <= 0;
    if (removed) {
      if (tombstoneVersion > 0 && version > 0 && version < tombstoneVersion) return;
      if (version > 0) roomVersions.set(roomId, Math.max(latestVersion, version));
      roomTombstones.set(roomId, Math.max(tombstoneVersion, version));
      liveRooms.delete(roomId);
      const card = cards.get(roomId);
      if (card) {
        card.remove();
        cards.delete(roomId);
        document.dispatchEvent(new CustomEvent('room:removed', { detail: { roomId } }));
      }
      return;
    }

    if (tombstoneVersion > 0 && version <= tombstoneVersion) return;
    if (version > 0) roomVersions.set(roomId, version);
    if (tombstoneVersion > 0) roomTombstones.delete(roomId);

    const summary = {
      roomId,
      currentPlayers: count,
      status: update.status === 'PLAYING' ? 'PLAYING' : 'WAITING',
      capacity: Number(update.capacity) || 0,
      locked: update.locked === true,
      version,
      removed: false
    };

    const card = cards.get(roomId);
    liveRooms.set(roomId, summary);
    if (!card) {
      loadRoomCard(roomId);
      return;
    }

    applyRoomSummary(card, summary, !applyingRoomCountSnapshot);
  }

  function updateLobbySnapshot(message) {
    if (!message || !Array.isArray(message.rooms)) return;
    applyingRoomCountSnapshot = true;
    try {
      message.rooms.forEach(updateRoomSummary);
    } finally {
      applyingRoomCountSnapshot = false;
      if (roomListRefreshQueued) {
        roomListRefreshQueued = false;
        refreshRoomList();
      }
    }
    replaceOnlinePlayerCount(message.onlinePlayers, message.onlineVersion);
  }

  function updateRoomCounts(message) {
    if (message && Number.isFinite(Number(message.onlinePlayers))) {
      replaceOnlinePlayerCount(message.onlinePlayers, message.version);
      return;
    }

    updateRoomSummary(message);
  }

  function handleFrame(frame, connection) {
    if (!frame) {
      return;
    }

    if (frame.command === 'CONNECTED') {
      roomVersions.clear();
      roomTombstones.clear();
      onlineCountVersion = 0;
      reconnectController.reset();
      stopHeartbeat();
      stopHeartbeat = startHeartbeat(connection, frame);
      connection.send(createFrame('SUBSCRIBE', {
        id: 'lobby-presence',
        destination: lobbyDestination,
        ack: 'auto'
      }));
      connection.send(createFrame('SUBSCRIBE', {
        id: 'lobby-snapshot',
        destination: '/user/queue/rooms/presence-snapshot',
        ack: 'auto'
      }));
      connection.send(createFrame('SEND', {
        destination: '/app/rooms/presence',
        'content-type': 'application/json'
      }, '{}'));
      return;
    }

    if (frame.command === 'MESSAGE') {
      try {
        const message = JSON.parse(frame.body);
        if (frame.headers.destination === '/user/queue/rooms/presence-snapshot') {
          updateLobbySnapshot(message);
        } else if (frame.headers.destination === lobbyDestination) {
          updateRoomCounts(message);
        }
      } catch (error) {
        console.error('Invalid room presence count', error);
      }
    }
  }

  function connect() {
    if (!shouldReconnect || (socket && socket.readyState <= WebSocket.OPEN)) {
      return;
    }

    const connection = new WebSocket(socketUrl);
    lobbyConnectionGeneration += 1;
    const frameParser = createFrameParser(frame => handleFrame(frame, connection));
    socket = connection;
    connection.addEventListener('open', () => {
      if (socket !== connection) {
        return;
      }
      connection.send(createFrame('CONNECT', {
        'accept-version': '1.2',
        host: location.host,
        'heart-beat': '10000,10000'
      }));
    });
    connection.addEventListener('message', event => {
      if (socket === connection) {
        frameParser(event.data);
      }
    });
    connection.addEventListener('close', () => {
      if (socket !== connection) {
        return;
      }
      stopHeartbeat();
      stopHeartbeat = () => {};
      if (shouldReconnect) {
        reconnectController.schedule();
      }
    });
  }

  // 클릭/제출 시점에 먼저 정리해 beforeunload보다 빠른 타이머 경합도 막는다.
  document.addEventListener('pointerdown', event => {
    if (isPrimaryInternalLink(event)) {
      stopLobbyUpdates();
    }
  }, true);
  document.addEventListener('click', event => {
    if (isPrimaryInternalLink(event)) {
      stopLobbyUpdates();
    }
  }, true);
  const toast = document.querySelector('#toast');
  document.addEventListener('click', event => {
    if (!toast || !event.target?.closest?.('.join')) {
      return;
    }
    toast.textContent = '게임 입장을 준비하고 있어요.';
    toast.classList.add('show');
    window.setTimeout(() => toast.classList.remove('show'), 2200);
  });
  document.addEventListener('submit', () => stopLobbyUpdates(), true);
  window.addEventListener('beforeunload', stopLobbyUpdates);

  connect();
})();
