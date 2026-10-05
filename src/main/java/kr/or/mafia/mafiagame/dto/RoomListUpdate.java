package kr.or.mafia.mafiagame.dto;

/** Public lobby-card state; it deliberately omits participant identities and readiness. */
public record RoomListUpdate(
        long roomId,
        int currentPlayers,
        String status,
        int capacity,
        boolean locked,
        long version,
        boolean removed) {

    public RoomListUpdate(
            long roomId,
            int currentPlayers,
            String status,
            int capacity,
            boolean locked,
            long version) {
        this(roomId, currentPlayers, status, capacity, locked, version, false);
    }

    public RoomListUpdate(long roomId, int currentPlayers) {
        this(roomId, currentPlayers, "WAITING", 0, false, 0L, false);
    }
}
