# MAFIAGAME QA Self-Healing Profiles

This runbook extends the shared [QA execution procedure](MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md). Codex diagnoses the actual failure, applies the source patch, performs focused verification, and orchestrates a new complete QA attempt. `scripts/qa/self-healing.mjs` evaluates repair eligibility and preserves a session summary; it does not generate patches. Selecting a Playwright profile alone selects test scope, while the Codex QA runbook supplies the automatic repair workflow.

## Selection and scope

All UI repairs in choices 4-6 must follow the images and PDF files under the repository-root `design/` directory, using the same reference policy as choices 1-3. Inspect the matching page/state/viewport reference before proposing a repair and record image paths and PDF paths/page numbers in the triage and Korean report. Compare conflicting visual assertions with the reference and the actual server-rendered page before classifying the defect. Do not redesign UI to satisfy outdated test expectations; only correct confirmed outdated visual expectations while preserving functional behavior, required cases, timing, scope, and video gates. Missing or conflicting references require user clarification before choosing a design and must not be treated as an application repair.

| Number | Profile name | Base profile | Repair policy |
|---|---|---|---|
| 1 | `smoke` | Smoke | Report application defects and stop |
| 2 | `regression` | Regression | Report application defects and stop |
| 3 | `full` | Full | Report application defects and stop |
| 4 | `smoke-self-healing` | Exactly profile 1 | Continue after failures until a complete PASS or the shared 10-repair pool is exhausted |
| 5 | `regression-self-healing` | Exactly profile 2 | Continue after failures until a complete PASS or the shared 14-repair pool is exhausted |
| 6 | `full-self-healing` | Exactly profile 3 | Continue after failures until a complete PASS or the shared 22-repair pool is exhausted |

`test/e2e/qa-profiles.json` defines the order, scope, estimates, and repair budget. The self-healing variant preserves every base-profile player count, replay, extension, UI, phase timing, trace, screenshot, native video, timeout, and required-case gate. The profile loader rejects scope drift. Full Self Healing must retain Full discovery and exhaustive representative checks, not a reduced investigation subset.

Every repair consumes one attempt from a single profile-wide pool. There are no per-stage quotas, so repairs can be concentrated in one part of the workflow as long as the total remains within the selected profile's limit. The pool size is calculated at two attempts for each coverage group: three shared groups (preflight, common checks, and evidence verification), one group for each required core case, and one group for the entire UI suite. Full adds two core scenario groups; replay stays inside its parent core case. This gives profile 4 a shared limit of **10 repairs** (at most 11 complete attempts), profile 5 **14 repairs** (at most 15 complete attempts), and profile 6 **22 repairs** (at most 23 complete attempts). A failed focused verification also consumes one attempt from this same pool. Diagnosis and repair time are additional to the base estimate. A failed test must not end a self-healing session while its repair pool has capacity: continue investigating and repairing until a complete profile PASS or pool exhaustion. Do not reset the selected profile's budget.

For a new QA execution request without a profile, offer all six choices before DB checks, builds, tests, or server startup. An explicit choice of 4, 5, or 6 authorizes the bounded source-repair workflow; do not ask again before each confirmed repair. Creating these profiles is not an instruction to execute QA now.

## Attempt lifecycle

1. Initialize a session under `output/test_output/<fixed-date>/qa-self-healing-<session-id>/`. Record the selected profile, base profile, `outputDate`, initial workspace changes, budget, and every attempt ID. Retain `$qaSelfHealingOutputDate` as that fixed date, restoring it from the session after each fresh configuration block and before output initialization. Preserve existing user changes and never use a whole-tree reset or restore.
2. Run the complete selected profile through the shared preflight, Java, JavaScript, release-coverage, discovery where required, core, UI, native-video, cleanup, and Korean-report procedure. Use one worker and a fresh `E2E_RUN_ID` for every attempt. Carry the session's fixed date into each attempt; regenerate run IDs and reset stage state, failure-observation state, server/process ownership, account lists, and exit codes. Keep the requested profile, counts, capacity, phase timing, and evidence settings unchanged.
3. On the first real test failure, preserve its evidence and continue every remaining case in each started suite and every later stage whose own prerequisites pass. JavaScript continues after Java FAIL; coverage runs only with the required current-run Java and complete TAP evidence; discovery, core, and UI continue when their independent prerequisites pass. A core FAIL or video failure does not prevent UI when the server, process tracking, and Playwright worker are ready. Disable Gradle fail-fast and Playwright max-failure stopping, while keeping automatic retries disabled. Preserve logs, JUnit/TAP/Playwright structured results, stack, failed case ID, expected/actual values, server evidence, and all video artifacts. Finalize cleanup of this attempt's accounts and owned processes and save its Korean report before any repair. Mark only stages blocked by their own missing prerequisites `BLOCKED`/`NOT RUN`; a prerequisite block or incomplete evidence is not an application bug.
4. Correlate the failure with test code and `src/main/**`. Classify it as `application`, `test`, `qa-script`, `environment`, or `unknown`. Record reproduction, causal explanation, confidence, actual evidence paths, and proposed files. Set `confirmed=true` only when those artifacts and code establish the cause. For an unknown cause, missing diagnostic evidence, or a repair that would weaken the test contract, continue investigation and gather the specific code, log, and run-to-run evidence needed to decide; do not patch speculatively and do not end the failure-driven session while repair capacity remains. Incomplete cleanup and genuine environment prerequisites still block dependent work and must be resolved before another run.
5. Save a triage JSON and run the repair-decision helper below. Read both its exit code and `action`; only `REPAIR`/exit `0` permits an edit. `INVESTIGATE` means save the decision, continue root-cause analysis without consuming a repair, and submit a new triage decision when the evidence improves. `COMPLETE` means a complete attempt has passed. `STOP` means the selected repair pool is exhausted or self-healing does not apply. `BLOCKED` is reserved for genuine environment/prerequisite or cleanup blocks; preserve the current result and resolve the block before proceeding.
6. When eligible, automatically apply the smallest correction to the confirmed files. For `application`, edit relevant Java, templates, CSS, JS, or mapper source under `src/main/**`. For confirmed test/harness defects, fix the responsible tests or QA script. Preserve assertions, expected behavior, required cases, counts, timing, and evidence gates. Never fix a failure by skipping a test, reducing scope, inflating timeouts, deleting assertions, replacing real results, or accepting invalid video.
7. Record the before/after source hashes and the exact repair diff without exposing secrets. Compare the actual changed-file list against the decision's file list and initial workspace changes. Do not discard unrelated edits. Database migrations, runtime datasource/credential configuration, DB service changes, schema/data/history edits, broad refactoring, dependency upgrades, and Git commit/push are outside automatic repair.
8. Record the earliest failed segment from structured results before repairing. Focused continuation resumes at that exact segment, inclusive, and runs through every remaining eligible segment in profile order; do not rerun earlier passed segments during this continuation. For Full core cases, set `PLAYER_COUNTS` to the failed player count and every later configured count (for example, a 5-player failure resumes with 5,6,7,8); retain extension cases for selected counts. A UI failure resumes at the UI suite. Apply the same inclusive cursor rule to other independently reported cases. Keep all profile evidence gates and prerequisites unchanged. If continuation verification fails, preserve its result and patch, update the cursor to the earliest failed segment, return to diagnosis with the new evidence, and request another repair decision. Each confirmed repair, including one whose focused verification fails, consumes one slot from the same global pool. Do not stop for a repeated failure signature or lack of immediate progress while slots remain; compare the failed patch, focused output, full-run logs, and source path, then form and verify a different causal explanation before another repair. Never apply an identical patch again without new supporting evidence. After continuation verification passes, restart the complete selected profile from the beginning under a fresh ID.
9. For choices 4-6, end the failure-driven loop only after a complete selected-profile `PASS` or exhaustion of the shared repair pool. Do not stop merely because the cause is initially unknown, a focused continuation failed, a signature repeated, or a fix has not yet worked; keep investigating and use each remaining repair only for a confirmed minimal correction. A real environment/prerequisite or cleanup block remains `BLOCKED` until resolved and must never be disguised as an application repair. After it is resolved, resume the same session with its existing repair count. Save the session JSON and Korean summary. Each failed attempt retains its own `FAIL`; only a later complete attempt may give the session a repaired `PASS`.

## UI reference evidence

Preserve `ui-design-preflight.json` and the room UI `ui-design-comparison.json`/`UI_DESIGN_REPORT.md` with every visual triage. The shared test reads reviewed images from `design/`; it must not learn expectations from the current page. Reference hashes, sampled colors, normalized geometry, actual server screenshots, and unchanged tolerances establish whether a failure is design drift or an outdated expectation. Missing/changed mappings are BLOCKED prerequisites; unmapped night/mobile/other pages are NOT RUN for design comparison and retain existing functional checks. Register new image/PDF page mappings only after review. Do not repair a design mismatch by copying actual values into the contract, raising tolerances, skipping the comparison, or weakening gameplay/video assertions. A request to maintain tests or QA scripts does not authorize a new application redesign or restart a prior self-healing session.

## Repair decision artifacts

The following is a schema example. Replace all placeholders with the current attempt's observed values and real paths. `completeScope=true` on a failed attempt means its configured scope matched the entire base profile. It does not mean every case passed; inspect the structured results for failures, interruptions, and missing evidence. On a passing attempt it additionally requires the final case/evidence gates to confirm completion. `cleanupComplete=true` requires verified cleanup of every owned resource; `NOT RUN` is acceptable only for resources that never started.

`repairCount` is the number of all repairs already consumed from the selected profile's shared pool. Increment it after every confirmed repair, including repeated repairs for the same failed attempt or repairs after failed focused verification; do not reset it between test stages or complete attempts.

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

The helper refuses standard profiles and exhausted budgets, blocks genuine environment or cleanup prerequisites, and returns `INVESTIGATE` for unconfirmed causes, insufficient evidence, repeated signatures without newly compared evidence, out-of-scope repair proposals, or proposals that weaken the test contract. `INVESTIGATE` is not terminal and consumes no repair slot; retain its decision artifact, continue diagnosis, and resubmit. It verifies that evidence files for an eligible repair actually exist under the required dated output tree. It writes with exclusive creation; use a distinct file name for every decision and preserve failures to write or read evidence as a block.

## Session summary

Keep `session.json` current after each finalized attempt and repair. Store these fields:

- `profile`: the selected self-healing profile.
- `outputDate`: the session's fixed `YYYY-MM-DD` output date, reused by every attempt even across midnight.
- `attempts`: ordered records with `runId`, final aggregated `verdict`, `completeScope`, `cleanupComplete`, and `reportPath`. The verdict comes from the shared final-verdict function and actual gates, not from a suite exit code alone.
- `repairs`: ordered records with `decisionPath`, `toRunId`, `diffPath`, `verificationPath`, and `verificationStatus`. Every applied repair appears here and consumes one global slot. A transition to a complete attempt requires focused `PASS` and the next attempt's ID. A failed focused check is preserved and followed by a fresh diagnosis and repair decision while budget remains; it does not by itself make the repair terminal. If the session ends because the pool is exhausted, a required prerequisite is blocked, or the user explicitly cancels the workflow, omit `toRunId` and record the actual verification status. Do not end a failure-driven session just because a cause is initially unclear; preserve each `INVESTIGATE` artifact with the session and continue diagnosis. Preserve the diagnosis and causal confidence beside each decision.

After finalization, run:

```text
node scripts/qa/self-healing.mjs summary <session-directory>/session.json <session-directory>/self-healing-result.json <session-directory>/SELF_HEALING_REPORT.md
```

The helper verifies the repair chain, unique attempt IDs, budget, reports, diffs, and focused-verification evidence. A complete final `PASS` with successful cleanup can produce `healed=true`; a partial pass, unverified patch, or missing artifact cannot. The Korean report lists the initial verdict, every subsequent attempt, all repairs, and their evidence paths. Include the reproduction, diagnosis, confidence, modified-file purpose, focused checks, and remaining limitations in the individual Korean attempt/repair reports.
