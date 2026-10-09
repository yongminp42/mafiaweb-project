import { expect } from '@playwright/test';
import { readReviewedDesignColors } from './ui-design-checks.js';

export async function expectReadyCardColors(page, count) {
  const readyCards = page.locator('#memberGrid .member.participant-ready:not(.participant-dead)');
  await expect(readyCards).toHaveCount(count);
  const { colors, tolerance } = await readReviewedDesignColors(page);
  await expect.poll(async () => readyCards.evaluateAll((cards, { expected, tolerance }) => cards.map(card => {
    const actual = getComputedStyle(card).backgroundColor.match(/[\d.]+/g).map(Number);
    return actual.length === 3 && expected.every((value, index) => Math.abs(value - actual[index]) <= tolerance);
  }), { expected: colors.readyCard, tolerance })).toEqual(Array(count).fill(true));
}

export async function expectNotReadyCardColor(page, card) {
  const { colors, tolerance } = await readReviewedDesignColors(page);
  await expect.poll(() => card.evaluate((element, { expected, tolerance }) => {
    const actual = getComputedStyle(element).backgroundColor.match(/[\d.]+/g).map(Number);
    return actual.length === 3 && expected.every((value, index) => Math.abs(value - actual[index]) <= tolerance);
  }, { expected: colors.readyCard, tolerance })).toBe(false);
}

// Visual fixtures on an actual server page; gameplay delivery is checked separately.
export async function verifyReleasePalette(page) {
  const previous = await page.evaluate(() => {
    const host = document.querySelector('#memberGrid .member.host');
    if (!host) throw new Error('A host card is required for release palette verification');
    const saved = { bodyClass: document.body.className, hostClass: host.className, pressed: host.getAttribute('aria-pressed') };
    host.dataset.qaReleaseHost = 'true';
    document.body.classList.remove('waiting-room', 'night-phase');
    document.body.classList.add('game-in-progress');
    host.classList.remove('participant-ready', 'participant-dead');
    host.removeAttribute('aria-pressed');
    for (const [id, channel, owner] of [['qa-mafia-peer', 'mafia', 'other'], ['qa-mafia-own', 'mafia', 'own'], ['qa-system', 'system', 'system']]) {
      const message = document.createElement('div');
      message.id = id;
      message.className = `chat-message channel-${channel} ${owner}`;
      const bubble = document.createElement('div');
      bubble.className = 'chat-message-bubble';
      bubble.textContent = 'QA 표시 검증';
      message.append(bubble);
      document.querySelector('#messages').append(message);
    }
    return saved;
  });
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))));
  const read = () => page.evaluate(() => {
    const bubble = id => {
      const style = getComputedStyle(document.querySelector(`#${id} .chat-message-bubble`));
      return { background: style.backgroundColor, accent: style.borderLeftWidth, transition: style.transitionDuration, text: style.color };
    };
    return { peer: bubble('qa-mafia-peer'), own: bubble('qa-mafia-own'), system: bubble('qa-system'),
      host: getComputedStyle(document.querySelector('[data-qa-release-host]')).backgroundColor };
  });
  const expectPalette = (styles, night) => {
    expect(styles.peer.background).toBe(night ? 'rgb(53, 43, 61)' : 'rgb(238, 231, 242)');
    expect(styles.own.background).toBe(night ? 'rgb(74, 48, 75)' : 'rgb(227, 213, 233)');
    expect(styles.peer.accent).toBe('4px');
    expect(styles.own.accent).toBe('4px');
    expect(styles.system.text).not.toBe(styles.system.background);
  };
  try {
    await settle();
    const day = await read();
    expectPalette(day, false);
    expect(day.host).toBe('rgb(255, 255, 255)');
    await page.evaluate(() => document.body.classList.add('night-phase'));
    await settle();
    const night = await read();
    expectPalette(night, true);
    expect(night.host).toBe('rgb(27, 34, 48)');
    await page.evaluate(() => {
      const host = document.querySelector('[data-qa-release-host]');
      host.classList.add('participant-ready', 'participant-dead');
      host.setAttribute('aria-pressed', 'true');
    });
    await settle();
    expect((await read()).host).toBe('rgb(38, 48, 68)');
    await page.evaluate(() => document.body.classList.remove('night-phase'));
    await settle();
    const restored = await read();
    expectPalette(restored, false);
    expect(restored.host).toBe(page.viewportSize().width >= 992 ? 'rgb(255, 255, 255)' : 'rgb(238, 240, 242)');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.body.classList.add('night-phase'));
    const reduced = await read();
    expectPalette(reduced, true);
    expect(reduced.peer.transition).toBe('0s');
    expect(reduced.own.transition).toBe('0s');
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(saved => {
      document.body.className = saved.bodyClass;
      const host = document.querySelector('[data-qa-release-host]');
      host.className = saved.hostClass;
      if (saved.pressed === null) host.removeAttribute('aria-pressed');
      else host.setAttribute('aria-pressed', saved.pressed);
      delete host.dataset.qaReleaseHost;
      for (const id of ['qa-mafia-peer', 'qa-mafia-own', 'qa-system']) document.getElementById(id)?.remove();
    }, previous);
    await settle();
  }
}
