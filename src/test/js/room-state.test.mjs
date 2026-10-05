import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const context = {
  window: {
    mafiaGameRoleMetadata: [],
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    }
  }
};
runInNewContext(
  readFileSync(new URL('../../main/resources/static/js/room-state.js', import.meta.url), 'utf8'),
  context
);
const statePolicy = context.window.MafiaRoomState;

test('orders public state within a game and accepts the next game identity', () => {
  const current = {
    gameId: 'game-2', gameNumber: 2, stateVersion: 12,
    phaseSequence: 4, phase: 'NIGHT'
  };

  assert.equal(statePolicy.isNewerGameState({ ...current, stateVersion: 11 }, current), false);
  assert.equal(statePolicy.isNewerGameState({ ...current, stateVersion: 13 }, current), true);
  assert.equal(statePolicy.isNewerGameState({
    ...current, gameId: 'game-3', gameNumber: 3, stateVersion: 1, phase: 'ROLE_ASSIGNMENT'
  }, current), true);
  assert.equal(statePolicy.isNewerGameState({
    ...current, gameId: 'game-1', gameNumber: 1, stateVersion: 99
  }, current), false);
});

test('does not accept a different game UUID under the same room game number', () => {
  const current = { gameId: 'current', gameNumber: 8, stateVersion: 5, phase: 'DAY_DISCUSSION' };
  const delayed = { ...current, gameId: 'old', stateVersion: 99, phase: 'FINISHED' };

  assert.equal(statePolicy.isNewerGameState(delayed, current), false);
  assert.equal(statePolicy.matchesCurrentGame(delayed, current), false);
});

test('orders private role confirmations on their own game-scoped stream', () => {
  const current = { gameId: 'game-5', gameNumber: 5, roleVersion: 12 };

  assert.equal(statePolicy.isNewerRoleAssignment({
    role: 'MAFIA', gameId: 'game-5', gameNumber: 5, roleVersion: 11
  }, current), false);
  assert.equal(statePolicy.isNewerRoleAssignment({
    role: 'MAFIA', gameId: 'game-5', gameNumber: 5, roleVersion: 13
  }, current), true);
  assert.equal(statePolicy.isNewerRoleAssignment({
    role: 'CITIZEN', gameId: 'game-4', gameNumber: 4, roleVersion: 99
  }, current), false);
});

test('presence revisions reject older updates while allowing identical snapshot revisions', () => {
  assert.equal(statePolicy.acceptsPresenceVersion(10, 0), true);
  assert.equal(statePolicy.acceptsPresenceVersion(10, 10), true);
  assert.equal(statePolicy.acceptsPresenceVersion(9, 10), false);
  assert.equal(statePolicy.acceptsPresenceVersion(undefined, 10), false);
});

test('game action context derives selectable targets and reset preserves room memos', () => {
  const state = statePolicy.create({
    roomId: 7, nickname: 'alice', userId: 10, capacity: 8, currentRoomPlayerCount: 4
  });
  state.connected = true;
  state.joinedRoom = true;
  state.presenceReady = true;
  state.currentRole = 'MAFIA';
  state.nightActions = { MAFIA: { targetType: 'ALIVE' } };
  state.gameState = {
    phase: 'NIGHT', completionPending: false,
    players: [
      { userId: 10, alive: true },
      { userId: 11, alive: true },
      { userId: 12, alive: false }
    ]
  };

  const actionContext = statePolicy.deriveGameActionContext(state, 10);
  assert.equal(actionContext.actionType, 'NIGHT');
  assert.equal(actionContext.canAct, true);
  assert.deepEqual(actionContext.targetUserIds, ['10', '11']);

  state.playerMemos = { 11: 'MAFIA' };
  state.selectedTargetUserId = '11';
  state.gameActionSubmitted = true;
  state.pendingRoleAssignment = { gameId: 'game-2', gameNumber: 2, roleVersion: 1 };
  state.pendingRoleAssignmentExpiresAt = Date.now() + 30_000;
  statePolicy.resetConnectionState(state);
  assert.equal(state.gameState, null);
  assert.equal(state.selectedTargetUserId, null);
  assert.equal(state.gameActionSubmitted, false);
  assert.equal(state.pendingRoleAssignment, null);
  assert.equal(state.pendingRoleAssignmentExpiresAt, 0);
  assert.deepEqual(state.playerMemos, { 11: 'MAFIA' });
});

test('accepts a private night result only for its game and immediately following phase', () => {
  const nightResult = {
    gameId: 'game-10', gameNumber: 10, phaseSequence: 6
  };
  const nextDay = {
    gameId: 'game-10', gameNumber: 10, phaseSequence: 7, phase: 'DAY_DISCUSSION'
  };
  const laterDay = { ...nextDay, phaseSequence: 9 };
  const nextGame = { ...nextDay, gameId: 'game-11', gameNumber: 11 };

  assert.equal(statePolicy.matchesCurrentNightResult(nightResult, nextDay), true);
  assert.equal(statePolicy.matchesCurrentNightResult(nightResult, laterDay), false);
  assert.equal(statePolicy.matchesCurrentNightResult(nightResult, nextGame), false);
});
