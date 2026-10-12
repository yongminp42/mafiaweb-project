import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const java = (type, method) => `kr.or.mafia.mafiagame.${type}#${method}`;
const game = method => java('service.RoomGameServiceTest', method);
const presence = method => java('service.RoomPresenceServiceTest', method);
// These are execution requirements, not a substitute for the browser/production evidence.
export const RELEASE_CHECKS = Object.freeze([
  { id: 'TASK-01', java: [game('countsOnlyTheSubmittedMafiaActionWhenTheOtherMafiaDoesNothing'), game('oneSubmittedMafiaAttackIsResolvedAgainstTheDoctorsProtectionWhenTheOtherMafiaAbstains'), game('resolvesConcurrentNightActionsFromBothMafiaWithoutDroppingAnAction'), game('rejectsNightActionAtTheExactPhaseDeadlineWithoutRecordingIt')] },
  { id: 'TASK-02', java: [game('retriesFailedCompletionStatisticsWithoutPublishingAnIncompleteResult'), java('service.CompletionPublicationProbeTest', 'syncMustNotPublishFinishedResultsWhileStatisticsRetryIsPending'), java('service.GamePhaseSchedulerTest', 'retriesAFailedRoomCallbackWithoutBlockingAnotherRoomDeadline'), java('dao.MapperIntegrationTest', 'completedGameUpdatesEachAccountOnceEvenWhenTheResultIsReplayed')] },
  { id: 'TASK-03', java: [java('service.RoomGameRoomDeletionIntegrationTest', 'repeatedlyDeletesPersistedRoomsThroughFinalParticipantLeaveAfterGameStateWasCreated'), game('forgetsTheGameOnlyAfterTheRoomDeletionCoordinatorConfirmsDeletion'), presence('retriesEmptyRoomDeletionWhenDatabaseDeleteFails')] },
  { id: 'TASK-04', java: [presence('slowSettingsDatabaseWriteDoesNotBlockOtherRoomPresenceOperations'), presence('slowGameStartDoesNotBlockOtherRoomsAndAppliesDisconnectAfterCommit'), presence('slowFinishedRoomResetDoesNotBlockOtherRoomPresence'), presence('slowImmediateHostTransferDoesNotBlockOtherRoomsAndDefersSameRoomLeaves'), presence('slowScheduledHostTransferDoesNotBlockOtherRoomPresence')] },
  { id: 'TASK-05', js: ['orders public state within a game and accepts the next game identity', 'game UI keeps the newest buffered next-game role when an older response arrives later', 'game UI accepts a newer buffered role but ignores duplicates and conflicting game identities', 'future role buffering keeps the 30-second expiry and applies roles when public state arrives first', 'presence updates reject an older revision after the newest participant state'] },
  { id: 'TASK-06', js: ['player cards select game targets and allow private role memos throughout active games', 'finished game clears selected targets and room memos before the next game', 'night theme restores from a reconnect snapshot and resets on reconnect and forced leave'] },
  { id: 'TASK-07', js: ['room summaries and chat context reflect waiting, play, and eliminated states', 'chat marks eliminated participants with a dead state after game updates'], browser: 'room-layout: ready colors, in-game host/death priority' },
  { id: 'TASK-08', js: ['chat marks public, mafia, and dead messages with separate channel classes', 'chat renders system phase guidance as a distinct message'], browser: 'room-layout: mafia day/night/day palettes, desktop/mobile, reduced motion' },
  { id: 'TASK-09', java: [java('controller.RoomControllerTest', 'roomListKeepsOnlineUsersSeparateFromRoomParticipantCounts'), presence('sameUserInMultipleSessionsCountsAsOneParticipantAndSharesReadyState')], js: ['room list applies the server online player count', 'a delayed lobby snapshot cannot replace a newer live room state or online count'] },
  { id: 'TASK-10', java: [java('service.RoomGameChatPolicyTest', 'keepsNightAndDefenseChatPermissionsBasedOnTheAuthoritativePhaseAndRole'), java('service.RoomGameChatPolicyTest', 'keepsPrivateChannelRecipientsRestrictedToEligiblePrincipals'), java('service.RoomGameChatPolicyTest', 'neverAllowsPrivateChatDuringResultPersistenceRetry')] },
  { id: 'TASK-12', java: [presence('cancelsGameDepartureWhenThePlayerReconnectsWithinTheGracePeriod'), presence('rejoiningDuringCleanupGracePeriodCancelsRoomDeletion'), java('service.GamePhaseSchedulerTest', 'cancellingADeletedOldGameDoesNotCancelTheNextGameInTheSameRoom')] },
  { id: 'TASK-13', java: [java('service.RoomGameMessageServiceTest', 'syncResponsesResolveOnlyToTheRequestingSessionForAllPrivateGameStreams'), java('service.RoomGameMessageServiceTest', 'ordinaryGameStateDeliveryStillTargetsAllUserSessionsAndRoomBroadcastsStayPublic'), java('controller.ControllerDelegationTest', 'gameSyncKeepsTheRequestingWebSocketSession')] },
  { id: 'TASK-14', java: [presence('lobbySnapshotReturnsRoomSummaryAndOnlineCountWithoutBroadcastingItToEveryone'), presence('lobbySnapshotDoesNotPublishRoomStateOrBlockAnotherRoomsPresenceWrite')], js: ['room list discards a fetched card when its live count reaches zero first', 'a delayed lobby snapshot cannot replace a newer live room state or online count'] },
  { id: 'TASK-15', js: ['repeated same-phase refreshes reuse participant cards and target options', 'room list updates existing counts without rescanning cards and refreshes once for batched removals'] },
  { id: 'TASK-16', java: [java('controller.RoomControllerTest', 'roomDetailUsesLiveParticipantsInsteadOfDatabaseMembers'), game('usesTheMvpServerDurationsForEveryTimedPhase')] },
  { id: 'TASK-17', java: [java('controller.ControllerDelegationTest', 'websocketExceptionsAreConvertedToErrorPayloads')] }
]);
export const EXCLUDED_RELEASE_CHECKS = Object.freeze(['TASK-11']);

export function parseJUnit(xml) {
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  try {
    return [...dom.window.document.querySelectorAll('testcase')].map(test => ({
      key: `${test.getAttribute('classname') || test.parentElement.getAttribute('name')}#${test.getAttribute('name').replace(/\(\)$/, '')}`,
      status: test.querySelector('failure, error') ? 'FAIL' : test.querySelector('skipped') ? 'NOT RUN' : 'PASS'
    }));
  } finally { dom.window.close(); }
}

export function parseTap(tap) {
  const results = [];
  for (const line of tap.split(/\r?\n/)) {
    const match = line.match(/^(not ok|ok) \d+ - (.+?)(?:\s+# (SKIP|TODO)\b.*)?$/);
    if (match) results.push({ key: match[2], status: match[3] ? 'NOT RUN' : match[1] === 'ok' ? 'PASS' : 'FAIL' });
  }
  return results;
}

export function isCompleteTap(tap) {
  const lines = tap.split(/\r?\n/);
  const plans = lines.filter(line => /^1\.\.\d+(?:\s+#.*)?$/.test(line));
  const numbers = lines.flatMap(line => {
    const match = line.match(/^(?:not ok|ok) (\d+) - /);
    return match ? [Number(match[1])] : [];
  });
  if (plans.length !== 1 || lines.some(line => /^Bail out!/i.test(line))) return false;
  const planned = Number(plans[0].match(/^1\.\.(\d+)/)[1]);
  return planned > 0 && numbers.length === planned && new Set(numbers).size === planned &&
    numbers.every((number, index) => number === index + 1);
}

export function evaluateCoverage(javaResults, jsResults, checks = RELEASE_CHECKS) {
  const worst = records => {
    const index = new Map();
    const priority = { PASS: 0, 'NOT RUN': 1, FAIL: 2 };
    for (const record of records) {
      if (!index.has(record.key) || priority[record.status] > priority[index.get(record.key)]) index.set(record.key, record.status);
    }
    return index;
  };
  const javaIndex = worst(javaResults), jsIndex = worst(jsResults);
  return checks.map(check => {
    const missing = [], failed = [];
    for (const [required, index] of [[check.java || [], javaIndex], [check.js || [], jsIndex]]) {
      for (const key of required) {
        if (!index.has(key) || index.get(key) === 'NOT RUN') missing.push(key);
        else if (index.get(key) !== 'PASS') failed.push(key);
      }
    }
    return { id: check.id, status: failed.length ? 'FAIL' : missing.length ? 'NOT RUN' : 'PASS', missing, failed,
      browser: check.browser ? { scope: check.browser, status: 'NOT RUN', reason: 'Browser evidence is reported separately by the selected QA profile.' } : undefined };
  });
}

async function main() {
  const args = new Map();
  for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
  for (const name of ['--java-results', '--javascript-tap', '--output', '--since']) {
    if (!args.get(name)) throw new Error(`Missing ${name}`);
  }
  const since = Date.parse(args.get('--since'));
  if (!Number.isFinite(since)) throw new Error('Invalid --since execution timestamp');
  const javaDirectory = path.resolve(args.get('--java-results'));
  const javaResults = [];
  for (const file of await readdir(javaDirectory)) {
    if (!/^TEST-.*\.xml$/.test(file)) continue;
    const fullPath = path.join(javaDirectory, file);
    if ((await stat(fullPath)).mtimeMs < since - 2000) continue;
    javaResults.push(...parseJUnit(await readFile(fullPath, 'utf8')));
  }
  const tapPath = path.resolve(args.get('--javascript-tap'));
  if ((await stat(tapPath)).mtimeMs < since - 2000) throw new Error('JavaScript TAP output is stale');
  const tap = await readFile(tapPath, 'utf8');
  if (!isCompleteTap(tap)) throw new Error('JavaScript TAP output is incomplete, duplicated, or bailed out.');
  const checks = evaluateCoverage(javaResults, parseTap(tap));
  const status = checks.every(check => check.status === 'PASS') ? 'PASS' : 'FAIL';
  await writeFile(path.resolve(args.get('--output')), JSON.stringify({ status, since: args.get('--since'), checks,
    excluded: EXCLUDED_RELEASE_CHECKS, note: 'Common regression execution only; browser and production verification require separate evidence.' }, null, 2), { flag: 'wx' });
  for (const check of checks) console.log(`${check.id}: ${check.status}${check.missing.length ? ` missing/skipped: ${check.missing.join(', ')}` : ''}${check.failed.length ? ` failed: ${check.failed.join(', ')}` : ''}`);
  process.exitCode = status === 'PASS' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
