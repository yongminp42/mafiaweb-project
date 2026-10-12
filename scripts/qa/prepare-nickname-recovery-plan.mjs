import { open, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

function parseArguments(argumentsList) {
  const options = new Map();
  for (let index = 0; index < argumentsList.length; index += 2) {
    const name = argumentsList[index];
    const value = argumentsList[index + 1];
    if (!['--inspection', '--output'].includes(name) || !value || options.has(name)) {
      throw new Error('Usage: node prepare-nickname-recovery-plan.mjs --inspection <path> --output <path>');
    }
    options.set(name, value);
  }
  if (options.size !== 2) {
    throw new Error('Usage: node prepare-nickname-recovery-plan.mjs --inspection <path> --output <path>');
  }
  return {
    inspectionPath: resolve(options.get('--inspection')),
    outputPath: resolve(options.get('--output'))
  };
}

async function main() {
  const { inspectionPath, outputPath } = parseArguments(process.argv.slice(2));
  const inspection = JSON.parse(await readFile(inspectionPath, 'utf8'));
  if (inspection.status !== 'READ_ONLY_COMPLETE' || inspection.mutationsExecuted !== false) {
    throw new Error('Expected a completed read-only inspection.');
  }

  const snapshot = Array.isArray(inspection.snapshot) ? inspection.snapshot : [];
  const candidates = snapshot.filter(item => item.kind === 'candidate');
  const groups = snapshot.filter(item => item.kind === 'duplicateGroup');
  const alternatives = [];
  for (const group of groups) {
    const members = candidates.filter(candidate => candidate.groupId === group.groupId);
    if (members.length !== group.memberCount) {
      throw new Error('Incomplete member snapshot; rerun diagnostics.');
    }
    for (const keeper of members) {
      alternatives.push({
        groupId: group.groupId,
        hypotheticalKeeperId: keeper.userId,
        approved: false,
        hypotheticalRenames: members
          .filter(candidate => candidate.userId !== keeper.userId)
          .map(candidate => ({
            userId: candidate.userId,
            option: candidate.renameOption,
            availableAtInspection: candidate.optionAvailable
          }))
      });
    }
  }

  const plan = {
    status: 'DRY_RUN_POLICY_REQUIRED',
    basedOn: inspectionPath,
    observedAt: inspection.observedAt,
    applySupported: false,
    alternatives,
    failedVersions: (Array.isArray(inspection.history) ? inspection.history : [])
      .filter(migration => Number(migration.success) === 0)
      .map(migration => migration.version),
    sequence: [
      'Confirm each account owner and select one keeper per group, or explicitly approve another policy.',
      'Obtain a recoverable backup and an approved maintenance window; freeze nickname writes.',
      'Recheck schema/history/collation and every candidate against fresh data.',
      'Prepare narrowly scoped, reviewed changes by user ID; preserve all accounts and references.',
      'Review failed-history handling separately. This script does not repair or edit Flyway history.',
      'Apply original immutable V2 only after data/history prerequisites are approved and resolved.',
      'Validate unique enforcement and run a separately requested Full QA with a new Run ID.'
    ],
    risks: [
      'No keeper policy has been approved.',
      'Rename options may collide after the snapshot.',
      'A new V3 cannot bypass a failed V2.',
      'MariaDB DDL is not safely undone with a normal data transaction rollback.',
      'A restore or Flyway history maintenance needs a separate approved operational plan.'
    ]
  };

  await mkdir(dirname(outputPath), { recursive: true });
  const output = await open(outputPath, 'wx');
  try {
    await output.writeFile(`${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  } finally {
    await output.close();
  }
  process.stdout.write(`Dry-run alternatives prepared; no database connection or apply action: ${outputPath}\n`);
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
