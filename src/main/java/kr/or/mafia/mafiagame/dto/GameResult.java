package kr.or.mafia.mafiagame.dto;

public record GameResult(
        long roomId,
        String winningFaction,
        String winningFactionLabel,
        String role,
        String roleLabel,
        boolean alive,
        String gameId,
        long gameNumber) {

    public GameResult(
            long roomId,
            String winningFaction,
            String winningFactionLabel,
            String role,
            String roleLabel,
            boolean alive) {
        this(roomId, winningFaction, winningFactionLabel, role, roleLabel, alive, null, 0L);
    }
}
