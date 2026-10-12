(() => {
  const roomId = document.body.dataset.roomId;
  let nickname = document.body.dataset.nickname || '';
  const userId = document.body.dataset.userId ? Number(document.body.dataset.userId) : null;
  const initialCapacity = Number(document.body.dataset.capacity || 0);
  const isRoomHost = document.body.dataset.isHost === 'true';
  const socketUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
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
  const roomSettingsModal = document.querySelector('#roomSettingsModal');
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
  const GAME_PHASE_LABELS = Object.fromEntries(
    (Array.isArray(window.mafiaGamePhaseMetadata) ? window.mafiaGamePhaseMetadata : [])
      .filter(phase => phase && typeof phase.code === 'string' && typeof phase.label === 'string')
      .map(phase => [phase.code, phase.label])
  );
  const GAME_WINNER_LABELS = {
    MAFIA: '마피아 진영 승리',
    CITIZEN: '시민 진영 승리'
  };
  const INVESTIGATION_FACTION_LABELS = {
    MAFIA: '마피아팀',
    CITIZEN: '시민팀'
  };
  const MIN_GAME_PLAYERS = Number(window.mafiaMinimumGamePlayers) || 4;
  if (!roomId || !form || !input || !messages) {
    return;
  }
  if (!window.MafiaRoomState || !window.MafiaRoomChat || !window.MafiaRoomConnection
      || !window.MafiaRoomChatUI || !window.MafiaRoomParticipantsUI || !window.MafiaRoomGameUI) {
    throw new Error('Room state, connection, chat, and UI modules must load before chat.js.');
  }
  const state = window.MafiaRoomState.create({
    roomId,
    nickname,
    userId,
    capacity: initialCapacity,
    currentRoomPlayerCount: Number(roomMemberCount?.textContent || 0)
  });
  const GAME_ROLE_LABELS = state.gameRoleLabels;
  const NIGHT_ACTIONS = state.nightActions;
  const playerMemoStorageKey = state.playerMemoStorageKey;
  const MEMO_ROLE_LABELS = GAME_ROLE_LABELS;
  const chatUI = window.MafiaRoomChatUI.create({
    messages,
    nickname,
    destinations: { deadChat: '/user/queue/dead-chat' }
  });
  const { appendMessage, getMessageChannel, getSenderInitial } = chatUI;

  const chatController = window.MafiaRoomChat.create({
    elements: {
      form,
      input,
      chatChannel,
      chatChannelHeading,
      chatChannelContextName,
      chatChannelContextStatus,
      chatPermissionNotice,
      submitButton: form.querySelector('button[type="submit"]')
    },
    state,
    config: { roomId, userId },
    callbacks: { showToast }
  });
  const updateChatAvailability = chatController.updateAvailability;

  const participantUI = window.MafiaRoomParticipantsUI.create({
    elements: {
      memberGrid,
      roomLockIndicator,
      roomCapacity,
      roomStatus,
      roomSettingsButton,
      roomSettingsModal,
      roomPlayerCount,
      roomMemberCount,
      playerMemoModalElement,
      playerMemoForm,
      playerMemoModalLabel,
      playerMemoRole,
      gameActions,
      gameRoleModal,
      nominationAction,
      nominationTarget,
      nightAction,
      nightTarget
    },
    state,
    config: {
      userId,
      nickname,
      isRoomHost,
      playerMemoStorageKey,
      gameRoleLabels: GAME_ROLE_LABELS,
      memoRoleLabels: MEMO_ROLE_LABELS
    },
    callbacks: {
      getSenderInitial,
      updateRoomSettingsCapacityValidation,
      renderReadyButton,
      updateReadyAvailability,
      updateStartGameAvailability,
      updateChatAvailability,
      forceLeaveRoom,
      showToast
    }
  });
  const renderParticipants = (...args) => {
    participantUI.renderParticipants(...args);
    const currentNickname = state.currentParticipant?.nickname;
    if (typeof currentNickname !== 'string' || currentNickname.trim() === '') {
      return;
    }

    nickname = currentNickname;
    document.body.dataset.nickname = nickname;
    chatUI.setNickname(nickname);
    const initial = Array.from(nickname)[0] || 'U';
    document.querySelectorAll('.user-avatar-sm').forEach(avatar => {
      avatar.textContent = initial;
    });
    document.querySelectorAll('.user-menu-name, .user-menu-nickname').forEach(name => {
      name.textContent = nickname;
    });
  };
  const updateParticipantDeathStates = participantUI.updateParticipantDeathStates;
  const updatePlayerCardInteractions = participantUI.updatePlayerCardInteractions;
  const openPlayerMemo = participantUI.openPlayerMemo;
  const clearGameMemos = participantUI.clearGameMemos;
  const gameUI = window.MafiaRoomGameUI.create({
    elements: {
      gameTimerElement,
      gamePanel,
      roomAliveSummary,
      phaseNextNotice,
      gameRoleModal,
      readyNote,
      gamePhaseTitle,
      gameMessage,
      finalDefenseNotice,
      gameRolePanel,
      gameRoleLabel,
      mafiaTeammatesPanel,
      mafiaTeammatesList,
      noMafiaTeammatesNotice,
      confirmGameRole,
      gameResultPanel,
      gameWinnerLabel,
      gameResultRoleLabel,
      gameResultAliveLabel,
      gameResultNotice,
      gameRoleRevealPanel,
      gameRoleRevealList,
      nightResultPanel,
      nightResultFactionLabel,
      nightResultLabel,
      nightResultTitle,
      nightResultMafiaList,
      nominationTarget,
      nightTarget,
      nightActionTitle,
      gameActions,
      nominationAction,
      executionAction,
      nightAction,
      submitNomination,
      executePlayer,
      sparePlayer,
      submitNightAction,
      gameActionStatus
    },
    state,
    config: {
      roomId,
      userId,
      GAME_PHASE_LABELS,
      GAME_WINNER_LABELS,
      GAME_ROLE_LABELS,
      INVESTIGATION_FACTION_LABELS,
      NIGHT_ACTIONS
    },
    callbacks: {
      updateNightBackground,
      updateParticipantDeathStates,
      updateChatAvailability,
      updatePlayerCardInteractions,
      clearGameMemos
    }
  });
  const {
    clearGameRole,
    clearGameResult,
    clearNightResult,
    renderGameState,
    renderGameRole,
    renderGameResultDetails,
    renderNightResult,
    stopGameTimer,
    updateGameActions,
    updateRoleConfirmation
  } = gameUI;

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

    const currentPlayers = Number.isInteger(state.currentRoomPlayerCount) && state.currentRoomPlayerCount >= 0
      ? state.currentRoomPlayerCount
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
      connectionStatus.textContent = isOnline ? '연결됨' : label;
    }
    if (statusDot) {
      statusDot.classList.toggle('offline', !isOnline);
    }
    updateChatAvailability(isOnline);
    if (!isOnline) {
      state.presenceReady = false;
    }
    updateReadyAvailability(isOnline);
    updateStartGameAvailability(isOnline);
    updateGameActions(isOnline);
    updateRoleConfirmation();
  }

  function resetRoomState() {
    window.MafiaRoomState.resetConnectionState(state);
    gameUI.clearPendingRoleAssignment();
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    updatePlayerCardInteractions();
    stopGameTimer();
    renderReadyButton(false);
    updateChatAvailability(false);
    updateStartGameAvailability(false);
    updateGameActions(false);
    updateRoleConfirmation();
  }

  function updateNightBackground(phase = state.gameState?.phase) {
    document.body?.classList.toggle('night-phase', phase === 'NIGHT');
  }

  function setNotice(message) {
    if (notice) {
      notice.textContent = message;
    }
  }

  function forceLeaveRoom() {
    if (state.forcedLeave) {
      return;
    }

    state.forcedLeave = true;
    window.MafiaRoomState.resetConnectionState(state);
    connection.stop();
    stopGameTimer();
    gameUI.clearPendingRoleAssignment();
    clearGameMemos();
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    updatePlayerCardInteractions();
    setConnectionStatus('퇴장됨', false);
    setNotice('다른 게임방에 입장하여 이 방에서 퇴장했습니다.');
    showToast('다른 게임방에 입장하여 이 방에서 퇴장했습니다.');

    window.setTimeout(() => window.location.replace('/rooms'), 700);
  }

  function rejectRoomEntry(message) {
    if (state.forcedLeave) {
      return;
    }

    state.forcedLeave = true;
    window.MafiaRoomState.resetConnectionState(state);
    connection.stop();
    stopGameTimer();
    gameUI.clearPendingRoleAssignment();
    updateNightBackground();
    clearGameRole();
    clearGameResult();
    clearNightResult();
    updatePlayerCardInteractions();
    setConnectionStatus('입장 불가', false);
    setNotice(message);

    window.setTimeout(() => window.location.replace('/rooms'), 1200);
  }

  function renderReadyButton(isReady) {
    state.currentReady = Boolean(isReady);
    if (!readyButton) {
      return;
    }
    readyButton.classList.toggle('is-ready', state.currentReady);
    readyButton.textContent = state.currentReady ? '준비 취소' : '준비 완료';
  }

  function updateReadyAvailability(isOnline = state.connected) {
    if (readyButton) {
      readyButton.disabled = !isOnline || !state.presenceReady || state.gameStarted;
      readyButton.hidden = state.gameStarted;
    }
  }

  function updateStartGameAvailability(isOnline = state.connected) {
    const readyCount = state.currentParticipants.filter(player => player.ready).length;
    const readyCountDisplay = document.querySelector('#roomReadyCount');
    if (readyCountDisplay) readyCountDisplay.textContent = `${readyCount} / ${state.capacity}`;
    const waitingPanel = document.querySelector('#waitingActionPanel');
    if (waitingPanel) waitingPanel.hidden = state.gameStarted;
    if (roomReadySummary) {
      roomReadySummary.hidden = state.gameStarted;
      roomReadySummary.textContent = `준비 ${readyCount}/${state.currentParticipants.length}명`;
    }
    if (readyNote) {
      readyNote.hidden = state.gameStarted;
    }
    if (!startButton) {
      return;
    }

    const isHost = state.currentParticipant?.host === true;
    const hasMinimumPlayers = state.currentParticipants.length >= MIN_GAME_PLAYERS;
    const allPlayersReady = state.currentParticipants.length > 0
      && state.currentParticipants.every(participant => participant.ready === true);
    const canStart = isOnline
      && state.joinedRoom
      && state.presenceReady
      && isHost
      && !state.gameStarted
      && hasMinimumPlayers
      && allPlayersReady;

    startButton.hidden = !isHost || state.gameStarted;
    startButton.disabled = !canStart;
    const waitingHeading = document.querySelector('#waitingActionHeading');
    if (waitingHeading) waitingHeading.textContent = !isHost
      ? '방장의 시작을 기다리고 있어요'
      : canStart ? '게임을 시작할 수 있어요' : '아직 시작할 수 없어요';
    if (!state.gameStarted) {
      const unready = state.currentParticipants.filter(player => !player.ready);
      const waitingNotice = document.querySelector('#waitingPhaseNotice');
      if (waitingNotice) waitingNotice.textContent = unready.length === 1
        ? `${unready[0].nickname}이 준비를 완료하면 게임을 시작할 수 있어요.`
        : '모두 준비를 완료하면 게임을 시작할 수 있어요.';
      if (gameMessage) gameMessage.textContent = allPlayersReady && hasMinimumPlayers
        ? '참가자들의 준비가 완료되었어요.' : '참가자들의 준비를 기다리고 있어요.';
    }

    if (!startGameNotice) {
      return;
    }
    startGameNotice.hidden = !isHost || state.gameStarted;
    if (!isHost || state.gameStarted) {
      return;
    }
    if (!hasMinimumPlayers) {
      startGameNotice.textContent = `게임 시작에는 최소 ${MIN_GAME_PLAYERS}명이 필요합니다.`;
    } else if (!allPlayersReady) {
      startGameNotice.textContent = '모든 참가자가 준비해야 합니다.';
    } else if (!isOnline || !state.joinedRoom || !state.presenceReady) {
      startGameNotice.textContent = '게임방 연결을 확인하고 있습니다.';
    } else {
      startGameNotice.textContent = '모든 참가자가 준비되었습니다. 게임을 시작할 수 있습니다.';
    }
  }

  const connection = window.MafiaRoomConnection.create({
    roomId,
    socketUrl,
    state,
    callbacks: {
      appendMessage,
      getMessageChannel,
      rejectRoomEntry,
      renderGameResultDetails,
      renderGameRole,
      renderGameState,
      renderNightResult,
      renderParticipants,
      setConnectionStatus,
      setNotice,
      showToast,
      updateChatAvailability,
      updateGameActions,
      updateReadyAvailability,
      updateRoleConfirmation,
      updateStartGameAvailability,
      resetRoomState
    }
  });
  chatController.bind(connection);

  roomSettingsMaxPlayers?.addEventListener('change', updateRoomSettingsCapacityValidation);
  roomSettingsForm?.addEventListener('submit', event => {
    if (!updateRoomSettingsCapacityValidation()) {
      event.preventDefault();
    }
  });
  updateRoomSettingsCapacityValidation();

  readyButton?.addEventListener('click', () => {
    if (!state.connected || !state.joinedRoom || !state.presenceReady || !connection.isOpen()) {
      showToast('게임방 연결 중입니다.');
      return;
    }

    connection.sendApplication(`/app/rooms/${roomId}/ready`, { ready: !state.currentReady });
  });

  startButton?.addEventListener('click', () => {
    if (!state.connected || !state.joinedRoom || !state.presenceReady || !state.currentParticipant?.host) {
      showToast(startGameNotice?.textContent || '게임방 연결 중입니다.');
      return;
    }
    if (startButton.disabled || !connection.isOpen()) {
      showToast(startGameNotice?.textContent || '모든 참가자가 준비해야 합니다.');
      return;
    }

    connection.sendApplication(`/app/rooms/${roomId}/start`, {});
  });

  confirmGameRole?.addEventListener('click', () => {
    if (confirmGameRole.disabled || state.gameState?.phase !== 'ROLE_ASSIGNMENT') {
      return;
    }
    state.roleConfirmationPending = true;
    updateRoleConfirmation();
    sendGameAction({ action: 'ROLE_CONFIRM' });
  });

  function syncSelectedGameTarget(target) {
    state.selectedTargetUserId = target.value || null;
    updateGameActions();
  }

  nominationTarget?.addEventListener('change', () => syncSelectedGameTarget(nominationTarget));
  nightTarget?.addEventListener('change', () => syncSelectedGameTarget(nightTarget));

  memberGrid?.addEventListener('click', event => {
    const card = event.target.closest('button.member[data-user-id]');
    if (!card || !memberGrid.contains(card) || card.disabled) {
      return;
    }

    if (card.classList.contains('is-targetable')) {
      const targetSelect = state.gameActionContext?.actionType === 'NOMINATION'
        ? nominationTarget
        : (state.gameActionContext?.actionType === 'NIGHT' ? nightTarget : null);
      if (targetSelect && state.gameActionContext?.targetUserIds.includes(card.dataset.userId)) {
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

  playerMemoForm?.addEventListener('submit', event => participantUI.savePlayerMemo(event));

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
    const actionConfig = NIGHT_ACTIONS[state.currentRole];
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
    if (!state.connected || !state.joinedRoom || !state.presenceReady || !connection.isOpen()) {
      showToast('게임방 연결 중입니다.');
      return;
    }

    // 모든 투표와 밤 행동은 하나의 게임 엔드포인트로 보내며, 제출 직후 버튼을 잠근다.
    // 서버가 오류를 반환하면 연결 계층이 다시 행동할 수 있도록 상태를 되돌린다.
    connection.sendApplication(`/app/rooms/${roomId}/game`, payload);
    state.gameActionSubmitted = true;
    updateGameActions();
  }

  connection.connect();
})();
