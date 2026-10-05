package kr.or.mafia.mafiagame.dto;

import java.util.Arrays;

public enum GameNightAction {
    MAFIA_KILL(GameRole.MAFIA, "제거할 참가자", "ALIVE"),
    SPY_INVESTIGATE(GameRole.SPY, "직업을 조사할 참가자", "ALIVE_OTHER"),
    DOCTOR_PROTECT(GameRole.DOCTOR, "보호할 참가자", "ALIVE"),
    POLICE_INVESTIGATE(GameRole.POLICE, "조사할 참가자", "ALIVE"),
    MEDIUM_INVESTIGATE(GameRole.MEDIUM, "직업을 조사할 사망자", "DEAD");

    private final GameRole requiredRole;
    private final String targetTitle;
    private final String targetType;

    GameNightAction(GameRole requiredRole, String targetTitle, String targetType) {
        this.requiredRole = requiredRole;
        this.targetTitle = targetTitle;
        this.targetType = targetType;
    }

    public GameRole requiredRole() {
        return requiredRole;
    }

    public String targetTitle() {
        return targetTitle;
    }

    public String targetType() {
        return targetType;
    }

    public static GameNightAction from(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("밤 행동을 선택해 주세요.");
        }
        return Arrays.stream(values())
                .filter(action -> action.name().equalsIgnoreCase(value.trim()))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("알 수 없는 밤 행동입니다."));
    }
}
