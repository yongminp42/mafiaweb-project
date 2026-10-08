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
import { expectReadyCardColors, verifyReleasePalette } from './room-release-checks.js';
import { startPageVideoRecorder, closeVideoContexts, pageVideoContextOptions } from './page-video.js';

const capacity = parseConfiguredUiCapacity();
const runId = E2E_RUN_ID;
const nicknameRunKey = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-24) || 'qa';
const roomLayoutNickname = index => assertE2ENickname(`L-${nicknameRunKey}-${index}`);
const artifactDirectory = resolveTestOutputDirectory(`room-layout-test-${capacity}`, runId);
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
    ['.chat-message.channel-dead .chat-message-bubble', 'background-color']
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
  return page.evaluate(() => {
    const read = selector => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Theme sample element is missing: ${selector}`);
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
        borderColor: style.borderTopColor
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
  });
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
  const fixture = await page.evaluate(() => {
    const card = document.querySelector('#memberGrid .member[data-user-id]');
    const status = card?.querySelector('small');
    if (!card || !status) throw new Error('A live participant card is required for theme verification.');
    const message = document.createElement('div');
    message.className = 'chat-message channel-dead own';
    message.innerHTML = '<div class="chat-message-bubble">사망자 채널 테마 전환</div>';
    document.querySelector('#messages').append(message);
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
    return { cardSelector: `#memberGrid .member[data-user-id="${card.dataset.userId}"]`, messageClass: message.className, previous };
  });
  const card = page.locator(fixture.cardSelector);
  await card.hover({ force: true });
  await expectRoomThemeTransitionProperties(page);
  const dayColors = await readRoomThemeColors(page);
  expect(dayColors.deadCardReadyAndDead).toBe(true);
  expect(dayColors.deadCardLifeStatus).toBe('dead');
  expect(dayColors.deadCardOverlayOpacity).toBe('1');
  expect(dayColors.deadBubbleOverlayOpacity).toBe('1');

  await page.evaluate(() => document.body.classList.add('night-phase'));
  await waitForThemeTransitionMidpoint(page);
  const midColors = await readRoomThemeColors(page);
  expect(midColors.body.backgroundColor).not.toBe(dayColors.body.backgroundColor);
  expect(midColors.body.backgroundColor).not.toBe('rgb(17, 21, 30)');
  expect(midColors.participants.backgroundColor).not.toBe(dayColors.participants.backgroundColor);
  expect(midColors.participants.backgroundColor).not.toBe('rgb(27, 34, 48)');
  expect(midColors.chatPanel.backgroundColor).not.toBe(dayColors.chatPanel.backgroundColor);
  expect(midColors.chatPanel.backgroundColor).not.toBe('rgb(27, 34, 48)');
  expect(midColors.deadBubble.backgroundColor).not.toBe(dayColors.deadBubble.backgroundColor);
  expect(midColors.deadBubble.backgroundColor).not.toBe('rgb(64, 48, 58)');
  expect(midColors.deadCardOverlayOpacity).not.toBe('1');
  expect(midColors.deadCardOverlayOpacity).not.toBe('0');
  // The current dead-channel gradient remains visible in both themes.
  expect(midColors.deadBubbleOverlayOpacity).toBe('1');
  expect(midColors.deadCardReadyAndDead).toBe(true);
  expect(midColors.deadCardLifeStatus).toBe('dead');

  const duplicateTimeBefore = await page.locator('body').evaluate(element => {
    return Number(element.getAnimations().find(animation =>
      animation.transitionProperty === 'background-color'
    )?.currentTime ?? 0);
  });
  await page.evaluate(() => document.body.classList.add('night-phase'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const duplicateTimeAfter = await page.locator('body').evaluate(element => {
    return Number(element.getAnimations().find(animation =>
      animation.transitionProperty === 'background-color'
    )?.currentTime ?? 0);
  });
  expect(duplicateTimeAfter).toBeGreaterThanOrEqual(duplicateTimeBefore);
  await page.mouse.move(0, 0);

  await waitForRoomThemeTransitions(page);
  const nightColors = await readRoomThemeColors(page);
  expect(nightColors.body.backgroundColor).toBe('rgb(17, 21, 30)');
  expect(nightColors.participants.backgroundColor).toBe('rgb(27, 34, 48)');
  expect(nightColors.deadCard.backgroundColor).toBe('rgb(38, 48, 68)');
  expect(nightColors.deadStatus.color).toBe('rgb(255, 136, 121)');
  expect(nightColors.deadStatus.color).not.toBe('rgb(142, 216, 178)');
  expect(nightColors.avatar.backgroundColor).toBe('rgb(58, 53, 64)');
  expect(nightColors.chatPanel.backgroundColor).toBe('rgb(27, 34, 48)');
  expect(nightColors.messages.backgroundColor).toBe('rgb(27, 34, 48)');
  expect(nightColors.deadBubble.backgroundColor).toBe('rgb(64, 48, 58)');
  expect(nightColors.leaveLink.color).not.toBe(nightColors.leaveLink.backgroundColor);
  expect(nightColors.leaveLink.color).not.toBe(dayColors.leaveLink.color);
  expect(nightColors.deadCardOverlayOpacity).toBe('0');
  expect(nightColors.deadBubbleOverlayOpacity).toBe('1');
  expect(nightColors.deadCardReadyAndDead).toBe(true);
  expect(nightColors.deadCardLifeStatus).toBe('dead');
  await captureScreenshot(page, screenshotName);

  await page.evaluate(() => document.body.classList.remove('night-phase'));
  await waitForThemeTransitionMidpoint(page);
  const dayReturnMidColors = await readRoomThemeColors(page);
  expect(dayReturnMidColors.body.backgroundColor).not.toBe(nightColors.body.backgroundColor);
  expect(dayReturnMidColors.body.backgroundColor).not.toBe(dayColors.body.backgroundColor);
  await waitForRoomThemeTransitions(page);
  const restoredColors = await readRoomThemeColors(page);
  expect(restoredColors.body.backgroundColor).toBe(dayColors.body.backgroundColor);
  expect(restoredColors.participants.backgroundColor).toBe(dayColors.participants.backgroundColor);
  expect(restoredColors.deadBubble.backgroundColor).toBe(dayColors.deadBubble.backgroundColor);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reducedMotion = await page.evaluate(() => {
    const selectors = ['body', '.participant-panel', '#memberGrid .member small', '.chat-panel', '#messages', '.chat-message.channel-dead .chat-message-bubble'];
    return selectors.map(selector => getComputedStyle(document.querySelector(selector)).transitionProperty);
  });
  expect(reducedMotion.every(value => value === 'none')).toBe(true);
  await page.evaluate(() => document.body.classList.add('night-phase'));
  const reducedTransitionCount = await page.evaluate(() => document.getAnimations().length);
  expect(reducedTransitionCount).toBe(0);
  expect(await card.locator('small').evaluate(element => getComputedStyle(element).color))
    .toBe('rgb(255, 136, 121)');
  await page.evaluate(() => document.body.classList.remove('night-phase'));
  expect(await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor))
    .toBe(dayColors.body.backgroundColor);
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
    document.querySelector('#messages .chat-message.channel-dead.own')?.remove();
  }, fixture.previous);
  await verifyReleasePalette(page);
}

async function expectChatComposerLayout(page, expected) {
  const layout = await page.locator('#chatForm').evaluate(form => {
    const channel = form.querySelector('#chatChannel');
    const input = form.querySelector('input[name="content"]');
    const sendButton = form.querySelector('button[type="submit"]');
    return {
      footerHeight: form.getBoundingClientRect().height,
      controlHeights: [channel, input, sendButton].map(element =>
        element.getBoundingClientRect().height
      ),
      inputFontSize: getComputedStyle(input).fontSize,
      sendFontSize: getComputedStyle(sendButton).fontSize
    };
  });

  expect(layout.footerHeight).toBe(expected.footerHeight);
  expect(layout.controlHeights).toEqual(Array(3).fill(expected.controlHeight));
  expect(layout.inputFontSize).toBe(expected.fontSize);
  expect(layout.sendFontSize).toBe(expected.fontSize);
}

async function dragRoomSplitter(page, splitter, deltaX) {
  await splitter.scrollIntoViewIfNeeded();
  await splitter.hover();
  const bounds = await splitter.boundingBox();
  if (!bounds) {
    throw new Error('The room splitter has no visible bounding box.');
  }
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  await page.mouse.down();
  await page.mouse.move(centerX + deltaX, centerY, { steps: 4 });
  await page.mouse.up();
}

test(`waiting and started room layout (${capacity} players)`, async ({ browser }) => {
  test.setTimeout(120_000);
  expect(shouldVerifyNightTheme()).toBe(true);
  await mkdir(artifactDirectory, { recursive: true });

  const contexts = [];
  const pages = [];
  let hostVideo;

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
      await page.locator('#agreement').check();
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
    await duplicateSignupPage.locator('#agreement').check();
    await duplicateSignupPage.locator('#signupForm button[type="submit"]').click();
    await expect(duplicateSignupPage).toHaveURL(/\/signup$/);
    await expect(duplicateSignupPage.getByRole('alert'))
      .toHaveText('이미 사용 중인 닉네임입니다.');

    const host = pages[0];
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
    await host.locator(`label[for="capacity-${capacity}"]`).click();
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
    await expect(host.locator('#gamePanel')).toBeHidden();
    await expect(host.locator('.room-settings')).toHaveCount(0);
    await expect(host.locator('#gameRolePanel')).toBeHidden();
    await expect(host.locator('#roomReadySummary')).toHaveText(`준비 0/${capacity}명`);
    await expect(host.locator('#roomAliveSummary')).toBeHidden();
    await expect(host.locator('#chatChannelHeading')).toHaveText('채팅');
    await expect(host.locator('#chatChannelContextName')).toHaveText('전체 채널');
    await expect(host.locator('#chatChannelContextStatus')).toHaveText('대화 중');
    await expectChatComposerLayout(host, {
      footerHeight: 51,
      controlHeight: 36,
      fontSize: '12px'
    });
    await expect(host.locator('#roomSplitter')).toBeVisible();
    await expect(host.locator('#memberGrid .member.host small')).toHaveText('방장 · 대기 중');
    await expect(host.locator('#memberGrid .member.host small')).not.toContainText('생존');
    await expect(host.locator('#memberGrid .member:not(.empty-seat).participant-ready'))
      .toHaveCount(0);

    await expect(host.locator('#invite')).toHaveCount(0);
    await expect(host.locator('#gameHelpButton')).toBeVisible();
    await expect(host.locator('#roomSettingsButton')).toBeVisible();
    await expect(pages[1].locator('#roomSettingsButton')).toHaveCount(0);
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
    await expect(host.locator('#roomSplitter')).toBeHidden();
    await verifyRoomThemeTransition(host, 'mobile-night-theme-transition');
    await expectChatComposerLayout(host, {
      footerHeight: 55,
      controlHeight: 40,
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
    await expect.poll(() => host.locator('#memberGrid .member.host').evaluate(card => getComputedStyle(card).backgroundColor))
      .not.toBe('rgb(233, 247, 238)');
    await host.locator('#ready').click();
    await expectReadyCardColors(host, capacity);
    await host.setViewportSize({ width: 390, height: 844 });
    await expectReadyCardColors(host, capacity);
    await host.setViewportSize({ width: 1440, height: 1000 });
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

    const splitter = host.locator('#roomSplitter');
    await expect(splitter).toBeVisible();
    const initialSplitWidth = Number.parseFloat(await host.locator('#roomLayout').evaluate(
      element => element.style.getPropertyValue('--room-left-width')
    ));
    await dragRoomSplitter(host, splitter, 500);
    const resizedSplitWidth = Number.parseFloat(await host.locator('#roomLayout').evaluate(
      element => element.style.getPropertyValue('--room-left-width')
    ));
    expect(resizedSplitWidth).toBeGreaterThan(initialSplitWidth);
    expect(resizedSplitWidth).toBe(68);
    await expect(splitter).toHaveAttribute('aria-valuenow', String(resizedSplitWidth));
    expect(await host.evaluate(() =>
      localStorage.getItem(`mafiagame:room-layout:${document.body.dataset.roomId}`)
    )).toBe(String(resizedSplitWidth));

    await dragRoomSplitter(host, splitter, -500);
    const minSplitWidth = Number.parseFloat(await host.locator('#roomLayout').evaluate(
      element => element.style.getPropertyValue('--room-left-width')
    ));
    expect(minSplitWidth).toBe(38);
    await expect(splitter).toHaveAttribute('aria-valuenow', String(minSplitWidth));
    expect(await host.evaluate(() =>
      localStorage.getItem(`mafiagame:room-layout:${document.body.dataset.roomId}`)
    )).toBe(String(minSplitWidth));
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
