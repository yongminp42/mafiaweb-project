(() => {
  function createRoomConnection({ roomId, socketUrl, state, callbacks }) {
    if (!window.MafiaStomp) {
      throw new Error('The STOMP client must load before the room connection module.');
    }
    const { createFrame, createFrameParser, startHeartbeat, createReconnectController } = window.MafiaStomp;
    const destinations = {
      errors: '/user/queue/errors',
      joined: '/user/queue/room-joined',
      presence: `/topic/rooms/${roomId}/presence`,
      presenceSync: '/user/queue/presence-synced',
      chat: `/topic/rooms/${roomId}/chat`,
      mafiaChat: '/user/queue/mafia-chat',
      deadChat: '/user/queue/dead-chat',
      game: `/topic/rooms/${roomId}/game`,
      gameSync: `/app/rooms/${roomId}/game/sync`,
      gameSyncState: '/user/queue/game-state',
      gameRole: '/user/queue/game-role',
      gameResult: '/user/queue/game-result',
      nightResult: '/user/queue/night-result'
    };
    let socket = null;
    let shouldReconnect = true;
    let roomTopicsSubscribed = false;
    let onlineCountVersion = 0;
    let stopHeartbeat = () => {};
    const reconnectController = createReconnectController(connect);

    function sendFrame(frame) {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return false;
      }
      socket.send(frame);
      return true;
    }

    function sendApplication(destination, body) {
      return sendFrame(createFrame('SEND', {
        destination,
        'content-type': 'application/json'
      }, JSON.stringify(body)));
    }

    function subscribeRoomTopics(connection) {
      if (roomTopicsSubscribed) {
        return;
      }

      // Rejoin first, then restore the room snapshot once per STOMP session.
      roomTopicsSubscribed = true;
      [
        ['room-presence-sync', destinations.presenceSync],
        ['room-presence', destinations.presence],
        ['room-chat', destinations.chat],
        ['room-game', destinations.game],
        ['game-state', destinations.gameSyncState],
        ['game-role', destinations.gameRole],
        ['game-result', destinations.gameResult],
        ['night-result', destinations.nightResult],
        ['mafia-chat', destinations.mafiaChat],
        ['dead-chat', destinations.deadChat]
      ].forEach(([id, destination]) => {
        sendFrame(createFrame('SUBSCRIBE', { id, destination, ack: 'auto' }));
      });
      sendApplication(`/app/rooms/${roomId}/presence/sync`, {});
      sendApplication(destinations.gameSync, {});
    }

    function handleFrame(frame, connection) {
      if (!frame) {
        return;
      }

      if (frame.command === 'CONNECTED') {
        onlineCountVersion = 0;
        reconnectController.reset();
        state.connected = true;
        stopHeartbeat();
        stopHeartbeat = startHeartbeat(connection, frame);
        callbacks.setConnectionStatus('실시간', true);
        callbacks.setNotice('실시간 채팅에 연결되었습니다.');
        sendFrame(createFrame('SUBSCRIBE', {
          id: 'chat-errors', destination: destinations.errors, ack: 'auto'
        }));
        sendFrame(createFrame('SUBSCRIBE', {
          id: 'room-joined', destination: destinations.joined, ack: 'auto'
        }));
        sendFrame(createFrame('SUBSCRIBE', {
          id: 'room-online-count', destination: '/topic/rooms/presence', ack: 'auto'
        }));
        sendApplication(`/app/rooms/${roomId}/join`, {});
        return;
      }

      if (frame.command === 'MESSAGE') {
        try {
          const message = JSON.parse(frame.body);
          if (!message || typeof message !== 'object') {
            return;
          }
          const headers = frame.headers || {};
          if (headers.subscription === 'room-online-count') {
            const count = Number(message.onlinePlayers), version = Number(message.version) || 0;
            if (!Number.isFinite(count) || version < onlineCountVersion) return;
            onlineCountVersion = version;
            const countElement = document.querySelector('#onlinePlayerCount');
            if (countElement) countElement.textContent = String(Math.max(0, Math.trunc(count)));
            return;
          }
          if (message.roomId != null && Number(message.roomId) !== Number(roomId)
              && (headers.destination === destinations.game
                || headers.destination === destinations.gameSyncState
                || headers.destination === destinations.gameRole
                || headers.destination === destinations.gameResult
                || headers.destination === destinations.nightResult)) {
            return;
          }
          const isErrorMessage = message.type === 'ERROR'
            || headers.destination === destinations.errors
            || headers.subscription === 'chat-errors';
          if (isErrorMessage) {
            const errorMessage = message.message || '요청을 처리하지 못했습니다.';
            callbacks.showToast(errorMessage);
            if (state.joinedRoom) {
              state.gameActionSubmitted = false;
              state.roleConfirmationPending = false;
              callbacks.updateGameActions();
              callbacks.updateRoleConfirmation();
            } else {
              callbacks.rejectRoomEntry(errorMessage);
            }
            return;
          }

          const isJoinedMessage = headers.destination === destinations.joined
            || headers.subscription === 'room-joined';
          if (isJoinedMessage) {
            callbacks.renderParticipants(message.participants, message.status, message.capacity, message.locked, message.version);
            if (state.joinedRoom) {
              subscribeRoomTopics(connection);
            } else {
              callbacks.rejectRoomEntry('게임방 입장 정보를 확인하지 못했습니다.');
            }
            return;
          }
          if (headers.destination === destinations.presenceSync) {
            callbacks.renderParticipants(message.participants, message.status, message.capacity, message.locked, message.version);
            return;
          }
          if (headers.destination === destinations.game) {
            callbacks.renderGameState(message);
            return;
          }
          if (headers.destination === destinations.gameSyncState
              || headers.subscription === 'game-state') {
            callbacks.renderGameState(message);
            return;
          }
          if (headers.destination === destinations.gameRole || headers.subscription === 'game-role') {
            callbacks.renderGameRole(message);
            return;
          }
          if (headers.destination === destinations.gameResult || headers.subscription === 'game-result') {
            callbacks.renderGameResultDetails(message);
            return;
          }
          if (headers.destination === destinations.nightResult || headers.subscription === 'night-result') {
            callbacks.renderNightResult(message);
            return;
          }
          if (headers.destination === destinations.presence || Array.isArray(message.participants)) {
            callbacks.renderParticipants(message.participants, message.status, message.capacity, message.locked, message.version);
            return;
          }
          if (message.type === 'CHAT' || message.type === 'SYSTEM') {
            if (message.type === 'SYSTEM'
                && headers.subscription === 'mafia-chat'
                && state.currentRole === 'SPY') {
              state.mafiaChatUnlocked = true;
              callbacks.updateChatAvailability();
            }
            callbacks.appendMessage(message, callbacks.getMessageChannel(message, frame));
          }
        } catch (error) {
          console.error('Invalid chat message', error);
        }
        return;
      }

      if (frame.command === 'ERROR') {
        callbacks.rejectRoomEntry(frame.body || '채팅 연결에 문제가 있습니다.');
      }
    }

    function connect() {
      if (!shouldReconnect || (socket && socket.readyState <= WebSocket.OPEN)) {
        return;
      }

      callbacks.resetRoomState();
      callbacks.setConnectionStatus('연결 중', false);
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
        state.connected = false;
        callbacks.setConnectionStatus('오류', false);
        callbacks.setNotice('채팅 연결에 문제가 있습니다.');
      });
      connection.addEventListener('close', () => {
        if (socket !== connection) {
          return;
        }
        state.connected = false;
        stopHeartbeat();
        stopHeartbeat = () => {};
        callbacks.updateReadyAvailability(false);
        callbacks.updateStartGameAvailability(false);
        callbacks.updateGameActions(false);
        if (state.forcedLeave) {
          return;
        }
        callbacks.setConnectionStatus('재연결 중', false);
        callbacks.setNotice('채팅 연결이 끊겼습니다. 다시 연결하는 중입니다.');
        if (shouldReconnect) {
          reconnectController.schedule();
        }
      });
    }

    function stop() {
      shouldReconnect = false;
      reconnectController.cancel();
      stopHeartbeat();
      stopHeartbeat = () => {};
      if (socket && socket.readyState <= WebSocket.OPEN) {
        socket.close();
      }
    }

    window.addEventListener('beforeunload', () => {
      shouldReconnect = false;
      reconnectController.cancel();
      stopHeartbeat();
      if (state.connected && socket && socket.readyState === WebSocket.OPEN) {
        sendFrame(createFrame('DISCONNECT'));
      }
    });

    return {
      connect,
      isOpen: () => Boolean(socket && socket.readyState === WebSocket.OPEN),
      sendApplication,
      stop
    };
  }

  window.MafiaRoomConnection = Object.freeze({ create: createRoomConnection });
})();
