package kr.or.mafia.mafiagame.dto;

/** Server-authored phase labels and baseline help timing for the room page. */
public record GamePhaseView(String code, String label, long durationSeconds, long activeDurationSeconds) {
    public static GamePhaseView from(GamePhase phase) {
        return new GamePhaseView(
                phase.name(),
                phase.label(),
                phase.standardDurationSeconds(),
                phase.durationSeconds());
    }
}
