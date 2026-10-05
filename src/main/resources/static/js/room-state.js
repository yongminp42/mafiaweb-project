(() => {
  function isNewerGameState(incoming, current) {
    if (!incoming || typeof incoming.phase !== 'string') return false;
    if (!current) return true;

    const incomingGameNumber = Number(incoming.gameNumber) || 0;
    const currentGameNumber = Number(current.gameNumber) || 0;
    const incomingHasGameIdentity = Boolean(incoming.gameId) || incomingGameNumber > 0;
    const currentHasGameIdentity = Boolean(current.gameId) || currentGameNumber > 0;
    if (!incomingHasGameIdentity && !currentHasGameIdentity) {
      const incomingStateVersion = Number(incoming.stateVersion) || 0;
      const currentStateVersion = Number(current.stateVersion) || 0;
      return incomingStateVersion === 0 && currentStateVersion === 0
        || incomingStateVersion > currentStateVersion;
    }
    if (incomingHasGameIdentity !== currentHasGameIdentity) return false;
    if (incomingGameNumber !== currentGameNumber) {
      return incomingGameNumber > currentGameNumber;
    }
    if (incoming.gameId && current.gameId && incoming.gameId !== current.gameId) {
      return false;
    }

    const incomingStateVersion = Number(incoming.stateVersion) || 0;
    const currentStateVersion = Number(current.stateVersion) || 0;
    return incomingStateVersion > currentStateVersion;
  }

  function matchesCurrentGame(message, gameState) {
    if (!message || !gameState) return false;
    const messageHasIdentity = Boolean(message.gameId) || (Number(message.gameNumber) || 0) > 0;
    const currentHasIdentity = Boolean(gameState.gameId) || (Number(gameState.gameNumber) || 0) > 0;
    if (!messageHasIdentity && !currentHasIdentity) return true;
    if (!messageHasIdentity || !currentHasIdentity) return false;
    if (Number(message.gameNumber) !== Number(gameState.gameNumber)) return false;
    return !message.gameId || !gameState.gameId || message.gameId === gameState.gameId;
  }

  function isNewerRoleAssignment(incoming, currentRole) {
    if (!incoming || typeof incoming.role !== 'string') return false;
    if (!currentRole || !currentRole.gameId) return true;

    const incomingGameNumber = Number(incoming.gameNumber) || 0;
    const currentGameNumber = Number(currentRole.gameNumber) || 0;
    if (incomingGameNumber !== currentGameNumber) {
      return incomingGameNumber > currentGameNumber;
    }
    if (incoming.gameId && incoming.gameId !== currentRole.gameId) return false;

    const incomingRoleVersion = Number(incoming.roleVersion) || 0;
    const currentRoleVersion = Number(currentRole.roleVersion) || 0;
    return incomingRoleVersion === 0 && currentRoleVersion === 0
      || incomingRoleVersion > currentRoleVersion;
  }

  function isFutureRoleAssignment(incoming, gameState) {
    if (!incoming || !gameState) return false;
    const incomingNumber = Number(incoming.gameNumber) || 0;
    const currentNumber = Number(gameState.gameNumber) || 0;
    return incomingNumber > currentNumber;
  }

  function acceptsPresenceVersion(incomingVersion, currentVersion) {
    const incoming = Number(incomingVersion);
    const current = Number(currentVersion) || 0;
    if (!Number.isFinite(incoming) || incoming <= 0) return current <= 0;
    return incoming >= current;
  }

  function deriveGameActionContext(state, userId, isOnline = state.connected) {
    const gameState = state.gameState;
    const phase = gameState?.phase;
    const players = Array.isArray(gameState?.players) ? gameState.players : [];
    const currentPlayer = players.find(player => Number(player.userId) === userId);
    const isNominationPhase = phase === 'NOMINATION_VOTE';
    const isExecutionPhase = phase === 'EXECUTION_VOTE';
    const nightAction = phase === 'NIGHT' ? state.nightActions?.[state.currentRole] : null;
    const actionType = isNominationPhase
      ? 'NOMINATION'
      : isExecutionPhase
        ? 'EXECUTION'
        : nightAction
          ? 'NIGHT'
          : null;
    let targetPlayers = [];
    if (actionType === 'NOMINATION') {
      targetPlayers = players.filter(player => player.alive && Number(player.userId) !== userId);
    } else if (actionType === 'NIGHT' && nightAction) {
      targetPlayers = players.filter(player => nightAction.targetType === 'DEAD'
        ? !player.alive
        : nightAction.targetType === 'ALIVE_OTHER'
          ? player.alive && Number(player.userId) !== userId
          : player.alive);
    }
    const nominatedUserId = Number(gameState?.nominatedUserId);
    return {
      actionType,
      canAct: Boolean(isOnline && state.joinedRoom && state.presenceReady
        && currentPlayer?.alive === true && !state.gameActionSubmitted
        && gameState?.completionPending !== true),
      canTakeNotes: Boolean(state.connected && state.joinedRoom && state.presenceReady
        && gameState && phase !== 'FINISHED' && gameState.completionPending !== true),
      isExecutionVoter: !isExecutionPhase || nominatedUserId !== userId,
      targetUserIds: targetPlayers.map(player => String(player.userId)),
      selectedTargetUserId: state.selectedTargetUserId || ''
    };
  }

  function resetConnectionState(state) {
    state.connected = false;
    state.joinedRoom = false;
    state.presenceReady = false;
    state.currentReady = false;
    state.gameStarted = false;
    state.currentParticipants = [];
    state.presenceVersion = 0;
    state.participantRenderSignature = null;
    state.currentParticipant = null;
    state.currentRole = null;
    state.currentRoleGameId = null;
    state.currentRoleGameNumber = null;
    state.currentRoleVersion = 0;
    state.mafiaChatUnlocked = false;
    state.roleConfirmed = false;
    state.roleConfirmationPending = false;
    state.gameState = null;
    state.lastGamePhase = null;
    state.gameActionSubmitted = false;
    state.selectedTargetUserId = null;
    state.gameActionContext = null;
    state.pendingRoleAssignment = null;
    state.pendingRoleAssignmentExpiresAt = 0;
  }

  function matchesCurrentNightResult(message, gameState) {
    if (!matchesCurrentGame(message, gameState)) return false;
    const phase = gameState.phase;
    if (message.phaseSequence == null && gameState.phaseSequence == null) {
      return phase === 'DAY_DISCUSSION' || phase === 'FINISHED';
    }
    const immediatelyAfterNight = Number(gameState.phaseSequence) === Number(message.phaseSequence) + 1;
    return immediatelyAfterNight && (phase === 'DAY_DISCUSSION' || phase === 'FINISHED');
  }

  function loadPlayerMemos(storageKey, roleLabels) {
    try {
      const savedMemos = JSON.parse(window.localStorage.getItem(storageKey) || '{}');
      if (savedMemos && typeof savedMemos === 'object' && !Array.isArray(savedMemos)) {
        return Object.fromEntries(Object.entries(savedMemos)
          .filter(([, role]) => Object.hasOwn(roleLabels, role)));
      }
    } catch {
      // Storage can be unavailable in private browsing or when the browser blocks it.
    }
    return {};
  }

  function createRoomState({ roomId, nickname, userId, capacity, currentRoomPlayerCount }) {
    const roleMetadata = Array.isArray(window.mafiaGameRoleMetadata)
      ? window.mafiaGameRoleMetadata.filter(role => role && typeof role.code === 'string')
      : [];
    const gameRoleLabels = Object.fromEntries(roleMetadata.map(role => [role.code, role.label]));
    const nightActions = Object.fromEntries(
      roleMetadata
        .filter(role => typeof role.action === 'string')
        .map(role => [role.code, {
          action: role.action,
          title: role.actionTitle,
          targetType: role.targetType
        }])
    );
    const playerMemoStorageKey = `mafiagame:room-memos:${roomId}:${userId ?? nickname}`;

    return {
      connected: false,
      currentReady: false,
      presenceReady: false,
      joinedRoom: false,
      gameStarted: false,
      currentParticipants: [],
      currentRoomPlayerCount,
      presenceVersion: 0,
      currentParticipant: null,
      currentRole: null,
      currentRoleGameId: null,
      currentRoleGameNumber: null,
      currentRoleVersion: 0,
      mafiaChatUnlocked: false,
      roleConfirmed: false,
      roleConfirmationPending: false,
      gameState: null,
      lastGamePhase: null,
      gameActionSubmitted: false,
      selectedTargetUserId: null,
      gameActionContext: null,
      gameTimerId: null,
      forcedLeave: false,
      capacity,
      playerMemos: loadPlayerMemos(playerMemoStorageKey, gameRoleLabels),
      activeMemoTargetId: null,
      gameRoleMetadata: roleMetadata,
      gameRoleLabels,
      nightActions,
      playerMemoStorageKey
    };
  }

  window.MafiaRoomState = Object.freeze({
    create: createRoomState,
    isNewerGameState,
    matchesCurrentGame,
    isNewerRoleAssignment,
    isFutureRoleAssignment,
    acceptsPresenceVersion,
    deriveGameActionContext,
    resetConnectionState,
    matchesCurrentNightResult
  });
})();
