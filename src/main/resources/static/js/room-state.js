(() => {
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
      currentParticipant: null,
      currentRole: null,
      mafiaChatUnlocked: false,
      roleConfirmed: false,
      roleConfirmationPending: false,
      gameState: null,
      lastGamePhase: null,
      gameActionSubmitted: false,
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

  window.MafiaRoomState = Object.freeze({ create: createRoomState });
})();
