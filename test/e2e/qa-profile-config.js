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

export const PROFILE_DEFINITIONS = deepFreeze(configuration.profiles);
