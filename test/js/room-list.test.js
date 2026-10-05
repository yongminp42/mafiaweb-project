import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createDom,
  FakeWebSocket,
  loadScript,
  readClientScript,
  parseSentFrame
} from './test-helpers.js';

const stompSource = await readClientScript('stomp-client.js');
const roomListSource = await readClientScript('room-list.js');

function roomListMarkup() {
  return `<!doctype html>
    <html><body>
      <span id="onlinePlayerCount">0</span>
      <span id="roomCount">2</span>
      <input id="roomSearch" type="search">
      <select id="roomFilter">
        <option value="all" selected>모든 게임</option>
        <option value="WAITING">대기 중</option>
        <option value="PLAYING">게임 중</option>
      </select>
      <div id="roomList">
        <article class="room-card" data-room-id="1" data-status="WAITING" data-title="room one">
          <span class="room-number">01</span>
          <span data-room-player-count>5</span>
        </article>
        <article class="room-card" data-room-id="2" data-status="PLAYING" data-title="room two">
          <span class="room-number">02</span>
          <span data-room-player-count>4</span>
        </article>
      </div>
      <p id="emptyState" hidden>조건에 맞는 게임이 없습니다.</p>
    </body></html>`;
}

function roomCardFragment(roomId = 99) {
  return `<article class="room-card" data-room-id="${roomId}" data-status="WAITING" data-title="new room">
    <span class="room-number">--</span>
    <span data-room-player-count>0</span>
  </article>`;
}

test('room list subscribes to lobby presence and applies live counts', () => {
  const dom = createDom(roomListMarkup());
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    assert.equal(parseSentFrame(socket.sent[0]).command, 'CONNECT');

    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    const sentAfterConnect = socket.sent.slice(1).map(parseSentFrame);
    assert.deepEqual(sentAfterConnect.map(frame => frame.command), ['SUBSCRIBE', 'SUBSCRIBE', 'SEND']);
    assert.equal(sentAfterConnect[0].headers.destination, '/topic/rooms/presence');
    assert.equal(sentAfterConnect[1].headers.destination, '/user/queue/rooms/presence-snapshot');
    assert.equal(sentAfterConnect[2].headers.destination, '/app/rooms/presence');

    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/user/queue/rooms/presence-snapshot' },
      JSON.stringify({
        rooms: [
          { roomId: 1, currentPlayers: 2, status: 'WAITING', capacity: 8, locked: false, version: 1 },
          { roomId: 2, currentPlayers: 1, status: 'PLAYING', capacity: 7, locked: true, version: 2 }
        ],
        onlinePlayers: 3
      })
    ));

    assert.equal(dom.window.document.querySelector('[data-room-id="1"] [data-room-player-count]').textContent, '2');
    assert.equal(dom.window.document.querySelector('[data-room-id="2"] [data-room-player-count]').textContent, '1');
    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '3');
  } finally {
    dom.window.close();
  }
});

test('room list updates existing counts without rescanning cards and refreshes once for batched removals', () => {
  const markup = roomListMarkup().replace(
    '      </div>\n      <p id="emptyState"',
    `        <article class="room-card" data-room-id="3" data-status="WAITING" data-title="room three">
          <span class="room-number">03</span>
          <span data-room-player-count>6</span>
        </article>
      </div>
      <p id="emptyState"`
  );
  const dom = createDom(markup);
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;
    const roomList = dom.window.document.querySelector('#roomList');
    const originalQuerySelectorAll = roomList.querySelectorAll.bind(roomList);
    let cardListScans = 0;
    roomList.querySelectorAll = selector => {
      if (selector === '.room-card') cardListScans += 1;
      return originalQuerySelectorAll(selector);
    };

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    [
      { roomId: 1, currentPlayers: 2, status: 'WAITING', capacity: 8, locked: false, version: 1 },
      { roomId: 2, currentPlayers: 3, status: 'PLAYING', capacity: 8, locked: true, version: 2 },
      { roomId: 3, currentPlayers: 4, status: 'WAITING', capacity: 8, locked: false, version: 3 }
    ].forEach(update => socket.receive(createFrame(
      'MESSAGE', { destination: '/topic/rooms/presence' }, JSON.stringify(update)
    )));
    socket.receive(createFrame(
      'MESSAGE', { destination: '/topic/rooms/presence' }, JSON.stringify({ onlinePlayers: 9 })
    ));

    assert.equal(cardListScans, 0, 'count-only snapshots should not rescan the room-card list');
    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '9');

    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/user/queue/rooms/presence-snapshot' },
      JSON.stringify({
        rooms: [
          { roomId: 1, currentPlayers: 2, status: 'WAITING', capacity: 8, locked: false, version: 4 },
          { roomId: 2, currentPlayers: 0, status: 'WAITING', capacity: 8, locked: false, version: 5 },
          { roomId: 3, currentPlayers: 0, status: 'WAITING', capacity: 8, locked: false, version: 6 }
        ],
        onlinePlayers: 2
      })
    ));

    assert.equal(cardListScans, 1, 'a snapshot that removes cards should refresh and renumber once');
    assert.equal(dom.window.document.querySelector('[data-room-id="2"]'), null);
    assert.equal(dom.window.document.querySelector('[data-room-id="3"]'), null);
    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '2');
    assert.equal(dom.window.document.querySelector('#roomCount').textContent, '1');
  } finally {
    dom.window.close();
  }
});

test('room list applies the server online player count', () => {
  const dom = createDom(roomListMarkup());
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ onlinePlayers: 1 })
    ));

    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '1');
  } finally {
    dom.window.close();
  }
});

test('room list removes a room when live count becomes zero', () => {
  const dom = createDom(roomListMarkup());
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;
    let removedRoomId;
    dom.window.document.addEventListener('room:removed', event => {
      removedRoomId = event.detail.roomId;
    });

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 1, currentPlayers: 2, status: 'WAITING', capacity: 8, locked: false, version: 1 })
    ));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 2, currentPlayers: 1, status: 'WAITING', capacity: 8, locked: false, version: 2 })
    ));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 1, currentPlayers: 0, status: 'WAITING', capacity: 8, locked: false, version: 3 })
    ));

    assert.equal(dom.window.document.querySelector('[data-room-id="1"]'), null);
    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '0');
    assert.equal(removedRoomId, 1);
  } finally {
    dom.window.close();
  }
});

test('a delayed lobby snapshot cannot replace a newer live room state or online count', () => {
  const dom = createDom(roomListMarkup());
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;
    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame('MESSAGE', { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 1, currentPlayers: 4, status: 'PLAYING', capacity: 6,
        locked: true, version: 10 })));
    socket.receive(createFrame('MESSAGE', { destination: '/topic/rooms/presence' },
      JSON.stringify({ onlinePlayers: 7, version: 12 })));
    socket.receive(createFrame('MESSAGE', { destination: '/user/queue/rooms/presence-snapshot' },
      JSON.stringify({
        rooms: [{ roomId: 1, currentPlayers: 4, status: 'WAITING', capacity: 8,
          locked: false, version: 9 }],
        onlinePlayers: 3,
        onlineVersion: 11
      })));

    const card = dom.window.document.querySelector('[data-room-id="1"]');
    assert.equal(card.dataset.status, 'PLAYING');
    assert.equal(card.querySelector('[data-room-player-count]').textContent, '4');
    assert.equal(dom.window.document.querySelector('#onlinePlayerCount').textContent, '7');
  } finally {
    dom.window.close();
  }
});

test('room list keeps its lobby connection when there are no room cards', () => {
  const dom = createDom(`<!doctype html>
    <html><body><span id="onlinePlayerCount">0</span></body></html>`);
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    assert.ok(socket);
    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));

    const sentFrames = socket.sent.map(parseSentFrame);
    assert.equal(sentFrames[1].headers.destination, '/topic/rooms/presence');
    assert.equal(sentFrames[2].headers.destination, '/user/queue/rooms/presence-snapshot');
    assert.equal(sentFrames[3].headers.destination, '/app/rooms/presence');
  } finally {
    dom.window.close();
  }
});

test('room list fetches and inserts a missing live room card without reloading the page', async () => {
  const dom = createDom(roomListMarkup());
  let requestedUrl;
  dom.window.fetch = async url => {
    requestedUrl = url;
    return { ok: true, text: async () => roomCardFragment() };
  };
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 1 })
    ));
    await new Promise(resolve => setTimeout(resolve, 0));

    const card = dom.window.document.querySelector('[data-room-id="99"]');
    assert.equal(requestedUrl, '/rooms/99/card');
    assert.ok(card);
    assert.equal(card.querySelector('[data-room-player-count]').textContent, '1');
    assert.equal(dom.window.document.querySelector('#roomCount').textContent, '3');
    assert.deepEqual(
      [...dom.window.document.querySelectorAll('#roomList .room-card')]
        .map(room => room.dataset.roomId),
      ['1', '99', '2']
    );
  } finally {
    dom.window.close();
  }
});

test('room list applies the active search and status filter to a newly inserted card', async () => {
  const dom = createDom(roomListMarkup());
  dom.window.fetch = async () => ({ ok: true, text: async () => roomCardFragment() });
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    dom.window.document.querySelector('#roomSearch').value = 'new';
    dom.window.document.querySelector('#roomSearch').dispatchEvent(new dom.window.Event('input'));
    const filter = dom.window.document.querySelector('#roomFilter');
    filter.value = 'WAITING';
    filter.dispatchEvent(new dom.window.Event('change'));

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 1 })
    ));
    await new Promise(resolve => setTimeout(resolve, 0));

    const card = dom.window.document.querySelector('[data-room-id="99"]');
    assert.ok(card);
    assert.equal(card.hidden, false);
    assert.equal(dom.window.document.querySelector('[data-room-id="1"]').hidden, true);
    assert.equal(dom.window.document.querySelector('[data-room-id="2"]').hidden, true);
    assert.equal(dom.window.document.querySelector('#emptyState').hidden, true);
    assert.equal(card.querySelector('.room-number').textContent, '02');
    assert.equal(dom.window.document.querySelector('#roomCount').textContent, '3');
  } finally {
    dom.window.close();
  }
});

test('room list discards a fetched card when its live count reaches zero first', async () => {
  const dom = createDom(roomListMarkup());
  let resolveFetch;
  dom.window.fetch = () => new Promise(resolve => {
    resolveFetch = resolve;
  });
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 1 })
    ));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 0 })
    ));
    resolveFetch({ ok: true, text: async () => roomCardFragment() });
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(dom.window.document.querySelector('[data-room-id="99"]'), null);
    assert.equal(dom.window.document.querySelector('#roomCount').textContent, '2');
  } finally {
    dom.window.close();
  }
});

test('room list ignores a missing room response after navigation starts', async () => {
  const dom = createDom(roomListMarkup());
  let resolveFetch;
  dom.window.fetch = () => new Promise(resolve => {
    resolveFetch = resolve;
  });
  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 1 })
    ));
    dom.window.dispatchEvent(new dom.window.Event('beforeunload'));
    resolveFetch({ ok: true, text: async () => roomCardFragment() });
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(dom.window.document.querySelector('[data-room-id="99"]'), null);
  } finally {
    dom.window.close();
  }
});

test('room list ignores a missing room response after an internal link starts navigation', async () => {
  const dom = createDom(roomListMarkup());
  let resolveFetch;
  dom.window.fetch = () => new Promise(resolve => {
    resolveFetch = resolve;
  });
  dom.window.document.body.insertAdjacentHTML(
    'beforeend',
    '<a class="join" href="/rooms/99">입장</a>'
  );
  // jsdom의 기본 링크 이동은 막고, 로비 스크립트의 capture 단계만 검증한다.
  dom.window.document.addEventListener('click', event => event.preventDefault());

  try {
    loadScript(dom, stompSource);
    loadScript(dom, roomListSource);
    const socket = FakeWebSocket.instances[0];
    const { createFrame } = dom.window.MafiaStomp;

    socket.open();
    socket.receive(createFrame('CONNECTED', { 'heart-beat': '0,0' }));
    socket.receive(createFrame(
      'MESSAGE',
      { destination: '/topic/rooms/presence' },
      JSON.stringify({ roomId: 99, currentPlayers: 1 })
    ));
    const link = dom.window.document.querySelector('a.join');
    link.dispatchEvent(new dom.window.MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0
    }));
    resolveFetch({ ok: true, text: async () => roomCardFragment() });
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(dom.window.document.querySelector('[data-room-id="99"]'), null);
  } finally {
    dom.window.close();
  }
});
