import { PROFILE_DEFINITIONS } from './qa-profile-config.js';

export const E2E_BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8080';
export const E2E_PASSWORD = process.env.E2E_PASSWORD || 'MafiaTest2026!';

export function resolveE2EProfile(value = process.env.E2E_PROFILE) {
  const profile = String(value || '').trim().toLowerCase();
  if (!Object.hasOwn(PROFILE_DEFINITIONS, profile)) {
    throw new Error(
      `E2E_PROFILE must be selected explicitly: ${Object.keys(PROFILE_DEFINITIONS).join(', ')}.`
    );
  }
  return profile;
}

export const E2E_PROFILE = resolveE2EProfile();
export const PROFILE_CONFIG = PROFILE_DEFINITIONS[E2E_PROFILE];
export const BASE_E2E_PROFILE = PROFILE_CONFIG.baseProfile;
export const FULL_TIMING_ASSERTIONS = PROFILE_CONFIG.phaseProfile === 'production';

export const E2E_NICKNAME_MAX_LENGTH = 30;
export const E2E_RUN_ID_MAX_LENGTH = PROFILE_CONFIG.maxRunIdLength;
const DEFAULT_E2E_RUN_ID = `qa-${Date.now().toString(36)}-${process.pid.toString(36)}`;

export function resolveE2ERunId(value = process.env.E2E_RUN_ID) {
  const configuredValue = value == null || !String(value).trim()
    ? DEFAULT_E2E_RUN_ID
    : String(value).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(configuredValue)) {
    throw new Error(
      'E2E_RUN_ID must start with a letter or digit and contain only letters, digits, underscores, or hyphens.'
    );
  }
  if (configuredValue.length > E2E_RUN_ID_MAX_LENGTH) {
    throw new Error(
      `E2E_RUN_ID must be at most ${E2E_RUN_ID_MAX_LENGTH} characters so generated signup nicknames stay within ${E2E_NICKNAME_MAX_LENGTH} characters.`
    );
  }
  return configuredValue;
}

export const E2E_RUN_ID = resolveE2ERunId();

export function assertE2ENickname(nickname) {
  const value = String(nickname ?? '');
  if (!value || value.length > E2E_NICKNAME_MAX_LENGTH) {
    throw new Error(
      `Generated E2E nickname must contain 1-${E2E_NICKNAME_MAX_LENGTH} characters; received ${value.length}.`
    );
  }
  return value;
}

export function parseConfiguredPlayerCounts(value) {
  if (!value || !String(value).trim()) {
    return [...PROFILE_CONFIG.playerCounts];
  }

  const counts = String(value)
    .split(',')
    .map(item => Number(item.trim()));
  if (counts.some(count => !Number.isInteger(count) || count < 4 || count > 8)) {
    throw new Error('PLAYER_COUNTS must contain integers from 4 through 8.');
  }
  if (counts.some(count => !PROFILE_CONFIG.playerCounts.includes(count))) {
    throw new Error(`PLAYER_COUNTS must be a subset of the ${E2E_PROFILE} profile.`);
  }
  if (new Set(counts).size !== counts.length) {
    throw new Error('PLAYER_COUNTS must not contain duplicate player counts.');
  }
  return counts;
}

export function shouldReplayPlayerCount(playerCount) {
  return PROFILE_CONFIG.replayPlayerCounts.includes(playerCount);
}

export function representativeItems(items) {
  if (BASE_E2E_PROFILE === 'full') {
    return items;
  }
  return items.slice(0, Math.min(2, items.length));
}

export function shouldCaptureCoreGameplayVideo() {
  return PROFILE_CONFIG.captureCoreVideo;
}
