package kr.or.mafia.mafiagame.service;

import java.util.Map;

import kr.or.mafia.mafiagame.dto.RoomPresenceState;

record RoomGameStartContext(
        long roomId,
        RoomPresenceState presence,
        Map<Long, String> principalNames,
        Runnable markPlayingAction,
        Runnable restoreWaitingAction) {

    void markPlaying() {
        markPlayingAction.run();
    }

    void restoreWaiting() {
        restoreWaitingAction.run();
    }
}
