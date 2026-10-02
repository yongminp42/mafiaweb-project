(() => {
  function createRoomParticipantsUI({ elements, state, config, callbacks }) {
    const {
      memberGrid,
      roomLockIndicator,
      roomCapacity,
      roomStatus,
      roomSettingsButton,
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

    function updateParticipantDeathStates() {
      if (!memberGrid) return;

      const hasActiveGame = state.gameStarted || (state.gameState && state.gameState.phase !== 'FINISHED');
      const playersById = hasActiveGame && Array.isArray(state.gameState?.players)
        ? new Map(state.gameState.players.map(player => [Number(player.userId), player]))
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
      if (!memberGrid) return;

      const players = Array.isArray(state.gameState?.players) ? state.gameState.players : [];
      const currentGamePlayer = players.find(player => Number(player.userId) === userId);
      const canAct = state.connected && state.joinedRoom && state.presenceReady
        && currentGamePlayer?.alive === true && !state.gameActionSubmitted;
      const canTakeNotes = state.connected && state.joinedRoom && state.presenceReady
        && Boolean(state.gameState) && state.gameState.phase !== 'FINISHED';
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
          && !visibleTargetSelect && state.gameState?.phase !== 'EXECUTION_VOTE';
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
          const actionLabel = visibleTargetSelect === nominationTarget ? '지목 투표' : '밤 행동';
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

    function renderParticipants(participants, status, roomCapacityValue, roomLocked) {
      if (state.forcedLeave || !memberGrid || !Array.isArray(participants)) return;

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
      const fragment = document.createDocumentFragment();
      const wasJoined = state.joinedRoom;
      state.currentParticipant = null;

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
        avatar.textContent = callbacks.getSenderInitial(participant.nickname || '?');
        const name = document.createElement('b');
        name.textContent = participant.nickname || '알 수 없음';
        const statusElement = document.createElement('small');
        const labels = [];
        if (participant.host) labels.push('방장');
        labels.push(participant.ready ? '준비 완료' : '대기 중');
        statusElement.dataset.baseStatus = labels.join(' · ');
        statusElement.textContent = statusElement.dataset.baseStatus;
        article.append(avatar, name, statusElement);
        fragment.append(article);

        const isCurrentUser = userId !== null
          ? Number(participant.userId) === userId
          : participant.nickname === nickname;
        if (isCurrentUser) {
          name.textContent += ' · 나';
          state.currentParticipant = participant;
        }
      });

      if (roomSettingsButton) {
        const canUseRoomSettings = state.currentParticipant?.host === true
          || (!state.currentParticipant && isRoomHost);
        roomSettingsButton.hidden = state.gameStarted || !canUseRoomSettings;
      }
      const emptySeats = Math.max(state.capacity - participants.length, 0);
      for (let index = 0; index < emptySeats; index += 1) {
        const emptySeat = document.createElement('article');
        emptySeat.className = 'member empty-seat';
        emptySeat.innerHTML = '<div class="avatar">+</div><b>빈 자리</b>';
        fragment.append(emptySeat);
      }

      memberGrid.replaceChildren(fragment);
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
      updateParticipantDeathStates,
      updatePlayerCardInteractions
    };
  }

  window.MafiaRoomParticipantsUI = { create: createRoomParticipantsUI };
})();
