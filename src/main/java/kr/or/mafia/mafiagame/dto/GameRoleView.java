package kr.or.mafia.mafiagame.dto;

/** Public role metadata used by the room help and game UI. */
public record GameRoleView(
        String code,
        String label,
        String description,
        String factionLabel,
        boolean mafiaTeam,
        String action,
        String actionTitle,
        String targetType) {

    public static GameRoleView from(GameRole role) {
        GameNightAction nightAction = null;
        for (GameNightAction candidate : GameNightAction.values()) {
            if (candidate.requiredRole() == role) {
                nightAction = candidate;
                break;
            }
        }

        boolean mafiaTeam = role.isMafiaTeam();
        return new GameRoleView(
                role.name(),
                role.label(),
                role.description(),
                mafiaTeam ? "마피아팀" : "시민팀",
                mafiaTeam,
                nightAction == null ? null : nightAction.name(),
                nightAction == null ? null : nightAction.targetTitle(),
                nightAction == null ? null : nightAction.targetType());
    }
}
