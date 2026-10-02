package kr.or.mafia.mafiagame.dto;

public enum GameRole {
    MAFIA("마피아", "밤에 시민팀 한 명을 제거합니다."),
    SPY("스파이", "밤에 다른 참가자의 직업을 조사하고, 마피아를 찾으면 마피아 채널에 합류합니다."),
    DOCTOR("의사", "밤에 한 명을 마피아 공격으로부터 보호합니다."),
    POLICE("경찰", "밤에 한 명을 조사해 마피아팀인지 시민팀인지 확인합니다."),
    SOLDIER("군인", "마피아의 공격을 한 번 막고, 능력이 발동되면 정체가 공개됩니다."),
    MEDIUM("영매사", "밤에 사망한 참가자 한 명의 직업을 조사합니다."),
    CITIZEN("시민", "밤 능력은 없으며, 낮 토론과 투표로 마피아를 찾습니다.");

    private final String label;
    private final String description;

    GameRole(String label, String description) {
        this.label = label;
        this.description = description;
    }

    public String label() {
        return label;
    }

    public String description() {
        return description;
    }

    public boolean isMafiaTeam() {
        return this == MAFIA || this == SPY;
    }
}
