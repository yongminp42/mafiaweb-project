(() => {
  const roomId = document.body.dataset.roomId;
  const nickname = document.body.dataset.nickname || '';
  const userId = document.body.dataset.userId ? Number(document.body.dataset.userId) : null;
  let capacity = Number(document.body.dataset.capacity || 0);
  const isRoomHost = document.body.dataset.isHost === 'true';
  const socketUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const {
    createFrame,
    createFrameParser,
    startHeartbeat,
    createReconnectController
  } = window.MafiaStomp;
  const form = document.querySelector('#chatForm');
  const input = form?.querySelector('input[name="content"]');
  const chatChannel = document.querySelector('#chatChannel');
  const chatChannelHeading = document.querySelector('#chatChannelHeading');
  const chatChannelContextName = document.querySelector('#chatChannelContextName');
  const chatChannelContextStatus = document.querySelector('#chatChannelContextStatus');
  const readyButton = document.querySelector('#ready');
  const startButton = document.querySelector('#startGame');
  const readyNote = document.querySelector('.ready-note');
  const startGameNotice = document.querySelector('#startGameNotice');
  const memberGrid = document.querySelector('#memberGrid');
  const roomPlayerCount = document.querySelector('#roomPlayerCount');
  const roomMemberCount = document.querySelector('#roomMemberCount');
  const roomCapacity = document.querySelector('#roomCapacity');
  const roomReadySummary = document.querySelector('#roomReadySummary');
  const chatPermissionNotice = document.querySelector('#chatPermissionNotice');
  const gameRoleModal = document.querySelector('#gameRoleModal');
  const roomAliveSummary = document.querySelector('#roomAliveSummary');
  const phaseNextNotice = document.querySelector('#phaseNextNotice');
  const roomLockIndicator = document.querySelector('#roomLockIndicator');
  const roomSettingsButton = document.querySelector('#roomSettingsButton');
  const roomSettingsForm = document.querySelector('#roomSettingsForm');
  const roomSettingsMaxPlayers = document.querySelector('#roomSettingsMaxPlayers');
  const roomSettingsCapacityWarning = document.querySelector('#roomSettingsCapacityWarning');
  const roomSettingsCurrentPlayers = document.querySelector('#roomSettingsCurrentPlayers');
  const roomSettingsSaveButton = document.querySelector('#roomSettingsSaveButton');
  const roomStatus = document.querySelector('#roomStatus');
  const messages = document.querySelector('#messages');
  const notice = document.querySelector('#chatNotice');
  const connectionStatus = document.querySelector('#chatConnectionStatus');
  const statusDot = document.querySelector('#chatStatusDot');
  const submitButton = form?.querySelector('button[type="submit"]');
  const topicDestination = `/topic/rooms/${roomId}/chat`;
  const mafiaChatDestination = '/user/queue/mafia-chat';
  const deadChatDestination = '/user/queue/dead-chat';
  const presenceDestination = `/topic/rooms/${roomId}/presence`;
  const presenceSyncDestination = '/user/queue/presence-synced';
  const gameDestination = `/topic/rooms/${roomId}/game`;
  const gameSyncDestination = `/app/rooms/${roomId}/game/sync`;
  const gameRoleDestination = '/user/queue/game-role';
  const gameResultDestination = '/user/queue/game-result';
  const nightResultDestination = '/user/queue/night-result';
  const gamePanel = document.querySelector('#gamePanel');
  const gameRolePanel = document.querySelector('#gameRolePanel');
  const gameRoleLabel = document.querySelector('#gameRoleLabel');
  const mafiaTeammatesPanel = document.querySelector('#mafiaTeammatesPanel');
  const mafiaTeammatesList = document.querySelector('#mafiaTeammatesList');
  const noMafiaTeammatesNotice = document.querySelector('#noMafiaTeammatesNotice');
  const confirmGameRole = document.querySelector('#confirmGameRole');
  const finalDefenseNotice = document.querySelector('#finalDefenseNotice');
  const gameResultPanel = document.querySelector('#gameResultPanel');
  const gameWinnerLabel = document.querySelector('#gameWinnerLabel');
  const gameResultRoleLabel = document.querySelector('#gameResultRoleLabel');
  const gameResultAliveLabel = document.querySelector('#gameResultAliveLabel');
  const gameResultNotice = document.querySelector('#gameResultNotice');
  const gameRoleRevealPanel = document.querySelector('#gameRoleRevealPanel');
  const gameRoleRevealList = document.querySelector('#gameRoleRevealList');
  const gamePhaseTitle = document.querySelector('#gamePhaseTitle');
  const gameTimerElement = document.querySelector('#gameTimer');
  const gameMessage = document.querySelector('#gameMessage');
  const gameActions = document.querySelector('#gameActions');
  const nominationAction = document.querySelector('#nominationAction');
  const nominationTarget = document.querySelector('#nominationTarget');
  const submitNomination = document.querySelector('#submitNomination');
  const executionAction = document.querySelector('#executionAction');
  const executePlayer = document.querySelector('#executePlayer');
  const sparePlayer = document.querySelector('#sparePlayer');
  const nightAction = document.querySelector('#nightAction');
  const nightActionTitle = document.querySelector('#nightActionTitle');
  const nightTarget = document.querySelector('#nightTarget');
  const submitNightAction = document.querySelector('#submitNightAction');
  const nightResultPanel = document.querySelector('#nightResultPanel');
  const nightResultTitle = document.querySelector('#nightResultTitle');
  const nightResultFactionLabel = document.querySelector('#nightResultFactionLabel');
  const nightResultLabel = document.querySelector('#nightResultLabel');
  const nightResultMafiaList = document.querySelector('#nightResultMafiaList');
  const gameActionStatus = document.querySelector('#gameActionStatus');
  const playerMemoModalElement = document.querySelector('#playerMemoModal');
  const playerMemoForm = document.querySelector('#playerMemoForm');
  const playerMemoModalLabel = document.querySelector('#playerMemoModalLabel');
  const playerMemoRole = document.querySelector('#playerMemoRole');
  const errorDestination = '/user/queue/errors';
  const joinedDestination = '/user/queue/room-joined';
  const MAX_RENDERED_MESSAGES = 200;
  const GAME_PHASE_LABELS = {
    ROLE_ASSIGNMENT: '역할 확인',
    DAY_DISCUSSION: '낮',
    NOMINATION_VOTE: '지목 투표',
    FINAL_DEFENSE: '최종 변론',
    EXECUTION_VOTE: '처형 투표',
    NIGHT: '밤',
    FINISHED: '게임 종료'
  };
  const GAME_WINNER_LABELS = {
    MAFIA: '마피아 진영 승리',
    CITIZEN: '시민 진영 승리'
  };
  const INVESTIGATION_FACTION_LABELS = {
    MAFIA: '마피아팀',
    CITIZEN: '시민팀'
  };
  const GAME_ROLE_LABELS = {
    MAFIA: '마피아',
    SPY: '스파이',
    DOCTOR: '의사',
    POLICE: '경찰',
    SOLDIER: '군인',
    MEDIUM: '영매사',
    CITIZEN: '시민'
  };
  const NIGHT_ACTIONS = {
    MAFIA: { action: 'MAFIA_KILL', title: '제거할 참가자', targetType: 'ALIVE' },
    SPY: { action: 'SPY_INVESTIGATE', title: '직업을 조사할 참가자', targetType: 'ALIVE_OTHER' },
    DOCTOR: { action: 'DOCTOR_PROTECT', title: '보호할 참가자', targetType: 'ALIVE' },
    POLICE: { action: 'POLICE_INVESTIGATE', title: '조사할 참가자', targetType: 'ALIVE' },
    MEDIUM: { action: 'MEDIUM_INVESTIGATE', title: '직업을 조사할 사망자', targetType: 'DEAD' }
  };
  const MIN_GAME_PLAYERS = 4;
  const MEMO_ROLE_LABELS = {
    CITIZEN: '시민', MAFIA: '마피아', SPY: '스파이', POLICE: '경찰',
    DOCTOR: '의사', SOLDIER: '군인', MEDIUM: '영매사'
  };
  const playerMemoStorageKey = `mafiagame:room-memos:${roomId}:${userId ?? nickname}`;
  let playerMemos = {};
  let activeMemoTargetId = null;
  try {
    const savedMemos = JSON.parse(window.localStorage.getItem(playerMemoStorageKey) || '{}');
    if (savedMemos && typeof savedMemos === 'object' && !Array.isArray(savedMemos)) {
      playerMemos = Object.fromEntries(Object.entries(savedMemos)
        .filter(([, role]) => Object.hasOwn(MEMO_ROLE_LABELS, role)));
    }
  } catch {
    playerMemos = {};
  }

  if (!roomId || !form || !input || !messages) {
    return;
  }

  let socket;
  let connected = false;
  let shouldReconnect = true;
  let currentReady = false;
  let presenceReady = false;
  let joinedRoom = false;
  let gameStarted = false;
  let currentParticipants = [];
  let currentRoomPlayerCount = Number(roomMemberCount?.textContent || 0);
  let currentParticipant = null;
  let currentRole = null;
  let mafiaChatUnlocked = false;
  let roleConfirmed = false;
  let roleConfirmationPending = false;
  let gameState = null;
  let lastGamePhase = null;
  let gameActionSubmitted = false;
  let gameTimerId = null;
  let forcedLeave = false;
  let roomTopicsSubscribed = false;
  let stopHeartbeat = () => {};
  let renderedMessageCount = 0;
  const senderColorCache = new Map();
  const reconnectController = createReconnectController(connect);

  if (readyButton) {
    readyButton.disabled = true;
  }
  if (startButton) {
    startButton.disabled = true;
  }

  function updateRoomSettingsCapacityValidation() {
    if (!roomSettingsMaxPlayers) {
      return true;
    }

    const currentPlayers = Number.isInteger(currentRoomPlayerCount) && currentRoomPlayerCount >= 0
      ? currentRoomPlayerCount
      : 0;
    const selectedMaxPlayers = Number(roomSettingsMaxPlayers.value);
    const capacityTooSmall = !Number.isInteger(selectedMaxPlayers)
      || selectedMaxPlayers < currentPlayers;

    Array.from(roomSettingsMaxPlayers.options).forEach(option => {
      const optionCapacity = Number(option.value);
      option.disabled = Number.isInteger(optionCapacity) && optionCapacity < currentPlayers;
    });

    if (roomSettingsCurrentPlayers) {
      roomSettingsCurrentPlayers.textContent = String(currentPlayers);
    }
    if (roomSettingsCapacityWarning) {
      roomSettingsCapacityWarning.hidden = !capacityTooSmall;
    }
    roomSettingsMaxPlayers.classList.toggle('is-invalid', capacityTooSmall);
    if (roomSettingsSaveButton) {
      roomSettingsSaveButton.disabled = capacityTooSmall;
    }

    return !capacityTooSmall;
  }

  function showToast(message) {
    const toast = document.querySelector('#toast');
    if (!toast) {
      return;
    }
    toast.textContent = message;
    toast.classList.add('show');
    window.setTimeout(() => toast.classList.remove('show'), 2200);
  }

  function setConnectionStatus(label, isOnline) {
    if (connectionStatus) {
      connectionStatus.textContent = label;
    }
    if (statusDot) {
      statusDot.classList.toggle('offline', !isOnline);
    }
    updateChatAvailability(isOnline);
    if (!isOnline) {
      presenceReady = false;
    }
    updateReadyAvailability(isOnline);
    updateStartGameAvailability(isOnline);
    updateGameActions(isOnline);
    updateRoleConfirmation();
  }

  function updateNightBackground(phase = gameState?.phase) {
    document.body?.classList.toggle('night-phase', phase === 'NIGHT');
  }

  function setNotice(message) {
    if (notice) {
      notice.textContent = message;
    }
  }

  function forceLeaveRoom() {
    if (forcedLeave) {
      return;
    }

    forcedLeave = true;
    shouldReconnect = false;
    connected = false;
    joinedRoom = false;
    presenceReady = false;
    reconnectController.cancel();
    stopHeartbeat();
    stopGameTimer();
    gameState = null;
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    lastGamePhase = null;
    gameActionSubmitted = false;
    setConnectionStatus('퇴장됨', false);
    setNotice('다른 게임방에 입장하여 이 방에서 퇴장했습니다.');
    showToast('다른 게임방에 입장하여 이 방에서 퇴장했습니다.');

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.close();
    }
    window.setTimeout(() => window.location.replace('/rooms'), 700);
  }

  function rejectRoomEntry(message) {
    if (forcedLeave) {
      return;
    }

    forcedLeave = true;
    shouldReconnect = false;
    connected = false;
    joinedRoom = false;
    presenceReady = false;
    reconnectController.cancel();
    stopHeartbeat();
    stopGameTimer();
    gameState = null;
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    lastGamePhase = null;
    gameActionSubmitted = false;
    setConnectionStatus('입장 불가', false);
    setNotice(message);

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.close();
    }
    window.setTimeout(() => window.location.replace('/rooms'), 1200);
  }

  function subscribeRoomTopics(connection) {
    if (roomTopicsSubscribed) {
      return;
    }

    // 입장 확인을 받은 뒤에만 방 토픽을 구독한다. 이후 현재 참가자/게임 상태를
    // 다시 요청하므로 새로고침이나 재접속 후에도 화면을 서버 상태로 복원할 수 있다.
    roomTopicsSubscribed = true;
    connection.send(createFrame('SUBSCRIBE', {
      id: 'room-presence-sync',
      destination: presenceSyncDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'room-presence',
      destination: presenceDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'room-chat',
      destination: topicDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'room-game',
      destination: gameDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'game-role',
      destination: gameRoleDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'game-result',
      destination: gameResultDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'night-result',
      destination: nightResultDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'mafia-chat',
      destination: mafiaChatDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SUBSCRIBE', {
      id: 'dead-chat',
      destination: deadChatDestination,
      ack: 'auto'
    }));
    connection.send(createFrame('SEND', {
      destination: `/app/rooms/${roomId}/presence/sync`,
      'content-type': 'application/json'
    }, '{}'));
    connection.send(createFrame('SEND', {
      destination: gameSyncDestination,
      'content-type': 'application/json'
    }, '{}'));
  }

  function handleFrame(frame, connection) {
    if (!frame) {
      return;
    }

    if (frame.command === 'CONNECTED') {
      // STOMP 연결이 열리면 먼저 에러·입장 확인 큐를 구독하고 방 입장을 요청한다.
      // 입장 성공 응답을 받은 뒤 subscribeRoomTopics가 나머지 방 토픽을 등록한다.
      reconnectController.reset();
      connected = true;
      stopHeartbeat();
      stopHeartbeat = startHeartbeat(connection, frame);
      setConnectionStatus('실시간', true);
      setNotice('실시간 채팅에 연결되었습니다.');
      connection.send(createFrame('SUBSCRIBE', { id: 'chat-errors', destination: errorDestination, ack: 'auto' }));
      connection.send(createFrame('SUBSCRIBE', { id: 'room-joined', destination: joinedDestination, ack: 'auto' }));
      connection.send(createFrame('SEND', {
        destination: `/app/rooms/${roomId}/join`,
        'content-type': 'application/json'
      }, '{}'));
      return;
    }

    if (frame.command === 'MESSAGE') {
      try {
        const message = JSON.parse(frame.body);
        if (!message || typeof message !== 'object') {
          return;
        }
        const isErrorMessage = message.type === 'ERROR'
          || frame.headers.destination === errorDestination
          || frame.headers.subscription === 'chat-errors';
        if (isErrorMessage) {
          const errorMessage = message.message || '요청을 처리하지 못했습니다.';
          showToast(errorMessage);
          if (joinedRoom) {
            gameActionSubmitted = false;
            roleConfirmationPending = false;
            updateGameActions();
            updateRoleConfirmation();
          }
          if (!joinedRoom) {
            rejectRoomEntry(errorMessage);
          }
          return;
        }
        const isJoinedMessage = frame.headers.destination === joinedDestination
          || frame.headers.subscription === 'room-joined';
        if (isJoinedMessage) {
          // 서버가 참가자 목록을 반환한 시점부터만 채팅·게임 화면을 활성화한다.
          renderParticipants(message.participants, message.status, message.capacity, message.locked);
          if (joinedRoom) {
            subscribeRoomTopics(connection);
          } else {
            rejectRoomEntry('게임방 입장 정보를 확인하지 못했습니다.');
          }
          return;
        }
        if (frame.headers.destination === presenceSyncDestination) {
          renderParticipants(message.participants, message.status, message.capacity, message.locked);
          return;
        }
        if (frame.headers.destination === gameDestination) {
          renderGameState(message);
          return;
        }
        if (frame.headers.destination === gameRoleDestination
            || frame.headers.subscription === 'game-role') {
          renderGameRole(message);
          return;
        }
        if (frame.headers.destination === gameResultDestination
            || frame.headers.subscription === 'game-result') {
          renderGameResultDetails(message);
          return;
        }
        if (frame.headers.destination === nightResultDestination
            || frame.headers.subscription === 'night-result') {
          renderNightResult(message);
          return;
        }
        if (frame.headers.destination === presenceDestination || Array.isArray(message.participants)) {
          renderParticipants(message.participants, message.status, message.capacity, message.locked);
          return;
        }
        if (message.type === 'CHAT' || message.type === 'SYSTEM') {
          if (message.type === 'SYSTEM'
              && frame.headers.subscription === 'mafia-chat'
              && currentRole === 'SPY') {
            mafiaChatUnlocked = true;
            updateChatAvailability();
          }
          appendMessage(message, getMessageChannel(message, frame));
        }
      } catch (error) {
        console.error('Invalid chat message', error);
      }
      return;
    }

    if (frame.command === 'ERROR') {
      rejectRoomEntry(frame.body || '채팅 연결에 문제가 있습니다.');
    }
  }

  function getMessageChannel(message, frame) {
    const headers = frame?.headers || {};
    const destination = String(headers.destination || '');
    const subscription = String(headers.subscription || '');

    if (String(message?.type || '').toUpperCase() === 'SYSTEM') {
      return 'SYSTEM';
    }

    // Dead-player messages use the public payload shape but are delivered through
    // a private subscription, so the destination is the source of truth here.
    if (subscription === 'dead-chat'
        || destination === deadChatDestination
        || destination.includes('/dead-chat')) {
      return 'DEAD';
    }

    if (String(message?.channel || '').toUpperCase() === 'MAFIA'
        || subscription === 'mafia-chat') {
      return 'MAFIA';
    }

    return 'PUBLIC';
  }

  function appendMessage(message, channel = 'PUBLIC') {
    const senderName = String(message.sender || '알 수 없음').trim() || '알 수 없음';
    const isSystemMessage = String(message?.type || '').toUpperCase() === 'SYSTEM'
      || channel === 'SYSTEM';
    const isOwnMessage = !isSystemMessage && senderName === nickname;
    const normalizedChannel = ['PUBLIC', 'MAFIA', 'DEAD', 'SYSTEM'].includes(channel)
      ? channel
      : 'PUBLIC';
    const item = document.createElement('article');
    item.className = `chat-message ${isSystemMessage ? 'system' : (isOwnMessage ? 'own' : 'other')} channel-${normalizedChannel.toLowerCase()}`;
    item.dataset.sender = senderName;
    item.dataset.channel = normalizedChannel;

    const avatar = document.createElement('div');
    avatar.className = isSystemMessage
      ? 'chat-system-icon'
      : `chat-avatar chat-avatar-${getSenderColor(senderName)}`;
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = isSystemMessage ? '!' : getSenderInitial(senderName);

    const messageBody = document.createElement('div');
    messageBody.className = 'chat-message-body';

    const meta = document.createElement('div');
    meta.className = 'chat-message-meta';

    const sender = document.createElement('strong');
    sender.className = 'chat-message-sender';
    sender.textContent = isOwnMessage ? `나 · ${senderName}` : senderName;

    const time = document.createElement('time');
    time.textContent = message.sentAt
      ? new Date(message.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';

    const content = document.createElement('div');
    content.className = 'chat-message-bubble';
    content.textContent = message.content || '';

    meta.append(sender, time);
    messageBody.append(meta, content);
    item.append(avatar, messageBody);
    messages.append(item);
    renderedMessageCount += 1;
    if (renderedMessageCount > MAX_RENDERED_MESSAGES) {
      messages.querySelector('.chat-message')?.remove();
      renderedMessageCount -= 1;
    }
    messages.scrollTop = messages.scrollHeight;
  }

  function getSenderInitial(senderName) {
    return Array.from(senderName)[0] || '?';
  }

  function getSenderColor(senderName) {
    const cachedColor = senderColorCache.get(senderName);
    if (cachedColor !== undefined) {
      return cachedColor;
    }

    const color = Array.from(senderName).reduce(
      (hash, character) => (hash * 31 + character.codePointAt(0)) % 6,
      0
    );
    senderColorCache.set(senderName, color);
    return color;
  }

  function renderReadyButton(isReady) {
    currentReady = Boolean(isReady);
    if (!readyButton) {
      return;
    }
    readyButton.classList.toggle('is-ready', currentReady);
    readyButton.textContent = currentReady ? '준비 취소' : '준비 완료';
  }

  function updateReadyAvailability(isOnline = connected) {
    if (readyButton) {
      readyButton.disabled = !isOnline || !presenceReady || gameStarted;
      readyButton.hidden = gameStarted;
    }
  }

  function updateStartGameAvailability(isOnline = connected) {
    if (roomReadySummary) {
      roomReadySummary.hidden = gameStarted;
      roomReadySummary.textContent = `준비 ${currentParticipants.filter(player => player.ready).length}/${currentParticipants.length}명`;
    }
    if (readyNote) {
      readyNote.hidden = gameStarted || currentParticipant?.host === true;
    }
    if (!startButton) {
      return;
    }

    const isHost = currentParticipant?.host === true;
    const hasMinimumPlayers = currentParticipants.length >= MIN_GAME_PLAYERS;
    const allPlayersReady = currentParticipants.length > 0
      && currentParticipants.every(participant => participant.ready === true);
    const canStart = isOnline
      && joinedRoom
      && presenceReady
      && isHost
      && !gameStarted
      && hasMinimumPlayers
      && allPlayersReady;

    startButton.hidden = !isHost || gameStarted;
    startButton.disabled = !canStart;

    if (!startGameNotice) {
      return;
    }
    startGameNotice.hidden = !isHost || gameStarted;
    if (!isHost || gameStarted) {
      return;
    }
    if (!hasMinimumPlayers) {
      startGameNotice.textContent = `게임 시작에는 최소 ${MIN_GAME_PLAYERS}명이 필요합니다.`;
    } else if (!allPlayersReady) {
      startGameNotice.textContent = '모든 참가자가 준비해야 합니다.';
    } else if (!isOnline || !joinedRoom || !presenceReady) {
      startGameNotice.textContent = '게임방 연결을 확인하고 있습니다.';
    } else {
      startGameNotice.textContent = '모든 참가자가 준비되었습니다. 게임을 시작할 수 있습니다.';
    }
  }

  function updateChatAvailability(isOnline = connected) {
    const currentGamePlayer = Array.isArray(gameState?.players)
      ? gameState.players.find(player => Number(player.userId) === userId)
      : null;
    const isNewWaitingParticipant = gameState?.phase === 'FINISHED' && !currentGamePlayer;
    const isFinished = gameState?.phase === 'FINISHED';
    const isEliminated = !isFinished && currentGamePlayer?.alive === false;
    const alive = !gameState || currentGamePlayer?.alive === true || isNewWaitingParticipant;
    const isNight = gameState?.phase === 'NIGHT';
    const isRoleAssignment = gameState?.phase === 'ROLE_ASSIGNMENT';
    const isFinalDefense = gameState?.phase === 'FINAL_DEFENSE';
    const isDefendant = Number(gameState?.nominatedUserId) === userId;
    const canUseDeadChat = !isFinished && !isRoleAssignment
      && Boolean(gameState) && (!alive || currentRole === 'MEDIUM');
    const canUsePublic = !isEliminated && (isFinished || (!isNight && !isRoleAssignment
      && (!isFinalDefense || isDefendant)));
    const canUseMafia = !isFinished && (currentRole === 'MAFIA'
      || (currentRole === 'SPY' && mafiaChatUnlocked))
      && alive && !isRoleAssignment;
    const canChat = isOnline
      && joinedRoom
      && presenceReady
      && (canUsePublic || canUseMafia || canUseDeadChat);

    const publicOption = chatChannel?.querySelector('option[value="PUBLIC"]');
    const mafiaOption = chatChannel?.querySelector('option[value="MAFIA"]');
    const deadOption = chatChannel?.querySelector('option[value="DEAD"]');
    if (publicOption) {
      publicOption.hidden = isEliminated;
      publicOption.disabled = !canUsePublic;
      publicOption.textContent = '전체 채널';
    }
    if (mafiaOption) {
      mafiaOption.hidden = !canUseMafia;
      mafiaOption.disabled = !canUseMafia;
    }
    if (deadOption) {
      deadOption.hidden = !canUseDeadChat;
      deadOption.disabled = !canUseDeadChat;
    }
    if (chatChannel) {
      if (isFinished) {
        chatChannel.value = 'PUBLIC';
      } else if (isEliminated) {
        chatChannel.value = 'DEAD';
      } else if (!canUsePublic && !canUseDeadChat && canUseMafia) {
        chatChannel.value = 'MAFIA';
      } else if (!canUsePublic && !canUseMafia && canUseDeadChat) {
        chatChannel.value = 'DEAD';
      } else if (chatChannel.value === 'MAFIA' && !canUseMafia) {
        chatChannel.value = canUseDeadChat ? 'DEAD' : 'PUBLIC';
      } else if (chatChannel.value === 'DEAD' && !canUseDeadChat) {
        chatChannel.value = canUsePublic ? 'PUBLIC' : 'MAFIA';
      } else if (chatChannel.value === 'PUBLIC' && !canUsePublic) {
        chatChannel.value = canUseDeadChat ? 'DEAD' : 'MAFIA';
      }
      if (chatChannel.value === 'MAFIA' && !canUseMafia) {
        chatChannel.value = 'PUBLIC';
      }
      chatChannel.disabled = !isOnline
        || !joinedRoom
        || !presenceReady
        || (!canUsePublic && !canUseMafia && !canUseDeadChat);
    }
    if (submitButton) {
      submitButton.disabled = !canChat;
    }
    if (input) {
      input.disabled = !canChat;
    }
    if (chatChannelHeading && chatChannel) {
      chatChannelHeading.textContent = '채팅';
    }
    if (chatChannel && chatChannelContextName && chatChannelContextStatus) {
      const channelLabels = { PUBLIC: '전체 채널', MAFIA: '마피아 채널', DEAD: '사망자 채널' };
      const channel = chatChannel.value;
      const canUseSelectedChannel = channel === 'MAFIA'
        ? canUseMafia
        : channel === 'DEAD' ? canUseDeadChat : canUsePublic;
      chatChannelContextName.textContent = channelLabels[channel] || '채팅';
      chatChannelContextStatus.textContent = !isOnline
        ? '연결 중'
        : !joinedRoom || !presenceReady
          ? '입장 확인 중'
          : canUseSelectedChannel ? '대화 중' : '읽기 전용';
    }
    if (chatPermissionNotice) {
      chatPermissionNotice.hidden = canChat || !isOnline || !joinedRoom || !presenceReady;
      chatPermissionNotice.textContent = isRoleAssignment
        ? '역할 확인 중에는 채팅을 보낼 수 없습니다.'
        : isNight ? '밤에는 전체 채널을 읽기만 할 수 있습니다.'
          : isFinalDefense ? '최종 변론 중에는 지목된 참가자만 전체 채널에서 발언할 수 있습니다.'
            : '현재 채널은 읽기 전용입니다.';
    }
  }

  function stopGameTimer() {
    if (gameTimerId !== null) {
      window.clearInterval(gameTimerId);
      gameTimerId = null;
    }
  }

  function updateGameTimer() {
    if (!gameState || !gameTimerElement) {
      return;
    }

    const phaseEndsAt = Number(gameState.phaseEndsAt);
    const remainingSeconds = Number.isFinite(phaseEndsAt)
      ? Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000))
      : Math.max(0, Number(gameState.remainingSeconds) || 0);
    gameTimerElement.textContent = `${remainingSeconds}초`;
    if (remainingSeconds === 0) {
      stopGameTimer();
    }
  }

  function startGameTimer() {
    stopGameTimer();
    updateGameTimer();
    gameTimerId = window.setInterval(updateGameTimer, 1000);
  }

  function renderGameState(state) {
    if (!gamePanel || !state || typeof state.phase !== 'string') {
      return;
    }

    const phaseChanged = state.phase !== lastGamePhase;
    if (phaseChanged) {
      gameActionSubmitted = false;
      if (state.phase === 'ROLE_ASSIGNMENT') {
        roleConfirmed = false;
        roleConfirmationPending = false;
      }
      lastGamePhase = state.phase;
      clearNightResult();
    }
    // 역할 정보는 개인 큐로, 페이즈·타이머·생존자 목록은 공개 토픽으로 받는다.
    // 공개 상태가 갱신될 때마다 행동 버튼과 타이머도 함께 다시 계산한다.
    gameState = state;
    if (roomAliveSummary) {
      roomAliveSummary.hidden = state.phase === 'FINISHED';
      roomAliveSummary.textContent = `생존 ${state.players?.filter(player => player.alive).length || 0}명`;
    }
    if (phaseNextNotice) phaseNextNotice.hidden = state.phase !== 'DAY_DISCUSSION';
    if (phaseChanged && state.phase !== 'ROLE_ASSIGNMENT') {
      window.bootstrap?.Modal.getInstance?.(gameRoleModal)?.hide();
    }
    if (phaseChanged && state.phase === 'FINISHED') {
      window.refreshPlayerLevel?.();
    }
    updateNightBackground(state.phase);
    updateParticipantDeathStates();
    gamePanel.hidden = false;
    if (readyNote) {
      readyNote.hidden = true;
    }
    const currentGamePlayer = Array.isArray(state.players)
      ? state.players.find(player => Number(player.userId) === userId)
      : null;
    if (currentGamePlayer && !currentGamePlayer.alive) {
      // Do not keep a private investigation result visible after the investigator dies.
      clearNightResult();
    }
    if (gamePhaseTitle) {
      gamePhaseTitle.textContent = GAME_PHASE_LABELS[state.phase] || state.phase;
    }
    if (gameMessage) {
      gameMessage.textContent = state.phase === 'DAY_DISCUSSION'
        ? '참가자를 클릭해 직업 메모 · 나만 보는 추정 기록'
        : state.message || '';
    }
    if (finalDefenseNotice) {
      const isDefense = state.phase === 'FINAL_DEFENSE';
      finalDefenseNotice.hidden = !isDefense;
      if (isDefense) {
        finalDefenseNotice.textContent = Number(state.nominatedUserId) === userId
          ? '최종 변론 시간입니다. 전체 채널에서 발언할 수 있습니다.'
          : '지목된 참가자의 최종 변론을 듣고 처형 여부를 결정해 주세요.';
      }
    }
    renderGameResult(state);
    updateChatAvailability();
    updateGameActions();
    updateRoleConfirmation();
    startGameTimer();
  }

  function clearGameRole() {
    currentRole = null;
    mafiaChatUnlocked = false;
    roleConfirmed = false;
    roleConfirmationPending = false;
    if (gameRolePanel) {
      gameRolePanel.hidden = true;
    }
    if (gameRoleLabel) {
      gameRoleLabel.textContent = '';
    }
    if (mafiaTeammatesPanel) {
      mafiaTeammatesPanel.hidden = true;
    }
    mafiaTeammatesList?.replaceChildren();
    if (noMafiaTeammatesNotice) {
      noMafiaTeammatesNotice.hidden = true;
    }
    updateChatAvailability();
    updateRoleConfirmation();
  }

  function renderGameRole(roleAssignment) {
    if (!gameRolePanel || !gameRoleLabel || !roleAssignment
        || Number(roleAssignment.roomId) !== Number(roomId)
        || typeof roleAssignment.roleLabel !== 'string') {
      return;
    }

    if (currentRole !== roleAssignment.role) {
      mafiaChatUnlocked = false;
    }
    gameRoleLabel.textContent = roleAssignment.roleLabel;
    currentRole = roleAssignment.role;
    if (typeof roleAssignment.mafiaChatUnlocked === 'boolean') {
      mafiaChatUnlocked = roleAssignment.mafiaChatUnlocked;
    }
    renderMafiaTeammates(roleAssignment);
    roleConfirmed = roleAssignment.confirmed === true;
    roleConfirmationPending = false;
    gameRolePanel.hidden = false;
    updateChatAvailability();
    updateGameActions();
    updateRoleConfirmation();
  }

  function renderMafiaTeammates(roleAssignment) {
    if (!mafiaTeammatesPanel || !mafiaTeammatesList) {
      return;
    }

    mafiaTeammatesList.replaceChildren();
    const teammates = currentRole === 'MAFIA' && Array.isArray(roleAssignment.mafiaTeammates)
      ? roleAssignment.mafiaTeammates.filter(name => typeof name === 'string' && name.trim() !== '')
      : [];
    teammates.forEach(nickname => {
      const item = document.createElement('li');
      item.textContent = nickname;
      mafiaTeammatesList.append(item);
    });

    const isMafia = currentRole === 'MAFIA';
    mafiaTeammatesPanel.hidden = !isMafia;
    mafiaTeammatesList.hidden = !isMafia || teammates.length === 0;
    if (noMafiaTeammatesNotice) {
      noMafiaTeammatesNotice.hidden = !isMafia || teammates.length > 0;
    }
  }

  function updateRoleConfirmation() {
    if (gameRoleModal) {
      if (gameState?.phase === 'ROLE_ASSIGNMENT' && currentRole && !roleConfirmed) {
        window.bootstrap?.Modal.getOrCreateInstance(gameRoleModal).show();
      } else if (gameState?.phase === 'ROLE_ASSIGNMENT' && roleConfirmed) {
        window.bootstrap?.Modal.getInstance?.(gameRoleModal)?.hide();
      }
    }
    if (!confirmGameRole) {
      return;
    }
    confirmGameRole.hidden = gameState?.phase !== 'ROLE_ASSIGNMENT';
    confirmGameRole.disabled = !connected || !joinedRoom || !presenceReady
      || !currentRole || roleConfirmed || roleConfirmationPending;
    confirmGameRole.textContent = roleConfirmed ? '확인 완료' : '역할 확인 완료';
  }

  function clearGameResult() {
    if (gameResultPanel) {
      gameResultPanel.hidden = true;
    }
    if (gameWinnerLabel) {
      gameWinnerLabel.textContent = '';
    }
    if (gameResultRoleLabel) {
      gameResultRoleLabel.textContent = '-';
    }
    if (gameResultAliveLabel) {
      gameResultAliveLabel.textContent = '-';
    }
    if (gameResultNotice) {
      gameResultNotice.textContent = '같은 게임방에서 다시 준비할 수 있습니다.';
    }
    if (gameRoleRevealPanel) {
      gameRoleRevealPanel.hidden = true;
    }
    if (gameRoleRevealList) {
      gameRoleRevealList.replaceChildren();
    }
  }

  function renderGameResult(state) {
    if (!gameResultPanel || !gameWinnerLabel) {
      return;
    }

    const winnerLabel = GAME_WINNER_LABELS[state.winningFaction];
    if (!state.gameOver || !winnerLabel) {
      clearGameResult();
      return;
    }

    gameWinnerLabel.textContent = winnerLabel;
    gameResultPanel.hidden = false;
    renderGameRoleReveal(state);
    clearGameRole();
  }

  function renderGameRoleReveal(state) {
    if (!gameRoleRevealPanel || !gameRoleRevealList || state.phase !== 'FINISHED') {
      return;
    }

    const players = Array.isArray(state.players) ? state.players : [];
    const revealedPlayers = players.filter(player => typeof player.role === 'string');
    if (revealedPlayers.length === 0) {
      gameRoleRevealPanel.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    revealedPlayers.forEach(player => {
      const item = document.createElement('li');
      const roleLabel = GAME_ROLE_LABELS[player.role] || player.role;
      item.textContent = `${player.nickname || '알 수 없음'} · ${roleLabel} · ${player.alive ? '생존' : '사망'}`;
      fragment.append(item);
    });
    gameRoleRevealList.replaceChildren(fragment);
    gameRoleRevealPanel.hidden = false;
  }

  function renderGameResultDetails(result) {
    if (!result || Number(result.roomId) !== Number(roomId)) {
      return;
    }

    // The public FINISHED state is the authoritative boundary for a result.
    // Ignore delayed private results from the previous game after replay starts.
    if (!gameState || gameState.phase !== 'FINISHED') {
      return;
    }

    const winnerLabel = result.winningFactionLabel
      || GAME_WINNER_LABELS[result.winningFaction];
    if (gameWinnerLabel && winnerLabel) {
      gameWinnerLabel.textContent = winnerLabel;
    }
    if (gameResultRoleLabel && typeof result.roleLabel === 'string') {
      gameResultRoleLabel.textContent = result.roleLabel;
    }
    if (gameResultAliveLabel && typeof result.alive === 'boolean') {
      gameResultAliveLabel.textContent = result.alive ? '생존' : '사망';
    }
    if (gameResultNotice) {
      gameResultNotice.textContent = '같은 게임방에서 다시 준비할 수 있습니다.';
    }
    if (gameResultPanel) {
      gameResultPanel.hidden = false;
    }
  }

  function clearNightResult() {
    if (nightResultPanel) {
      nightResultPanel.hidden = true;
    }
    if (nightResultFactionLabel) {
      nightResultFactionLabel.textContent = '';
    }
    if (nightResultLabel) {
      nightResultLabel.textContent = '';
      nightResultLabel.hidden = true;
    }
    if (nightResultTitle) {
      nightResultTitle.textContent = '경찰 조사 결과';
    }
    if (nightResultMafiaList) {
      nightResultMafiaList.hidden = true;
      nightResultMafiaList.textContent = '';
    }
  }

  function renderNightResult(result) {
    if (!result || Number(result.roomId) !== Number(roomId)
        || !nightResultPanel || !nightResultLabel) {
      return;
    }

    const targetNickname = result.targetNickname || '대상';
    const factionCode = String(result.faction || '').toUpperCase();
    const rawFactionLabel = INVESTIGATION_FACTION_LABELS[factionCode]
      || result.factionLabel
      || factionCode
      || '알 수 없음';
    const factionLabel = rawFactionLabel === '마피아'
      ? '마피아팀'
      : rawFactionLabel === '시민'
        ? '시민팀'
        : rawFactionLabel;
    const roleLabel = (typeof result.roleLabel === 'string' && result.roleLabel.trim() !== '')
      ? result.roleLabel
      : GAME_ROLE_LABELS[result.role] || result.role;
    const hasRoleResult = typeof roleLabel === 'string' && roleLabel.trim() !== '';
    if (nightResultTitle) {
      nightResultTitle.textContent = hasRoleResult ? '직업 조사 결과' : '경찰 조사 결과';
    }
    if (nightResultFactionLabel) {
      nightResultFactionLabel.textContent = `${targetNickname}님의 진영: ${factionLabel}`;
    }
    nightResultLabel.textContent = hasRoleResult ? `직업: ${roleLabel}` : '';
    nightResultLabel.hidden = !hasRoleResult;
    if (nightResultMafiaList) {
      const mafiaPlayers = Array.isArray(result.mafiaPlayers) ? result.mafiaPlayers : [];
      if (mafiaPlayers.length > 0) {
        const names = mafiaPlayers
          .map(player => player.nickname || '알 수 없음')
          .join(', ');
        nightResultMafiaList.textContent = `확인된 마피아: ${names}`;
        nightResultMafiaList.hidden = false;
      } else {
        nightResultMafiaList.hidden = true;
        nightResultMafiaList.textContent = '';
      }
    }
    nightResultPanel.hidden = false;
  }

  function renderNominationTargets(players) {
    if (!nominationTarget) {
      return;
    }

    const selectedValue = nominationTarget.value;
    nominationTarget.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '참가자를 선택하세요';
    nominationTarget.append(placeholder);

    players
      .filter(player => player.alive && Number(player.userId) !== userId)
      .forEach(player => {
        const option = document.createElement('option');
        option.value = String(player.userId);
        option.textContent = player.nickname || '알 수 없음';
        nominationTarget.append(option);
      });

    if ([...nominationTarget.options].some(option => option.value === selectedValue)) {
      nominationTarget.value = selectedValue;
    }
  }

  function renderNightTargets(players, actionConfig) {
    if (!nightTarget || !actionConfig) {
      return;
    }

    const selectedValue = nightTarget.value;
    nightTarget.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '참가자를 선택하세요';
    nightTarget.append(placeholder);

    const targetType = actionConfig.targetType || 'ALIVE';
    players
      .filter(player => targetType === 'DEAD'
        ? !player.alive
        : targetType === 'ALIVE_OTHER'
          ? player.alive && Number(player.userId) !== userId
          : player.alive)
      .forEach(player => {
        const option = document.createElement('option');
        option.value = String(player.userId);
        option.textContent = player.nickname || '알 수 없음';
        nightTarget.append(option);
      });

    if ([...nightTarget.options].some(option => option.value === selectedValue)) {
      nightTarget.value = selectedValue;
    }
    if (nightActionTitle) {
      nightActionTitle.textContent = actionConfig.title;
    }
  }

  function updateGameActions(isOnline = connected) {
    if (!gameActions || !gameState) {
      updatePlayerCardInteractions();
      return;
    }

    const players = Array.isArray(gameState.players) ? gameState.players : [];
    const currentGamePlayer = players.find(player => Number(player.userId) === userId);
    const canAct = isOnline
      && joinedRoom
      && presenceReady
      && currentGamePlayer?.alive === true
      && !gameActionSubmitted;
    const isNominationPhase = gameState.phase === 'NOMINATION_VOTE';
    const isExecutionPhase = gameState.phase === 'EXECUTION_VOTE';
    const isNightPhase = gameState.phase === 'NIGHT';
    const nightActionConfig = NIGHT_ACTIONS[currentRole];
    const canUseNightAction = isNightPhase && nightActionConfig !== undefined;
    const isExecutionVoter = !isExecutionPhase
      || Number(gameState.nominatedUserId) !== userId;

    gameActions.hidden = !isNominationPhase && !isExecutionPhase && !canUseNightAction;
    if (nominationAction) {
      nominationAction.hidden = !isNominationPhase;
    }
    if (executionAction) {
      executionAction.hidden = !isExecutionPhase;
    }
    if (nightAction) {
      nightAction.hidden = !canUseNightAction;
    }
    if (isNominationPhase) {
      renderNominationTargets(players);
      if (submitNomination) {
        submitNomination.disabled = !canAct || !nominationTarget?.value;
      }
    }
    if (isExecutionPhase) {
      if (executePlayer) {
        executePlayer.disabled = !canAct || !isExecutionVoter;
      }
      if (sparePlayer) {
        sparePlayer.disabled = !canAct || !isExecutionVoter;
      }
    }
    if (canUseNightAction) {
      renderNightTargets(players, nightActionConfig);
      if (submitNightAction) {
        submitNightAction.disabled = !canAct || !nightTarget?.value;
      }
    }
    updatePlayerCardInteractions();

    if (!gameActionStatus) {
      return;
    }
    gameActionStatus.hidden = gameState.phase === 'ROLE_ASSIGNMENT';
    if (currentGamePlayer && !currentGamePlayer.alive) {
      gameActionStatus.textContent = '사망한 참가자는 투표할 수 없습니다.';
    } else if (gameState.phase === 'ROLE_ASSIGNMENT') {
      gameActionStatus.textContent = '';
    } else if (gameState.phase === 'FINAL_DEFENSE') {
      gameActionStatus.textContent = '변론이 끝나면 처형 찬반 투표가 시작됩니다.';
    } else if (isExecutionPhase && !isExecutionVoter) {
      gameActionStatus.textContent = '지목된 참가자는 처형 투표에 참여할 수 없습니다.';
    } else if (gameActionSubmitted) {
      gameActionStatus.textContent = '투표가 제출되었습니다.';
    } else if (isNominationPhase || isExecutionPhase) {
      const submittedVotes = Number(gameState.submittedVotes) || 0;
      const eligibleVoters = Number(gameState.eligibleVoters) || 0;
      gameActionStatus.textContent = `제출된 투표 ${submittedVotes}/${eligibleVoters}`;
    } else if (isNightPhase && !nightActionConfig) {
      gameActionStatus.textContent = '시민은 밤 행동을 할 수 없습니다.';
    } else if (isNightPhase) {
      gameActionStatus.textContent = '밤 행동 대상을 선택해 주세요.';
    } else {
      gameActionStatus.textContent = '';
    }
  }

  function updateParticipantDeathStates() {
    if (!memberGrid) {
      return;
    }

    const hasActiveGame = gameStarted || (gameState && gameState.phase !== 'FINISHED');
    const playersById = hasActiveGame && Array.isArray(gameState?.players)
      ? new Map(gameState.players.map(player => [Number(player.userId), player]))
      : new Map();

    memberGrid.querySelectorAll('.member[data-user-id]').forEach(article => {
      const player = playersById.get(Number(article.dataset.userId));
      const isDead = player?.alive === false;
      article.classList.toggle('participant-dead', isDead);

      const status = article.querySelector('small');
      if (status) {
        status.dataset.lifeStatus = player ? (isDead ? 'dead' : 'alive') : 'waiting';
        status.textContent = player
          ? `${article.classList.contains('host') ? '방장 · ' : ''}${isDead ? '사망' : '생존'}`
          : status.dataset.baseStatus;
      }
    });
    updatePlayerCardInteractions();
  }

  function updatePlayerCardInteractions() {
    if (!memberGrid) {
      return;
    }

    const players = Array.isArray(gameState?.players) ? gameState.players : [];
    const currentGamePlayer = players.find(player => Number(player.userId) === userId);
    const canAct = connected && joinedRoom && presenceReady
      && currentGamePlayer?.alive === true && !gameActionSubmitted;
    const canTakeNotes = connected && joinedRoom && presenceReady
      && Boolean(gameState) && gameState.phase !== 'FINISHED';
    const visibleTargetSelect = !gameActions?.hidden && !nominationAction?.hidden
      ? nominationTarget
      : (!gameActions?.hidden && !nightAction?.hidden ? nightTarget : null);
    const selectableIds = new Set(visibleTargetSelect
      ? Array.from(visibleTargetSelect.options)
        .filter(option => option.value !== '')
        .map(option => option.value)
      : []);
    const selectedId = visibleTargetSelect?.value || '';
    if (!canTakeNotes) {
      window.bootstrap?.Modal.getInstance?.(playerMemoModalElement)?.hide();
      activeMemoTargetId = null;
    }

    memberGrid.querySelectorAll('button.member[data-user-id]').forEach(card => {
      const id = card.dataset.userId;
      const isCurrentUser = userId !== null
        ? Number(id) === userId
        : card.dataset.nickname === nickname;
      const isTargetable = canAct && selectableIds.has(id);
      const canWriteMemo = canTakeNotes && !isCurrentUser;
      const canViewRole = isCurrentUser && currentRole && gameRoleModal
        && !visibleTargetSelect && gameState?.phase !== 'EXECUTION_VOTE';
      const isSelected = Boolean(selectableIds.has(id) && id === selectedId);
      card.disabled = !isTargetable && !canWriteMemo && !canViewRole;
      card.classList.toggle('is-role-details', Boolean(canViewRole));
      card.classList.toggle('is-targetable', isTargetable);
      card.classList.toggle('is-memo-target', canWriteMemo && !isTargetable);
      card.classList.toggle('is-selected', isSelected);
      const selectionLabel = card.querySelector('.selection-label');
      if (isSelected) {
        const label = selectionLabel || document.createElement('span');
        label.className = 'selection-label';
        label.textContent = gameActionSubmitted ? '✓ 제출됨' : '✓ 선택됨';
        if (!selectionLabel) card.append(label);
      } else {
        selectionLabel?.remove();
      }
      if (canWriteMemo || canViewRole) {
        card.setAttribute('aria-haspopup', 'dialog');
      } else {
        card.removeAttribute('aria-haspopup');
      }
      if (isTargetable || isSelected) {
        card.setAttribute('aria-pressed', String(isSelected));
        const actionLabel = visibleTargetSelect === nominationTarget ? '지목 투표' : '밤 행동';
        card.setAttribute('aria-label', `${card.dataset.nickname} ${actionLabel} 대상으로 선택`);
      } else {
        card.removeAttribute('aria-pressed');
        card.setAttribute('aria-label', canWriteMemo
          ? `${card.dataset.nickname} 메모 작성`
          : `${card.dataset.nickname}${canViewRole ? ', 내 역할 상세 보기' : ''}${card.classList.contains('participant-dead') ? ', 사망' : ''}`);
      }

      const memoBadge = card.querySelector('.memo-badge');
      const memoRole = playerMemos[id];
      if ((isCurrentUser && Object.hasOwn(GAME_ROLE_LABELS, currentRole))
          || (!isCurrentUser && (memoRole || canWriteMemo))) {
        const badge = memoBadge || document.createElement('span');
        badge.className = 'memo-badge';
        badge.textContent = isCurrentUser
          ? `내 역할 · ${GAME_ROLE_LABELS[currentRole]}`
          : memoRole ? `내 추정 · ${MEMO_ROLE_LABELS[memoRole]}` : '직업 메모 · 미정';
        if (!memoBadge) {
          card.append(badge);
        }
      } else {
        memoBadge?.remove();
      }
    });
  }

  function openPlayerMemo(card) {
    if (!playerMemoModalElement || !playerMemoForm || !playerMemoRole) {
      return;
    }
    activeMemoTargetId = card.dataset.userId;
    if (playerMemoModalLabel) {
      playerMemoModalLabel.textContent = `${card.dataset.nickname} 메모`;
    }
    playerMemoRole.value = playerMemos[activeMemoTargetId] || '';
    window.bootstrap?.Modal.getOrCreateInstance(playerMemoModalElement).show();
  }

  function renderParticipants(participants, status, roomCapacityValue, roomLocked) {
    if (forcedLeave || !memberGrid || !Array.isArray(participants)) {
      return;
    }

    // 서버가 보낸 참가자 목록을 기준으로 화면과 현재 사용자 상태를 함께 갱신한다.
    // 현재 사용자가 목록에서 사라지면 다른 방으로 이동한 것으로 보고 방을 나간다.
    currentParticipants = participants;
    currentRoomPlayerCount = participants.length;
    const nextCapacity = Number(roomCapacityValue);
    if (Number.isFinite(nextCapacity) && nextCapacity > 0) {
      capacity = nextCapacity;
    }
    if (typeof roomLocked === 'boolean' && roomLockIndicator) {
      roomLockIndicator.hidden = !roomLocked;
      roomLockIndicator.classList.toggle('d-none', !roomLocked);
    }
    if (roomCapacity) {
      roomCapacity.textContent = String(capacity);
    }
    if (typeof status === 'string') {
      gameStarted = status === 'PLAYING';
      if (roomStatus) {
        roomStatus.textContent = gameStarted ? '게임 중' : '대기 중';
        roomStatus.classList.toggle('bg-success-subtle', !gameStarted);
        roomStatus.classList.toggle('text-success-emphasis', !gameStarted);
        roomStatus.classList.toggle('bg-secondary-subtle', gameStarted);
        roomStatus.classList.toggle('text-secondary-emphasis', gameStarted);
      }
    }
    const fragment = document.createDocumentFragment();
    const wasJoined = joinedRoom;
    currentParticipant = null;

    participants.forEach(participant => {
      const article = document.createElement('button');
      article.type = 'button';
      article.className = [
        'member',
        participant.host ? 'host' : '',
        participant.ready ? 'participant-ready' : ''
      ].filter(Boolean).join(' ');
      article.dataset.userId = String(participant.userId);
      article.dataset.nickname = participant.nickname || '알 수 없음';

      const avatar = document.createElement('span');
      avatar.className = `avatar${participant.host ? ' a1' : ''}`;
      avatar.textContent = getSenderInitial(participant.nickname || '?');

      const name = document.createElement('b');
      name.textContent = participant.nickname || '알 수 없음';

      const status = document.createElement('small');
      const labels = [];
      if (participant.host) {
        labels.push('방장');
      }
      labels.push(participant.ready ? '준비 완료' : '대기 중');
      status.dataset.baseStatus = labels.join(' · ');
      status.textContent = status.dataset.baseStatus;

      article.append(avatar, name, status);
      fragment.append(article);

      const isCurrentUser = userId !== null
        ? Number(participant.userId) === userId
        : participant.nickname === nickname;
      if (isCurrentUser) {
        name.textContent += ' · 나';
        currentParticipant = participant;
      }
    });

    if (roomSettingsButton) {
      const canUseRoomSettings = currentParticipant?.host === true
        || (!currentParticipant && isRoomHost);
      roomSettingsButton.hidden = gameStarted || !canUseRoomSettings;
    }

    const emptySeats = Math.max(capacity - participants.length, 0);
    for (let index = 0; index < emptySeats; index += 1) {
      const emptySeat = document.createElement('article');
      emptySeat.className = 'member empty-seat';
      emptySeat.innerHTML = '<div class="avatar">+</div><b>빈 자리</b>';
      fragment.append(emptySeat);
    }

    memberGrid.replaceChildren(fragment);
    updateParticipantDeathStates();
    if (roomPlayerCount) {
      roomPlayerCount.textContent = participants.length;
    }
    if (roomMemberCount) {
      roomMemberCount.textContent = participants.length;
    }
    updateRoomSettingsCapacityValidation();
    joinedRoom = currentParticipant !== null;
    presenceReady = currentParticipant !== null;
    renderReadyButton(currentParticipant?.ready || false);
    updateReadyAvailability();
    updateStartGameAvailability();
    updateChatAvailability();
    updatePlayerCardInteractions();

    if (wasJoined && currentParticipant === null) {
      forceLeaveRoom();
    }
  }

  function connect() {
    if (!shouldReconnect || (socket && socket.readyState <= WebSocket.OPEN)) {
      return;
    }

    // 재접속 시 이전 연결의 구독·게임 상태를 초기화한 뒤 새 STOMP 세션을 만든다.
    // 서버가 입장 확인과 상태 동기화를 다시 보내므로 클라이언트 상태를 직접 추정하지 않는다.
    joinedRoom = false;
    presenceReady = false;
    currentReady = false;
    gameStarted = false;
    currentParticipants = [];
    currentParticipant = null;
    gameState = null;
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    lastGamePhase = null;
    gameActionSubmitted = false;
    stopGameTimer();
    renderReadyButton(false);
    updateChatAvailability(false);
    updateStartGameAvailability(false);
    updateGameActions(false);
    updateRoleConfirmation();
    setConnectionStatus('연결 중', false);
    const connection = new WebSocket(socketUrl);
    const frameParser = createFrameParser(frame => handleFrame(frame, connection));
    socket = connection;
    roomTopicsSubscribed = false;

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
    connection.addEventListener('error', () => {
      if (socket !== connection) {
        return;
      }
      setConnectionStatus('오류', false);
      setNotice('채팅 연결에 문제가 있습니다.');
    });
    connection.addEventListener('close', () => {
      if (socket !== connection) {
        return;
      }
      connected = false;
      stopHeartbeat();
      stopHeartbeat = () => {};
      updateReadyAvailability(false);
      updateStartGameAvailability(false);
      updateGameActions(false);
      if (forcedLeave) {
        return;
      }
      setConnectionStatus('재연결 중', false);
      setNotice('채팅 연결이 끊겼습니다. 다시 연결하는 중입니다.');
      if (shouldReconnect) {
        reconnectController.schedule();
      }
    });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content) {
      return;
    }
    if (!connected || !joinedRoom || !presenceReady || socket.readyState !== WebSocket.OPEN) {
      showToast('채팅 서버에 연결 중입니다.');
      return;
    }

    const channel = chatChannel?.value === 'MAFIA'
      ? 'mafia-chat'
      : chatChannel?.value === 'DEAD'
        ? 'dead-chat'
        : 'chat';
    socket.send(createFrame('SEND', {
      destination: `/app/rooms/${roomId}/${channel}`,
      'content-type': 'application/json'
    }, JSON.stringify({ content })));
    input.value = '';
    input.focus();
  });

  chatChannel?.addEventListener('change', () => updateChatAvailability());
  roomSettingsMaxPlayers?.addEventListener('change', updateRoomSettingsCapacityValidation);
  roomSettingsForm?.addEventListener('submit', event => {
    if (!updateRoomSettingsCapacityValidation()) {
      event.preventDefault();
    }
  });
  updateRoomSettingsCapacityValidation();

  readyButton?.addEventListener('click', () => {
    if (!connected || !joinedRoom || !presenceReady || socket.readyState !== WebSocket.OPEN) {
      showToast('게임방 연결 중입니다.');
      return;
    }

    socket.send(createFrame('SEND', {
      destination: `/app/rooms/${roomId}/ready`,
      'content-type': 'application/json'
    }, JSON.stringify({ ready: !currentReady })));
  });

  startButton?.addEventListener('click', () => {
    if (!connected || !joinedRoom || !presenceReady || !currentParticipant?.host) {
      showToast(startGameNotice?.textContent || '게임방 연결 중입니다.');
      return;
    }
    if (startButton.disabled || socket.readyState !== WebSocket.OPEN) {
      showToast(startGameNotice?.textContent || '모든 참가자가 준비해야 합니다.');
      return;
    }

    socket.send(createFrame('SEND', {
      destination: `/app/rooms/${roomId}/start`,
      'content-type': 'application/json'
    }, '{}'));
  });

  confirmGameRole?.addEventListener('click', () => {
    if (confirmGameRole.disabled || gameState?.phase !== 'ROLE_ASSIGNMENT') {
      return;
    }
    roleConfirmationPending = true;
    updateRoleConfirmation();
    sendGameAction({ action: 'ROLE_CONFIRM' });
  });

  nominationTarget?.addEventListener('change', () => updateGameActions());
  nightTarget?.addEventListener('change', () => updateGameActions());

  memberGrid?.addEventListener('click', event => {
    const card = event.target.closest('button.member[data-user-id]');
    if (!card || !memberGrid.contains(card) || card.disabled) {
      return;
    }

    if (card.classList.contains('is-targetable')) {
      const targetSelect = !gameActions?.hidden && !nominationAction?.hidden
        ? nominationTarget
        : nightTarget;
      if (targetSelect && Array.from(targetSelect.options).some(option => option.value === card.dataset.userId)) {
        targetSelect.value = card.dataset.userId;
        targetSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (card.classList.contains('is-memo-target')) {
      openPlayerMemo(card);
    } else if (card.classList.contains('is-role-details')) {
      window.bootstrap?.Modal.getOrCreateInstance(gameRoleModal).show();
    }
  });

  // If the phase changes during Bootstrap's opening transition, close after it settles.
  playerMemoModalElement?.addEventListener('shown.bs.modal', updatePlayerCardInteractions);

  playerMemoForm?.addEventListener('submit', event => {
    event.preventDefault();
    if (!activeMemoTargetId || !connected || !joinedRoom || !presenceReady
        || !gameState || gameState.phase === 'FINISHED'
        || !gameState.players?.some(player => String(player.userId) === activeMemoTargetId)) {
      return;
    }

    const selectedRole = playerMemoRole?.value || '';
    if (selectedRole && !Object.hasOwn(MEMO_ROLE_LABELS, selectedRole)) {
      return;
    }
    const nextMemos = { ...playerMemos };
    if (selectedRole) {
      nextMemos[activeMemoTargetId] = selectedRole;
    } else {
      delete nextMemos[activeMemoTargetId];
    }
    try {
      window.localStorage.setItem(playerMemoStorageKey, JSON.stringify(nextMemos));
    } catch {
      showToast('메모를 저장할 수 없습니다. 브라우저 저장 공간을 확인해 주세요.');
      return;
    }
    playerMemos = nextMemos;
    updatePlayerCardInteractions();
    window.bootstrap?.Modal.getOrCreateInstance(playerMemoModalElement).hide();
  });

  submitNomination?.addEventListener('click', () => {
    const targetUserId = Number(nominationTarget?.value);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      showToast('지목할 참가자를 선택해 주세요.');
      return;
    }
    sendGameAction({ targetUserId });
  });

  executePlayer?.addEventListener('click', () => sendGameAction({ execute: true }));
  sparePlayer?.addEventListener('click', () => sendGameAction({ execute: false }));

  submitNightAction?.addEventListener('click', () => {
    const actionConfig = NIGHT_ACTIONS[currentRole];
    const targetUserId = Number(nightTarget?.value);
    if (!actionConfig) {
      showToast('현재 역할은 밤 행동을 할 수 없습니다.');
      return;
    }
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      showToast('밤 행동 대상을 선택해 주세요.');
      return;
    }
    sendGameAction({ targetUserId, action: actionConfig.action });
  });

  function sendGameAction(payload) {
    if (!connected || !joinedRoom || !presenceReady || socket.readyState !== WebSocket.OPEN) {
      showToast('게임방 연결 중입니다.');
      return;
    }

    // 모든 투표와 밤 행동은 하나의 게임 엔드포인트로 보내며, 제출 직후 버튼을 잠근다.
    // 서버가 오류를 반환하면 handleFrame에서 다시 행동할 수 있도록 상태를 되돌린다.
    socket.send(createFrame('SEND', {
      destination: `/app/rooms/${roomId}/game`,
      'content-type': 'application/json'
    }, JSON.stringify(payload)));
    gameActionSubmitted = true;
    updateGameActions();
  }

  window.addEventListener('beforeunload', () => {
    shouldReconnect = false;
    reconnectController.cancel();
    stopHeartbeat();
    if (connected && socket && socket.readyState === WebSocket.OPEN) {
      socket.send(createFrame('DISCONNECT'));
    }
  });

  connect();
})();
