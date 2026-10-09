import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROFILE_DEFINITIONS } from '../../test/e2e/qa-profile-config.js';

function makeCase(id, title = id) {
  return { id, title };
}

export function expectedPlaywrightCases({ profile, stage, playerCounts, capacity } = {}) {
  const definition = PROFILE_DEFINITIONS[profile];
  if (!definition) throw new Error(`Unsupported QA profile: ${profile}`);
  if (!['core', 'ui'].includes(stage)) throw new Error(`Unsupported Playwright stage: ${stage}`);

  const counts = (playerCounts?.length ? playerCounts : definition.playerCounts).map(Number);
  const cases = [];
  if (stage === 'core') {
    for (const count of counts) {
      cases.push(makeCase(
        `MVP ${count}인 핵심 게임 흐름 › 인증부터 한 사이클까지 동기화 검증`
      ));
    }
    if (definition.runExtendedScenarios && counts.includes(6)) {
      cases.push(makeCase('closing a waiting-room tab changes six players to the five-player role threshold'));
      cases.push(makeCase('browser deadline, reconnect grace, and expired night action'));
    }
  } else {
    if (definition.runChatScroll) {
      cases.push(makeCase('waiting room omits the standalone game panel and chat scrolls without growing the page'));
    }
    const selectedCapacity = Number(capacity ?? definition.uiCapacity);
    cases.push(makeCase(`waiting and started room layout (${selectedCapacity} players)`));
  }
  return cases;
}

function isFileSuiteTitle(title) {
  return typeof title === 'string' && /(?:^|[\\/])[^\\/]+\.spec\.[cm]?js$/.test(title);
}

function collectReportCases(report) {
  const cases = [];
  function visitSuite(suite, parents = []) {
    const nextParents = suite.title && !isFileSuiteTitle(suite.title)
      ? [...parents, suite.title]
      : parents;
    for (const spec of suite.specs ?? []) {
      const id = [...nextParents, spec.title].filter(Boolean).join(' › ');
      for (const test of spec.tests ?? []) {
        const attempts = Array.isArray(test.results) ? test.results : [];
        const result = attempts.at(-1);
        const firstFailure = attempts.find(attempt => ['failed', 'timedOut'].includes(attempt.status));
        cases.push({
          id,
          title: spec.title,
          status: firstFailure?.status ?? result?.status ?? 'interrupted',
          expectedStatus: test.expectedStatus ?? 'passed',
          projectName: test.projectName ?? '',
          retryCount: Math.max(0, attempts.length - 1)
        });
      }
    }
    for (const child of suite.suites ?? []) visitSuite(child, nextParents);
  }
  for (const suite of report.suites ?? []) visitSuite(suite);
  return cases;
}

export function evaluatePlaywrightResults({
  report,
  profile,
  stage,
  playerCounts,
  capacity,
  suiteExitCode = 0
} = {}) {
  const definition = PROFILE_DEFINITIONS[profile];
  if (!definition) throw new Error(`Unsupported QA profile: ${profile}`);
  const counts = (playerCounts?.length ? playerCounts : definition.playerCounts).map(Number);
  const expected = expectedPlaywrightCases({ profile, stage, playerCounts: counts, capacity });
  const actual = collectReportCases(report ?? { suites: [] });
  const expectedIds = new Set(expected.map(test => test.id));
  const actualById = new Map();
  for (const result of actual) {
    if (expectedIds.has(result.id)) {
      const matches = actualById.get(result.id) ?? [];
      matches.push(result);
      actualById.set(result.id, matches);
    }
  }

  const missing = expected.filter(test => !actualById.has(test.id)).map(test => test.id);
  const duplicates = [...actualById.entries()]
    .filter(([, results]) => results.length !== 1)
    .map(([id]) => id);
  const requiredResults = expected.flatMap(test => actualById.get(test.id) ?? []);
  const failed = requiredResults.filter(result => ['failed', 'timedOut'].includes(result.status));
  const skipped = requiredResults.filter(result => result.status === 'skipped');
  const interrupted = requiredResults.filter(result => !['passed', 'failed', 'timedOut', 'skipped'].includes(result.status));
  const retried = requiredResults.filter(result => result.retryCount > 0);
  const invalidExpectations = requiredResults.filter(result => result.expectedStatus !== 'passed');
  const defaultCapacity = definition.uiCapacity;
  const completeScope = counts.length === definition.playerCounts.length &&
    counts.every((count, index) => count === definition.playerCounts[index]) &&
    (stage !== 'ui' || Number(capacity ?? defaultCapacity) === defaultCapacity);
  const runnerErrors = report?.errors ?? [];

  let status = 'PASS';
  let reason = '모든 필수 사례가 정확히 한 번 실행되어 통과했습니다.';
  if (failed.length > 0 || Number(suiteExitCode) !== 0 || runnerErrors.length > 0) {
    status = 'FAIL';
    reason = failed.length > 0
      ? '필수 사례 중 실패 또는 시간 초과가 있습니다.'
      : 'Playwright suite 또는 전역 runner가 실패했습니다.';
  } else if (missing.length > 0 || skipped.length > 0 || interrupted.length > 0 || duplicates.length > 0 ||
      retried.length > 0 || invalidExpectations.length > 0) {
    status = 'BLOCKED';
    reason = '필수 사례가 누락·건너뜀·중단되었거나 중복 보고되었습니다.';
  } else if (!completeScope) {
    status = 'PARTIAL';
    reason = '선택 프로필의 전체 기본 범위가 아닌 부분 조사 실행입니다.';
  }

  return {
    status,
    profile,
    stage,
    completeScope,
    reason,
    expectedCount: expected.length,
    passedCount: requiredResults.filter(result => result.status === 'passed').length,
    expected,
    actual: requiredResults,
    missing,
    skipped,
    interrupted,
    failed,
    duplicates,
    retried,
    invalidExpectations,
    runnerErrorCount: runnerErrors.length,
    suiteExitCode: Number(suiteExitCode)
  };
}

function parseArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index];
    if (!item.startsWith('--')) throw new Error(`Unexpected argument: ${item}`);
    const key = item.slice(2);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for --${key}`);
    parsed[key] = value;
    index += 1;
  }
  return parsed;
}

export async function verifyPlaywrightReport({
  reportPath,
  outputPath,
  profile,
  stage,
  playerCounts,
  capacity,
  suiteExitCode
}) {
  let report;
  let inputError = null;
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8'));
  } catch (error) {
    inputError = error.message;
  }
  const result = report
    ? evaluatePlaywrightResults({ report, profile, stage, playerCounts, capacity, suiteExitCode })
    : {
      status: 'BLOCKED', profile, stage, completeScope: false,
      reason: `Playwright 구조화 결과를 읽을 수 없습니다: ${inputError}`,
      expectedCount: 0, passedCount: 0, expected: [], actual: [], missing: [],
      skipped: [], interrupted: [], failed: [], duplicates: [], runnerErrorCount: 0,
      suiteExitCode: Number(suiteExitCode)
    };
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  return result;
}

function exitCodeForStatus(status) {
  return { PASS: 0, FAIL: 1, BLOCKED: 2, PARTIAL: 3 }[status] ?? 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const result = await verifyPlaywrightReport({
      reportPath: options.report,
      outputPath: options.output,
      profile: options.profile,
      stage: options.stage,
      playerCounts: String(options.counts ?? '').split(',').filter(Boolean).map(Number),
      capacity: options.capacity ? Number(options.capacity) : undefined,
      suiteExitCode: Number(options['suite-exit-code'] ?? 0)
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = exitCodeForStatus(result.status);
  } catch (error) {
    process.stderr.write(`Playwright result verification failed: ${error.message}\n`);
    process.exitCode = 2;
  }
}
