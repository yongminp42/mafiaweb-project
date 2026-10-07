import { readFileSync } from 'node:fs';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const configuration = JSON.parse(
  readFileSync(new URL('./qa-profiles.json', import.meta.url), 'utf8')
);

const expectedOrder = [
  'smoke', 'regression', 'full',
  'smoke-self-healing', 'regression-self-healing', 'full-self-healing'
];
if (JSON.stringify(configuration.selectionOrder) !== JSON.stringify(expectedOrder) ||
    JSON.stringify(Object.keys(configuration.profiles).sort()) !== JSON.stringify([...expectedOrder].sort())) {
  throw new Error('QA profile configuration must define choices 1-6 in the required order.');
}
export const PROFILE_SELECTION_ORDER = deepFreeze(configuration.selectionOrder);

// A repair profile must execute the exact same tests and evidence as its base.
for (const name of PROFILE_SELECTION_ORDER) {
  const profile = configuration.profiles[name];
  if (!profile) throw new Error(`Missing QA profile: ${name}`);
  const expectedHealing = name.endsWith('-self-healing');
  if (profile.selfHealing !== expectedHealing || profile.baseProfile !== name.replace(/-self-healing$/, '')) {
    throw new Error(`Invalid QA profile repair policy: ${name}`);
  }
  const base = configuration.profiles[profile.baseProfile];
  if (!base || base.selfHealing) throw new Error(`Invalid base QA profile: ${name}`);
  if (!Number.isInteger(profile.maxRepairAttempts) ||
      (profile.selfHealing ? profile.maxRepairAttempts < 1 || profile.maxRepairAttempts > 3 : profile.maxRepairAttempts !== 0)) {
    throw new Error(`Invalid repair budget for QA profile: ${name}`);
  }
  if (profile.selfHealing) {
    const metadata = new Set(['displayName', 'estimatedTime', 'selfHealing', 'maxRepairAttempts']);
    for (const key of new Set([...Object.keys(base), ...Object.keys(profile)])) {
      if (!metadata.has(key) && JSON.stringify(profile[key]) !== JSON.stringify(base[key])) {
        throw new Error(`Self-healing profile ${name} differs from ${profile.baseProfile}: ${key}`);
      }
    }
  }
}

export const PROFILE_DEFINITIONS = deepFreeze(configuration.profiles);
