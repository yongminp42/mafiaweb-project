package kr.or.mafia.mafiagame.dto;

public record OnlinePlayerCount(int onlinePlayers, long version) {
    public OnlinePlayerCount(int onlinePlayers) {
        this(onlinePlayers, 0L);
    }
}
