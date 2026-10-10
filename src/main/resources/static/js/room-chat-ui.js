(() => {
  const MAX_RENDERED_MESSAGES = 200;

  function createRoomChatUI({ messages, nickname, destinations }) {
    let renderedMessageCount = 0;
    let currentNickname = nickname || '';
    const senderColorCache = new Map();

    function getMessageChannel(message, frame) {
      const headers = frame?.headers || {};
      const destination = String(headers.destination || '');
      const subscription = String(headers.subscription || '');

      if (String(message?.type || '').toUpperCase() === 'SYSTEM') return 'SYSTEM';
      if (subscription === 'dead-chat'
          || destination === destinations.deadChat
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
      if (!messages) return;
      const senderName = String(message.sender || '알 수 없음').trim() || '알 수 없음';
      const isSystemMessage = String(message?.type || '').toUpperCase() === 'SYSTEM'
        || channel === 'SYSTEM';
      const isOwnMessage = !isSystemMessage && senderName === currentNickname;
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
      const text = document.createElement('div');
      text.className = 'chat-message-text';
      text.textContent = message.content || '';

      meta.append(sender, time);
      content.append(meta, text);
      messageBody.append(content);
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
      if (cachedColor !== undefined) return cachedColor;
      const color = Array.from(senderName).reduce(
        (hash, character) => (hash * 31 + character.codePointAt(0)) % 6,
        0
      );
      senderColorCache.set(senderName, color);
      return color;
    }

    function setNickname(nextNickname) {
      if (typeof nextNickname === 'string' && nextNickname.trim() !== '') {
        currentNickname = nextNickname;
      }
    }

    return { appendMessage, getMessageChannel, getSenderInitial, setNickname };
  }

  window.MafiaRoomChatUI = { create: createRoomChatUI };
})();
