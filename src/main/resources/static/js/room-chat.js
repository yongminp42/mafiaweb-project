(() => {
  function createRoomChatController({ elements, state, config, callbacks }) {
    const {
      form,
      input,
      chatChannel,
      chatChannelHeading,
      chatChannelContextName,
      chatChannelContextStatus,
      chatPermissionNotice,
      submitButton
    } = elements;
    const { roomId, userId } = config;

    function updateAvailability(isOnline = state.connected) {
      const currentGamePlayer = Array.isArray(state.gameState?.players)
        ? state.gameState.players.find(player => Number(player.userId) === userId)
        : null;
      const isNewWaitingParticipant = state.gameState?.phase === 'FINISHED' && !currentGamePlayer;
      const isFinished = state.gameState?.phase === 'FINISHED';
      const isEliminated = !isFinished && currentGamePlayer?.alive === false;
      const alive = !state.gameState || currentGamePlayer?.alive === true || isNewWaitingParticipant;
      const isNight = state.gameState?.phase === 'NIGHT';
      const isRoleAssignment = state.gameState?.phase === 'ROLE_ASSIGNMENT';
      const isFinalDefense = state.gameState?.phase === 'FINAL_DEFENSE';
      const isDefendant = Number(state.gameState?.nominatedUserId) === userId;
      const canUseDeadChat = !isFinished && !isRoleAssignment
        && Boolean(state.gameState) && (!alive || state.currentRole === 'MEDIUM');
      const canUsePublic = !isEliminated && (isFinished || (!isNight && !isRoleAssignment
        && (!isFinalDefense || isDefendant)));
      const canUseMafia = !isFinished && (state.currentRole === 'MAFIA'
        || (state.currentRole === 'SPY' && state.mafiaChatUnlocked))
        && alive && !isRoleAssignment;
      const canChat = isOnline
        && state.joinedRoom
        && state.presenceReady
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
          || !state.joinedRoom
          || !state.presenceReady
          || (!canUsePublic && !canUseMafia && !canUseDeadChat);
      }
      if (submitButton) {
        submitButton.disabled = !canChat;
      }
      if (input) {
        input.disabled = !canChat;
      }
      if (chatChannelHeading && chatChannel) {
        chatChannelHeading.textContent = '방 채팅';
      }
      if (chatChannel && chatChannelContextName && chatChannelContextStatus) {
        const waiting = !state.gameStarted || isFinished;
        const channelLabels = { PUBLIC: waiting ? '대기실 채널' : '공개 채널', MAFIA: '마피아 채널', DEAD: '사망자 채널' };
        const channel = chatChannel.value;
        const canUseSelectedChannel = channel === 'MAFIA'
          ? canUseMafia
          : channel === 'DEAD' ? canUseDeadChat : canUsePublic;
        chatChannelContextName.textContent = channelLabels[channel] || '채팅';
        chatChannelContextStatus.textContent = !isOnline
          ? '연결 중'
          : !state.joinedRoom || !state.presenceReady
            ? '입장 확인 중'
            : !canUseSelectedChannel ? '읽기 전용'
              : channel !== 'PUBLIC' ? '대화 중'
                : waiting ? `참가자 ${state.currentParticipants?.length || 0}명`
                  : `생존자 ${state.gameState?.players?.filter(player => player.alive).length || 0}명 대화 가능`;
      }
      if (chatPermissionNotice) {
        chatPermissionNotice.hidden = canChat || !isOnline || !state.joinedRoom || !state.presenceReady;
        chatPermissionNotice.textContent = isRoleAssignment
          ? '역할 확인 중에는 채팅을 보낼 수 없습니다.'
          : isNight ? '밤에는 전체 채널을 읽기만 할 수 있습니다.'
            : isFinalDefense ? '최종 변론 중에는 지목된 참가자만 전체 채널에서 발언할 수 있습니다.'
              : '현재 채널은 읽기 전용입니다.';
      }
    }

    function bind(connection) {
      form.addEventListener('submit', event => {
        event.preventDefault();
        const content = input.value.trim();
        if (!content) {
          return;
        }
        if (!state.connected || !state.joinedRoom || !state.presenceReady || !connection.isOpen()) {
          callbacks.showToast('채팅 서버에 연결 중입니다.');
          return;
        }

        const channel = chatChannel?.value === 'MAFIA'
          ? 'mafia-chat'
          : chatChannel?.value === 'DEAD' ? 'dead-chat' : 'chat';
        const sent = connection.sendApplication(`/app/rooms/${roomId}/${channel}`, { content });
        if (!sent) {
          callbacks.showToast('채팅 서버에 연결 중입니다.');
          return;
        }
        input.value = '';
        input.focus();
      });

      chatChannel?.addEventListener('change', () => updateAvailability());
    }

    return { bind, updateAvailability };
  }

  window.MafiaRoomChat = Object.freeze({ create: createRoomChatController });
})();
