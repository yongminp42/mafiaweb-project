package kr.or.mafia.mafiagame.dto;

import java.util.List;

/** One consistent, requester-scoped lobby snapshot. */
public record RoomLobbySnapshot(List<RoomListUpdate> rooms, int onlinePlayers, long onlineVersion) {
    public RoomLobbySnapshot(List<RoomListUpdate> rooms, int onlinePlayers) {
        this(rooms, onlinePlayers, 0L);
    }

    public RoomLobbySnapshot {
        rooms = rooms == null ? List.of() : List.copyOf(rooms);
    }
}
