import { readFile, writeFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROFILE_DEFINITIONS } from '../../test/e2e/qa-profile-config.js';

function definitionFor(profile) {
  if (!Object.hasOwn(PROFILE_DEFINITIONS, profile)) throw new Error(`Unsupported QA profile: ${profile}`);
  return PROFILE_DEFINITIONS[profile];
}

function validRunId(runId, definition) {
  return typeof runId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(runId) &&
    runId.length <= definition.maxRunIdLength;
}

function allowedRepairPath(file, cause) {
  if (typeof file !== 'string' || !file || file.includes('\\') ||
      file.startsWith('/') || file.split('/').some(part => !part || part === '.' || part === '..')) return false;
  if (cause === 'application') {
    return file.startsWith('src/main/') && !file.startsWith('src/main/resources/db/') &&
      !/^src\/main\/resources\/application[^/]*\.(?:properties|ya?ml)$/.test(file);
  }
  if (cause === 'test') return file.startsWith('test/') || file.startsWith('src/test/');
  return cause === 'qa-script' &&
    (file.startsWith('scripts/qa/') || file.startsWith('docs/QA_scripts/'));
}

export function evaluateRepairDecision(input = {}) {
  const definition = definitionFor(input.profile);
  if (!Number.isInteger(input.repairCount) || input.repairCount < 0) {
    throw new Error('repairCount must be a non-negative integer.');
  }
  if (!validRunId(input.runId, definition)) {
    throw new Error('A valid finalized QA run ID is required.');
  }
  const result = {
    profile: input.profile, baseProfile: definition.baseProfile, runId: input.runId,
    action: 'STOP', applicationSourceModificationAllowed: false,
    maxRepairAttempts: definition.maxRepairAttempts, nextRepairAttempt: null,
    cause: input.cause, files: input.files ?? [], reason: ''
  };
  const stop = (reason, action = 'STOP') => ({ ...result, action, reason });
  const investigate = reason => stop(reason, 'INVESTIGATE');
  if (!definition.selfHealing) return stop('The selected standard QA profile does not permit self-healing.');
  if (input.verdict === 'PASS') {
    return input.completeScope === true && input.cleanupComplete === true
      ? stop('The complete profile passed; no repair is needed.', 'COMPLETE')
      : stop('A partial run or incomplete cleanup cannot complete self-healing.', 'BLOCKED');
  }
  if (input.verdict !== 'FAIL' || input.testFailure !== true) {
    return stop('Only an actual test failure can trigger a repair; environment or evidence blocks cannot.', 'BLOCKED');
  }
  if (input.cleanupComplete !== true) return stop('Finalize owned-resource cleanup and the attempt report before repairing.', 'BLOCKED');
  if (input.cause === 'environment') {
    return stop('Resolve or document the environment prerequisite; do not consume an application repair for an environment block.', 'BLOCKED');
  }
  if (input.repairCount >= definition.maxRepairAttempts) return stop('The repair budget is exhausted.');
  if (input.completeScope !== true) return investigate('Restore and verify the unchanged complete base-profile scope, then continue diagnosis.');
  if (!['application', 'test', 'qa-script'].includes(input.cause) || input.confirmed !== true) {
    return investigate('Continue root-cause analysis and submit a confirmed application, test, or QA-script defect before editing.');
  }
  if (input.preservesTestContract !== true) {
    return investigate('Find a repair that preserves assertions, required cases, timing, scope, and evidence gates.');
  }
  if (typeof input.failureSignature !== 'string' || !input.failureSignature.trim() ||
      !Array.isArray(input.previousFailureSignatures ?? []) ||
      (input.previousFailureSignatures ?? []).some(signature => typeof signature !== 'string') ||
      !Array.isArray(input.evidencePaths) || !input.evidencePaths.length ||
      input.evidencePaths.some(file => typeof file !== 'string' || !file.trim())) {
    return investigate('Continue diagnosis and attach the failure signature and actual evidence paths.');
  }
  if ((input.previousFailureSignatures ?? []).includes(input.failureSignature) && input.newEvidence !== true) {
    return investigate('The failure signature repeated; compare the new run and focused-verification evidence with prior repairs before deciding again.');
  }
  if (!Array.isArray(input.files) || !input.files.length ||
      input.files.some(file => !allowedRepairPath(file, input.cause))) {
    return investigate('Identify repair files inside the confirmed defect scope; database/runtime configuration changes are excluded.');
  }
  return {
    ...result, action: 'REPAIR', nextRepairAttempt: input.repairCount + 1,
    applicationSourceModificationAllowed: input.cause === 'application',
    reason: 'Apply the confirmed minimal repair, then run focused continuation from the failed scope through every remaining eligible stage. If it fails, reassess with the new evidence and use another repair from the same profile-wide pool when eligible; after it passes, restart the complete profile from the beginning under a fresh run ID.'
  };
}

export function summarizeSelfHealing(session = {}) {
  const definition = definitionFor(session.profile);
  if (!definition.selfHealing) throw new Error('A session summary requires a self-healing profile.');
  const attempts = session.attempts ?? [];
  const repairs = session.repairs ?? [];
  if (!Array.isArray(attempts) || !Array.isArray(repairs) ||
      !attempts.length || repairs.length > definition.maxRepairAttempts ||
      attempts.length > definition.maxRepairAttempts + 1 ||
      attempts.length > repairs.length + 1 ||
      new Set(attempts.map(attempt => attempt.runId)).size !== attempts.length ||
      attempts.some(attempt => !validRunId(attempt.runId, definition) || !attempt.reportPath ||
        !['PASS', 'FAIL', 'BLOCKED', 'PARTIAL', 'NOT RUN'].includes(attempt.verdict))) {
    throw new Error('Preserve every finalized attempt and repair within the shared profile-wide budget.');
  }
  const repairGroups = [];
  let lastAttemptIndex = -1;
  for (let index = 0; index < repairs.length; index++) {
    const repair = repairs[index];
    const decision = repair.decision;
    const attemptIndex = attempts.findIndex(attempt => attempt.runId === decision?.runId);
    if (attemptIndex < 0 || (attemptIndex !== lastAttemptIndex && attemptIndex !== lastAttemptIndex + 1)) {
      throw new Error('Repairs must stay in attempt order and cannot skip a complete attempt.');
    }
    if (attemptIndex !== lastAttemptIndex) {
      repairGroups.push({ attemptIndex, repairs: [] });
      lastAttemptIndex = attemptIndex;
    }
    const attempt = attempts[attemptIndex];
    if (attempt.verdict !== 'FAIL' || attempt.completeScope !== true ||
        attempt.cleanupComplete !== true || decision?.action !== 'REPAIR' ||
        decision.profile !== session.profile || decision.runId !== attempt.runId ||
        decision.baseProfile !== definition.baseProfile || decision.maxRepairAttempts !== definition.maxRepairAttempts ||
        !Array.isArray(decision.files) || !decision.files.length ||
        decision.files.some(file => !allowedRepairPath(file, decision.cause)) ||
        decision.applicationSourceModificationAllowed !== (decision.cause === 'application') ||
        decision.nextRepairAttempt !== index + 1 ||
        !repair.diffPath || !repair.verificationPath) {
      throw new Error('Every rerun must follow an allowed repair with a preserved diff and focused verification.');
    }
    repairGroups.at(-1).repairs.push(repair);
  }
  for (const group of repairGroups) {
    const nextAttempt = attempts[group.attemptIndex + 1];
    for (let index = 0; index < group.repairs.length; index++) {
      const repair = group.repairs[index];
      const anotherRepairForSameAttempt = index < group.repairs.length - 1;
      if (anotherRepairForSameAttempt) {
        if (repair.toRunId || repair.verificationStatus !== 'FAIL') {
          throw new Error('A failed focused verification may lead to another repair for the same attempt only.');
        }
      } else if (nextAttempt) {
        if (repair.toRunId !== nextAttempt.runId || repair.verificationStatus !== 'PASS') {
          throw new Error('A full rerun requires passing focused verification and the next run ID.');
        }
      } else if (repair.toRunId || !['PASS', 'FAIL', 'BLOCKED', 'NOT RUN'].includes(repair.verificationStatus)) {
        throw new Error('A terminal repair cannot claim a rerun and must preserve its verification status.');
      }
    }
  }
  const latest = attempts.at(-1);
  const status = latest.verdict === 'PASS' &&
    (latest.completeScope !== true || latest.cleanupComplete !== true) ? 'BLOCKED' : latest.verdict;
  return {
    profile: session.profile, baseProfile: definition.baseProfile, status,
    healed: status === 'PASS' && repairs.length > 0,
    initialVerdict: attempts[0].verdict, finalRunId: latest.runId,
    repairCount: repairs.length, maxRepairAttempts: definition.maxRepairAttempts,
    attempts, repairs
  };
}

export function renderSelfHealingReport(summary) {
  const causes = { application: '애플리케이션', test: '테스트 코드', 'qa-script': 'QA 스크립트' };
  const rows = summary.attempts.map((attempt, index) =>
    `| ${index + 1} | ${attempt.runId} | ${attempt.verdict} | ${attempt.reportPath} |`).join('\n');
  const fixes = summary.repairs.map((repair, index) =>
    `${index + 1}. 원인: ${causes[repair.decision.cause]}; 수정 파일: ${repair.decision.files.join(', ')}; 변경 내역: ${repair.diffPath}; 검증 결과: ${repair.verificationStatus}; 검증 기록: ${repair.verificationPath}`).join('\n');
  return `# QA 자동 수정 결과\n\n- 선택 프로필: ${summary.profile}\n- 기준 프로필: ${summary.baseProfile}\n- 최종 결과: ${summary.status}\n- 자동 수정 후 통과: ${summary.healed ? '예' : '아니오'}\n- 최초 결과: ${summary.initialVerdict}\n- 수정 횟수: ${summary.repairCount}/${summary.maxRepairAttempts} (프로필 통합 한도)\n\n각 실행의 결과는 아래 보고서에 별도로 보존됩니다. 최종 실행의 통과는 이전 실패를 덮어쓰지 않습니다.\n\n| 시도 | 실행 ID | 결과 | 보고서 |\n|---|---|---|---|\n${rows}\n\n## 수정 이력\n\n${fixes || '자동 소스 수정이 수행되지 않았습니다.'}\n`;
}

async function artifactPath(file, projectRoot) {
  if (typeof file !== 'string' || !file) throw new Error('An artifact path is required.');
  const workspaceRoot = path.resolve(projectRoot);
  const root = await realpath(path.join(workspaceRoot, 'output', 'test_output'));
  const resolved = path.resolve(workspaceRoot, file);
  const parent = await realpath(path.dirname(resolved));
  const relative = path.relative(root, path.join(parent, path.basename(resolved)));
  if (!/^\d{4}-\d{2}-\d{2}[\\/][^\\/]+[\\/]/.test(relative) || relative.split(/[\\/]/).includes('..')) {
    throw new Error('Artifacts must stay under output/test_output/YYYY-MM-DD/<test-name>/.');
  }
  return resolved;
}

async function verifyEvidence(files, projectRoot) {
  for (const file of files) {
    const resolved = await artifactPath(file, projectRoot);
    const actual = await realpath(resolved);
    if (path.relative(actual, resolved) !== '' || !(await stat(actual)).isFile()) throw new Error(`Invalid evidence artifact: ${file}`);
  }
}

export async function runSelfHealingCommand(args, { projectRoot = process.cwd() } = {}) {
  try {
    const [command, inputPath, outputPath, reportPath] = args;
    if (!['decision', 'summary'].includes(command) || !inputPath || !outputPath || args.length > 4 ||
        (command === 'decision' && reportPath)) {
      throw new Error('Usage: node scripts/qa/self-healing.mjs decision|summary <input.json> <output.json> [summary.md]');
    }
    await verifyEvidence([inputPath], projectRoot);
    const input = JSON.parse(await readFile(await artifactPath(inputPath, projectRoot), 'utf8'));
    let result;
    if (command === 'decision') {
      result = evaluateRepairDecision(input);
      if (result.action === 'REPAIR') await verifyEvidence(input.evidencePaths, projectRoot);
    } else {
      for (const repair of input.repairs ?? []) {
        await verifyEvidence([repair.decisionPath], projectRoot);
        repair.decision = JSON.parse(await readFile(await artifactPath(repair.decisionPath, projectRoot), 'utf8'));
      }
      result = summarizeSelfHealing(input);
      await verifyEvidence(result.attempts.map(attempt => attempt.reportPath), projectRoot);
      await verifyEvidence(result.repairs.flatMap(repair => [repair.decisionPath, repair.diffPath, repair.verificationPath]), projectRoot);
    }
    await writeFile(await artifactPath(outputPath, projectRoot), `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    if (reportPath) await writeFile(await artifactPath(reportPath, projectRoot), renderSelfHealingReport(result), { flag: 'wx' });
    const message = `${result.action ?? result.status}: ${result.reason ?? 'Self-healing session summary saved.'}\n`;
    const exitCode = command === 'decision'
      ? ({ REPAIR: 0, COMPLETE: 0, STOP: 1, BLOCKED: 2, INVESTIGATE: 4 }[result.action] ?? 2)
      : ({ PASS: 0, FAIL: 1, BLOCKED: 2, PARTIAL: 3, 'NOT RUN': 2 }[result.status] ?? 2);
    return { result, exitCode, stdout: message, stderr: '' };
  } catch (error) {
    return {
      result: null,
      exitCode: 2,
      stdout: '',
      stderr: `Self-healing evaluation failed: ${error.message}\n`
    };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runSelfHealingCommand(process.argv.slice(2)).then(execution => {
    if (execution.stdout) process.stdout.write(execution.stdout);
    if (execution.stderr) process.stderr.write(execution.stderr);
    process.exitCode = execution.exitCode;
  });
}
