import fs from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<div id="messages"></div>', { runScripts: 'outside-only' });
dom.window.eval(fs.readFileSync('sample/static/js/room-chat-ui.js', 'utf8'));
const messages = dom.window.document.querySelector('#messages');
const ui = dom.window.MafiaRoomChatUI.create({ messages, nickname: '나', destinations: {} });
for (const [sender, channel] of [['나', 'PUBLIC'], ['다른 사람', 'PUBLIC'], ['안내', 'SYSTEM'], ['동료', 'MAFIA'], ['사망자', 'DEAD']]) {
  const content = '<script>throw new Error("must remain text")</script>\n' + '긴문자'.repeat(80);
  ui.appendMessage({ sender, content, sentAt: '2026-10-07T05:00:00Z' }, channel);
  const bubble = messages.lastElementChild.querySelector('.chat-message-bubble');
  assert.equal(bubble.querySelector('.chat-message-text').textContent, content);
  assert.ok(bubble.querySelector('.chat-message-meta strong'));
  assert.ok(bubble.querySelector('time'));
  assert.equal(bubble.querySelector('script'), null);
}
assert.ok(messages.firstElementChild.classList.contains('own'));
for (let i = 0; i < 205; i++) ui.appendMessage({ sender: '다른 사람', content: String(i) });
assert.equal(messages.querySelectorAll('.chat-message').length, 200);
console.log('PASS: own/other/system/mafia/dead metadata stays inside each bubble; text escaping, line breaks and 200-message limit preserved.');
