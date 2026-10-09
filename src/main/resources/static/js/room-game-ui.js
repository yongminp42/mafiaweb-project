(() => {
  function createRoomGameUI({ elements, state: sharedState, config, callbacks }) {
    const { roomId, userId, GAME_PHASE_LABELS, GAME_WINNER_LABELS, GAME_ROLE_LABELS,
      INVESTIGATION_FACTION_LABELS, NIGHT_ACTIONS } = config;
    const { gameTimerElement, gamePanel, roomAliveSummary, phaseNextNotice, gameRoleModal, readyNote, gamePhaseTitle, gameMessage, finalDefenseNotice, gameRolePanel, gameRoleLabel, mafiaTeammatesPanel, mafiaTeammatesList, noMafiaTeammatesNotice, confirmGameRole, gameResultPanel, gameWinnerLabel, gameResultRoleLabel, gameResultAliveLabel, gameResultNotice, gameRoleRevealPanel, gameRoleRevealList, nightResultPanel, nightResultFactionLabel, nightResultLabel, nightResultTitle, nightResultMafiaList, nominationTarget, nightTarget, nightActionTitle, gameActions, nominationAction, executionAction, nightAction, submitNomination, executePlayer, sparePlayer, submitNightAction, gameActionStatus } = elements;
    const { updateNightBackground, updateParticipantDeathStates,
      updateChatAvailability, updatePlayerCardInteractions, clearGameMemos } = callbacks;
    let pendingNightResult = null;
    const actionIntro = document.querySelector('#gameActionIntro');
    const actionHeading = document.querySelector('#gameActionHeading');
    const actionDescription = document.querySelector('#gameActionDescription');
    const clearTarget = document.querySelector('#clearGameTarget');
    const myRoleSummary = document.querySelector('#roomMyRoleLabel');
    clearTarget?.addEventListener('click', () => {
      if (sharedState.gameActionSubmitted) return;
      const target = sharedState.gameActionContext?.actionType === 'NOMINATION' ? nominationTarget : nightTarget;
      if (!target) return;
      sharedState.selectedTargetUserId = null;
      target.value = '';
      target.dispatchEvent(new Event('change', { bubbles: true }));
    });

  function stopGameTimer() {
    if (sharedState.gameTimerId !== null) {
      window.clearInterval(sharedState.gameTimerId);
      sharedState.gameTimerId = null;
    }
  }

  function updateGameTimer() {
    if (!sharedState.gameState || !gameTimerElement) {
      return;
    }

    const phaseEndsAt = Number(sharedState.gameState.phaseEndsAt);
    const remainingSeconds = Number.isFinite(phaseEndsAt)
      ? Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000))
      : Math.max(0, Number(sharedState.gameState.remainingSeconds) || 0);
    gameTimerElement.textContent = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;
    gameTimerElement.setAttribute('aria-label', `남은 시간 ${remainingSeconds}초`);
    if (remainingSeconds === 0) {
      stopGameTimer();
    }
  }

  function startGameTimer() {
    // Render the accepted deadline immediately, even while the interval is running.
    updateGameTimer();
    if (sharedState.gameTimerId !== null) {
      return;
    }
    sharedState.gameTimerId = window.setInterval(updateGameTimer, 1000);
  }

  function renderGameState(state) {
    if (!gamePanel || !state || typeof state.phase !== 'string') {
      return;
    }
    if (state.roomId != null && Number(state.roomId) !== Number(roomId)) {
      return;
    }
    if (!window.MafiaRoomState.isNewerGameState(state, sharedState.gameState)) {
      return;
    }
    const queuedNightResult = pendingNightResult;

    const incomingGameNumber = Number(state.gameNumber) || 0;
    const currentGameNumber = Number(sharedState.gameState?.gameNumber) || 0;
    const hasComparableGameIdentity = sharedState.gameState
      && (state.gameId || incomingGameNumber > 0)
      && (sharedState.gameState.gameId || currentGameNumber > 0);
    const isNewGame = Boolean(hasComparableGameIdentity)
      && (incomingGameNumber !== currentGameNumber
        || (state.gameId && sharedState.gameState.gameId
          && state.gameId !== sharedState.gameState.gameId));
    const gameInstanceChanged = isNewGame || !sharedState.gameState;
    const incomingPhaseSequence = Number(state.phaseSequence);
    const currentPhaseSequence = Number(sharedState.gameState?.phaseSequence);
    const phaseInstanceChanged = gameInstanceChanged
      || (Number.isFinite(incomingPhaseSequence) && Number.isFinite(currentPhaseSequence)
        ? incomingPhaseSequence !== currentPhaseSequence
        : state.phase !== sharedState.lastGamePhase);
    const phaseChanged = isNewGame || state.phase !== sharedState.lastGamePhase;
    if (phaseInstanceChanged) {
      sharedState.gameActionSubmitted = false;
      sharedState.selectedTargetUserId = null;
      sharedState.gameActionContext = null;
      if (nominationTarget) nominationTarget.value = '';
      if (nightTarget) nightTarget.value = '';
    }
    if (phaseChanged) {
      if (state.phase === 'ROLE_ASSIGNMENT') {
        sharedState.roleConfirmed = false;
        sharedState.roleConfirmationPending = false;
      }
      sharedState.lastGamePhase = state.phase;
      clearNightResult();
    }
    if (state.phase === 'FINISHED' && phaseInstanceChanged) {
      clearGameMemos?.();
    }
    if (state.phase === 'ROLE_ASSIGNMENT' && gameInstanceChanged) {
      clearGameMemos?.();
      if (sharedState.currentRoleGameId !== state.gameId
          || Number(sharedState.currentRoleGameNumber) !== Number(state.gameNumber)) {
        clearGameRole();
      }
      clearGameResult();
    }
    // 역할 정보는 개인 큐로, 페이즈·타이머·생존자 목록은 공개 토픽으로 받는다.
    // 공개 상태가 갱신될 때마다 행동 버튼과 타이머도 함께 다시 계산한다.
    sharedState.gameState = state;
    if (state.phase === 'FINISHED') {
      clearPendingRoleAssignment();
    } else {
      applyPendingRoleAssignment();
    }
    if (roomAliveSummary) {
      roomAliveSummary.hidden = state.phase === 'FINISHED';
      roomAliveSummary.textContent = `생존 ${state.players?.filter(player => player.alive).length || 0}명`;
    }
    const participantLabel = document.querySelector('#participantListLabel');
    if (participantLabel) participantLabel.textContent = state.phase === 'FINISHED'
      ? '참가자 · 준비 현황' : state.phase === 'NOMINATION_VOTE'
        ? '참가자 · 투표 대상' : '참가자 · 생존 현황';
    const progressDetail = document.querySelector('#gameProgressDetail');
    if (progressDetail) {
      const players = state.players || [];
      const aliveCount = players.filter(player => player.alive).length;
      progressDetail.hidden = state.phase === 'FINISHED';
      progressDetail.textContent = `생존 ${aliveCount}명 · 사망 ${players.length - aliveCount}명`
        + (['NOMINATION_VOTE', 'EXECUTION_VOTE'].includes(state.phase)
          ? ` · 투표 ${Number(state.submittedVotes) || 0} / ${Number(state.eligibleVoters) || 0}` : '');
    }
    if (phaseNextNotice) phaseNextNotice.hidden = state.phase !== 'DAY_DISCUSSION';
    if (phaseChanged && state.phase !== 'ROLE_ASSIGNMENT') {
      window.bootstrap?.Modal.getInstance?.(gameRoleModal)?.hide();
    }
    if (phaseChanged && state.phase === 'FINISHED') {
      window.refreshPlayerLevel?.();
    }
    updateNightBackground(state.phase);
    updateParticipantDeathStates(false);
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
        ? '참가자들과 대화하며 단서를 찾아보세요.'
        : state.phase === 'NOMINATION_VOTE' ? '의심하는 한 명을 지목하세요.' : state.message || '';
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
    if (queuedNightResult) {
      pendingNightResult = null;
      // A private queue can arrive before the public next-phase snapshot.
      // Reapply only through the same game/phase and living-player checks.
      renderNightResult(queuedNightResult);
    }
  }

  function clearGameRole() {
    sharedState.currentRole = null;
    sharedState.mafiaChatUnlocked = false;
    sharedState.roleConfirmed = false;
    sharedState.roleConfirmationPending = false;
    sharedState.currentRoleGameId = null;
    sharedState.currentRoleGameNumber = null;
    sharedState.currentRoleVersion = 0;
    if (gameRolePanel) {
      gameRolePanel.hidden = true;
    }
    if (gameRoleLabel) {
      gameRoleLabel.textContent = '';
    }
    if (myRoleSummary) { myRoleSummary.textContent = ''; myRoleSummary.hidden = true; }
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

  function clearPendingRoleAssignment() {
    sharedState.pendingRoleAssignment = null;
    sharedState.pendingRoleAssignmentExpiresAt = 0;
  }

  function bufferFutureRoleAssignment(roleAssignment) {
    const currentPending = sharedState.pendingRoleAssignment;
    if (currentPending) {
      const incomingGameNumber = Number(roleAssignment.gameNumber) || 0;
      const currentGameNumber = Number(currentPending.gameNumber) || 0;
      if (!window.MafiaRoomState.isNewerRoleAssignment(roleAssignment, currentPending)) {
        return;
      }
      if (incomingGameNumber === currentGameNumber) {
        const incomingRoleVersion = Number(roleAssignment.roleVersion) || 0;
        const currentRoleVersion = Number(currentPending.roleVersion) || 0;
        if (roleAssignment.gameId !== currentPending.gameId
            || incomingRoleVersion <= currentRoleVersion) {
          return;
        }
      }
    }
    sharedState.pendingRoleAssignment = roleAssignment;
    sharedState.pendingRoleAssignmentExpiresAt = Date.now() + 30_000;
  }

  function applyPendingRoleAssignment() {
    const pending = sharedState.pendingRoleAssignment;
    if (!pending) return;
    if (Date.now() >= Number(sharedState.pendingRoleAssignmentExpiresAt)) {
      clearPendingRoleAssignment();
      return;
    }
    if (window.MafiaRoomState.matchesCurrentGame(pending, sharedState.gameState)) {
      clearPendingRoleAssignment();
      renderGameRole(pending);
      return;
    }
    if (!window.MafiaRoomState.isFutureRoleAssignment(pending, sharedState.gameState)) {
      clearPendingRoleAssignment();
    }
  }

  function renderGameRole(roleAssignment) {
    if (!gameRolePanel || !gameRoleLabel || !roleAssignment
        || Number(roleAssignment.roomId) !== Number(roomId)
        || typeof roleAssignment.roleLabel !== 'string') {
      return;
    }
    if (sharedState.gameState
        && !window.MafiaRoomState.matchesCurrentGame(roleAssignment, sharedState.gameState)) {
      if (window.MafiaRoomState.isFutureRoleAssignment(roleAssignment, sharedState.gameState)) {
        bufferFutureRoleAssignment(roleAssignment);
      }
      return;
    }
    if (!window.MafiaRoomState.isNewerRoleAssignment(roleAssignment, {
      gameId: sharedState.currentRoleGameId,
      gameNumber: sharedState.currentRoleGameNumber,
      roleVersion: sharedState.currentRoleVersion
    })) {
      return;
    }

    if (sharedState.currentRole !== roleAssignment.role) {
      sharedState.mafiaChatUnlocked = false;
    }
    gameRoleLabel.textContent = roleAssignment.roleLabel;
    if (myRoleSummary) {
      myRoleSummary.textContent = `내 역할: ${roleAssignment.roleLabel}`;
      myRoleSummary.hidden = false;
    }
    sharedState.currentRole = roleAssignment.role;
    sharedState.currentRoleGameId = roleAssignment.gameId || null;
    sharedState.currentRoleGameNumber = Number(roleAssignment.gameNumber) || 0;
    sharedState.currentRoleVersion = Number(roleAssignment.roleVersion) || 0;
    if (typeof roleAssignment.mafiaChatUnlocked === 'boolean') {
      sharedState.mafiaChatUnlocked = roleAssignment.mafiaChatUnlocked;
    }
    renderMafiaTeammates(roleAssignment);
    sharedState.roleConfirmed = roleAssignment.confirmed === true;
    sharedState.roleConfirmationPending = false;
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
    const teammates = sharedState.currentRole === 'MAFIA' && Array.isArray(roleAssignment.mafiaTeammates)
      ? roleAssignment.mafiaTeammates.filter(name => typeof name === 'string' && name.trim() !== '')
      : [];
    teammates.forEach(nickname => {
      const item = document.createElement('li');
      item.textContent = nickname;
      mafiaTeammatesList.append(item);
    });

    const isMafia = sharedState.currentRole === 'MAFIA';
    mafiaTeammatesPanel.hidden = !isMafia;
    mafiaTeammatesList.hidden = !isMafia || teammates.length === 0;
    if (noMafiaTeammatesNotice) {
      noMafiaTeammatesNotice.hidden = !isMafia || teammates.length > 0;
    }
  }

  function updateRoleConfirmation() {
    if (gameRoleModal) {
      if (sharedState.gameState?.phase === 'ROLE_ASSIGNMENT' && sharedState.currentRole && !sharedState.roleConfirmed) {
        window.bootstrap?.Modal.getOrCreateInstance(gameRoleModal).show();
      } else if (sharedState.gameState?.phase === 'ROLE_ASSIGNMENT' && sharedState.roleConfirmed) {
        window.bootstrap?.Modal.getInstance?.(gameRoleModal)?.hide();
      }
    }
    if (!confirmGameRole) {
      return;
    }
    confirmGameRole.hidden = sharedState.gameState?.phase !== 'ROLE_ASSIGNMENT';
    confirmGameRole.disabled = !sharedState.connected || !sharedState.joinedRoom || !sharedState.presenceReady
      || !sharedState.currentRole || sharedState.roleConfirmed || sharedState.roleConfirmationPending;
    confirmGameRole.textContent = sharedState.roleConfirmed ? '확인 완료' : '역할 확인 완료';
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
    if (!sharedState.gameState || sharedState.gameState.phase !== 'FINISHED'
        || !window.MafiaRoomState.matchesCurrentGame(result, sharedState.gameState)) {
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
    pendingNightResult = null;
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
    const currentState = sharedState.gameState;
    const investigator = currentState?.players?.find(player => Number(player.userId) === userId);
    if (investigator?.alive === false) return;
    if (!window.MafiaRoomState.matchesCurrentNightResult(result, sharedState.gameState)) {
      if (window.MafiaRoomState.matchesCurrentGame(result, currentState)
          && currentState?.phase === 'NIGHT'
          && result.phaseSequence != null && currentState.phaseSequence != null
          && Number.isFinite(Number(result.phaseSequence))
          && Number(result.phaseSequence) === Number(currentState.phaseSequence)) {
        pendingNightResult = result;
      }
      return;
    }
    pendingNightResult = null;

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

  function renderNominationTargets(players, targetUserIds) {
    if (!nominationTarget) {
      return;
    }

    const eligibleIds = new Set(targetUserIds);
    const eligiblePlayers = players.filter(player => eligibleIds.has(String(player.userId)));
    const optionKey = eligiblePlayers
      .map(player => `${player.userId}:${player.nickname || ''}`)
      .join('|');
    if (nominationTarget.dataset.optionKey === optionKey) return;
    const selectedValue = nominationTarget.value;
    nominationTarget.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '참가자를 선택하세요';
    nominationTarget.append(placeholder);

    eligiblePlayers.forEach(player => {
        const option = document.createElement('option');
        option.value = String(player.userId);
        option.textContent = player.nickname || '알 수 없음';
        nominationTarget.append(option);
      });

    if ([...nominationTarget.options].some(option => option.value === selectedValue)) {
      nominationTarget.value = selectedValue;
    }
    nominationTarget.dataset.optionKey = optionKey;
  }

  function renderNightTargets(players, actionConfig, targetUserIds) {
    if (!nightTarget || !actionConfig) {
      return;
    }

    const selectedValue = nightTarget.value;
    const targetType = actionConfig.targetType || 'ALIVE';
    const eligibleIds = new Set(targetUserIds);
    const eligiblePlayers = players.filter(player => eligibleIds.has(String(player.userId)));
    const optionKey = `${targetType}:${actionConfig.title || ''}:${eligiblePlayers
      .map(player => `${player.userId}:${player.nickname || ''}`)
      .join('|')}`;
    if (nightTarget.dataset.optionKey !== optionKey) {
      nightTarget.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '참가자를 선택하세요';
      nightTarget.append(placeholder);

      eligiblePlayers.forEach(player => {
        const option = document.createElement('option');
        option.value = String(player.userId);
        option.textContent = player.nickname || '알 수 없음';
        nightTarget.append(option);
      });

      nightTarget.dataset.optionKey = optionKey;
      if ([...nightTarget.options].some(option => option.value === selectedValue)) {
        nightTarget.value = selectedValue;
      }
    }
    if (nightActionTitle) {
      nightActionTitle.textContent = actionConfig.title;
    }
  }

  function updateGameActions(isOnline = sharedState.connected) {
    if (!gameActions || !sharedState.gameState) {
      sharedState.gameActionContext = null;
      updatePlayerCardInteractions();
      return;
    }

    const players = Array.isArray(sharedState.gameState.players) ? sharedState.gameState.players : [];
    const currentGamePlayer = players.find(player => Number(player.userId) === userId);
    const actionContext = window.MafiaRoomState.deriveGameActionContext(sharedState, userId, isOnline);
    const previousActionType = sharedState.gameActionContext?.actionType;
    if (previousActionType !== actionContext.actionType) {
      sharedState.selectedTargetUserId = null;
    }
    const isNominationPhase = actionContext.actionType === 'NOMINATION';
    const isExecutionPhase = actionContext.actionType === 'EXECUTION';
    const isNightPhase = sharedState.gameState.phase === 'NIGHT';
    const nightActionConfig = NIGHT_ACTIONS[sharedState.currentRole];
    const canUseNightAction = actionContext.actionType === 'NIGHT' && nightActionConfig !== undefined;
    const canAct = actionContext.canAct;
    const isExecutionVoter = actionContext.isExecutionVoter;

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
    const selectedTarget = isNominationPhase
      ? nominationTarget
      : (canUseNightAction ? nightTarget : null);
    if (selectedTarget && sharedState.selectedTargetUserId) {
      selectedTarget.value = sharedState.selectedTargetUserId;
    }
    if (isNominationPhase) {
      renderNominationTargets(players, actionContext.targetUserIds);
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
      renderNightTargets(players, nightActionConfig, actionContext.targetUserIds);
      if (submitNightAction) {
        submitNightAction.disabled = !canAct || !nightTarget?.value;
      }
    }
    sharedState.selectedTargetUserId = selectedTarget?.value || null;
    const selectedPlayer = players.find(player => String(player.userId) === selectedTarget?.value);
    if (actionIntro) actionIntro.hidden = !isNominationPhase && !isExecutionPhase && !canUseNightAction;
    if (actionHeading) actionHeading.textContent = isExecutionPhase ? '지목된 참가자를 처형할까요?' : selectedPlayer ? `선택한 대상: ${selectedPlayer.nickname}` : '참가자를 선택해 주세요';
    if (actionDescription) actionDescription.textContent = isNominationPhase ? '투표 확정 전에는 대상을 바꿀 수 있습니다. 확정한 투표는 되돌릴 수 없습니다.' : isExecutionPhase ? '처형 또는 살려두기를 선택해 주세요. 제출한 선택은 되돌릴 수 없습니다.' : '참가자 카드를 선택한 뒤 밤 행동을 확정해 주세요.';
    if (clearTarget) {
      clearTarget.hidden = !isNominationPhase && !canUseNightAction;
      clearTarget.disabled = !canAct || !selectedPlayer;
    }
    sharedState.gameActionContext = {
      ...actionContext,
      selectedTargetUserId: sharedState.selectedTargetUserId || ''
    };
    updatePlayerCardInteractions();

    if (!gameActionStatus) {
      return;
    }
    gameActionStatus.hidden = sharedState.gameState.phase === 'ROLE_ASSIGNMENT';
    if (sharedState.gameState.completionPending === true) {
      gameActionStatus.hidden = false;
      gameActionStatus.textContent = '게임 결과를 저장하고 있습니다.';
    } else if (currentGamePlayer && !currentGamePlayer.alive) {
      gameActionStatus.textContent = '사망한 참가자는 투표할 수 없습니다.';
    } else if (sharedState.gameState.phase === 'ROLE_ASSIGNMENT') {
      gameActionStatus.textContent = '';
    } else if (sharedState.gameState.phase === 'FINAL_DEFENSE') {
      gameActionStatus.textContent = '변론이 끝나면 처형 찬반 투표가 시작됩니다.';
    } else if (isExecutionPhase && !isExecutionVoter) {
      gameActionStatus.textContent = '지목된 참가자는 처형 투표에 참여할 수 없습니다.';
    } else if (sharedState.gameActionSubmitted) {
      gameActionStatus.textContent = '투표가 제출되었습니다.';
    } else if (isNominationPhase || isExecutionPhase) {
      const submittedVotes = Number(sharedState.gameState.submittedVotes) || 0;
      const eligibleVoters = Number(sharedState.gameState.eligibleVoters) || 0;
      gameActionStatus.textContent = `제출된 투표 ${submittedVotes}/${eligibleVoters}`;
    } else if (isNightPhase && !nightActionConfig) {
      gameActionStatus.textContent = '시민은 밤 행동을 할 수 없습니다.';
    } else if (isNightPhase) {
      gameActionStatus.textContent = '밤 행동 대상을 선택해 주세요.';
    } else {
      gameActionStatus.textContent = '';
    }
  }


    return {
      clearGameRole,
      clearGameResult,
      clearNightResult,
      renderGameState,
      renderGameRole,
      renderGameResultDetails,
      renderNightResult,
      clearPendingRoleAssignment,
      stopGameTimer,
      updateGameActions,
      updateRoleConfirmation
    };
  }

  window.MafiaRoomGameUI = { create: createRoomGameUI };
})();
