import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  E2E_BASE_URL,
  E2E_PASSWORD,
  E2E_RUN_ID,
  E2E_PROFILE,
  FULL_TIMING_ASSERTIONS,
  PROFILE_CONFIG,
  assertE2ENickname,
  parseConfiguredPlayerCounts,
  representativeItems,
  shouldCaptureCoreGameplayVideo,
  shouldCaptureVideo,
  shouldCaptureScreenshots,
  shouldVerifyNightDeadBadge,
  shouldReplayPlayerCount
} from './e2e-profile.js';
import { resolveTestOutputDirectory } from './test-output-path.js';
import { startPageVideoRecorder, closeVideoContexts, pageVideoContextOptions } from './page-video.js';
import { colorsWithinTolerance } from '../../scripts/qa/ui-design-reference.mjs';

/*
 * MAFIAGAME MVP 다중 세션 E2E 초안
 *
 * 실행 예:
 *   npx playwright install chromium
 *   npx playwright test test/e2e/mafia-mvp.spec.js
 *
 * ONLINE_BASELINE을 지정하지 않으면 첫 테스트 세션이 로비에 연결된 뒤
 * 확인한 온라인 인원에서 테스트 세션 1명을 제외해 기준 인원을 자동 계산한다.
 * For a fixed external-user count, set the verified number in ONLINE_BASELINE.
 *
 * 이 스크립트는 다중 브라우저의 방 입장·게임 시작·낮/투표/밤 페이즈·재접속·재플레이를 검증한다.
 * 실제 브라우저 세션에서 역할별 밤 행동과 채팅 채널 권한도 함께 확인한다.
 */

const RUN_ID = E2E_RUN_ID;
const ARTIFACT_ROOT = resolveTestOutputDirectory(`mafia-mvp-test-${E2E_PROFILE}`, RUN_ID);
const configuredOnlineBaseline = process.env.ONLINE_BASELINE?.trim();
const ONLINE_BASELINE = configuredOnlineBaseline
  ? Number(configuredOnlineBaseline)
  : null;
const PLAYER_COUNTS = parseConfiguredPlayerCounts(
  process.env.PLAYER_COUNTS || process.env.PLAYER_COUNT
);
const RUN_EXTENDED_SCENARIOS = PROFILE_CONFIG.runExtendedScenarios;
const PHASE_WAIT_TIMEOUT = FULL_TIMING_ASSERTIONS ? 75_000 : 15_000;

if (ONLINE_BASELINE !== null
    && (!Number.isSafeInteger(ONLINE_BASELINE) || ONLINE_BASELINE < 0)) {
  throw new Error('ONLINE_BASELINE은 0 이상의 정수여야 합니다.');
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function readTimerSeconds(page) {
  const value = ((await page.locator('#gameTimer').textContent()) || '').trim();
  const match = value.match(/^(\d+):(\d{2})$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
}

function readOnlinePlayerCountFromTrace(trace) {
  const state = trace.presenceStates.find(message => {
    const count = Number(message?.onlinePlayers);
    return Number.isSafeInteger(count) && count >= 1;
  });
  return state ? Number(state.onlinePlayers) : null;
}

async function waitForOnlinePlayerCount(trace, timeout = 15_000) {
  return waitUntil(
    () => readOnlinePlayerCountFromTrace(trace),
    timeout,
    '로비 온라인 인원 수'
  );
}

async function assertTimersAreSynchronized(pages) {
  const observations = await Promise.all(pages.map(page => page.evaluate(() => ({
    observedAt: Date.now(),
    title: document.querySelector('#gamePhaseTitle')?.textContent,
    timer: document.querySelector('#gameTimer')?.textContent,
    events: window.__qaGameStateEvents || []
  }))));
  await test.info().attach('timer-state-observation-' + Date.now(), {
    body: JSON.stringify(observations, null, 2), contentType: 'application/json'
  });
  const values = observations.map(item => Number(item.timer?.match(/\d+/)?.[0] ?? -1));
  expect(values.every(value => value >= 0)).toBeTruthy();
  expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(2);
}

async function waitForPhase(pages, phase, timeout = 20_000) {
  await Promise.all(
    pages.map(page =>
      expect(page.locator('#gamePhaseTitle')).toHaveText(phase, { timeout })
    )
  );
}

async function waitForElementTransitions(locator) {
  await locator.evaluate(async element => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    await Promise.all(
      element.getAnimations({ subtree: true }).map(animation =>
        animation.finished.catch(() => undefined)
      )
    );
  });
}

async function waitForOneOfPhases(pages, phases, timeout = 20_000) {
  const expectedPhases = new Set(phases);
  return waitUntil(
    async () => {
      const currentPhases = await Promise.all(
        pages.map(async page =>
          ((await page.locator('#gamePhaseTitle').textContent()) || '').trim()
        )
      );
      const currentPhase = currentPhases[0];
      return currentPhase
        && expectedPhases.has(currentPhase)
        && currentPhases.every(phase => phase === currentPhase)
        ? currentPhase
        : null;
    },
    timeout,
    '다음 게임 페이즈'
  );
}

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

async function waitUntil(predicate, timeout, description) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) {
      return result;
    }
    await delay(100);
  }
  throw new Error(description + ' 확인 시간이 초과되었습니다.');
}

function parseStompFrame(raw) {
  const frame = String(raw).replace(/^\n+/, '');
  if (!frame.trim()) {
    return null;
  }

  const separator = frame.indexOf('\n\n');
  const headerPart = separator >= 0 ? frame.slice(0, separator) : frame;
  const body = separator >= 0 ? frame.slice(separator + 2) : '';
  const lines = headerPart.split('\n');
  const command = lines.shift()?.trim();
  const headers = {};

  for (const line of lines) {
    const index = line.indexOf(':');
    if (index > 0) {
      headers[line.slice(0, index)] = line.slice(index + 1);
    }
  }

  return { command, headers, body };
}

function attachGameTrace(page) {
  const trace = {
    gameStates: [],
    presenceStates: [],
    systemMessages: [],
    errors: []
  };

  page.on('websocket', socket => {
    socket.on('framereceived', event => {
      const payload = event?.payload;
      const rawData =
        typeof payload === 'string'
          ? payload
          : Buffer.isBuffer(payload)
            ? payload.toString('utf8')
            : '';
      const chunks = rawData.split('\0');
      for (const chunk of chunks) {
        const frame = parseStompFrame(chunk);
        if (!frame || frame.command !== 'MESSAGE') {
          continue;
        }

        const destination = frame.headers.destination || '';
        try {
          const message = JSON.parse(frame.body.trim());
          if (destination.endsWith('/game') || destination.endsWith('/game-state')) {
            trace.gameStates.push({
              receivedAt: Date.now(),
              ...message
            });
          } else if ((destination.endsWith('/chat')
              || frame.headers.subscription === 'mafia-chat')
              && message.type === 'SYSTEM') {
            trace.systemMessages.push({
              receivedAt: Date.now(),
              ...message
            });
          } else if (destination.endsWith('/presence') || destination.endsWith('/presence-snapshot')) {
            trace.presenceStates.push(message);
          } else if (frame.headers.subscription === 'chat-errors'
              || message.type === 'ERROR') {
            trace.errors.push(message);
          }
        } catch {
          // 채팅·하트비트 등 JSON이 아닌 프레임은 이 추적 대상이 아니다.
        }
      }
    });
  });

  return trace;
}

function firstGameState(trace, phase, occurrence = 0) {
  return trace.gameStates.filter(state => state.phase === phase)[occurrence];
}

async function waitForGameState(trace, phase, occurrence = 0, timeout = 20_000) {
  return waitUntil(
    () => firstGameState(trace, phase, occurrence),
    timeout,
    phase + ' 게임 상태'
  );
}

async function signUpAndLogin(page, playerIndex, scenarioId) {
  const nickname = assertE2ENickname('PW' + scenarioId + '-' + (playerIndex + 1));
  const email =
    'playwright.' + RUN_ID + '.' + scenarioId + '.' + (playerIndex + 1) + '@example.com';

  await page.goto('/signup');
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

  return { nickname, email };
}

async function createRoom(page, playerCount, scenarioId) {
  await page.goto('/rooms/new');
  await page.locator('#title').fill('Playwright MVP ' + scenarioId + '-' + Date.now());
  const roomCapacity = playerCount;
  const capacityRadio = page.getByRole('radio', { name: `${roomCapacity}명` });
  await page.getByText(`${roomCapacity}명`, { exact: true }).click();
  await expect(capacityRadio).toBeChecked();
  await page
    .locator('form')
    .filter({ has: page.locator('#title') })
    .locator('button[type="submit"]')
    .click();

  await expect(page).toHaveURL(/\/rooms\/\d+$/);
  return page.url();
}

async function readUserId(page) {
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-user-id', /\d+/, {
    timeout: 10_000
  });
  const value = await body.getAttribute('data-user-id');
  const userId = Number(value);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error('사용자 ID를 읽지 못했습니다: ' + value);
  }
  return userId;
}

async function readOwnProfileStats(roomPage) {
  const profilePage = await roomPage.context().newPage();
  try {
    await profilePage.goto('/rooms');
    await dismissStartupDialog(profilePage);
    await profilePage.locator('.user-menu-toggle').click();
    await profilePage.locator('.user-menu-dropdown a[href^="/users/"]').click();
    await expect(profilePage).toHaveURL(/\/users\/\d+$/);
    const stats = profilePage.locator('main > section[aria-labelledby="stats-title"] article');
    await expect(stats).toHaveCount(4);
    const [totalGames, wins, losses] = await Promise.all([0, 1, 2].map(async index =>
      Number((await stats.nth(index).locator('p.font-mono').textContent()).trim())
    ));
    const experiencePanel = profilePage.locator('main > section[aria-labelledby="experience-title"]');
    const progressText = (await experiencePanel.locator('p.font-mono').textContent()).trim();
    const progressMatch = progressText.match(/^([\d,]+)\s*\/\s*([\d,]+)\s*XP$/);
    const levelText = (await experiencePanel.locator('h2').textContent()).trim();
    const levelMatch = levelText.match(/^레벨\s*(\d+)$/);
    expect(progressMatch).not.toBeNull();
    expect(levelMatch).not.toBeNull();
    const levelProgress = Number(progressMatch[1].replace(/,/g, ''));
    const experiencePerLevel = Number(progressMatch[2].replace(/,/g, ''));
    const level = Number(levelMatch[1]);
    await expect(experiencePanel.getByRole('progressbar'))
      .toHaveAttribute('aria-valuenow', String(levelProgress));
    await expect(experiencePanel.getByRole('progressbar'))
      .toHaveAttribute('aria-valuemax', String(experiencePerLevel));
    return {
      totalGames,
      wins,
      losses,
      experience: level * experiencePerLevel + levelProgress,
      level
    };
  } finally {
    await profilePage.close();
  }
}

async function waitForRoomParticipantCount(page, playerCount, timeout = 30_000) {
  await expect(page.locator('#chatConnectionStatus')).toHaveText('연결됨', {
    timeout
  });
  await expect(page.locator('#ready')).toBeEnabled({ timeout });
  await expect(page.locator('#roomMemberCount')).toHaveText(String(playerCount), {
    timeout
  });
  await expect(page.locator('#memberGrid .member:not(.empty-seat)')).toHaveCount(
    playerCount,
    { timeout }
  );
}

async function expectRoomError(page, trace, previousCount, expectedMessage) {
  const error = await waitUntil(
    () => trace.errors.length > previousCount ? trace.errors.at(-1) : null,
    5_000,
    'private room error'
  );
  expect(error.message).toContain(expectedMessage);
  await expect(page.locator('#toast')).toContainText(expectedMessage);
}

async function createTrackedContext(browser, artifactDirectory) {
  const contextOptions = {
    baseURL: E2E_BASE_URL,
    viewport: { width: 1440, height: 1000 }
  };

  const context = await browser.newContext(pageVideoContextOptions(artifactDirectory, contextOptions));
  await context.addInitScript(() => {
    window.__qaGameStateEvents = [];
    Object.defineProperty(window, 'MafiaRoomGameUI', {
      configurable: true,
      set(module) {
        const originalCreate = module.create;
        module.create = options => {
          const ui = originalCreate(options);
          const render = ui.renderGameState;
          const metadata = state => state && Object.fromEntries(
            ['gameId', 'gameNumber', 'phase', 'phaseSequence', 'stateVersion', 'phaseEndsAt', 'remainingSeconds']
              .map(key => [key, state[key]])
          );
          ui.renderGameState = incoming => {
            const receivedAt = Date.now();
            render(incoming);
            window.__qaGameStateEvents.push({ receivedAt, appliedAt: Date.now(),
              incoming: metadata(incoming), applied: metadata(options.state.gameState),
              accepted: options.state.gameState === incoming,
              title: document.querySelector('#gamePhaseTitle')?.textContent,
              timer: document.querySelector('#gameTimer')?.textContent });
            if (window.__qaGameStateEvents.length > 200) window.__qaGameStateEvents.shift();
          };
          return ui;
        };
        Object.defineProperty(window, 'MafiaRoomGameUI', { value: module, writable: true, configurable: true });
      }
    });
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = class extends NativeWebSocket {
      constructor(...args) {
        super(...args);
        window.__qaSocket = this;
      }
    };
  });
  return context;
}

async function captureScenarioScreenshot(page, artifactDirectory, name) {
  if (!shouldCaptureScreenshots() || !page || page.isClosed()) {
    return;
  }
  await page.screenshot({
    path: path.join(artifactDirectory, `${name}.png`),
    fullPage: true
  });
}

async function captureFinalScenarioScreenshot(page, artifactDirectory) {
  await captureScenarioScreenshot(page, artifactDirectory, 'final-state')
    .catch(() => {});
}

async function saveScenarioVideo(video, artifactDirectory, fileName, captureVideo = shouldCaptureVideo()) {
  if (!captureVideo) {
    return;
  }
  if (!video) {
    throw new Error('QA evidence video is not available for this scenario.');
  }
  const result = await video.stop(path.join(artifactDirectory, fileName));
  if (result.path !== path.resolve(path.join(artifactDirectory, fileName))) {
    throw new Error('Playwright native page video path does not match its scenario artifact.');
  }
  return result;
}

async function saveGameplayVideoValidation(validation, artifactDirectory) {
  const validationPath = path.join(artifactDirectory, 'core-video-validation.json');
  await writeFile(validationPath, `${JSON.stringify(validation, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  console.log(`[QA_VIDEO_VALIDATION] ${JSON.stringify(validation)}`);
}

async function finalizeScenarioEvidence({ page, video, contexts, directory, fileName, primaryError, core = false }) {
  await captureFinalScenarioScreenshot(page, directory);
  const errors = [];
  try {
    const validation = await saveScenarioVideo(video, directory, fileName, core || shouldCaptureVideo());
    if (core) await saveGameplayVideoValidation(validation, directory);
  } catch (error) { errors.push(error); }
  try { await closeVideoContexts(contexts); } catch (error) { errors.push(error); }
  if (errors.length) {
    const details = JSON.stringify(errors.map(error => ({ name: error.name, message: error.message, stack: error.stack })));
    try {
      await test.info().attach('evidence-finalization-errors', {
        body: details, contentType: 'application/json'
      });
    } catch (error) {
      errors.push(error);
      console.error('[QA_EVIDENCE_FINALIZATION]', details);
      console.error('[QA_EVIDENCE_ATTACHMENT_FAILED]', error);
    }
    // Preserve the first functional failure; the video sidecar still records BLOCKED.
    if (!primaryError) throw new AggregateError(errors, 'Scenario evidence finalization failed.');
  }
}

async function sendRawRoomMessage(page, roomUrl, channel, content) {
  await sendRawRoomFrame(page, roomUrl, channel, { content });
}

async function sendRawRoomFrame(page, roomUrl, channel, payload) {
  const roomId = new URL(roomUrl).pathname.split('/').filter(Boolean).pop();
  await page.evaluate(({ roomId, channel, payload }) => {
    const socket = window.__qaSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Room WebSocket is not connected');
    }
    socket.send(
      `SEND\ndestination:/app/rooms/${roomId}/${channel}\ncontent-type:application/json\n\n`
      + JSON.stringify(payload) + '\0'
    );
  }, { roomId, channel, payload });
}

async function joinRoomFromLobby(page, roomUrl, timeout = 30_000) {
  const roomId = new URL(roomUrl).pathname.split('/').filter(Boolean).pop();
  const joinButton = page.locator(`.room-card[data-room-id="${roomId}"] .join`);

  // 방 생성 직후 로비 WebSocket이 목록 갱신을 예약할 수 있으므로,
  // 목록에 실제 입장 링크가 나타난 뒤 클릭해 이동 경합을 피한다.
  await expect(joinButton).toBeVisible({ timeout });
  await dismissStartupDialog(page);
  await joinButton.click();
  await expect(page).toHaveURL(roomUrl, { timeout });
}

async function waitForRoomReady(pages, playerCount) {
  await Promise.all(
    pages.map(page => waitForRoomParticipantCount(page, playerCount))
  );
}

async function waitForMatchingGameState(trace, phase, predicate, timeout = 20_000) {
  return waitUntil(
    () => trace.gameStates.find(state =>
      state.phase === phase && predicate(state)
    ),
    timeout,
    phase + ' 조건부 게임 상태'
  );
}

const ROLE_LABELS = {
  MAFIA: '\uB9C8\uD53C\uC544',
  SPY: '\uC2A4\uD30C\uC774',
  DOCTOR: '\uC758\uC0AC',
  POLICE: '\uACBD\uCC30',
  SOLDIER: '\uAD70\uC778',
  MEDIUM: '\uC601\uB9E4\uC0AC',
  CITIZEN: '\uC2DC\uBBFC'
};

const FACTION_LABELS = {
  MAFIA: '마피아팀',
  CITIZEN: '시민팀'
};

const PHASE_LABELS = {
  ROLE: '역할 확인',
  DAY: '\uB0AE',
  NOMINATION: '\uC9C0\uBAA9 \uD22C\uD45C',
  DEFENSE: '최종 변론',
  EXECUTION: '\uCC98\uD615 \uD22C\uD45C',
  NIGHT: '\uBC24',
  FINISHED: '\uAC8C\uC784 \uC885\uB8CC'
};

function expectedMafiaCount(playerCount) {
  return playerCount >= 7 ? 2 : 1;
}

function expectedRoleCounts(playerCount) {
  return {
    4: { MAFIA: 1, SPY: 0, DOCTOR: 1, POLICE: 1, SOLDIER: 0, MEDIUM: 0, CITIZEN: 1 },
    5: { MAFIA: 1, SPY: 0, DOCTOR: 1, POLICE: 1, SOLDIER: 0, MEDIUM: 0, CITIZEN: 2 },
    6: { MAFIA: 1, SPY: 1, DOCTOR: 1, POLICE: 1, SOLDIER: 1, MEDIUM: 0, CITIZEN: 1 },
    7: { MAFIA: 2, SPY: 0, DOCTOR: 1, POLICE: 1, SOLDIER: 1, MEDIUM: 1, CITIZEN: 1 },
    8: { MAFIA: 2, SPY: 1, DOCTOR: 1, POLICE: 1, SOLDIER: 1, MEDIUM: 1, CITIZEN: 1 }
  }[playerCount];
}

function assertRoleAssignments(roleLabels, playerCount) {
  const expected = expectedRoleCounts(playerCount);
  const actual = Object.fromEntries(
    Object.entries(ROLE_LABELS).map(([role, label]) => [
      role,
      roleLabels.filter(value => value === label).length
    ])
  );

  expect(roleLabels).toHaveLength(playerCount);
  expect(expected).toBeTruthy();
  expect(actual).toEqual(expected);
}

async function selectGameTargetWithParticipantCard(page, selector, targetId, verifyReselection = true) {
  const targetSelect = page.locator(selector);
  const finalTargetId = String(targetId);
  const finalTargetCard = page.locator(
    `#memberGrid .member[data-user-id="${finalTargetId}"]`
  );
  if (!verifyReselection) {
    await targetSelect.selectOption(finalTargetId);
    await expect(targetSelect).toHaveValue(finalTargetId);
    await expect(finalTargetCard).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
    return false;
  }

  const initialTargetId = await targetSelect.locator('option:enabled').evaluateAll(
    (options, selectedId) => options.map(option => option.value)
      .find(value => value && value !== selectedId),
    finalTargetId
  );
  if (!initialTargetId) {
    await targetSelect.selectOption(finalTargetId);
    await expect(targetSelect).toHaveValue(finalTargetId);
    await expect(finalTargetCard).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
    return false;
  }

  const initialTargetCard = page.locator(
    `#memberGrid .member[data-user-id="${initialTargetId}"]`
  );
  await targetSelect.selectOption(initialTargetId);
  await expect(targetSelect).toHaveValue(initialTargetId);
  await expect(initialTargetCard).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });

  await finalTargetCard.click();
  await expect(targetSelect).toHaveValue(finalTargetId);
  await expect(finalTargetCard).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
  await expect(initialTargetCard).toHaveAttribute('aria-pressed', 'false', { timeout: 1_000 });
  return true;
}

async function submitNominationVotes(
  pages, userIds, targetId, aliveUserIds, trace = null, verifyReselection = true
) {
  const alive = new Set(aliveUserIds);
  const alternativeTargetId = aliveUserIds.find(userId => userId !== targetId);
  expect(alternativeTargetId).toBeTruthy();

  const nominationState = trace?.gameStates
    .filter(state => state.phase === 'NOMINATION_VOTE')
    .at(-1);
  const phaseSequence = nominationState?.phaseSequence;
  const firstAliveIndex = userIds.findIndex(userId => alive.has(userId));
  expect(firstAliveIndex).toBeGreaterThanOrEqual(0);
  const preparedVotes = await Promise.all(pages.map(async (page, index) => {
    const userId = userIds[index];
    const submitButton = page.locator('#submitNomination');
    if (!alive.has(userId)) {
      await expect(submitButton).toBeDisabled();
      return { eligible: false, reselected: false };
    }

    const select = page.locator('#nominationTarget');
    const selfOption = select.locator(`option[value="${userId}"]`);
    if (await selfOption.count() > 0) {
      await expect(selfOption).toBeDisabled();
    }

    const selectedTargetId = userId === targetId ? alternativeTargetId : targetId;
    const reselected = await selectGameTargetWithParticipantCard(
      page,
      '#nominationTarget',
      selectedTargetId,
      verifyReselection && index === firstAliveIndex
    );
    await expect(submitButton).toBeEnabled({ timeout: 1_000 });
    return { eligible: true, submitButton, reselected };
  }));

  const reselectionVerified = preparedVotes.some(vote => vote.reselected);
  await Promise.all(preparedVotes.filter(vote => vote.eligible).map(async ({ submitButton }) => {
    await expect(submitButton).toBeEnabled({ timeout: 1_000 });
    await submitButton.click();
    await expect(submitButton).toBeDisabled({ timeout: 1_000 });
  }));
  if (trace && phaseSequence !== undefined && phaseSequence !== null) {
    await waitUntil(() => {
      const state = trace.gameStates.filter(candidate =>
        candidate.phase === 'NOMINATION_VOTE' && candidate.phaseSequence === phaseSequence
      ).at(-1);
      return state && state.submittedVotes >= alive.size ? state : null;
    }, 1_000, 'server nomination vote count');
  }
  return reselectionVerified;
}

async function submitExecutionVotes(pages, userIds, targetId, aliveUserIds) {
  const alive = new Set(aliveUserIds);

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const userId = userIds[index];
    const executeButton = page.locator('#executePlayer');
    if (!alive.has(userId) || userId === targetId) {
      await expect(executeButton).toBeDisabled();
      continue;
    }

    await executeButton.click();
    await expect(executeButton).toBeDisabled();
  }
}

async function getRoleConfirmationControls(page) {
  const confirmButton = page.locator('#confirmGameRole');
  const roleModal = page.locator('#gameRoleModal');
  await expect(roleModal).toBeVisible({ timeout: 5_000 });
  await expect(roleModal.locator('.game-role-reveal')).toBeVisible();
  await expect(roleModal.locator('.game-role-caption')).toHaveText('당신의 직업');
  await expect(roleModal.locator('.alert-warning')).toHaveCount(0);
  await expect(confirmButton).toBeEnabled({ timeout: 5_000 });
  return { confirmButton, roleModal };
}

async function confirmRoleForPage(page, onConfirmationRequested = () => {}) {
  const { confirmButton, roleModal } = await getRoleConfirmationControls(page);
  onConfirmationRequested(Date.now());
  await confirmButton.click();
  await expect(confirmButton).toHaveText('확인 완료', { timeout: 5_000 });
  await expect(confirmButton).toBeDisabled();
  await expect(roleModal).toBeHidden();
}

async function verifyMafiaRoleDetailsFromOwnCard(page, expectedTeammates) {
  const ownRoleCard = page.locator('#memberGrid .member.is-role-details');
  const roleModal = page.locator('#gameRoleModal');
  await expect(ownRoleCard).toHaveCount(1);
  await ownRoleCard.click();
  await expect(roleModal).toBeVisible();

  // The short role phase can close this modal while separate visibility assertions are running.
  const roleDetails = await roleModal.evaluate(modal => {
    const isVisible = element => Boolean(element)
      && !element.hidden
      && element.getClientRects().length > 0
      && window.getComputedStyle(element).visibility !== 'hidden'
      && window.getComputedStyle(element).display !== 'none';
    const teammatesPanel = modal.querySelector('#mafiaTeammatesPanel');
    const teammatesList = modal.querySelector('#mafiaTeammatesList');
    const noTeammatesNotice = modal.querySelector('#noMafiaTeammatesNotice');

    return {
      rolePanelVisible: isVisible(modal.querySelector('#gameRolePanel')),
      roleRevealVisible: isVisible(modal.querySelector('.game-role-reveal')),
      teammatesTitle: modal.querySelector('.game-role-teammates-title')?.textContent.trim(),
      alertWarningCount: modal.querySelectorAll('#gameRolePanel .alert-warning').length,
      teammatesPanelVisible: isVisible(teammatesPanel),
      teammatesListVisible: isVisible(teammatesList),
      teammates: Array.from(teammatesList?.querySelectorAll('li') || [])
        .map(item => item.textContent.trim()),
      noTeammatesNoticeText: noTeammatesNotice?.textContent.trim(),
      noTeammatesNoticeVisible: isVisible(noTeammatesNotice)
    };
  });

  expect(roleDetails.rolePanelVisible).toBeTruthy();
  expect(roleDetails.roleRevealVisible).toBeTruthy();
  expect(roleDetails.teammatesTitle).toBe('함께하는 마피아');
  expect(roleDetails.alertWarningCount).toBe(0);
  expect(roleDetails.teammatesPanelVisible).toBeTruthy();
  if (expectedTeammates.length === 0) {
    expect(roleDetails.teammatesListVisible).toBeFalsy();
    expect(roleDetails.teammates).toEqual([]);
    expect(roleDetails.noTeammatesNoticeText).toBe('이번 게임에서 본인 외 다른 마피아는 없습니다.');
    expect(roleDetails.noTeammatesNoticeVisible).toBeTruthy();
  } else {
    expect(roleDetails.teammatesListVisible).toBeTruthy();
    expect(roleDetails.teammates).toEqual(expectedTeammates);
    expect(roleDetails.noTeammatesNoticeVisible).toBeFalsy();
  }
  await page.locator('#gameRoleModal .btn-close').click();
  await expect(roleModal).toBeHidden();
}

async function confirmAllRoles(pages) {
  await Promise.all(pages.map(page => confirmRoleForPage(page)));
}

async function prepareNightActionForPage(page, targetId, verifyReselection = true) {
  await expect(page.locator('#nightAction')).toBeVisible();
  await selectGameTargetWithParticipantCard(page, '#nightTarget', targetId, verifyReselection);
  const submitButton = page.locator('#submitNightAction');
  await expect(submitButton).toBeEnabled({ timeout: 1_000 });
  return { page, submitButton };
}

async function observeTransientActionStatus(page, expectedText, timeout = 1_000) {
  return page.evaluate(({ expectedText, timeout }) => new Promise((resolve, reject) => {
    const status = document.querySelector('#gameActionStatus');
    if (!status) {
      reject(new Error('The game action status element is missing.'));
      return;
    }

    let timer;
    const observer = new MutationObserver(() => {
      if (status.textContent.trim() === expectedText) {
        observer.disconnect();
        window.clearTimeout(timer);
        resolve({ message: expectedText, observedAt: performance.now() });
      }
    });
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('The submitted action status was not observed.'));
    }, timeout);
    if (status.textContent.trim() === expectedText) {
      observer.disconnect();
      window.clearTimeout(timer);
      resolve({ message: expectedText, observedAt: performance.now() });
    }
  }), { expectedText, timeout });
}

async function submitPreparedNightAction({ page, submitButton }, observeReceiptBeforePhaseChange = false) {
  const expectedStatus = '투표가 제출되었습니다.';
  const receipt = observeReceiptBeforePhaseChange
    ? observeTransientActionStatus(page, expectedStatus)
    : null;
  receipt?.catch(() => {});
  await submitButton.click();
  if (receipt) {
    const observedReceipt = await receipt;
    expect(observedReceipt.message).toBe(expectedStatus);
    return;
  }
  await expect(page.locator('#gameActionStatus')).toHaveText(expectedStatus, { timeout: 1_000 });
  await expect(submitButton).toBeDisabled({ timeout: 1_000 });
}

async function submitNightActionForPage(page, targetId, verifyReselection = true) {
  const preparedAction = await prepareNightActionForPage(page, targetId, verifyReselection);
  await submitPreparedNightAction(preparedAction);
}

async function expectNightResult(page, expected) {
  await expect.poll(async () => page.locator('#nightResultPanel').evaluate(panel => ({
    visible: !panel.hidden,
    title: document.querySelector('#nightResultTitle')?.textContent?.trim() || '',
    factionLabel: document.querySelector('#nightResultFactionLabel')?.textContent?.trim() || '',
    resultLabel: document.querySelector('#nightResultLabel')?.textContent?.trim() || '',
    mafiaListVisible: !document.querySelector('#nightResultMafiaList')?.hidden,
    mafiaListText: document.querySelector('#nightResultMafiaList')?.textContent?.trim() || ''
  })), { timeout: PHASE_WAIT_TIMEOUT }).toMatchObject(expected);
}

async function startReplayGame(pages, traces) {
  const nextRoleOccurrence = traces[0].gameStates
    .filter(state => state.phase === 'ROLE_ASSIGNMENT')
    .length;
  const nextDayOccurrence = traces[0].gameStates
    .filter(state => state.phase === 'DAY_DISCUSSION')
    .length;
  const nextNightOccurrence = traces[0].gameStates
    .filter(state => state.phase === 'NIGHT')
    .length;

  await Promise.all(
    pages.map(async page => {
      await expect(page.locator('#gameResultPanel')).toBeVisible();
      await expect(page.locator('#ready')).toBeEnabled();
      await expect(page.locator('#ready')).not.toHaveClass(/is-ready/);
    })
  );

  await Promise.all(
    pages.map(async page => {
      await page.locator('#ready').click();
      await expect(page.locator('#ready')).toHaveClass(/is-ready/);
    })
  );

  await expect(pages[0].locator('#startGame')).toBeEnabled({
    timeout: 10_000
  });
  const secondRolePhaseReady = waitForPhase(pages, PHASE_LABELS.ROLE, 20_000);
  const secondRoleStateReady = waitForGameState(
    traces[0], 'ROLE_ASSIGNMENT', nextRoleOccurrence, 20_000
  );
  const secondRoleModalsReady = Promise.all(pages.map(async page => {
    await expect(page.locator('#gameRoleModal')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#gameRolePanel')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('#gameRoleLabel')).toHaveText(/\S+/, { timeout: 5_000 });
    await confirmRoleForPage(page);
  }));
  await pages[0].locator('#startGame').click();

  const [, secondRoleState] = await Promise.all([
    secondRolePhaseReady,
    secondRoleStateReady,
    secondRoleModalsReady
  ]);
  expect(secondRoleState.players.every(player => player.role == null)).toBeTruthy();

  await waitForPhase(pages, PHASE_LABELS.NIGHT, 20_000);
  const secondNightState = await waitForGameState(
    traces[0], 'NIGHT', nextNightOccurrence, 25_000
  );
  await waitForSystemMessage(traces, '\uBC24 \uC548\uB0B4');
  await waitForPhase(pages, PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);

  const secondDayState = await waitForGameState(
    traces[0],
    'DAY_DISCUSSION',
    nextDayOccurrence,
    25_000
  );
  expect(secondDayState.receivedAt).toBeGreaterThanOrEqual(secondNightState.phaseEndsAt - 1_000);
  if (FULL_TIMING_ASSERTIONS) {
    expect(secondDayState.phaseEndsAt - secondDayState.receivedAt)
      .toBeGreaterThan(55_000);
    expect(secondDayState.phaseEndsAt - secondDayState.receivedAt)
      .toBeLessThanOrEqual(65_000);
  }

  await Promise.all(
    pages.map(async page => {
      await expect(page.locator('#roomAliveSummary')).toBeVisible({
        timeout: 15_000
      });
      await expect(page.locator('#roomAliveSummary')).toHaveText(/생존 \d+명/);
      await expect(page.locator('#ready')).toBeDisabled({ timeout: 15_000 });
      await expect(page.locator('#startGame')).toBeHidden({ timeout: 15_000 });
      await expect(page.locator('#gameResultPanel')).toBeHidden({
        timeout: 15_000
      });
      await expect(page.locator('#gameRoleModal')).toBeHidden();
      await expect(page.locator('#gameRoleLabel')).toHaveText(/\S+/, {
        timeout: 15_000
      });
    })
  );

  const replayUserIds = await Promise.all(pages.map(readUserId));
  const replayRoleLabels = await Promise.all(pages.map(async page =>
    (await page.locator('#gameRoleLabel').textContent()).trim()
  ));
  const replayMafiaTeamUserIds = replayUserIds.filter((userId, index) =>
    replayRoleLabels[index] === ROLE_LABELS.MAFIA
      || replayRoleLabels[index] === ROLE_LABELS.SPY
  );
  const replayCitizenUserIds = replayUserIds.filter((userId, index) =>
    replayRoleLabels[index] === ROLE_LABELS.CITIZEN
  );

  let replayDayState = secondDayState;
  let replayFinishedState = null;
  while (!replayFinishedState) {
    const replayAliveUserIds = replayDayState.players
      .filter(player => player.alive)
      .map(player => Number(player.userId));
    const replayTargetId = replayMafiaTeamUserIds.find(userId =>
      replayAliveUserIds.includes(userId)
    );
    expect(replayTargetId).toBeTruthy();

    // Snapshot phase indexes before waits or votes can record the next transition.
    const replayNominationOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'NOMINATION_VOTE')
      .length;
    const replayDefenseOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'FINAL_DEFENSE')
      .length;
    const replayExecutionOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'EXECUTION_VOTE')
      .length;
    await waitForPhase(pages, PHASE_LABELS.NOMINATION, PHASE_WAIT_TIMEOUT);
    await waitForGameState(
      traces[0], 'NOMINATION_VOTE', replayNominationOccurrence, 25_000
    );
    await submitNominationVotes(
      pages,
      replayUserIds,
      replayTargetId,
      replayAliveUserIds,
      null,
      false
    );

    await waitForPhase(pages, PHASE_LABELS.DEFENSE, 25_000);
    await waitForGameState(
      traces[0], 'FINAL_DEFENSE', replayDefenseOccurrence, 25_000
    );

    await waitForPhase(pages, PHASE_LABELS.EXECUTION, 25_000);
    await waitForGameState(
      traces[0], 'EXECUTION_VOTE', replayExecutionOccurrence, 25_000
    );

    // Capture both possible next states before execution votes trigger the transition.
    const replayNightOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'NIGHT')
      .length;
    const replayNextDayOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'DAY_DISCUSSION')
      .length;
    const replayFinishedOccurrence = traces[0].gameStates
      .filter(state => state.phase === 'FINISHED')
      .length;
    await submitExecutionVotes(
      pages,
      replayUserIds,
      replayTargetId,
      replayAliveUserIds
    );

    const nextReplayPhase = await waitForOneOfPhases(
      [pages[0]], [PHASE_LABELS.NIGHT, PHASE_LABELS.FINISHED], 25_000
    );
    if (nextReplayPhase === PHASE_LABELS.FINISHED) {
      replayFinishedState = await waitForGameState(
        traces[0], 'FINISHED', replayFinishedOccurrence, 25_000
      );
      break;
    }

    await waitForGameState(
      traces[0], 'NIGHT', replayNightOccurrence, 25_000
    );
    await waitForPhase(pages, PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);
    replayDayState = await waitForGameState(
      traces[0], 'DAY_DISCUSSION', replayNextDayOccurrence, 25_000
    );
  }

  await waitForPhase(pages, PHASE_LABELS.FINISHED, 25_000);
  expect(replayFinishedState.gameOver).toBe(true);
  expect(replayFinishedState.winningFaction).toBe('CITIZEN');
  expect(replayFinishedState.players.every(player => typeof player.role === 'string'))
    .toBeTruthy();
  await Promise.all(
    pages.map(async page => {
      await expect(page.locator('#gameResultPanel')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#gameWinnerLabel')).toHaveText('시민 진영');
      await expect(page.locator('#gameRoleRevealPanel')).toBeVisible();
      await expect(page.locator('#roomStatus')).toHaveText('대기 중');
      await expect(page.locator('#ready')).toBeEnabled();
    })
  );
}

function firstSystemMessage(trace, title, occurrence = 0) {
  return trace.systemMessages.filter(message =>
    typeof message.content === 'string' && message.content.includes(title)
  )[occurrence];
}

async function waitForSystemMessage(traces, title, timeout = 15_000) {
  await Promise.all(representativeItems(traces).map(trace =>
    waitUntil(
      () => firstSystemMessage(trace, title),
      timeout,
      title + ' system message'
    )
  ));
}

for (const playerCount of PLAYER_COUNTS) {
  test.describe.serial('MVP ' + playerCount + '인 핵심 게임 흐름', () => {
    test('인증부터 한 사이클까지 동기화 검증', async ({ browser }) => {
      expect(shouldVerifyNightDeadBadge()).toBe(true);
      // Replay and production-duration checks are enabled only for the selected profile.
      test.setTimeout(PROFILE_CONFIG.coreTimeoutMs);

      const scenarioId = playerCount + '-' + RUN_ID;
      const artifactDirectory = path.join(ARTIFACT_ROOT, `core-${playerCount}`);
      const contexts = [];
      const pages = [];
      const traces = [];
      let lobbyPage;
      let hostVideo;
      let primaryError;
      let detectedOnlineBaseline = null;
      const captureCoreVideo = shouldCaptureCoreGameplayVideo();

      await mkdir(artifactDirectory, { recursive: true });

      try {
        for (let index = 0; index < playerCount; index += 1) {
          const context = await createTrackedContext(browser, artifactDirectory);
          contexts.push(context);
          const page = await context.newPage();
          pages.push(page);
          traces.push(attachGameTrace(page));
          if (index === 0) {
            hostVideo = captureCoreVideo
              ? await startPageVideoRecorder({
                page,
                videoPath: path.join(artifactDirectory, 'core-flow.webm')
              })
              : null;
          }
        }
        // Detect the shared-server baseline while only the host session is online.
        // Measuring after all accounts sign in would count the scenario players as
        // part of the baseline and make the expected lobby count drift upward.
        await signUpAndLogin(pages[0], 0, scenarioId);
        if (ONLINE_BASELINE === null) {
          const firstPlayerOnlineCount = await waitForOnlinePlayerCount(traces[0]);
          detectedOnlineBaseline = firstPlayerOnlineCount - 1;
        }
        await Promise.all(pages.slice(1).map((page, index) =>
          signUpAndLogin(page, index + 1, scenarioId)
        ));

        const roomUrl = await createRoom(pages[0], playerCount, scenarioId);
        await waitForRoomParticipantCount(pages[0], 1);

        for (let index = 1; index < pages.length; index += 1) {
          // 로비 자동 새로고침과 방 입장이 서로 다른 내비게이션으로 끝나지 않았는지
          // 실제 방 URL과 방 화면 상태를 함께 확인한다.
          await joinRoomFromLobby(pages[index], roomUrl);
          await waitForRoomParticipantCount(pages[index], index + 1);
        }
        await waitForRoomReady(pages, playerCount);
        await captureScenarioScreenshot(pages[0], artifactDirectory, 'waiting-room');

        const userIds = [];
        for (const page of pages) {
          userIds.push(await readUserId(page));
        }

        lobbyPage = await contexts[0].newPage();
        await lobbyPage.goto('/rooms');
        const onlineBaseline = ONLINE_BASELINE ?? detectedOnlineBaseline ?? 0;
        await expect(lobbyPage.locator('#onlinePlayerCount')).toHaveText(
          String(onlineBaseline + playerCount),
          { timeout: 30_000 }
        );
        await lobbyPage.close();
        lobbyPage = undefined;

        const chatMessage = 'playwright-chat-' + scenarioId;
        await pages[0].locator('#chatForm input[name="content"]').fill(chatMessage);
        await pages[0].locator('#chatForm button[type="submit"]').click();
        await Promise.all(
          pages.map(page =>
            expect(page.locator('#messages')).toContainText(chatMessage, {
              timeout: 10_000
            })
          )
        );

        await expect(pages[0].locator('#startGame')).toBeVisible();
        await expect(pages[0].locator('#startGame')).toBeDisabled();
        await Promise.all(
          pages.slice(1).map(page =>
            expect(page.locator('#startGame')).toBeHidden()
          )
        );

        await pages[0].locator('#ready').click();
        await expect(pages[0].locator('#startGame')).toBeDisabled();
        await expect(pages[0].locator('#startGameNotice')).toContainText(
          '모든 참가자가 준비해야 합니다.'
        );

        await Promise.all(
          pages.slice(1).map(page => page.locator('#ready').click())
        );
        await expect(pages[0].locator('#startGame')).toBeEnabled({
          timeout: 10_000
        });

        const rolePhaseReady = waitForPhase(pages, PHASE_LABELS.ROLE, 20_000);
        const roleStateReady = waitForGameState(traces[0], 'ROLE_ASSIGNMENT');
        const roleSystemMessageReady = waitForSystemMessage(traces, '\uC5ED\uD560 \uD655\uC778');
        const rolePagesReady = pages.map(async page => {
          await expect(page.locator('#gameRoleModal')).toBeVisible({ timeout: 15_000 });
          await expect(page.locator('#gameRolePanel')).toBeVisible({ timeout: 5_000 });
          await expect(page.locator('#gameRoleLabel')).toHaveText(/\S+/, { timeout: 5_000 });
          return ((await page.locator('#gameRoleLabel').textContent()) || '').trim();
        });
        const roleLabelsReady = Promise.all(rolePagesReady);
        const roleConfirmationRequestTimes = [];
        const firstRoleErrors = traces[0].errors.length;
        const firstRoleConfirmation = (async () => {
          await roleLabelsReady;
          const { confirmButton, roleModal } = await getRoleConfirmationControls(pages[0]);
          roleConfirmationRequestTimes.push(Date.now());
          await confirmButton.click();
          const confirmationUi = Promise.all([
            expect(confirmButton).toHaveText('확인 완료', { timeout: 5_000 }),
            expect(confirmButton).toBeDisabled(),
            expect(roleModal).toBeHidden()
          ]);
          await sendRawRoomFrame(pages[0], roomUrl, 'game', {
            action: 'ROLE_CONFIRM'
          });
          const duplicateError = expectRoomError(
            pages[0],
            traces[0],
            firstRoleErrors,
            '이미 역할을 확인했습니다.'
          );
          return { confirmationUi, duplicateError };
        })();
        firstRoleConfirmation.catch(() => {});
        // Confirm the Mafia participant first and verify private details before the short role phase can advance.
        const roleConfirmationSequence = (async () => {
          const { confirmationUi, duplicateError } = await firstRoleConfirmation;
          duplicateError.catch(() => {});
          const [roleLabels] = await Promise.all([
            roleLabelsReady,
            confirmationUi
          ]);
          const mafiaIndex = roleLabels.findIndex(roleLabel => roleLabel === ROLE_LABELS.MAFIA);
          expect(mafiaIndex).toBeGreaterThanOrEqual(0);
          if (mafiaIndex !== 0) {
            await confirmRoleForPage(
              pages[mafiaIndex],
              requestedAt => roleConfirmationRequestTimes.push(requestedAt)
            );
          }
          const expectedTeammates = roleLabels
            .map((roleLabel, index) => ({ roleLabel, index }))
            .filter(({ roleLabel, index }) => roleLabel === ROLE_LABELS.MAFIA && index !== mafiaIndex)
            .map(({ index }) => assertE2ENickname('PW' + scenarioId + '-' + (index + 1)));
          await verifyMafiaRoleDetailsFromOwnCard(pages[mafiaIndex], expectedTeammates);
          await Promise.all(roleLabels.map((roleLabel, index) => roleLabel === ROLE_LABELS.MAFIA
            ? Promise.resolve()
            : expect(pages[index].locator('#mafiaTeammatesPanel')).toBeHidden()
          ));
          const remainingRoleConfirmations = pages
            .map((page, index) => index === 0 || index === mafiaIndex
              ? null
              : confirmRoleForPage(
                page,
                requestedAt => roleConfirmationRequestTimes.push(requestedAt)
              ))
            .filter(confirmation => confirmation !== null);
          await Promise.all([...remainingRoleConfirmations, duplicateError]);
        })();
        roleConfirmationSequence.catch(() => {});
        await pages[0].locator('#startGame').click();
        await Promise.all([
          rolePhaseReady,
          roleStateReady,
          roleSystemMessageReady,
          roleLabelsReady,
          roleConfirmationSequence
        ]);
        expect(roleConfirmationRequestTimes).toHaveLength(playerCount);
        const lastRoleConfirmationRequestedAt = Math.max(...roleConfirmationRequestTimes);
        const roleState = await roleStateReady;
        const roleLabels = await roleLabelsReady;
        expect(roleState.players.every(player => player.role == null)).toBeTruthy();

        const rolePages = {
          MAFIA: [],
          SPY: [],
          DOCTOR: [],
          POLICE: [],
          SOLDIER: [],
          MEDIUM: [],
          CITIZEN: []
        };
        for (let index = 0; index < pages.length; index += 1) {
          const roleLabel = roleLabels[index];
          const role = Object.entries(ROLE_LABELS)
            .find(([, label]) => roleLabel === label)?.[0];
          expect(role).toBeTruthy();
          rolePages[role].push({
            page: pages[index],
            userId: userIds[index],
            index,
            nickname: assertE2ENickname('PW' + scenarioId + '-' + (index + 1))
          });
        }
        assertRoleAssignments(roleLabels, playerCount);
        expect(rolePages.MAFIA).toHaveLength(expectedMafiaCount(playerCount));
        const orderedMafiaPlayers = [...rolePages.MAFIA].sort((left, right) => left.index - right.index);
        for (const role of ['DOCTOR', 'POLICE']) {
          expect(rolePages[role]).toHaveLength(1);
        }

        await waitForPhase(pages, PHASE_LABELS.NIGHT, 20_000);
        const firstNightState = await waitForGameState(traces[0], 'NIGHT');
        await waitForSystemMessage(traces, '\uBC24 \uC548\uB0B4');
        expect(firstNightState.receivedAt).toBeLessThan(roleState.phaseEndsAt);
        const nightTransitionAfterLastConfirmationMs =
          firstNightState.receivedAt - lastRoleConfirmationRequestedAt;
        expect(nightTransitionAfterLastConfirmationMs).toBeGreaterThanOrEqual(0);
        expect(nightTransitionAfterLastConfirmationMs).toBeLessThan(8_000);
        await waitForPhase(pages, PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);
        const dayState = await waitForGameState(traces[0], 'DAY_DISCUSSION');
        await waitForSystemMessage(traces, '\uB0AE \uD1A0\uB860');
        expect(dayState.receivedAt).toBeGreaterThanOrEqual(firstNightState.phaseEndsAt - 1_000);
        expect(dayState.players.every(player => player.alive)).toBeTruthy();
        expect(dayState.receivedAt - firstNightState.receivedAt).toBeGreaterThanOrEqual(2_000);
        if (FULL_TIMING_ASSERTIONS) {
          expect(firstNightState.phaseEndsAt - firstNightState.receivedAt)
            .toBeGreaterThanOrEqual(34_000);
          expect(firstNightState.phaseEndsAt - firstNightState.receivedAt)
            .toBeLessThanOrEqual(36_000);
          expect(dayState.phaseEndsAt - dayState.receivedAt).toBeGreaterThan(55_000);
          expect(dayState.phaseEndsAt - dayState.receivedAt).toBeLessThanOrEqual(65_000);
        }
        expect(dayState.players.every(player => player.role == null)).toBeTruthy();

        for (let index = 0; index < pages.length; index += 1) {
          const role = Object.entries(ROLE_LABELS)
            .find(([, label]) => label === roleLabels[index])?.[0];
          if (role !== 'MAFIA') {
            await expect(pages[index].locator('#mafiaTeammatesPanel')).toBeHidden();
          }
        }
        const mafiaUserIds = rolePages.MAFIA.map(player => player.userId);
        const mafiaTeamUserIds = [
          ...rolePages.MAFIA.map(player => player.userId),
          ...rolePages.SPY.map(player => player.userId)
        ];
        const citizenUserIds = rolePages.CITIZEN.map(player => player.userId);

        const mafiaChatMessage = 'mafia-chat-' + scenarioId;
        const mafiaPage = rolePages.MAFIA[0].page;
        await expect(mafiaPage.locator('#chatChannel option[value="MAFIA"]')).toBeAttached();
        await mafiaPage.locator('#chatChannel').selectOption('MAFIA');
        await mafiaPage.locator('#chatForm input[name="content"]').fill(mafiaChatMessage);
        await mafiaPage.locator('#chatForm button[type="submit"]').click();
        await Promise.all(
          rolePages.MAFIA.map(({ page }) =>
            expect(page.locator('#messages')).toContainText(mafiaChatMessage, {
              timeout: 10_000
            })
          )
        );
        await Promise.all(
          [
            ...rolePages.SPY,
            ...rolePages.CITIZEN,
            ...rolePages.DOCTOR,
            ...rolePages.POLICE,
            ...rolePages.SOLDIER,
            ...rolePages.MEDIUM
          ].map(({ page }) =>
            expect(page.locator('#messages')).not.toContainText(mafiaChatMessage, {
              timeout: 10_000
            })
          )
        );
        await mafiaPage.locator('#chatChannel').selectOption('PUBLIC');

        if (FULL_TIMING_ASSERTIONS) {
          await expect
            .poll(() => readTimerSeconds(pages[0]), { timeout: 5_000 })
            .toBeGreaterThanOrEqual(50);
        }
        await assertTimersAreSynchronized(pages);

        await waitForPhase(pages, PHASE_LABELS.NOMINATION, PHASE_WAIT_TIMEOUT);
        await assertTimersAreSynchronized(pages);
        const nominationState = await waitForGameState(traces[0], 'NOMINATION_VOTE');
        await waitForSystemMessage(traces, '\uC9C0\uBAA9 \uD22C\uD45C');
        if (FULL_TIMING_ASSERTIONS) {
          expect(nominationState.receivedAt - dayState.receivedAt).toBeGreaterThanOrEqual(55_000);
          expect(nominationState.phaseEndsAt - nominationState.receivedAt)
            .toBeGreaterThanOrEqual(19_000);
          expect(nominationState.phaseEndsAt - nominationState.receivedAt)
            .toBeLessThanOrEqual(21_000);
        }
        await Promise.all(
          pages.map(page =>
            expect(page.locator('#nominationAction')).toBeVisible()
          )
        );

        const initialExecutionTargetId = citizenUserIds[0];
        expect(initialExecutionTargetId).toBeTruthy();

        const nominationReselectionVerified = await submitNominationVotes(
          pages,
          userIds,
          initialExecutionTargetId,
          userIds,
          traces[0]
        );
        expect(nominationReselectionVerified).toBeTruthy();

        await waitForPhase(pages, PHASE_LABELS.DEFENSE, 25_000);
        const defenseState = await waitForGameState(traces[0], 'FINAL_DEFENSE');
        await waitForSystemMessage(traces, '\uCD5C\uC885 \uBCC0\uB860');
        expect(defenseState.nominatedUserId).toBe(initialExecutionTargetId);
        if (FULL_TIMING_ASSERTIONS) {
          expect(defenseState.phaseEndsAt - nominationState.phaseEndsAt)
            .toBeGreaterThanOrEqual(19_000);
          expect(defenseState.phaseEndsAt - nominationState.phaseEndsAt)
            .toBeLessThanOrEqual(21_000);
          expect(defenseState.phaseEndsAt - defenseState.receivedAt)
            .toBeGreaterThanOrEqual(19_000);
          expect(defenseState.phaseEndsAt - defenseState.receivedAt)
            .toBeLessThanOrEqual(21_000);
        }

        const defendantPage = pages[userIds.indexOf(initialExecutionTargetId)];
        await expect(defendantPage.locator('#finalDefenseNotice')).toContainText('전체 채널');
        const defenseMessage = 'defense-' + scenarioId;
        await defendantPage.locator('#chatChannel').selectOption('PUBLIC');
        await defendantPage.locator('#chatForm input[name="content"]').fill(defenseMessage);
        await defendantPage.locator('#chatForm button[type="submit"]').click();
        await Promise.all(pages.map(page =>
          expect(page.locator('#messages')).toContainText(defenseMessage, { timeout: 10_000 })
        ));
        const nonDefendantIndex = userIds.findIndex(id => id !== initialExecutionTargetId);
        const nonDefendantTrace = traces[nonDefendantIndex];
        const previousDefenseErrors = nonDefendantTrace.errors.length;
        await sendRawRoomMessage(pages[nonDefendantIndex], roomUrl, 'chat',
          'blocked-defense-' + scenarioId);
        await expectRoomError(pages[nonDefendantIndex], nonDefendantTrace,
          previousDefenseErrors, '최종 변론');

        await waitForPhase(pages, PHASE_LABELS.EXECUTION, 25_000);
        const executionState = await waitForGameState(traces[0], 'EXECUTION_VOTE');
        await waitForSystemMessage(traces, '\uCC98\uD615 \uD22C\uD45C');
        if (FULL_TIMING_ASSERTIONS) {
          expect(executionState.receivedAt - defenseState.receivedAt).toBeGreaterThanOrEqual(18_000);
        }
        expect(executionState.nominatedUserId).toBe(initialExecutionTargetId);
        if (FULL_TIMING_ASSERTIONS) {
          expect(executionState.phaseEndsAt - defenseState.phaseEndsAt)
            .toBeGreaterThanOrEqual(19_000);
          expect(executionState.phaseEndsAt - defenseState.phaseEndsAt)
            .toBeLessThanOrEqual(21_000);
          expect(executionState.phaseEndsAt - executionState.receivedAt)
            .toBeGreaterThanOrEqual(19_000);
          expect(executionState.phaseEndsAt - executionState.receivedAt)
            .toBeLessThanOrEqual(21_000);
        }

        await Promise.all(pages.map(page =>
          expect(page.locator('#executionAction')).toBeVisible()
        ));
        // The game topic also publishes same-phase vote-count updates. Capture the next
        // NIGHT index before voting so this assertion cannot reuse an earlier snapshot.
        const postExecutionNightOccurrence = traces[0].gameStates
          .filter(state => state.phase === 'NIGHT')
          .length;
        await submitExecutionVotes(
          pages,
          userIds,
          initialExecutionTargetId,
          userIds
        );

        await waitForPhase(pages, PHASE_LABELS.NIGHT, 25_000);
        const nightState = await waitForGameState(
          traces[0], 'NIGHT', postExecutionNightOccurrence
        );
        const aliveAfterExecutionIds = nightState.players
          .filter(player => player.alive)
          .map(player => Number(player.userId));
        expect(aliveAfterExecutionIds).not.toContain(initialExecutionTargetId);

        const medium = rolePages.MEDIUM[0];
        const doctor = rolePages.DOCTOR[0];
        const police = rolePages.POLICE[0];
        const spy = rolePages.SPY.find(player => aliveAfterExecutionIds.includes(player.userId));
        const survivingMafiaPlayers = rolePages.MAFIA
          .filter(player => aliveAfterExecutionIds.includes(player.userId));
        expect(survivingMafiaPlayers).toHaveLength(expectedMafiaCount(playerCount));
        const survivingMafia = survivingMafiaPlayers[0];
        expect(aliveAfterExecutionIds).toContain(doctor.userId);
        expect(aliveAfterExecutionIds).toContain(police.userId);
        if (spy) {
          expect(aliveAfterExecutionIds).toContain(spy.userId);
        }

        const nightVictimId = citizenUserIds.find(userId =>
          aliveAfterExecutionIds.includes(userId)
        ) || police.userId;
        expect(nightVictimId).not.toBe(survivingMafia.userId);
        const nextDayDiscussionOccurrence = traces[0].gameStates
          .filter(state => state.phase === 'DAY_DISCUSSION')
          .length;

        // Keep phase-sensitive chat checks behind the role actions in the short QA night.
        const nightMafiaMessage = 'night-mafia-' + scenarioId;
        const survivingMafiaPages = survivingMafiaPlayers.map(player => player.page);

        // Prepare all targets while NIGHT is active, then submit them concurrently.
        const nightActionPreparations = await Promise.all([
          ...survivingMafiaPlayers.map(player =>
            prepareNightActionForPage(player.page, nightVictimId, false)
          ),
          prepareNightActionForPage(doctor.page, nightVictimId, false),
          prepareNightActionForPage(police.page, survivingMafia.userId, false),
          ...(spy
            ? [prepareNightActionForPage(spy.page, survivingMafia.userId, false)]
            : []),
          ...(medium
            ? [prepareNightActionForPage(medium.page, initialExecutionTargetId, false)]
            : [])
        ]);
        const nightActionSubmissions = Promise.all(
          nightActionPreparations.map(preparedAction =>
            submitPreparedNightAction(preparedAction, true)
          )
        );
        nightActionSubmissions.catch(() => {});
        await nightActionSubmissions;
        await expect(survivingMafia.page.locator('#chatChannel')).toHaveValue('MAFIA');
        await survivingMafia.page.locator('#chatForm input[name="content"]').fill(nightMafiaMessage);
        await survivingMafia.page.locator('#chatForm button[type="submit"]').click();

        const nightResultChecks = [expectNightResult(police.page, {
          visible: true,
          factionLabel: expect.stringContaining(FACTION_LABELS.MAFIA)
        })];
        if (spy) {
          nightResultChecks.push(expectNightResult(spy.page, {
            visible: true,
            title: '직업 조사 결과',
            factionLabel: expect.stringContaining(FACTION_LABELS.MAFIA),
            resultLabel: expect.stringContaining(ROLE_LABELS.MAFIA),
            mafiaListVisible: true,
            mafiaListText: expect.stringContaining('확인된 마피아')
          }));
        }
        if (medium) {
          nightResultChecks.push(expectNightResult(medium.page, {
            visible: true,
            title: '직업 조사 결과',
            factionLabel: expect.stringContaining(FACTION_LABELS.CITIZEN),
            resultLabel: expect.stringContaining(ROLE_LABELS.CITIZEN),
            mafiaListVisible: false
          }));
        }
        const nightResultCheck = Promise.all(nightResultChecks);
        nightResultCheck.catch(() => {});

        const nightTimerSyncCheck = assertTimersAreSynchronized(pages);
        nightTimerSyncCheck.catch(() => {});
        const nightIntroCheck = waitForSystemMessage(traces, '\uBC24 \uC548\uB0B4');
        nightIntroCheck.catch(() => {});
        const nightBodyCheck = expect(pages[0].locator('body')).toHaveClass(/night-phase/);
        nightBodyCheck.catch(() => {});
        const nightGameMessageCheck = expect(pages[0].locator('#gameMessage')).toContainText('처형');
        nightGameMessageCheck.catch(() => {});
        if (FULL_TIMING_ASSERTIONS) {
          expect(nightState.receivedAt - executionState.receivedAt).toBeGreaterThanOrEqual(18_000);
          expect(nightState.phaseEndsAt - executionState.phaseEndsAt)
            .toBeGreaterThanOrEqual(34_000);
          expect(nightState.phaseEndsAt - executionState.phaseEndsAt)
            .toBeLessThanOrEqual(36_000);
          expect(nightState.phaseEndsAt - nightState.receivedAt)
            .toBeGreaterThanOrEqual(34_000);
          expect(nightState.phaseEndsAt - nightState.receivedAt)
            .toBeLessThanOrEqual(36_000);
        }
        const nightScreenshotCheck = Promise.all([nightBodyCheck, nightGameMessageCheck])
          .then(() => captureScenarioScreenshot(pages[0], artifactDirectory, 'night'));
        nightScreenshotCheck.catch(() => {});

        const doctorTrace = traces[userIds.indexOf(doctor.userId)];
        const mafiaTrace = traces[userIds.indexOf(survivingMafia.userId)];
        const deadParticipantIndex = userIds.indexOf(initialExecutionTargetId);
        const deadPage = pages[deadParticipantIndex];
        const deadTrace = traces[deadParticipantIndex];
        const nightChatRestrictionChecks = Promise.all([
          expect(doctor.page.locator('#chatForm button[type="submit"]')).toBeDisabled(),
          expect(police.page.locator('#chatForm input[name="content"]')).toBeDisabled(),
          expect(doctor.page.locator('#chatChannel option[value="MAFIA"]')).toBeDisabled(),
          expect(survivingMafia.page.locator('#chatChannel')).toHaveValue('MAFIA'),
          expect(survivingMafia.page.locator('#chatChannel option[value="PUBLIC"]'))
            .toBeDisabled(),
          ...(spy
            ? [expect(spy.page.locator('#chatChannel option[value="MAFIA"]')).toBeDisabled()]
            : [])
        ]);
        nightChatRestrictionChecks.catch(() => {});
        const spyNightScreenshotCheck = spy
          ? nightChatRestrictionChecks.then(() =>
            captureScenarioScreenshot(spy.page, artifactDirectory, 'spy-channel-locked'))
          : Promise.resolve();
        spyNightScreenshotCheck.catch(() => {});

        // Run the phase-sensitive chat checks and submit timed actions before the short QA night
        // window closes. Later presentation and delivery checks can safely finish afterward.
        const mafiaNightMessageCheck = (async () => {
          await expect(survivingMafia.page.locator('#messages')).toContainText(nightMafiaMessage);
          await Promise.all(
            pages.filter(page => !survivingMafiaPages.includes(page))
              .map(page => expect(page.locator('#messages')).not.toContainText(nightMafiaMessage))
          );
        })();
        mafiaNightMessageCheck.catch(() => {});

        const doctorNightErrorCount = doctorTrace.errors.length;
        const mafiaNightErrorCount = mafiaTrace.errors.length;
        const spyNightErrorCount = spy ? traces[userIds.indexOf(spy.userId)].errors.length : 0;
        const phaseBoundNightChecks = Promise.all([
          (async () => {
            await sendRawRoomMessage(doctor.page, roomUrl, 'chat', 'blocked-night-' + scenarioId);
            await expectRoomError(doctor.page, doctorTrace, doctorNightErrorCount, '밤에는');
          })(),
          (async () => {
            await sendRawRoomMessage(survivingMafia.page, roomUrl, 'chat', 'blocked-public-' + scenarioId);
            await expectRoomError(survivingMafia.page, mafiaTrace, mafiaNightErrorCount, '밤에는');
          })(),
          ...(spy
            ? [(async () => {
              const spyTrace = traces[userIds.indexOf(spy.userId)];
              await sendRawRoomMessage(spy.page, roomUrl, 'mafia-chat', 'blocked-spy-' + scenarioId);
              await expectRoomError(spy.page, spyTrace, spyNightErrorCount, '마피아 채팅');
            })()]
            : [])
        ]);
        phaseBoundNightChecks.catch(() => {});

        await Promise.all([
          nightActionSubmissions,
          nightResultCheck,
          nightTimerSyncCheck,
          nightIntroCheck,
          nightBodyCheck,
          nightGameMessageCheck,
          nightScreenshotCheck,
          nightChatRestrictionChecks,
          spyNightScreenshotCheck,
          mafiaNightMessageCheck,
          phaseBoundNightChecks,
          expect(pages[0].locator('#gameActions')).toBeHidden({
            timeout: PHASE_WAIT_TIMEOUT
          })
        ]);

        const deadParticipantCard = pages[0].locator(
          `#memberGrid .member[data-user-id="${initialExecutionTargetId}"]`
        );
        await expect(deadParticipantCard).toHaveClass(/participant-dead/);
        await expect(deadParticipantCard.locator('small')).toHaveText(/사망$/);
        await waitForElementTransitions(deadParticipantCard);
        const deadCardStyle = await deadParticipantCard.evaluate(element => {
          const cardStyle = getComputedStyle(element);
          const badgeStyle = getComputedStyle(element, '::after');
          const status = element.querySelector('small');
          return {
            isHost: element.classList.contains('host'),
            isReady: element.classList.contains('participant-ready'),
            isDead: element.classList.contains('participant-dead'),
            isNightPhase: document.body.classList.contains('night-phase'),
            lifeStatus: status.dataset.lifeStatus,
            backgroundColor: cardStyle.backgroundColor,
            statusText: status.textContent,
            statusColor: getComputedStyle(status).color,
            statusTransitionProperty: getComputedStyle(status).transitionProperty,
            statusTransitionDuration: getComputedStyle(status).transitionDuration,
            decorativeBadgeContent: badgeStyle.content
          };
        });
        await test.info().attach('night-dead-badge-computed-state', {
          body: JSON.stringify(deadCardStyle, null, 2),
          contentType: 'application/json'
        });
        expect(deadCardStyle.statusText).toBe(
          deadCardStyle.isHost ? '방장 · 사망' : '사망'
        );
        expect(deadCardStyle.isDead).toBe(true);
        expect(deadCardStyle.lifeStatus).toBe('dead');
        expect(deadCardStyle.isReady).toBe(false);
        expect(colorsWithinTolerance(
          deadCardStyle.backgroundColor,
          deadCardStyle.isNightPhase ? 'rgb(38, 48, 68)' : 'rgb(255, 255, 255)'
        ), 'dead participant card background should be within the global color tolerance').toBe(true);
        expect(colorsWithinTolerance(
          deadCardStyle.statusColor,
          deadCardStyle.isNightPhase ? 'rgb(255, 136, 121)' : 'rgb(123, 130, 144)'
        ), 'dead participant status color should be within the global color tolerance').toBe(true);
        expect(deadCardStyle.decorativeBadgeContent).toBe('none');
        const livingParticipantId = aliveAfterExecutionIds[0];
        if (livingParticipantId) {
          await expect(
            pages[0].locator(`#memberGrid .member[data-user-id="${livingParticipantId}"]`)
          ).not.toHaveClass(/participant-dead/);
        }

        const deadChannelRecipients = [
          deadPage,
          ...(medium ? [medium.page] : [])
        ];
        const deadChatMessage = 'dead-chat-' + scenarioId;
        await expect(deadPage.locator('#chatChannel')).toHaveValue('DEAD');
        await expect(
          deadPage.locator('#chatChannel option[value="DEAD"]')
        ).toHaveJSProperty('hidden', false);
        await expect(deadPage.locator('#chatForm button[type="submit"]')).toBeEnabled();
        await deadPage.locator('#chatForm input[name="content"]').fill(deadChatMessage);
        await deadPage.locator('#chatForm button[type="submit"]').click();
        await Promise.all(
          deadChannelRecipients.map(page =>
            expect(page.locator('#messages')).toContainText(deadChatMessage, {
              timeout: 10_000
            })
          )
        );
        await Promise.all(
          pages
            .filter(page => !deadChannelRecipients.includes(page))
            .map(page =>
              expect(page.locator('#messages')).not.toContainText(deadChatMessage, {
                timeout: 10_000
              })
            )
        );
        if (medium) {
          await captureScenarioScreenshot(medium.page, artifactDirectory, 'medium-dead-channel');
        }

        let previousErrors = doctorTrace.errors.length;
        await sendRawRoomMessage(doctor.page, roomUrl, 'mafia-chat', 'blocked-mafia-' + scenarioId);
        await expectRoomError(doctor.page, doctorTrace, previousErrors, '마피아 채팅');
        previousErrors = deadTrace.errors.length;
        await sendRawRoomMessage(deadPage, roomUrl, 'mafia-chat', 'blocked-dead-' + scenarioId);
        await expectRoomError(deadPage, deadTrace, previousErrors, '사망한 참가자');

        const reconnectPage = pages[1];
        if (FULL_TIMING_ASSERTIONS) {
          await expect
            .poll(() => readTimerSeconds(reconnectPage), { timeout: 5_000 })
            .toBeGreaterThanOrEqual(20);
        }
        const phaseBeforeReload = FULL_TIMING_ASSERTIONS
          ? ((await reconnectPage.locator('#gamePhaseTitle').textContent()) || '').trim()
          : null;
        await reconnectPage.reload();
        await expect(reconnectPage.locator('#chatConnectionStatus')).toHaveText(
          '연결됨',
          { timeout: 15_000 }
        );
        await expect(reconnectPage.locator('#roomAliveSummary')).toBeVisible({
          timeout: 15_000
        });
        await expect(reconnectPage.locator('#roomAliveSummary')).toHaveText(
          /생존 \d+명/
        );
        if (phaseBeforeReload) {
          await expect(reconnectPage.locator('#gamePhaseTitle')).toHaveText(
            phaseBeforeReload,
            { timeout: 15_000 }
          );
        }

        await Promise.all(
          pages
            .filter(page => page !== police.page && page !== spy?.page && page !== medium?.page)
            .map(page => expect(page.locator('#nightResultPanel')).toBeHidden())
        );
        if (spy) {
          const spyTrace = traces[userIds.indexOf(spy.userId)];
          const contactTraces = [
            spyTrace,
            ...survivingMafiaPlayers.map(player =>
              traces[userIds.indexOf(player.userId)]
            )
          ];
          await waitForSystemMessage(contactTraces, '접선');
          await expect(spy.page.locator('#chatChannel option[value="MAFIA"]')).toBeEnabled();

          const spyContactMessage = 'spy-contact-' + scenarioId;
          await spy.page.locator('#chatChannel').selectOption('MAFIA');
          await spy.page.locator('#chatForm input[name="content"]').fill(spyContactMessage);
          await spy.page.locator('#chatForm button[type="submit"]').click();
          await Promise.all(
            [spy, ...survivingMafiaPlayers].map(({ page }) =>
              expect(page.locator('#messages')).toContainText(spyContactMessage, {
                timeout: 10_000
              })
            )
          );
          const contactedMafiaPages = [
            spy.page,
            ...survivingMafiaPlayers.map(player => player.page)
          ];
          await Promise.all(
            pages
              .filter(page => !contactedMafiaPages.includes(page))
              .map(page =>
                expect(page.locator('#messages')).not.toContainText(spyContactMessage, {
                  timeout: 10_000
                })
              )
          );
          await captureScenarioScreenshot(spy.page, artifactDirectory, 'spy-contact-unlocked');
        }
        if (medium) {
          await captureScenarioScreenshot(medium.page, artifactDirectory, 'medium-investigation');
        }
        const nextDayState = await waitForGameState(
          traces[0],
          'DAY_DISCUSSION',
          nextDayDiscussionOccurrence
        );
        if (FULL_TIMING_ASSERTIONS) {
          expect(nextDayState.phaseEndsAt - nightState.phaseEndsAt)
            .toBeGreaterThanOrEqual(59_000);
          expect(nextDayState.phaseEndsAt - nightState.phaseEndsAt)
            .toBeLessThanOrEqual(61_000);
          expect(nextDayState.receivedAt - nightState.receivedAt).toBeGreaterThanOrEqual(28_000);
        }
        expect(nextDayState.message).toContain('의사의 보호');
        expect(
          nextDayState.players.find(
            player => Number(player.userId) === nightVictimId
          )?.alive
        ).toBe(true);

        const aliveAfterNightIds = nextDayState.players
          .filter(player => player.alive)
          .map(player => Number(player.userId));
        let currentDayState = nextDayState;
        let finishedState = null;
        while (!finishedState) {
          const currentAliveIds = currentDayState.players
            .filter(player => player.alive)
            .map(player => Number(player.userId));
          const executionTargetId = mafiaTeamUserIds.find(userId =>
            currentAliveIds.includes(userId)
          );
          expect(executionTargetId).toBeTruthy();

          const nominationOccurrence = traces[0].gameStates
            .filter(state => state.phase === 'NOMINATION_VOTE')
            .length;
          await waitForPhase(pages, PHASE_LABELS.NOMINATION, PHASE_WAIT_TIMEOUT);
          await waitForGameState(traces[0], 'NOMINATION_VOTE', nominationOccurrence, 25_000);
          await submitNominationVotes(
            pages,
            userIds,
            executionTargetId,
            currentAliveIds,
            null,
            false
          );
          await waitForPhase(pages, PHASE_LABELS.DEFENSE, 25_000);
          await waitForPhase(pages, PHASE_LABELS.EXECUTION, 25_000);
          const finalExecutionState = await waitForMatchingGameState(
            traces[0],
            'EXECUTION_VOTE',
            state => state.nominatedUserId === executionTargetId
          );
          expect(finalExecutionState.nominatedUserId).toBe(executionTargetId);
          await submitExecutionVotes(
            pages,
            userIds,
            executionTargetId,
            currentAliveIds
          );

          const nextPhase = await waitForOneOfPhases(
            [pages[0]], [PHASE_LABELS.NIGHT, PHASE_LABELS.FINISHED], 25_000
          );
          if (nextPhase === PHASE_LABELS.FINISHED) {
            const finishedOccurrence = traces[0].gameStates
              .filter(state => state.phase === 'FINISHED').length;
            finishedState = await waitForGameState(
              traces[0], 'FINISHED', Math.max(0, finishedOccurrence - 1), 15_000
            );
            break;
          }

          const nextDayOccurrence = traces[0].gameStates
            .filter(state => state.phase === 'DAY_DISCUSSION').length;
          await waitForPhase(pages, PHASE_LABELS.NIGHT, 25_000);
          await waitForPhase(pages, PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);
          currentDayState = await waitForGameState(
            traces[0], 'DAY_DISCUSSION', nextDayOccurrence, 25_000
          );
          expect(currentDayState.players.some(player =>
            Number(player.userId) === executionTargetId && !player.alive
          )).toBeTruthy();
        }

        await waitForPhase(pages, PHASE_LABELS.FINISHED, 20_000);
        await waitForSystemMessage(traces, '\uAC8C\uC784 \uC885\uB8CC');
        expect(finishedState.gameOver).toBe(true);
        expect(finishedState.winningFaction).toBe('CITIZEN');
        expect(finishedState.players.every(player => typeof player.role === 'string')).toBeTruthy();

        await Promise.all(
          pages.map(async page => {
            await expect(page.locator('#gameResultPanel')).toBeVisible({
              timeout: 15_000
            });
            await expect(page.locator('#gameWinnerLabel')).toHaveText(
              '\uC2DC\uBBFC \uC9C4\uC601',
              { timeout: 15_000 }
            );
            await expect(page.locator('#gameResultRoleLabel')).not.toHaveText('-', {
              timeout: 15_000
            });
            await expect(page.locator('#gameResultAliveLabel')).toHaveText(
              /생존|사망/,
              { timeout: 15_000 }
            );
            await expect(page.locator('#gameRoleRevealPanel')).toBeVisible({
              timeout: 15_000
            });
            await expect(page.locator('#roomStatus')).toHaveText('대기 중', {
              timeout: 15_000
            });
            await expect(page.locator('#ready')).toBeEnabled({ timeout: 15_000 });
            await expect(page.locator('#chatChannel')).toHaveValue('PUBLIC');
            await expect(page.locator('#chatChannel option[value="MAFIA"]')).toBeHidden();
            await expect(page.locator('#chatChannel option[value="MAFIA"]')).toBeDisabled();
            await expect(page.locator('#chatChannel option[value="DEAD"]')).toBeHidden();
            await expect(page.locator('#chatChannel option[value="DEAD"]')).toBeDisabled();
          })
        );
        await captureScenarioScreenshot(pages[0], artifactDirectory, 'finished');

        const firstCompletionStats = await Promise.all(pages.map(async (page, index) => {
          const stats = await readOwnProfileStats(page);
          const won = (finishedState.winningFaction === 'MAFIA')
            === mafiaTeamUserIds.includes(userIds[index]);
          expect(stats).toEqual({
            totalGames: 1,
            wins: won ? 1 : 0,
            losses: won ? 0 : 1,
            experience: 1000 + (won ? 500 : 100),
            level: 1
          });
          return stats;
        }));

        if (shouldReplayPlayerCount(playerCount)) {
          await startReplayGame(pages, traces);
          await Promise.all(pages.map(async (page, index) => {
            const previousStats = firstCompletionStats[index];
            const stats = await readOwnProfileStats(page);
            expect(stats.totalGames).toBe(previousStats.totalGames + 1);
            expect(stats.wins + stats.losses).toBe(stats.totalGames);
            expect(stats.experience).toBe(previousStats.experience
              + (stats.wins - previousStats.wins) * 500
              + (stats.losses - previousStats.losses) * 100);
            expect(stats.level).toBe(Math.max(1, Math.floor(stats.experience / 1000)));
          }));
        }
      } catch (error) {
        primaryError = error;
        throw error;
      } finally {
        if (lobbyPage) {
          await lobbyPage.close().catch(() => {});
        }
        await finalizeScenarioEvidence({ page: pages[0], video: hostVideo, contexts,
          directory: artifactDirectory, fileName: 'core-flow.webm', primaryError, core: captureCoreVideo });
      }
    });
  });
}

if (RUN_EXTENDED_SCENARIOS && PLAYER_COUNTS.includes(6)) {
  test('closing a waiting-room tab changes six players to the five-player role threshold', async ({ browser }) => {
    test.setTimeout(150_000);
    const scenarioId = 'th6-' + RUN_ID;
    const artifactDirectory = path.join(ARTIFACT_ROOT, 'six-to-five-threshold');
    const contexts = [];
    const pages = [];
    const traces = [];
    let hostVideo;
    let primaryError;

    await mkdir(artifactDirectory, { recursive: true });

    try {
      for (let index = 0; index < 6; index += 1) {
        const context = await createTrackedContext(browser, artifactDirectory);
        contexts.push(context);
        const page = await context.newPage();
        pages.push(page);
        traces.push(attachGameTrace(page));
        if (index === 0) {
          hostVideo = shouldCaptureVideo()
            ? await startPageVideoRecorder({
              page,
              videoPath: path.join(artifactDirectory, 'six-to-five-threshold.webm')
            })
            : null;
        }
      }
      await Promise.all(pages.map((page, index) =>
        signUpAndLogin(page, index, scenarioId)
      ));

      const roomUrl = await createRoom(pages[0], 6, scenarioId);
      await waitForRoomParticipantCount(pages[0], 1);
      for (let index = 1; index < pages.length; index += 1) {
        await joinRoomFromLobby(pages[index], roomUrl);
        await waitForRoomParticipantCount(pages[index], index + 1);
      }
      await waitForRoomReady(pages, 6);
      await captureScenarioScreenshot(pages[0], artifactDirectory, 'six-player-waiting-room');

      await pages[5].close();
      await waitForRoomReady(pages.slice(0, 5), 5);
      await Promise.all(pages.slice(0, 5).map(page => page.locator('#ready').click()));
      await expect(pages[0].locator('#startGame')).toBeEnabled();
      await pages[0].locator('#startGame').click();
      await waitForPhase(pages.slice(0, 5), PHASE_LABELS.ROLE, 20_000);
      await confirmAllRoles(pages.slice(0, 5));
      await waitForPhase(pages.slice(0, 5), PHASE_LABELS.NIGHT, 20_000);
      await waitForGameState(traces[0], 'NIGHT', 0, 25_000);
      await waitForPhase(pages.slice(0, 5), PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);
      const roles = await Promise.all(pages.slice(0, 5).map(async page =>
        (await page.locator('#gameRoleLabel').textContent()).trim()
      ));
      assertRoleAssignments(roles, 5);
      await captureScenarioScreenshot(pages[0], artifactDirectory, 'five-player-role-threshold');
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      await finalizeScenarioEvidence({ page: pages[0], video: hostVideo, contexts,
        directory: artifactDirectory, fileName: 'six-to-five-threshold.webm', primaryError });
    }
  });

  test('browser deadline, reconnect grace, and expired night action', async ({ browser }) => {
    test.setTimeout(5 * 60 * 1000);
    const scenarioId = 'gr6-' + RUN_ID;
    const artifactDirectory = path.join(ARTIFACT_ROOT, 'deadline-reconnect');
    const contexts = [];
    const pages = [];
    const traces = [];
    let hostVideo;
    const videoCandidates = [];
    let observer;
    let primaryError;

    await mkdir(artifactDirectory, { recursive: true });

    try {
      for (let index = 0; index < 6; index += 1) {
        const context = await createTrackedContext(browser, artifactDirectory);
        contexts.push(context);
        const page = await context.newPage();
        pages.push(page);
        traces.push(attachGameTrace(page));
        videoCandidates.push(await startPageVideoRecorder({ page,
          videoPath: path.join(artifactDirectory, `candidate-${index}.webm`) }));
        // Used only if setup fails before the stable observer role is known.
        if (index === 0) hostVideo = videoCandidates[0];
      }
      await Promise.all(pages.map((page, index) =>
        signUpAndLogin(page, index, scenarioId)
      ));

      const roomUrl = await createRoom(pages[0], 6, scenarioId);
      await waitForRoomParticipantCount(pages[0], 1);
      for (let index = 1; index < pages.length; index += 1) {
        await joinRoomFromLobby(pages[index], roomUrl);
        await waitForRoomParticipantCount(pages[index], index + 1);
      }
      await waitForRoomReady(pages, 6);
      await captureScenarioScreenshot(pages[0], artifactDirectory, 'six-player-waiting-room');
      const userIds = await Promise.all(pages.map(readUserId));
      await Promise.all(pages.map(page => page.locator('#ready').click()));
      await expect(pages[0].locator('#startGame')).toBeEnabled();
      await pages[0].locator('#startGame').click();
      await waitForPhase(pages, PHASE_LABELS.ROLE, 20_000);
      const roleState = await waitForGameState(traces[0], 'ROLE_ASSIGNMENT');
      expect(roleState.players.every(player => player.role == null)).toBeTruthy();
      await confirmAllRoles(pages);
      await waitForPhase(pages, PHASE_LABELS.NIGHT, 20_000);
      await waitForGameState(traces[0], 'NIGHT', 0, 25_000);
      await waitForPhase(pages, PHASE_LABELS.DAY, PHASE_WAIT_TIMEOUT);
      await waitForGameState(traces[0], 'DAY_DISCUSSION', 0, PHASE_WAIT_TIMEOUT);
      const roles = await Promise.all(pages.map(async page =>
        (await page.locator('#gameRoleLabel').textContent()).trim()
      ));
      assertRoleAssignments(roles, 6);
      await captureScenarioScreenshot(pages[0], artifactDirectory, 'six-player-role-assignment');

      const mafiaIndexes = roles.flatMap((role, index) =>
        role === ROLE_LABELS.MAFIA ? [index] : []
      );
      const spyIndexes = roles.flatMap((role, index) =>
        role === ROLE_LABELS.SPY ? [index] : []
      );
      const citizenIndexes = roles.flatMap((role, index) =>
        role === ROLE_LABELS.CITIZEN ? [index] : []
      );
      const observerIndex = roles.findIndex(role => role === ROLE_LABELS.DOCTOR);
      observer = pages[observerIndex];
      expect(observerIndex).toBeGreaterThanOrEqual(0);
      hostVideo = videoCandidates[observerIndex];
      const observerTrace = traces[observerIndex];
      expect(mafiaIndexes).toHaveLength(1);
      expect(spyIndexes).toHaveLength(1);
      expect(citizenIndexes).toHaveLength(1);

      await waitForPhase([observer], PHASE_LABELS.NOMINATION, 75_000);
      const nomination = await waitForGameState(observerTrace, 'NOMINATION_VOTE');
      await delay(Math.max(0, nomination.phaseEndsAt - Date.now() - 200));
      const sentAt = Date.now();
      await Promise.all(citizenIndexes.map((index, position) =>
        sendRawRoomFrame(pages[index], roomUrl, 'game', {
          targetUserId: userIds[mafiaIndexes[position]]
        })
      ));
      expect(sentAt).toBeGreaterThanOrEqual(nomination.phaseEndsAt - 1500);
      const phaseAfterNomination = await waitForOneOfPhases(
        [observer], [PHASE_LABELS.NIGHT, PHASE_LABELS.DEFENSE, PHASE_LABELS.EXECUTION], 20_000
      );
      if (phaseAfterNomination !== PHASE_LABELS.NIGHT) {
        await waitForPhase([observer], PHASE_LABELS.NIGHT, 55_000);
      }

      const night = await waitForGameState(observerTrace, 'NIGHT', 1);
      expect(night.phaseEndsAt - Date.now()).toBeGreaterThan(27_000);
      const returningMafia = mafiaIndexes[0];
      const departingSpy = spyIndexes[0];
      await submitNightActionForPage(pages[returningMafia], userIds[citizenIndexes[0]]);
      await pages[returningMafia].close();
      const earlyDisconnectAt = Date.now();
      const returnPage = await contexts[returningMafia].newPage();
      await returnPage.goto(roomUrl);
      await expect(returnPage.locator('#gamePanel')).toBeVisible({ timeout: 8_000 });
      await expect(returnPage.locator('#chatConnectionStatus')).toHaveText('연결됨', {
        timeout: 8_000
      });
      expect(Date.now() - earlyDisconnectAt).toBeLessThan(30_000);
      expect(Date.now()).toBeLessThan(night.phaseEndsAt);

      await submitNightActionForPage(pages[departingSpy], userIds[citizenIndexes[0]]);
      await pages[departingSpy].close();
      const lateDisconnectAt = Date.now();
      const departureState = await waitUntil(
        () => observerTrace.gameStates.find(state =>
          state.players.some(player =>
            Number(player.userId) === userIds[departingSpy] && !player.alive
          )
        ),
        40_000,
        'departed player removal after reconnect grace'
      );
      expect(Date.now() - lateDisconnectAt).toBeGreaterThanOrEqual(29_000);
      const spectatorPage = await contexts[departingSpy].newPage();
      await spectatorPage.goto(roomUrl);
      const spectatorAliveSummary = spectatorPage.locator('#roomAliveSummary');
      await expect(spectatorAliveSummary).toBeVisible({ timeout: 8_000 });
      await expect(spectatorAliveSummary).toHaveText(/^생존 \d+명$/, { timeout: 8_000 });
      await expect(spectatorPage.locator('#chatConnectionStatus')).toHaveText('연결됨', {
        timeout: 8_000
      });
      await expect(spectatorPage.locator('#submitNightAction')).toBeDisabled();

      const nextDay = await waitUntil(
        () => observerTrace.gameStates.find(state =>
          state.gameId === night.gameId &&
          state.gameNumber === night.gameNumber &&
          state.phase === 'DAY_DISCUSSION' &&
          state.phaseSequence > night.phaseSequence &&
          state.stateVersion >= departureState.stateVersion
        ),
        45_000,
        'next day game state after reconnect grace expiration'
      );
      const alive = userId => nextDay.players.find(player =>
        Number(player.userId) === userId
      )?.alive;
      expect(alive(userIds[returningMafia])).toBe(true);
      expect(alive(userIds[departingSpy])).toBe(false);
      expect(alive(userIds[citizenIndexes[0]])).toBe(false);
      expect(alive(userIds[observerIndex])).toBe(true);
      await captureScenarioScreenshot(observer, artifactDirectory, 'reconnect-grace-result');
      await test.info().attach('reconnect-functional-result', { body: JSON.stringify({ status: 'PASS',
        observerIndex, returningMafiaAlive: alive(userIds[returningMafia]),
        departingSpyAlive: alive(userIds[departingSpy]), citizenAlive: alive(userIds[citizenIndexes[0]]),
        observerAlive: alive(userIds[observerIndex]) }), contentType: 'application/json' });
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      await finalizeScenarioEvidence({ page: observer || pages[0], video: hostVideo, contexts,
        directory: artifactDirectory, fileName: 'deadline-reconnect.webm', primaryError });
    }
  });
}
