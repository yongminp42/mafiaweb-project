import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  E2E_BASE_URL,
  E2E_PASSWORD,
  E2E_RUN_ID,
  assertE2ENickname,
  parseConfiguredUiCapacity,
  shouldCaptureScreenshots,
  shouldCaptureVideo,
  shouldVerifyNightTheme,
  usesCenteredRoomLayout
} from './e2e-profile.js';
import { resolveTestOutputDirectory } from './test-output-path.js';
import { expectReadyCardColors, expectNotReadyCardColor, verifyReleasePalette } from './room-release-checks.js';
import { captureDesignComparison, assertDesignComparisons } from './ui-design-checks.js';
import { startPageVideoRecorder, closeVideoContexts, pageVideoContextOptions } from './page-video.js';
import { colorsWithinTolerance } from '../../scripts/qa/ui-design-reference.mjs';

const capacity = parseConfiguredUiCapacity();
const runId = E2E_RUN_ID;
const nicknameRunKey = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-24) || 'qa';
const roomLayoutNickname = index => assertE2ENickname(`L-${nicknameRunKey}-${index}`);
const artifactDirectory = resolveTestOutputDirectory(`room-layout-test-${capacity}`, runId);
const chatThemeChannels = ['public', 'mafia', 'dead', 'system'];
const dayChatBubbleColors = {
  public: { backgroundColor: 'rgb(244, 246, 248)', borderColor: 'rgba(0, 0, 0, 0)', color: 'rgb(123, 130, 144)' },
  mafia: { backgroundColor: 'rgb(238, 231, 242)', borderColor: 'rgba(0, 0, 0, 0)', borderLeftColor: 'rgb(145, 106, 154)', color: 'rgb(86, 67, 93)' },
  dead: { backgroundColor: 'rgb(238, 240, 242)', borderColor: 'rgba(0, 0, 0, 0)', color: 'rgb(111, 85, 85)' },
  system: { backgroundColor: 'rgb(255, 247, 214)', borderColor: 'rgb(232, 210, 141)', color: 'rgb(115, 124, 140)' }
};
const nightChatBubbleColors = {
  public: { backgroundColor: 'rgb(38, 48, 68)', borderColor: 'rgb(53, 64, 86)', color: 'rgb(237, 241, 249)' },
  mafia: { backgroundColor: 'rgb(53, 43, 61)', borderColor: 'rgba(0, 0, 0, 0)', borderLeftColor: 'rgb(187, 136, 196)', color: 'rgb(242, 228, 245)' },
  dead: { backgroundColor: 'rgb(53, 42, 52)', borderColor: 'rgb(210, 122, 116)', color: 'rgb(241, 197, 195)' },
  system: { backgroundColor: 'rgb(68, 57, 35)', borderColor: 'rgb(169, 145, 77)', color: 'rgb(242, 218, 145)' }
};
const mobileNightChatBubbleColors = {
  ...nightChatBubbleColors,
  public: { ...nightChatBubbleColors.public, color: 'rgb(212, 222, 238)' }
};
const roleCompositionByCapacity = {
  4: [['마피아', 1], ['경찰', 1], ['의사', 1], ['시민', 1]],
  5: [['마피아', 1], ['경찰', 1], ['의사', 1], ['시민', 2]],
  6: [['마피아', 1], ['스파이', 1], ['경찰', 1], ['의사', 1], ['군인', 1], ['시민', 1]],
  7: [['마피아', 2], ['경찰', 1], ['의사', 1], ['군인', 1], ['영매사', 1], ['시민', 1]],
  8: [['마피아', 2], ['스파이', 1], ['경찰', 1], ['의사', 1], ['군인', 1], ['영매사', 1], ['시민', 1]]
};

async function dismissStartupDialog(page) {
  const openDialog = page.locator('.modal.show').first();
  try {
    await expect(openDialog).toBeVisible({ timeout: 2_000 });
  } catch {
    return;
  }

  const dismissButton = openDialog.locator('[data-bs-dismiss="modal"]').last();
  await expect(dismissButton).toBeVisible({ timeout: 5_000 });
  await dismissButton.click();
  await expect(page.locator('.modal.show')).toHaveCount(0, { timeout: 5_000 });
}

async function expectRoleComposition(page, expectedCapacity) {
  await page.locator('#gameHelpButton').click();
  const modal = page.locator('#gameHelpModal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('#gameHelpCompositionCapacity')).toHaveText(`${expectedCapacity}명`);
  const group = modal.locator(`#gameHelpRoleCompositionGroups [data-capacity="${expectedCapacity}"]`);
  await expect(group).toBeVisible();
  for (const [roleName, count] of roleCompositionByCapacity[expectedCapacity]) {
    const roleCard = group.locator('.col').filter({ hasText: roleName });
    await expect(roleCard).toContainText(`${count}명`);
  }
  await modal.getByRole('button', { name: '확인', exact: true }).click();
  await expect(modal).toBeHidden();
}

async function captureScreenshot(page, name, fullPage = true) {
  if (!shouldCaptureScreenshots()) {
    return;
  }
  await page.screenshot({
    path: path.join(artifactDirectory, `${name}.png`),
    fullPage
  });
}

async function postNicknameForServerValidation(page, nickname) {
  return page.evaluate(async value => {
    const form = document.querySelector('form[action="/users/me/nickname"]');
    if (!form) throw new Error('The own-profile nickname form is missing.');
    const body = new URLSearchParams(new FormData(form));
    body.set('nickname', value);
    const response = await fetch(form.action, {
      method: 'POST',
      body,
      credentials: 'same-origin'
    });
    const html = await response.text();
    const responseDocument = new DOMParser().parseFromString(html, 'text/html');
    return {
      status: response.status,
      error: responseDocument.querySelector('[role="alert"]')
        ?.textContent.trim() || ''
    };
  }, nickname);
}

function timeValues(seconds) {
  return String(seconds).split(',').map(value => {
    const token = value.trim();
    return token.endsWith('ms') ? Number.parseFloat(token) : Number.parseFloat(token) * 1000;
  });
}

async function expectRoomThemeTransitionProperties(page) {
  const transitionTargets = [
    ['body', 'background-color'],
    ['.participant-panel', 'background-color'],
    ['.room-panel-head', 'border-color'],
    ['#memberGrid .member[data-user-id]', 'background-color'],
    ['#memberGrid .member[data-user-id] small', 'color'],
    ['#memberGrid .member[data-user-id] .avatar', 'background-color'],
    ['.chat-panel', 'background-color'],
    ['.chat-panel .card-header', 'border-color'],
    ['.chat-panel .card-footer', 'background-color'],
    ['#messages', 'background-color'],
    ['#chatChannelContextName', 'color'],
    ['#chatChannel', 'background-color'],
    ['#chatForm input[name="content"]', 'color'],
    ['#chatForm button[type="submit"]', 'background-color'],
    ...chatThemeChannels.map(channel => [
      `#messages [data-qa-theme-channel="${channel}"] .chat-message-bubble`,
      'background-color'
    ])
  ];
  for (const [selector, property] of transitionTargets) {
    const style = await page.locator(selector).first().evaluate(element => {
      const computed = getComputedStyle(element);
      return {
        properties: computed.transitionProperty.split(',').map(value => value.trim()),
        durations: computed.transitionDuration,
        easings: computed.transitionTimingFunction.split(',').map(value => value.trim()),
        delays: computed.transitionDelay
      };
    });
    const durations = timeValues(style.durations);
    const delays = timeValues(style.delays);
    expect(style.properties, `${selector} must transition ${property}`).toContain(property);
    expect(durations.length).toBeGreaterThan(0);
    expect(durations.every(value => Math.abs(value - 800) < 1)).toBe(true);
    expect(style.easings.every(value => value === 'ease-in-out')).toBe(true);
    expect(delays.every(value => value === 0)).toBe(true);
  }
}

async function readRoomThemeColors(page) {
  return page.evaluate(channels => {
    const read = selector => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Theme sample element is missing: ${selector}`);
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
        borderColor: style.borderTopColor,
        borderLeftColor: style.borderLeftColor
      };
    };
    const deadCard = document.querySelector('#memberGrid .member[data-user-id]');
    const deadStatus = deadCard.querySelector('small');
    const avatar = deadCard.querySelector('.avatar');
    const deadBubble = document.querySelector('.chat-message.channel-dead .chat-message-bubble');
    return {
      body: read('body'),
      participants: read('.participant-panel'),
      participantHeader: read('.room-panel-head'),
      deadCard: read('#memberGrid .member[data-user-id]'),
      deadStatus: read('#memberGrid .member[data-user-id] small'),
      avatar: read('#memberGrid .member[data-user-id] .avatar'),
      chatPanel: read('.chat-panel'),
      chatHeader: read('.chat-panel .card-header'),
      chatFooter: read('.chat-panel .card-footer'),
      messages: read('#messages'),
      chatMessages: Object.fromEntries(channels.map(channel => [
        channel,
        read(`#messages [data-qa-theme-channel="${channel}"] .chat-message-bubble`)
      ])),
      channel: read('#chatChannelContextName'),
      input: read('#chatForm input[name="content"]'),
      sendButton: read('#chatForm button[type="submit"]'),
      deadBubble: read('.chat-message.channel-dead .chat-message-bubble'),
      leaveLink: read('.room-leave'),
      deadCardReadyAndDead: deadCard.classList.contains('participant-ready')
        && deadCard.classList.contains('participant-dead'),
      deadCardLifeStatus: deadStatus.dataset.lifeStatus,
      deadCardOverlayOpacity: getComputedStyle(deadCard, '::before').opacity,
      deadBubbleOverlayOpacity: getComputedStyle(deadBubble, '::before').opacity
    };
  }, chatThemeChannels);
}

function expectColorWithinTolerance(actual, expected, label) {
  expect(colorsWithinTolerance(actual, expected), `${label} is within the QA color tolerance`).toBe(true);
}

function expectColorOutsideTolerance(actual, expected, label) {
  expect(colorsWithinTolerance(actual, expected), `${label} is distinct beyond the QA color tolerance`).toBe(false);
}

function expectChatThemeColors(actual, expected) {
  for (const channel of chatThemeChannels) {
    for (const [property, expectedColor] of Object.entries(expected[channel])) {
      expectColorWithinTolerance(
        actual[channel][property],
        expectedColor,
        `${channel} chat bubble ${property}`
      );
    }
  }
}

async function appendChatThemeSamples(page) {
  await page.evaluate(channels => {
    const messages = document.querySelector('#messages');
    for (const channel of channels) {
      const message = document.createElement('article');
      message.className = `chat-message${channel === 'system' ? ' system' : ''} channel-${channel}`;
      message.dataset.qaThemeChannel = channel;
      const bubble = document.createElement('div');
      bubble.className = 'chat-message-bubble';
      bubble.textContent = `${channel} theme sample`;
      message.append(bubble);
      messages.append(message);
    }
  }, chatThemeChannels);
}

async function waitForThemeTransitionMidpoint(page) {
  await expect.poll(() => page.locator('body').evaluate(element =>
    element.getAnimations().some(animation =>
      animation.transitionProperty === 'background-color' && animation.playState === 'running'
    )
  )).toBe(true);

  await page.locator('body').evaluate(element => new Promise(resolve => {
    const sample = () => {
      const transition = element.getAnimations().find(animation =>
        animation.transitionProperty === 'background-color'
      );
      const currentTime = Number(transition?.currentTime ?? 0);
      if ((currentTime >= 250 && currentTime <= 700) || !transition || transition.playState !== 'running') {
        resolve(currentTime);
        return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
}

async function waitForRoomThemeTransitions(page) {
  await page.evaluate(() => Promise.all(
    document.getAnimations().map(animation => animation.finished.catch(() => undefined))
  ));
}

async function verifyRoomThemeTransition(page, screenshotName) {
  const desktopDesign = page.viewportSize().width >= 992;
  const fixture = await page.evaluate(() => {
    const card = document.querySelector('#memberGrid .member[data-user-id]');
    const status = card?.querySelector('small');
    if (!card || !status) throw new Error('A live participant card is required for theme verification.');
    const previous = {
      ready: card.classList.contains('participant-ready'),
      dead: card.classList.contains('participant-dead'),
      pressed: card.getAttribute('aria-pressed'),
      lifeStatus: status.getAttribute('data-life-status'),
      text: status.textContent
    };
    card.classList.add('participant-ready', 'participant-dead');
    card.setAttribute('aria-pressed', 'true');
    status.dataset.lifeStatus = 'dead';
    status.textContent = card.classList.contains('host') ? '방장 · 사망' : '사망';
    return { cardSelector: `#memberGrid .member[data-user-id="${card.dataset.userId}"]`, previous };
  });
  await appendChatThemeSamples(page);
  const card = page.locator(fixture.cardSelector);
  await card.hover({ force: true });
  await expectRoomThemeTransitionProperties(page);
  await waitForRoomThemeTransitions(page);
  const dayColors = await readRoomThemeColors(page);
  expectChatThemeColors(dayColors.chatMessages, dayChatBubbleColors);
  expect(dayColors.deadCardReadyAndDead).toBe(true);
  expect(dayColors.deadCardLifeStatus).toBe('dead');
  expect(dayColors.deadCardOverlayOpacity).toBe(desktopDesign ? '0' : '1');
  expect(dayColors.deadBubbleOverlayOpacity).toBe('1');

  await page.evaluate(() => document.body.classList.add('night-phase'));
  await waitForThemeTransitionMidpoint(page);
  const midColors = await readRoomThemeColors(page);
  expectColorOutsideTolerance(midColors.body.backgroundColor, dayColors.body.backgroundColor, 'mid-transition page background');
  expectColorOutsideTolerance(midColors.body.backgroundColor, 'rgb(17, 21, 30)', 'mid-transition page background');
  expectColorWithinTolerance(dayColors.participants.backgroundColor, 'rgba(0, 0, 0, 0)', 'daytime participant surface');
  expectColorWithinTolerance(midColors.participants.backgroundColor, dayColors.participants.backgroundColor, 'mid-transition participant surface');
  // The participant area inherits the page theme through its transparent background.
  expectColorOutsideTolerance(midColors.chatPanel.backgroundColor, dayColors.chatPanel.backgroundColor, 'mid-transition chat panel');
  expectColorOutsideTolerance(midColors.chatPanel.backgroundColor, 'rgb(27, 34, 48)', 'mid-transition chat panel');
  expectColorOutsideTolerance(midColors.deadBubble.backgroundColor, dayColors.deadBubble.backgroundColor, 'mid-transition dead bubble');
  expectColorOutsideTolerance(midColors.deadBubble.backgroundColor, 'rgb(64, 48, 58)', 'mid-transition dead bubble');
  if (desktopDesign) {
    expect(midColors.deadCardOverlayOpacity).toBe('0');
  } else {
    expect(midColors.deadCardOverlayOpacity).not.toBe('1');
    expect(midColors.deadCardOverlayOpacity).not.toBe('0');
  }
  // The current dead-channel gradient remains visible in both themes.
  expect(midColors.deadBubbleOverlayOpacity).toBe('1');
  expect(midColors.deadCardReadyAndDead).toBe(true);
  expect(midColors.deadCardLifeStatus).toBe('dead');

  const duplicateTransition = await page.locator('body').evaluate(async element => {
    const findTransition = () => element.getAnimations().find(animation =>
      animation.transitionProperty === 'background-color'
    );
    const before = findTransition();
    const beforeTime = Number(before?.currentTime ?? 0);
    element.classList.add('night-phase');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const after = findTransition();
    return {
      beforeTime,
      afterTime: after ? Number(after.currentTime ?? 0) : null,
      sameTransition: after === before
    };
  });
  expect(
    duplicateTransition.afterTime === null ||
    (duplicateTransition.sameTransition &&
      duplicateTransition.afterTime >= duplicateTransition.beforeTime)
  ).toBe(true);
  await page.mouse.move(0, 0);

  await waitForRoomThemeTransitions(page);
  const nightColors = await readRoomThemeColors(page);
  expectChatThemeColors(nightColors.chatMessages, desktopDesign ? nightChatBubbleColors : mobileNightChatBubbleColors);
  expectColorWithinTolerance(nightColors.body.backgroundColor, 'rgb(17, 21, 30)', 'night page background');
  expectColorWithinTolerance(nightColors.participants.backgroundColor, 'rgba(0, 0, 0, 0)', 'night participant surface');
  expectColorWithinTolerance(nightColors.deadCard.backgroundColor, 'rgb(38, 48, 68)', 'night dead participant card');
  expectColorWithinTolerance(nightColors.deadStatus.color, 'rgb(255, 136, 121)', 'night dead status');
  expectColorOutsideTolerance(nightColors.deadStatus.color, 'rgb(142, 216, 178)', 'night dead status');
  expectColorWithinTolerance(nightColors.avatar.backgroundColor, 'rgb(58, 53, 64)', 'night avatar');
  expectColorWithinTolerance(nightColors.chatPanel.backgroundColor, 'rgb(27, 34, 48)', 'night chat panel');
  expectColorWithinTolerance(nightColors.messages.backgroundColor, 'rgb(27, 34, 48)', 'night messages surface');
  expectColorWithinTolerance(nightColors.deadBubble.backgroundColor, 'rgb(53, 42, 52)', 'night dead bubble');
  expectColorOutsideTolerance(nightColors.leaveLink.color, nightColors.leaveLink.backgroundColor, 'night leave link');
  expectColorOutsideTolerance(nightColors.leaveLink.color, dayColors.leaveLink.color, 'night leave link');
  expect(nightColors.deadCardOverlayOpacity).toBe('0');
  expect(nightColors.deadBubbleOverlayOpacity).toBe('1');
  expect(nightColors.deadCardReadyAndDead).toBe(true);
  expect(nightColors.deadCardLifeStatus).toBe('dead');
  await captureScreenshot(page, screenshotName);

  await page.evaluate(() => document.body.classList.remove('night-phase'));
  await waitForThemeTransitionMidpoint(page);
  const dayReturnMidColors = await readRoomThemeColors(page);
  expectColorOutsideTolerance(dayReturnMidColors.body.backgroundColor, nightColors.body.backgroundColor, 'day-return transition page background');
  expectColorOutsideTolerance(dayReturnMidColors.body.backgroundColor, dayColors.body.backgroundColor, 'day-return transition page background');
  await waitForRoomThemeTransitions(page);
  const restoredColors = await readRoomThemeColors(page);
  expectChatThemeColors(restoredColors.chatMessages, dayChatBubbleColors);
  expectColorWithinTolerance(restoredColors.body.backgroundColor, dayColors.body.backgroundColor, 'restored daytime page background');
  expectColorWithinTolerance(restoredColors.participants.backgroundColor, dayColors.participants.backgroundColor, 'restored daytime participant surface');
  expectColorWithinTolerance(restoredColors.deadBubble.backgroundColor, dayColors.deadBubble.backgroundColor, 'restored daytime dead bubble');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reducedMotion = await page.evaluate(() => {
    const selectors = ['body', '.participant-panel', '#memberGrid .member small', '.chat-panel', '#messages', '.chat-message.channel-dead .chat-message-bubble'];
    return selectors.map(selector => getComputedStyle(document.querySelector(selector)).transitionProperty);
  });
  expect(reducedMotion.every(value => value === 'none')).toBe(true);
  await page.evaluate(() => document.body.classList.add('night-phase'));
  const reducedTransitionCount = await page.evaluate(() => document.getAnimations().length);
  expect(reducedTransitionCount).toBe(0);
  expectColorWithinTolerance(
    await card.locator('small').evaluate(element => getComputedStyle(element).color),
    'rgb(255, 136, 121)',
    'reduced-motion night dead status'
  );
  await page.evaluate(() => document.body.classList.remove('night-phase'));
  expectColorWithinTolerance(
    await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor),
    dayColors.body.backgroundColor,
    'reduced-motion daytime page background'
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await page.evaluate(previous => {
    const card = document.querySelector('#memberGrid .member[data-user-id]');
    const status = card.querySelector('small');
    card.classList.toggle('participant-ready', previous.ready);
    card.classList.toggle('participant-dead', previous.dead);
    if (previous.pressed === null) card.removeAttribute('aria-pressed');
    else card.setAttribute('aria-pressed', previous.pressed);
    if (previous.lifeStatus === null) status.removeAttribute('data-life-status');
    else status.setAttribute('data-life-status', previous.lifeStatus);
    status.textContent = previous.text;
    document.querySelectorAll('#messages [data-qa-theme-channel]').forEach(message => message.remove());
  }, fixture.previous);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).not.toHaveClass(/night-phase/);
  await expect(page.locator('#ready')).toBeEnabled({ timeout: 15_000 });
  await appendChatThemeSamples(page);
  const reloadedDayColors = await readRoomThemeColors(page);
  expectChatThemeColors(reloadedDayColors.chatMessages, dayChatBubbleColors);
  expectColorWithinTolerance(reloadedDayColors.chatPanel.backgroundColor, dayColors.chatPanel.backgroundColor, 'reloaded daytime chat panel');
  expectColorWithinTolerance(reloadedDayColors.messages.backgroundColor, dayColors.messages.backgroundColor, 'reloaded daytime messages surface');
  await page.evaluate(() => {
    document.querySelectorAll('#messages [data-qa-theme-channel]').forEach(message => message.remove());
  });
  await verifyReleasePalette(page);
}

async function expectChatComposerLayout(page, expected) {
  const layout = await page.locator('#chatForm').evaluate(form => {
    const channel = form.querySelector('#chatChannel');
    const input = form.querySelector('input[name="content"]');
    const sendButton = form.querySelector('button[type="submit"]');
    return {
      footerHeight: form.getBoundingClientRect().height,
      controlHeights: [channel, input, sendButton].filter(element => element.getClientRects().length > 0).map(element =>
        element.getBoundingClientRect().height
      ),
      inputFontSize: getComputedStyle(input).fontSize,
      sendFontSize: getComputedStyle(sendButton).fontSize
    };
  });

  expect(layout.footerHeight).toBe(expected.footerHeight);
  expect(layout.controlHeights).toEqual(Array(expected.controlCount).fill(expected.controlHeight));
  expect(layout.inputFontSize).toBe(expected.fontSize);
  expect(layout.sendFontSize).toBe(expected.fontSize);
}

test(`waiting and started room layout (${capacity} players)`, async ({ browser }) => {
  test.setTimeout(120_000);
  expect(shouldVerifyNightTheme()).toBe(true);
  await mkdir(artifactDirectory, { recursive: true });

  const contexts = [];
  const pages = [];
  let hostVideo;
  const designComparisons = [];

  try {
    for (let index = 0; index < capacity; index += 1) {
      const context = await browser.newContext(pageVideoContextOptions(artifactDirectory, {
        baseURL: E2E_BASE_URL,
        viewport: { width: 1440, height: 1000 }
      }));
      contexts.push(context);
      const page = await context.newPage();
      pages.push(page);
      if (index === 0 && shouldCaptureVideo()) {
        hostVideo = await startPageVideoRecorder({
          page,
          videoPath: path.join(artifactDirectory, 'room-layout-transition.webm')
        });
      }

      const email = `playwright.${runId}.room-layout.${index}@example.com`;
      await page.goto('/signup');
      const nickname = roomLayoutNickname(index);
      expect(nickname.length).toBeLessThanOrEqual(30);
      await page.locator('#nickname').fill(nickname);
      await page.locator('#signupEmail').fill(email);
      await page.locator('#signupPassword').fill(E2E_PASSWORD);
      await page.locator('#passwordConfirm').fill(E2E_PASSWORD);
      await page.locator('#termsAgreement').check();
      await page.locator('#privacyAgreement').check();
      await page.locator('#signupForm button[type="submit"]').click();
      await expect(page).toHaveURL(/\/login(?:\?signup)?$/);

      await page.locator('#email').fill(email);
      await page.locator('#password').fill(E2E_PASSWORD);
      await page.locator('form[action="/login"] button[type="submit"]').click();
      await expect(page).toHaveURL(/\/rooms(?:\?.*)?$/);
      await expect(page.locator('.user-menu-toggle .user-menu-level')).toHaveText('Lv. 1');
    }

    const duplicateSignupContext = await browser.newContext(pageVideoContextOptions(artifactDirectory, {
      baseURL: E2E_BASE_URL
    }));
    contexts.push(duplicateSignupContext);
    const duplicateSignupPage = await duplicateSignupContext.newPage();
    await duplicateSignupPage.goto('/signup');
    await duplicateSignupPage.locator('#nickname').fill(roomLayoutNickname(0));
    await duplicateSignupPage.locator('#signupEmail').fill(`playwright.${runId}.room-layout.nickname-check@example.com`);
    await duplicateSignupPage.locator('#signupPassword').fill(E2E_PASSWORD);
    await duplicateSignupPage.locator('#passwordConfirm').fill(E2E_PASSWORD);
    await duplicateSignupPage.locator('#termsAgreement').check();
    await duplicateSignupPage.locator('#privacyAgreement').check();
    await duplicateSignupPage.locator('#signupForm button[type="submit"]').click();
    await expect(duplicateSignupPage).toHaveURL(/\/signup$/);
    await expect(duplicateSignupPage.getByRole('alert'))
      .toHaveText('이미 사용 중인 닉네임입니다.');

    let host = pages[0];
    await dismissStartupDialog(host);
    await host.locator('.user-menu-toggle').click();
    await host.locator('.user-menu-dropdown a[href^="/users/"]').click();
    await expect(host).toHaveURL(/\/users\/\d+$/);
    const profileStats = host.locator('main > section[aria-labelledby="stats-title"] article');
    await expect(profileStats).toHaveCount(4);
    await expect(profileStats.nth(0).locator('p.font-mono')).toHaveText('0');
    await expect(profileStats.nth(1).locator('p.font-mono')).toHaveText('0');
    await expect(profileStats.nth(2).locator('p.font-mono')).toHaveText('0');
    await expect(profileStats.nth(3).locator('p.font-mono')).toHaveText('0%');
    const experiencePanel = host.locator('main > section[aria-labelledby="experience-title"]');
    await expect(experiencePanel.locator('h2')).toHaveText('레벨 1');
    await expect(experiencePanel.locator('p.font-mono')).toHaveText('0 / 1000 XP');
    await expect(experiencePanel.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await expect(experiencePanel.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '1000');
    const levelMatch = (await experiencePanel.locator('h2').textContent()).match(/^레벨\s*(\d+)$/);
    const progressMatch = (await experiencePanel.locator('p.font-mono').textContent())
      .match(/^([\d,]+)\s*\/\s*([\d,]+)\s*XP$/);
    expect(levelMatch).not.toBeNull();
    expect(progressMatch).not.toBeNull();
    expect(Number(levelMatch[1]) * Number(progressMatch[2]) + Number(progressMatch[1])).toBe(1000);

    await host.goto('/rooms/new');
    await host.locator('#title').fill(`Playwright MVP UI room-layout ${runId}`);
    const capacityOption = host.locator('label').filter({
      has: host.locator(`input[name="maxPlayers"][value="${capacity}"]`)
    });
    await capacityOption.click();
    await expect(capacityOption.locator('input[name="maxPlayers"]')).toBeChecked();
    await host.locator('form').filter({ has: host.locator('#title') })
      .locator('button[type="submit"]').click();
    await expect(host).toHaveURL(/\/rooms\/\d+$/);
    const roomUrl = host.url();

    for (let index = 1; index < pages.length; index += 1) {
      const page = pages[index];
      await page.goto(roomUrl, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#ready')).toBeEnabled({ timeout: 15_000 });
      await expect(host.locator('#roomMemberCount')).toHaveText(String(index + 1), {
        timeout: 15_000
      });
    }
    await expect(host.locator('#roomMemberCount')).toHaveText(String(capacity));
    await expect(host.locator('#memberGrid .member')).toHaveCount(capacity);

    const guestUserId = await pages[1].locator('body').getAttribute('data-user-id');
    expect(guestUserId).toBeTruthy();
    const nicknameEditPage = await contexts[1].newPage();
    await nicknameEditPage.goto(`/users/${guestUserId}`, { waitUntil: 'domcontentloaded' });
    await nicknameEditPage.locator('details > summary').filter({ hasText: '닉네임 변경' }).click();
    await expect(nicknameEditPage.locator('#nicknameInput')).toBeVisible();
    const invalidShortNickname = await postNicknameForServerValidation(nicknameEditPage, 'N');
    expect(invalidShortNickname).toEqual({
      status: 200,
      error: '닉네임은 2자 이상 30자 이하로 입력해 주세요.'
    });
    const invalidLongNickname = await postNicknameForServerValidation(
      nicknameEditPage,
      'N'.repeat(31)
    );
    expect(invalidLongNickname).toEqual({
      status: 200,
      error: '닉네임은 2자 이상 30자 이하로 입력해 주세요.'
    });

    await nicknameEditPage.locator('#nicknameInput').fill(roomLayoutNickname(0));
    await nicknameEditPage.locator('form[action="/users/me/nickname"] button[type="submit"]').click();
    await expect(nicknameEditPage.getByRole('alert'))
      .toHaveText('이미 사용 중인 닉네임입니다.');
    const updatedNickname = roomLayoutNickname(99);
    await nicknameEditPage.locator('#nicknameInput').fill(`  ${updatedNickname}  `);
    await nicknameEditPage.locator('form[action="/users/me/nickname"] button[type="submit"]').click();
    await expect(nicknameEditPage.locator('#profile-name')).toHaveText(updatedNickname);
    await expect(nicknameEditPage.getByRole('status')).toHaveText('닉네임이 변경되었습니다.');
    await nicknameEditPage.locator('.user-menu-toggle').click();
    await expect(nicknameEditPage.locator('.user-menu-toggle .user-menu-name'))
      .toHaveText(updatedNickname);
    await expect(nicknameEditPage.locator('.user-menu-nickname')).toHaveText(updatedNickname);
    await nicknameEditPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(nicknameEditPage.locator('#profile-name')).toHaveText(updatedNickname);
    await expect(pages[1].locator('body')).toHaveAttribute('data-nickname', updatedNickname, {
      timeout: 15_000
    });
    await expect(pages[1].locator('.user-menu-toggle .user-menu-name')).toHaveText(updatedNickname);
    await expect(host.locator(`#memberGrid .member[data-user-id="${guestUserId}"] b`))
      .toHaveText(updatedNickname, { timeout: 15_000 });

    await expect(host.locator('#gamePanel')).toBeHidden();
    await expect(host.locator('.room-settings')).toHaveCount(0);
    await expect(host.locator('#gameRolePanel')).toBeHidden();
    await expect(host.locator('#roomReadySummary')).toHaveText(`준비 0/${capacity}명`);
    await expect(host.locator('#roomAliveSummary')).toBeHidden();
    await expect(host.locator('#chatChannelHeading')).toHaveText('방 채팅');
    await expect(host.locator('#chatChannelContextName')).toHaveText('대기실 채널');
    await expect(host.locator('#chatChannelContextStatus')).toHaveText(`참가자 ${capacity}명`);
    await expectChatComposerLayout(host, {
      footerHeight: 145.5,
      controlHeight: 44,
      controlCount: 3,
      fontSize: '12px'
    });
    await expect(host.locator('#memberGrid .member.host .member-caption')).toHaveText('방장 · 나');
    await expect(host.locator('#memberGrid .member.host small')).toHaveText('대기 중');
    await expect(host.locator('#memberGrid .member.host small')).not.toContainText('생존');
    await expect(host.locator('#memberGrid .member:not(.empty-seat).participant-ready'))
      .toHaveCount(0);

    await expect(host.locator('#invite')).toHaveCount(0);
    await expect(host.locator('#gameHelpButton')).toBeVisible();
    await expect(host.locator('#roomSettingsButton')).toBeVisible();
    await expect(pages[1].locator('#roomSettingsButton')).toBeHidden();
    expect(await host.locator('#gameHelpButton').evaluate(element => element.nextElementSibling?.id))
      .toBe('roomSettingsButton');
    await expectRoleComposition(host, capacity);

    await host.locator('#roomSettingsButton').click();
    await expect(host.locator('#roomSettingsModal')).toBeVisible();
    await expect(host.locator('#roomSettingsMaxPlayers option')).toHaveCount(5);

    if (capacity > 4) {
      await host.locator('#roomSettingsMaxPlayers').evaluate((select, invalidCapacity) => {
        select.value = invalidCapacity;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, String(capacity - 1));
      await expect(host.locator('#roomSettingsCapacityWarning')).toBeVisible();
      await expect(host.locator('#roomSettingsCapacityWarning')).toContainText(String(capacity));
      await expect(host.locator('#roomSettingsSaveButton')).toBeDisabled();
    }

    await host.locator('#roomSettingsMaxPlayers').selectOption(String(capacity));
    await expect(host.locator('#roomSettingsCapacityWarning')).toBeHidden();
    await expect(host.locator('#roomSettingsSaveButton')).toBeEnabled();
    await host.locator('#roomSettingsPasswordEnabled').check();
    await host.locator('#roomSettingsPassword').fill(E2E_PASSWORD);
    await host.locator('#roomSettingsSaveButton').click();
    await expect(host).toHaveURL(roomUrl);
    await expect(host.locator('#roomSettingsModal')).toBeVisible();
    await expect(host.locator('#roomSettingsModal .modal-footer [role="status"]'))
      .toHaveText('방 설정이 저장되었습니다.');
    await expect(host.locator('#roomLockIndicator')).toBeVisible();
    await expect(pages[1].locator('#roomLockIndicator')).toBeVisible({ timeout: 15_000 });

    await host.reload({ waitUntil: 'domcontentloaded' });
    await expect(host.locator('#roomSettingsButton')).toBeVisible({ timeout: 15_000 });
    await host.locator('#roomSettingsButton').click();
    await expect(host.locator('#roomSettingsModal')).toBeVisible();
    await expect(host.locator('#roomSettingsPasswordEnabled')).toBeChecked();
    await host.locator('#roomSettingsPassword').fill(`${E2E_PASSWORD}-changed`);
    await host.locator('#roomSettingsSaveButton').click();
    await expect(host.locator('#roomSettingsModal')).toBeVisible();
    await expect(host.locator('#roomSettingsModal .modal-footer [role="status"]'))
      .toHaveText('방 설정이 저장되었습니다.');
    await expect(pages[1].locator('#roomLockIndicator')).toBeVisible({ timeout: 15_000 });

    await host.locator('#roomSettingsPasswordEnabled').uncheck();
    await host.locator('#roomSettingsSaveButton').click();
    await expect(host.locator('#roomSettingsModal')).toBeVisible();
    await expect(host.locator('#roomSettingsModal .modal-footer [role="status"]'))
      .toHaveText('방 설정이 저장되었습니다.');
    await expect(host.locator('#roomLockIndicator')).toBeHidden();
    await expect(pages[1].locator('#roomLockIndicator')).toBeHidden({ timeout: 15_000 });
    await host.locator('#roomSettingsModal button[data-bs-dismiss="modal"]').first().click();
    await expect(host.locator('#roomSettingsModal')).toBeHidden();

    if (capacity < 8) {
      const updatedCapacity = capacity + 1;
      await host.locator('#roomSettingsButton').click();
      await host.locator('#roomSettingsMaxPlayers').selectOption(String(updatedCapacity));
      await host.locator('#roomSettingsSaveButton').click();
      await expect(host.locator('#roomCapacity')).toHaveText(String(updatedCapacity), {
        timeout: 15_000
      });
      await expect(pages[1].locator('#roomCapacity')).toHaveText(String(updatedCapacity), {
        timeout: 15_000
      });
      await host.locator('#roomSettingsModal button[data-bs-dismiss="modal"]').first().click();
      await expectRoleComposition(host, updatedCapacity);
    }

    const formerHostPage = host;
    const formerHostUserId = await formerHostPage.locator('body').getAttribute('data-user-id');
    const successorPage = pages[1];
    const successorUserId = await successorPage.locator('body').getAttribute('data-user-id');
    expect(formerHostUserId).toBeTruthy();
    expect(successorUserId).toBeTruthy();
    await formerHostPage.goto('/rooms', { waitUntil: 'domcontentloaded' });
    await expect(successorPage.locator('#roomMemberCount')).toHaveText(String(capacity - 1), {
      timeout: 15_000
    });
    await expect(successorPage.locator('#roomSettingsButton')).toBeVisible({ timeout: 20_000 });
    await expect(successorPage.locator(
      `#memberGrid .member.host[data-user-id="${successorUserId}"]`
    )).toHaveCount(1);
    hostVideo = await startPageVideoRecorder({
      page: successorPage,
      videoPath: path.join(artifactDirectory, 'room-layout-transition.webm')
    });
    await dismissStartupDialog(successorPage);
    await successorPage.locator('#roomSettingsButton').click();
    await expect(successorPage.locator('#roomSettingsModal')).toBeVisible();
    const transferredCapacity = Math.min(8, capacity + 2);
    await successorPage.locator('#roomSettingsMaxPlayers').selectOption(String(transferredCapacity));
    await successorPage.locator('#roomSettingsSaveButton').click();
    await expect(successorPage.locator('#roomSettingsModal .modal-footer [role="status"]'))
      .toHaveText('방 설정이 저장되었습니다.');
    await expect(successorPage.locator('#roomCapacity')).toHaveText(String(transferredCapacity), {
      timeout: 15_000
    });
    await successorPage.locator('#roomSettingsModal button[data-bs-dismiss="modal"]').first().click();

    await formerHostPage.goto(roomUrl, { waitUntil: 'domcontentloaded' });
    await dismissStartupDialog(formerHostPage);
    await expect(successorPage.locator('#roomMemberCount')).toHaveText(String(capacity), {
      timeout: 15_000
    });
    await expect(formerHostPage.locator('#roomSettingsButton')).toBeHidden();
    await expect(formerHostPage.locator(
      `#memberGrid .member.host[data-user-id="${successorUserId}"]`
    )).toHaveCount(1);
    const unauthorizedCapacity = Math.min(8, transferredCapacity + 1);
    const formerHostSettingsForm = formerHostPage.locator('#roomSettingsForm');
    await formerHostPage.locator('#roomSettingsMaxPlayers').evaluate((select, value) => {
      select.value = value;
    }, String(unauthorizedCapacity));
    const roomSettingsPath = `${new URL(roomUrl).pathname}/settings`;
    const deniedSettingsResponse = formerHostPage.waitForResponse(response =>
      response.request().method() === 'POST'
        && new URL(response.url()).pathname === roomSettingsPath
    );
    const deniedSettingsNavigation = formerHostPage.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await formerHostSettingsForm.evaluate(form => form.requestSubmit());
    const deniedResponse = await deniedSettingsResponse;
    await deniedSettingsNavigation;
    expect(deniedResponse.status()).toBe(302);
    await expect(formerHostPage.locator('body')).toHaveAttribute('data-settings-error', 'true');
    await expect(formerHostSettingsForm.locator('[role="alert"][aria-live="assertive"]'))
      .toHaveText('방장만 게임방 설정을 변경할 수 있어요.');
    await expect(formerHostPage.locator('#roomCapacity')).toHaveText(String(transferredCapacity));

    const otherParticipantPages = pages.slice(2);
    pages.splice(0, pages.length, successorPage, ...otherParticipantPages, formerHostPage);
    host = successorPage;
    await expect(host.locator('#roomCapacity')).toHaveText(String(transferredCapacity));
    await expect(pages[1].locator('#roomSettingsButton')).toBeHidden();
    await expectRoleComposition(host, transferredCapacity);

    const leaveLink = host.locator('.room-leave');
    await expect(leaveLink).toBeVisible();
    await expect(leaveLink).toHaveAttribute('href', '/rooms');
    await expect(leaveLink).toContainText('나가기');
    await verifyRoomThemeTransition(host, 'night-background-and-leave-link');
    await captureScreenshot(host, 'restored-background-and-leave-link');
    await expect(host.locator('#startGame')).toBeVisible();
    await expect(pages[1].locator('#startGame')).toBeHidden();
    const hostButtonPositions = await host.evaluate(() => {
      const ready = document.querySelector('#ready').getBoundingClientRect();
      const start = document.querySelector('#startGame').getBoundingClientRect();
      const participants = document.querySelector('.participant-panel').getBoundingClientRect();
      const left = document.querySelector('.room-left-column').getBoundingClientRect();
      return {
        readyY: ready.y,
        startY: start.y,
        readyBottom: ready.bottom,
        participantsBottom: participants.bottom,
        leftBottom: left.bottom
      };
    });
    expect(Math.abs(hostButtonPositions.readyY - hostButtonPositions.startY)).toBeLessThanOrEqual(1);
    // The centered layout keeps the action row inside the full left column. The
    // participant card may scroll independently when its compact height is full.
    const waitingActionBoundary = usesCenteredRoomLayout()
      ? hostButtonPositions.leftBottom
      : hostButtonPositions.participantsBottom;
    expect(hostButtonPositions.readyBottom).toBeLessThanOrEqual(waitingActionBoundary + 1);
    const waitingPositions = await host.evaluate(() => {
      const participants = document.querySelector('.participant-panel').getBoundingClientRect();
      const left = document.querySelector('.room-left-column').getBoundingClientRect();
      const right = document.querySelector('.room-chat-column').getBoundingClientRect();
      return {
        participants: { x: participants.x, y: participants.y, width: participants.width, bottom: participants.bottom },
        columns: { leftX: left.x, leftWidth: left.width, leftY: left.y, leftBottom: left.bottom, leftHeight: left.height, rightY: right.y, rightBottom: right.bottom, rightHeight: right.height }
      };
    });
    expect(waitingPositions.participants.x).toBe(waitingPositions.columns.leftX);
    expect(waitingPositions.participants.width).toBe(waitingPositions.columns.leftWidth);
    expect(Math.abs(waitingPositions.columns.leftY - waitingPositions.columns.rightY))
      .toBeLessThanOrEqual(1);
    expect(Math.abs(waitingPositions.columns.leftBottom - waitingPositions.columns.rightBottom))
      .toBeLessThanOrEqual(1);
    expect(waitingPositions.columns.leftHeight).toBe(waitingPositions.columns.rightHeight);
    await captureScreenshot(host, 'waiting-room');

    await host.setViewportSize({ width: 390, height: 844 });
    await verifyRoomThemeTransition(host, 'mobile-night-theme-transition');
    await expectChatComposerLayout(host, {
      footerHeight: 91.5,
      controlHeight: 40,
      controlCount: 3,
      fontSize: '16px'
    });
    const mobilePositions = await host.evaluate(() => {
      const left = document.querySelector('.room-left-column').getBoundingClientRect();
      const chat = document.querySelector('.room-chat-column').getBoundingClientRect();
      return {
        gamePanelHidden: document.querySelector('#gamePanel').hidden,
        leftY: left.y,
        chatY: chat.y,
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth
      };
    });
    expect(mobilePositions.gamePanelHidden).toBeTruthy();
    expect(mobilePositions.chatY).toBeLessThan(mobilePositions.leftY);
    expect(mobilePositions.documentWidth).toBeLessThanOrEqual(mobilePositions.viewportWidth);
    await captureScreenshot(host, 'mobile-waiting-room');
    await host.setViewportSize({ width: 1440, height: 1000 });

    const temporarilyRemovedPages = pages.slice(3);
    await Promise.all(temporarilyRemovedPages.map(page => page.goto('/rooms', {
      waitUntil: 'domcontentloaded'
    })));
    await expect(host.locator('#roomMemberCount')).toHaveText('3', { timeout: 15_000 });
    const minimumPlayerPages = pages.slice(0, 3);
    await Promise.all(minimumPlayerPages.map(page => page.locator('#ready').click()));
    await expect(host.locator('#roomReadySummary')).toHaveText('준비 3/3명');
    await expect(host.locator('#startGame')).toBeDisabled();
    await expect(host.locator('#startGameNotice')).toContainText('최소 4명');
    await Promise.all(minimumPlayerPages.map(page => page.locator('#ready').click()));
    await expect(host.locator('#roomReadySummary')).toHaveText('준비 0/3명');
    await Promise.all(temporarilyRemovedPages.map(page => page.goto(roomUrl, {
      waitUntil: 'domcontentloaded'
    })));
    await expect(host.locator('#roomMemberCount')).toHaveText(String(capacity), {
      timeout: 15_000
    });
    await expect(host.locator('#roomReadySummary')).toHaveText(`준비 0/${capacity}명`);

    await Promise.all(pages.map(async page => {
      const ready = page.locator('#ready');
      await ready.scrollIntoViewIfNeeded();
      await expect(ready).toBeVisible();
      await expect(ready).toBeEnabled();
      await ready.click();
    }));
    await expect(host.locator('#startGame')).toBeEnabled();
    await expect(host.locator('#roomReadySummary')).toHaveText(`준비 ${capacity}/${capacity}명`);
    await expect(host.locator('#memberGrid .member:not(.empty-seat).participant-ready'))
      .toHaveCount(capacity);
    await expect(host.locator('#memberGrid .member:not(.empty-seat) small'))
      .toHaveText(Array(capacity).fill(/준비 완료/));
    await expectReadyCardColors(host, capacity);
    await host.locator('#ready').click();
    await expect(host.locator('#roomReadySummary')).toHaveText(`준비 ${capacity - 1}/${capacity}명`);
    await expect(host.locator('#memberGrid .member.host')).not.toHaveClass(/participant-ready/);
    await expectNotReadyCardColor(host, host.locator('#memberGrid .member.host'));
    await expect(host.locator('#startGame')).toBeDisabled();
    await expect(host.locator('#startGameNotice')).toContainText('모든 참가자가 준비해야 합니다');
    await host.locator('#ready').click();
    await expectReadyCardColors(host, capacity);
    await host.setViewportSize({ width: 390, height: 844 });
    await expectReadyCardColors(host, capacity);
    await host.setViewportSize({ width: 1440, height: 1000 });
    designComparisons.push(await captureDesignComparison(host, 'waiting-desktop', artifactDirectory));
    await host.locator('#startGame').click();
    await expect(host.locator('#gamePanel')).toBeHidden();
    await expect(host.locator('#gameRoleModal')).toBeVisible();
    await expect(host.locator('#gameRolePanel')).toBeVisible();
    await expect(host.locator('#gameRolePanel .game-role-reveal')).toBeVisible();
    await expect(host.locator('#gameRolePanel .game-role-caption')).toHaveText('당신의 직업');
    await expect(host.locator('#gameRolePanel .alert-warning')).toHaveCount(0);
    await expect(host.locator('#gameRoleLabel')).not.toBeEmpty();
    await expect(host.locator('#gameActionStatus')).toBeHidden();
    await expect(host.locator('#confirmGameRole')).toBeVisible();
    await expect(host.locator('#confirmGameRole')).toBeEnabled();
    await expect(host.locator('#confirmGameRole')).toHaveText('역할 확인 완료');
    await expect(host.locator('#roomReadySummary')).toBeHidden();
    await expect(host.locator('#roomAliveSummary')).toHaveText(`생존 ${capacity}명`);
    await expect(host.locator('#memberGrid .member.host small[data-life-status="alive"]'))
      .toHaveText('방장 · 생존');
    await expect(host.locator('#chatChannelContextStatus')).toHaveText('읽기 전용');
    await expect(host.locator('#chatPermissionNotice'))
      .toHaveText('역할 확인 중에는 채팅을 보낼 수 없습니다.');
    await captureScreenshot(host, 'started-room');
    // Compare the shared daytime shell; role-modal content is checked separately.
    designComparisons.push(await captureDesignComparison(host, 'playing-desktop', artifactDirectory));

    const positions = await host.evaluate(() => {
      const rectangle = selector => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        participants: rectangle('.participant-panel'),
        leftColumn: rectangle('.room-left-column'),
        rightColumn: rectangle('.room-chat-column')
      };
    });
    expect(positions.leftColumn.height).toBe(positions.rightColumn.height);
    expect(Math.abs(positions.leftColumn.y - positions.rightColumn.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(
      positions.leftColumn.y + positions.leftColumn.height
      - positions.rightColumn.y - positions.rightColumn.height
    )).toBeLessThanOrEqual(1);
    expect(positions.participants.x).toBe(positions.leftColumn.x);
    expect(positions.participants.width).toBe(positions.leftColumn.width);

    const desktopCardLayout = await host.evaluate(() => {
      const hostCard = document.querySelector('#memberGrid .member.host');
      const status = hostCard.querySelector('small[data-life-status="alive"]');
      const memo = hostCard.querySelector('.memo-badge');
      return {
        statusGridRow: getComputedStyle(status).gridRow,
        memoGridRow: getComputedStyle(memo).gridRow,
        statusMemoTopDifference: Math.abs(
          status.getBoundingClientRect().top - memo.getBoundingClientRect().top
        )
      };
    });
    expect(desktopCardLayout.statusGridRow).toBe('auto');
    expect(desktopCardLayout.memoGridRow).toBe('auto');
    expect(desktopCardLayout.statusMemoTopDifference).toBeGreaterThan(2);

    await host.setViewportSize({ width: 390, height: 844 });
    const mobileCardLayout = await host.evaluate(() => {
      const hostCard = document.querySelector('#memberGrid .member.host');
      const name = hostCard.querySelector('b');
      const status = hostCard.querySelector('small[data-life-status="alive"]');
      const memo = hostCard.querySelector('.memo-badge');
      const statusBounds = status.getBoundingClientRect();
      const memoBounds = memo.getBoundingClientRect();
      return {
        nameWidth: name.getBoundingClientRect().width,
        nameGridColumn: getComputedStyle(name).gridColumn,
        statusGridRow: getComputedStyle(status).gridRow,
        memoGridRow: getComputedStyle(memo).gridRow,
        statusMemoTopDifference: Math.abs(statusBounds.top - memoBounds.top),
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth
      };
    });
    expect(mobileCardLayout.nameGridColumn).toBe('2 / -1');
    expect(mobileCardLayout.nameWidth).toBeGreaterThan(90);
    expect(mobileCardLayout.statusGridRow).toBe('2');
    expect(mobileCardLayout.memoGridRow).toBe('2');
    expect(mobileCardLayout.statusMemoTopDifference).toBeLessThanOrEqual(2);
    expect(mobileCardLayout.documentWidth).toBeLessThanOrEqual(mobileCardLayout.viewportWidth);
    await host.locator('#gameRoleModal .btn-close').click();
    await expect(host.locator('#gameRoleModal')).toBeHidden();
    await captureScreenshot(host, 'mobile-role-assignment-status');
    await host.setViewportSize({ width: 1440, height: 1000 });

    await assertDesignComparisons(designComparisons, artifactDirectory);
  } finally {
    if (pages[0]) {
      if (shouldCaptureScreenshots()) {
        await pages[0].screenshot({
          path: path.join(artifactDirectory, 'final-state.png'),
          fullPage: true
        }).catch(() => {});
      }
    }
    try {
      if (shouldCaptureVideo()) {
        if (!hostVideo) {
          throw new Error('QA evidence video is not available for the room-layout scenario.');
        }
        const result = await hostVideo.stop();
        if (result.path !== path.resolve(path.join(artifactDirectory, 'room-layout-transition.webm'))) {
          throw new Error('Playwright native page video path does not match the room-layout artifact.');
        }
      }
    } finally {
      await closeVideoContexts(contexts);
    }
  }
});
