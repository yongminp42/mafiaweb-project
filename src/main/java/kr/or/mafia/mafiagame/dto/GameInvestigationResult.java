package kr.or.mafia.mafiagame.dto;

public record GameInvestigationResult(
        long roomId,
        long targetUserId,
        String targetNickname,
        String faction,
        String factionLabel,
        String role,
        String roleLabel,
        java.util.List<GamePlayer> mafiaPlayers,
        String gameId,
        long gameNumber,
        long phaseSequence) {

    public GameInvestigationResult(
            long roomId,
            long targetUserId,
            String targetNickname,
            String faction,
            String factionLabel) {
        this(roomId, targetUserId, targetNickname, faction, factionLabel,
                null, null, null, null, 0L, 0L);
    }

    public GameInvestigationResult(
            long roomId,
            long targetUserId,
            String targetNickname,
            String faction,
            String factionLabel,
            String role,
            String roleLabel) {
        this(roomId, targetUserId, targetNickname, faction, factionLabel,
                role, roleLabel, null, null, 0L, 0L);
    }

    public GameInvestigationResult(
            long roomId,
            long targetUserId,
            String targetNickname,
            String faction,
            String factionLabel,
            String role,
            String roleLabel,
            java.util.List<GamePlayer> mafiaPlayers) {
        this(roomId, targetUserId, targetNickname, faction, factionLabel,
                role, roleLabel, mafiaPlayers, null, 0L, 0L);
    }
}
