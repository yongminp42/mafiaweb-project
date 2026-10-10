(() => {
  function createRoomParticipantsUI({ elements, state, config, callbacks }) {
    const {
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
      nominationAction,
      nominationTarget,
      nightAction,
      nightTarget
    } = elements;
    const {
      userId,
      nickname,
      isRoomHost,
      playerMemoStorageKey,
      gameRoleLabels,
      memoRoleLabels
    } = config;

    function updateParticipantDeathStates(refreshInteractions = true) {
      if (!memberGrid) return;

      const hasActiveGame = state.gameStarted || (state.gameState && state.gameState.phase !== 'FINISHED');
      document.body?.classList.toggle('game-in-progress', Boolean(hasActiveGame));
      document.body?.classList.toggle('waiting-room', !hasActiveGame);
      const participantsById = new Map((state.currentParticipants || [])
        .map(participant => [Number(participant.userId), participant]));
      const playersById = hasActiveGame && Array.isArray(state.gameState?.players)
        ? new Map(state.gameState.players.map(player => [Number(player.userId), player]))
        : new Map();

      memberGrid.querySelectorAll('.member[data-user-id]').forEach(article => {
        const presence = participantsById.get(Number(article.dataset.userId));
        article.classList.toggle('participant-ready', !hasActiveGame && presence?.ready === true);
        const player = playersById.get(Number(article.dataset.userId));
        const isDead = player?.alive === false;
        article.classList.toggle('participant-dead', isDead);

        const status = article.querySelector('small');
        if (status) {
          status.dataset.lifeStatus = player ? (isDead ? 'dead' : 'alive') : 'waiting';
          const hostLabel = article.classList.contains('host') ? '방장 · ' : '';
          status.textContent = player
            ? `${hostLabel}${isDead ? '사망' : '생존'}`
            : status.dataset.baseStatus;
        }
      });
      if (refreshInteractions) updatePlayerCardInteractions();
    }

    function updatePlayerCardInteractions() {
      if (!memberGrid) return;

      const actionContext = window.MafiaRoomState.deriveGameActionContext(state, userId);
      state.gameActionContext = {
        ...actionContext,
        selectedTargetUserId: state.selectedTargetUserId || ''
      };
      const canAct = actionContext.canAct;
      const canTakeNotes = actionContext.canTakeNotes;
      const selectableIds = new Set(actionContext.targetUserIds);
      const selectedId = actionContext.selectedTargetUserId;
      if (!canTakeNotes) {
        window.bootstrap?.Modal.getInstance?.(playerMemoModalElement)?.hide();
        state.activeMemoTargetId = null;
      }

      memberGrid.querySelectorAll('button.member[data-user-id]').forEach(card => {
        const id = card.dataset.userId;
        const isCurrentUser = userId !== null
          ? Number(id) === userId
          : card.dataset.nickname === nickname;
        const isTargetable = canAct && selectableIds.has(id);
        const canWriteMemo = canTakeNotes && !isCurrentUser;
        const canViewRole = isCurrentUser && state.currentRole && elements.gameRoleModal
          && !actionContext.actionType && state.gameState?.phase !== 'EXECUTION_VOTE';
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
          label.textContent = state.gameActionSubmitted ? '✓ 제출됨' : '✓ 선택됨';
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
          const actionLabel = actionContext.actionType === 'NOMINATION' ? '지목 투표' : '밤 행동';
          card.setAttribute('aria-label', `${card.dataset.nickname} ${actionLabel} 대상으로 선택`);
        } else {
          card.removeAttribute('aria-pressed');
          card.setAttribute('aria-label', canWriteMemo
            ? `${card.dataset.nickname} 메모 작성`
            : `${card.dataset.nickname}${canViewRole ? ', 내 역할 상세 보기' : ''}${card.classList.contains('participant-dead') ? ', 사망' : ''}`);
        }

        const memoBadge = card.querySelector('.memo-badge');
        const memoRole = state.playerMemos[id];
        if ((isCurrentUser && Object.hasOwn(gameRoleLabels, state.currentRole))
            || (!isCurrentUser && (memoRole || canWriteMemo))) {
          const badge = memoBadge || document.createElement('span');
          badge.className = 'memo-badge';
          badge.textContent = isCurrentUser
            ? `내 역할 · ${gameRoleLabels[state.currentRole]}`
            : memoRole ? `내 추정 · ${memoRoleLabels[memoRole]}` : '직업 메모 · 미정';
          badge.setAttribute('aria-label', badge.textContent);
          badge.textContent = isCurrentUser ? gameRoleLabels[state.currentRole] : memoRole ? `추정 ${memoRoleLabels[memoRole]}` : '미정';
          if (!memoBadge) card.append(badge);
        } else {
          memoBadge?.remove();
        }
      });
    }

    function openPlayerMemo(card) {
      if (!playerMemoModalElement || !playerMemoForm || !playerMemoRole) return;
      state.activeMemoTargetId = card.dataset.userId;
      if (playerMemoModalLabel) {
        playerMemoModalLabel.textContent = `${card.dataset.nickname} 메모`;
      }
      playerMemoRole.value = state.playerMemos[state.activeMemoTargetId] || '';
      window.bootstrap?.Modal.getOrCreateInstance(playerMemoModalElement).show();
    }

    function savePlayerMemo(event) {
      event.preventDefault();
      if (!state.activeMemoTargetId || !state.connected || !state.joinedRoom || !state.presenceReady
          || !state.gameState || state.gameState.phase === 'FINISHED'
          || !state.gameState.players?.some(player => String(player.userId) === state.activeMemoTargetId)) {
        return;
      }

      const selectedRole = playerMemoRole?.value || '';
      if (selectedRole && !Object.hasOwn(memoRoleLabels, selectedRole)) return;
      const nextMemos = { ...state.playerMemos };
      if (selectedRole) nextMemos[state.activeMemoTargetId] = selectedRole;
      else delete nextMemos[state.activeMemoTargetId];
      try {
        window.localStorage.setItem(playerMemoStorageKey, JSON.stringify(nextMemos));
      } catch {
        callbacks.showToast('메모를 저장할 수 없습니다. 브라우저 저장 공간을 확인해 주세요.');
        return;
      }
      state.playerMemos = nextMemos;
      updatePlayerCardInteractions();
      window.bootstrap?.Modal.getOrCreateInstance(playerMemoModalElement).hide();
    }

    function clearGameMemos() {
      state.playerMemos = {};
      state.activeMemoTargetId = null;
      try {
        window.localStorage.removeItem(playerMemoStorageKey);
      } catch {
        // In-memory state is still cleared when browser storage is unavailable.
      }
      if (playerMemoRole) playerMemoRole.value = '';
      window.bootstrap?.Modal.getInstance?.(playerMemoModalElement)?.hide();
      updatePlayerCardInteractions();
    }

    function renderParticipants(participants, status, roomCapacityValue, roomLocked, version) {
      if (state.forcedLeave || !memberGrid || !Array.isArray(participants)) return;

      const incomingVersion = Number(version);
      const canCompareVersion = Number.isFinite(incomingVersion) && incomingVersion > 0;
      if (window.MafiaRoomState?.acceptsPresenceVersion
          && !window.MafiaRoomState.acceptsPresenceVersion(incomingVersion, state.presenceVersion)) {
        return;
      }
      if (canCompareVersion) state.presenceVersion = incomingVersion;

      const nextSignature = JSON.stringify({
        status,
        capacity: Number(roomCapacityValue) || state.capacity,
        locked: roomLocked === true,
        participants: participants.map(participant => [
          participant.userId, participant.nickname, participant.host === true, participant.ready === true
        ])
      });
      if (state.participantRenderSignature === nextSignature) return;
      state.participantRenderSignature = nextSignature;

      state.currentParticipants = participants;
      state.currentRoomPlayerCount = participants.length;
      const nextCapacity = Number(roomCapacityValue);
      if (Number.isFinite(nextCapacity) && nextCapacity > 0) state.capacity = nextCapacity;
      if (typeof roomLocked === 'boolean' && roomLockIndicator) {
        roomLockIndicator.hidden = !roomLocked;
        roomLockIndicator.classList.toggle('d-none', !roomLocked);
      }
      if (roomCapacity) roomCapacity.textContent = String(state.capacity);
      if (typeof status === 'string') {
        state.gameStarted = status === 'PLAYING';
        if (roomStatus) {
          roomStatus.textContent = state.gameStarted ? '게임 중' : '대기 중';
          roomStatus.classList.toggle('bg-success-subtle', !state.gameStarted);
          roomStatus.classList.toggle('text-success-emphasis', !state.gameStarted);
          roomStatus.classList.toggle('bg-secondary-subtle', state.gameStarted);
          roomStatus.classList.toggle('text-secondary-emphasis', state.gameStarted);
        }
      }
      const wasJoined = state.joinedRoom;
      state.currentParticipant = null;
      const existingCards = new Map(Array.from(
        memberGrid.querySelectorAll('button.member[data-user-id]')
      ).map(card => [card.dataset.userId, card]));
      const nextCards = [];

      participants.forEach(participant => {
        const participantId = String(participant.userId);
        let article = existingCards.get(participantId);
        if (!article) {
          article = document.createElement('button');
          article.type = 'button';
          article.innerHTML = '<span class="avatar"></span><b></b><small></small>';
        } else {
          existingCards.delete(participantId);
        }
        article.className = [
          'member',
          participant.host ? 'host' : '',
          participant.ready && !state.gameStarted ? 'participant-ready' : ''
        ].filter(Boolean).join(' ');
        article.dataset.userId = participantId;
        article.dataset.nickname = participant.nickname || '알 수 없음';

        article.dataset.currentUser = String(Number(participant.userId) === userId);
        let caption = article.querySelector('.member-caption');
        if (!caption) { caption = document.createElement('span'); caption.className = 'member-caption'; article.append(caption); }
        caption.textContent = participant.host ? (Number(participant.userId) === userId ? '방장 · 나' : '방장') : '참가자';
        const avatar = article.querySelector('.avatar');
        avatar.className = 'avatar' + (participant.host ? ' a1' : '');
        avatar.textContent = callbacks.getSenderInitial(participant.nickname || '?');
        const name = article.querySelector('b');
        name.textContent = participant.nickname || '알 수 없음';
        const statusElement = article.querySelector('small');
        statusElement.classList.remove('fallback-role');
        const labels = [];

        labels.push(participant.ready ? '준비 완료' : '대기 중');
        statusElement.dataset.baseStatus = labels.join(' · ');
        statusElement.textContent = statusElement.dataset.baseStatus;
        nextCards.push(article);

        const isCurrentUser = userId !== null
          ? Number(participant.userId) === userId
          : participant.nickname === nickname;
        if (isCurrentUser) {
          article.dataset.currentUser = 'true';
          state.currentParticipant = participant;
        }
      });

      if (roomSettingsButton) {
        const canUseRoomSettings = state.currentParticipant?.host === true
          || (!state.currentParticipant && isRoomHost);
        roomSettingsButton.hidden = state.gameStarted || !canUseRoomSettings;
        if (roomSettingsButton.hidden) {
          window.bootstrap?.Modal.getInstance?.(roomSettingsModal)?.hide();
        }
      }
      const emptySeats = Math.max(state.capacity - participants.length, 0);
      const existingEmptySeats = Array.from(memberGrid.querySelectorAll('.member.empty-seat'));
      const nextCardsAndSeats = nextCards.slice();
      for (let index = 0; index < emptySeats; index += 1) {
        const emptySeat = existingEmptySeats[index] || document.createElement('article');
        if (!existingEmptySeats[index]) {
          emptySeat.className = 'member empty-seat';
          emptySeat.innerHTML = '<div class="avatar">+</div><b>빈 자리</b>';
        }
        nextCardsAndSeats.push(emptySeat);
      }

      Array.from(memberGrid.children).forEach(child => {
        if (child.classList.contains('member') && !nextCardsAndSeats.includes(child)) {
          child.remove();
        }
      });
      nextCardsAndSeats.forEach((card, index) => {
        const current = memberGrid.children[index];
        if (current !== card) {
          memberGrid.insertBefore(card, current || null);
        }
      });
      while (memberGrid.children.length > nextCardsAndSeats.length) {
        memberGrid.lastElementChild.remove();
      }

      updateParticipantDeathStates();
      if (roomPlayerCount) roomPlayerCount.textContent = participants.length;
      if (roomMemberCount) roomMemberCount.textContent = participants.length;
      callbacks.updateRoomSettingsCapacityValidation();
      state.joinedRoom = state.currentParticipant !== null;
      state.presenceReady = state.currentParticipant !== null;
      callbacks.renderReadyButton(state.currentParticipant?.ready || false);
      callbacks.updateReadyAvailability();
      callbacks.updateStartGameAvailability();
      callbacks.updateChatAvailability();
      updatePlayerCardInteractions();
      if (wasJoined && state.currentParticipant === null) callbacks.forceLeaveRoom();
    }

    return {
      openPlayerMemo,
      renderParticipants,
      savePlayerMemo,
      clearGameMemos,
      updateParticipantDeathStates,
      updatePlayerCardInteractions
    };
  }

  window.MafiaRoomParticipantsUI = { create: createRoomParticipantsUI };
})();
