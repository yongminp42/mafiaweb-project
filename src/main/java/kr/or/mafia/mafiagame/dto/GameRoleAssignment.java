package kr.or.mafia.mafiagame.dto;

import java.util.List;

public record GameRoleAssignment(
        long roomId,
        String role,
        String roleLabel,
        boolean confirmed,
        boolean mafiaChatUnlocked,
        List<String> mafiaTeammates,
        String gameId,
        long gameNumber,
        long roleVersion) {

    public GameRoleAssignment {
        mafiaTeammates = mafiaTeammates == null ? List.of() : List.copyOf(mafiaTeammates);
    }

    public GameRoleAssignment(
            long roomId,
            String role,
            String roleLabel,
            boolean confirmed,
            boolean mafiaChatUnlocked) {
        this(roomId, role, roleLabel, confirmed, mafiaChatUnlocked, List.of(), null, 0L, 0L);
    }

    public GameRoleAssignment(
            long roomId,
            String role,
            String roleLabel,
            boolean confirmed,
            boolean mafiaChatUnlocked,
            List<String> mafiaTeammates) {
        this(roomId, role, roleLabel, confirmed, mafiaChatUnlocked, mafiaTeammates, null, 0L, 0L);
    }

    public GameRoleAssignment(
            long roomId,
            String role,
            String roleLabel,
            boolean confirmed) {
        this(roomId, role, roleLabel, confirmed, false, List.of(), null, 0L, 0L);
    }
}
