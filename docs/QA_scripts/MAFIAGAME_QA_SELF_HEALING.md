# MAFIAGAME QA Self-Healing Profiles

This runbook extends the shared [QA execution procedure](MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md). Codex diagnoses the actual failure, applies the source patch, performs focused verification, and orchestrates a new complete QA attempt. `scripts/qa/self-healing.mjs` evaluates repair eligibility and preserves a session summary; it does not generate patches. Selecting a Playwright profile alone selects test scope, while the Codex QA runbook supplies the automatic repair workflow.

## Selection and scope

| Number | Profile name | Base profile | Repair policy |
|---|---|---|---|
| 1 | `smoke` | Smoke | Report application defects and stop |
| 2 | `regression` | Regression | Report application defects and stop |
| 3 | `full` | Full | Report application defects and stop |
| 4 | `smoke-self-healing` | Exactly profile 1 | Diagnose and automatically repair confirmed source defects |
| 5 | `regression-self-healing` | Exactly profile 2 | Diagnose and automatically repair confirmed source defects |
| 6 | `full-self-healing` | Exactly profile 3 | Diagnose and automatically repair confirmed source defects |

`test/e2e/qa-profiles.json` defines the order, scope, estimates, and repair budget. The self-healing variant preserves every base-profile player count, replay, extension, UI, phase timing, trace, screenshot, native video, timeout, and required-case gate. The profile loader rejects scope drift. Full Self Healing must retain Full discovery and exhaustive representative checks, not a reduced investigation subset.

All three self-healing profiles allow at most **3 repair attempts**, so a successful session can contain the initial complete QA attempt plus up to 3 complete reruns. Diagnosis and repair time are additional to the base estimate. A failed focused verification also consumes a repair attempt. Never loop indefinitely or silently reset the budget.

For a new QA execution request without a profile, offer all six choices before DB checks, builds, tests, or server startup. An explicit choice of 4, 5, or 6 authorizes the bounded source-repair workflow; do not ask again before each confirmed repair. Creating these profiles is not an instruction to execute QA now.

## Attempt lifecycle

1. Initialize a session under `output/test_output/<fixed-date>/qa-self-healing-<session-id>/`. Record the selected profile, base profile, `outputDate`, initial workspace changes, budget, and every attempt ID. Retain `$qaSelfHealingOutputDate` as that fixed date, restoring it from the session after each fresh configuration block and before output initialization. Preserve existing user changes and never use a whole-tree reset or restore.
2. Run the complete selected profile through the shared preflight, Java, JavaScript, release-coverage, discovery where required, core, UI, native-video, cleanup, and Korean-report procedure. Use one worker and a fresh `E2E_RUN_ID` for every attempt. Carry the session's fixed date into each attempt; regenerate run IDs and reset stage state, stop flags, server/process ownership, account lists, and exit codes. Keep the requested profile, counts, capacity, phase timing, and evidence settings unchanged.
3. On the first real test failure, stop later suites. Preserve logs, JUnit/TAP/Playwright structured results, stack, failed case ID, expected/actual values, server evidence, and all video artifacts already produced. Finalize cleanup of this attempt's accounts and owned processes and save its Korean report before any repair. A prerequisite block or incomplete evidence remains `BLOCKED`/`NOT RUN`; it is not an application bug.
4. Correlate the failure with test code and `src/main/**`. Classify it as `application`, `test`, `qa-script`, `environment`, or `unknown`. Record reproduction, causal explanation, confidence, actual evidence paths, and proposed files. Set `confirmed=true` only when those artifacts and code establish the cause. Unknown causes, environment failures, missing evidence, incomplete cleanup, and partial-profile investigations stop automatic repair.
5. Save a triage JSON and run the repair-decision helper below. Read both its exit code and `action`; only `REPAIR`/exit `0` permits an edit. `COMPLETE` means a complete attempt has already passed. `STOP` or `BLOCKED` means preserve the current result, report the reason, and end the session.
6. When eligible, automatically apply the smallest correction to the confirmed files. For `application`, edit relevant Java, templates, CSS, JS, or mapper source under `src/main/**`. For confirmed test/harness defects, fix the responsible tests or QA script. Preserve assertions, expected behavior, required cases, counts, timing, and evidence gates. Never fix a failure by skipping a test, reducing scope, inflating timeouts, deleting assertions, replacing real results, or accepting invalid video.
7. Record the before/after source hashes and the exact repair diff without exposing secrets. Compare the actual changed-file list against the decision's file list and initial workspace changes. Do not discard unrelated edits. Database migrations, runtime datasource/credential configuration, DB service changes, schema/data/history edits, broad refactoring, dependency upgrades, and Git commit/push are outside automatic repair.
8. Run the smallest relevant regression against the changed behavior, with logs in the session directory. If focused verification fails or is blocked, preserve its result and the patch as a terminal repair and stop; do not claim success. If it passes, start a new complete attempt from step 2 under a fresh ID. A same failure signature with no new causal evidence stops another repair even when budget remains.
9. Stop when the complete profile passes, the repair budget is exhausted, the cause cannot be confirmed, verification/cleanup/evidence is blocked, or no progress is demonstrated. Save the session JSON and Korean summary. Each failed attempt retains its own `FAIL`; only a later complete attempt may give the session a repaired `PASS`.

## Repair decision artifacts

The following is a schema example. Replace all placeholders with the current attempt's observed values and real paths. `completeScope=true` on a failed attempt means its configured scope matched the entire base profile; fail-fast may leave later stages unexecuted. On a passing attempt it additionally requires the final case/evidence gates to confirm completion. `cleanupComplete=true` requires verified cleanup of every owned resource; `NOT RUN` is acceptable only for resources that never started.

```json
{
  "profile": "smoke-self-healing",
  "runId": "qa-20261007-120000-001",
  "repairCount": 0,
  "verdict": "FAIL",
  "testFailure": true,
  "completeScope": true,
  "cleanupComplete": true,
  "cause": "application",
  "confirmed": true,
  "preservesTestContract": true,
  "failureSignature": "<exact failed case plus causal stack signature>",
  "previousFailureSignatures": [],
  "newEvidence": false,
  "evidencePaths": [
    "output/test_output/<date>/qa-run-<run-id>/qa-failures.json"
  ],
  "files": ["src/main/<confirmed defective source file>"]
}
```

Run from the project root with paths inside the existing session directory:

```text
node scripts/qa/self-healing.mjs decision <session-directory>/triage-1.json <session-directory>/repair-decision-1.json
```

The helper refuses standard profiles, unconfirmed causes, blocks, exhausted budgets, repeated failures without new evidence, out-of-scope paths, and attempts that weaken the test contract. It verifies that repair evidence files actually exist under the required dated output tree. It writes with exclusive creation; use a distinct file name for every decision and preserve failures to write or read evidence as a block.

## Session summary

Keep `session.json` current after each finalized attempt and repair. Store these fields:

- `profile`: the selected self-healing profile.
- `outputDate`: the session's fixed `YYYY-MM-DD` output date, reused by every attempt even across midnight.
- `attempts`: ordered records with `runId`, final aggregated `verdict`, `completeScope`, `cleanupComplete`, and `reportPath`. The verdict comes from the shared final-verdict function and actual gates, not from a suite exit code alone.
- `repairs`: ordered records with `decisionPath`, `toRunId`, `diffPath`, `verificationPath`, and `verificationStatus`. A completed transition requires focused `PASS` and the next attempt's ID. If focused verification stops the workflow or the full rerun has not started, omit `toRunId` and record the terminal repair's real verification status. Preserve the diagnosis and causal confidence beside each decision.

After finalization, run:

```text
node scripts/qa/self-healing.mjs summary <session-directory>/session.json <session-directory>/self-healing-result.json <session-directory>/SELF_HEALING_REPORT.md
```

The helper verifies the repair chain, unique attempt IDs, budget, reports, diffs, and focused-verification evidence. A complete final `PASS` with successful cleanup can produce `healed=true`; a partial pass, unverified patch, missing artifact, or failed focused check cannot. The Korean report lists the initial verdict, every subsequent attempt, all repairs, and their evidence paths. Include the reproduction, diagnosis, confidence, modified-file purpose, focused checks, and remaining limitations in the individual Korean attempt/repair reports.
