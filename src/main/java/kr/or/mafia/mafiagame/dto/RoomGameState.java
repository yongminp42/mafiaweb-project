package kr.or.mafia.mafiagame.dto;

import java.util.List;

public record RoomGameState(
        long roomId,
        String phase,
        long phaseEndsAt,
        int remainingSeconds,
        List<GamePlayer> players,
        Long nominatedUserId,
        int submittedVotes,
        int eligibleVoters,
        String message,
        boolean gameOver,
        String winningFaction,
        String gameId,
        long gameNumber,
        long phaseSequence,
        long stateVersion,
        boolean completionPending) {

    public RoomGameState(
            long roomId,
            String phase,
            long phaseEndsAt,
            int remainingSeconds,
            List<GamePlayer> players,
            Long nominatedUserId,
            int submittedVotes,
            int eligibleVoters,
            String message,
            boolean gameOver,
            String winningFaction) {
        this(roomId, phase, phaseEndsAt, remainingSeconds, players, nominatedUserId,
                submittedVotes, eligibleVoters, message, gameOver, winningFaction,
                null, 0L, 0L, 0L, false);
    }
}
