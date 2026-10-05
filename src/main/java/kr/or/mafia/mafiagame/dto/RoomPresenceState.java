package kr.or.mafia.mafiagame.dto;

import java.util.List;

public record RoomPresenceState(
        long roomId,
        List<RoomParticipant> participants,
        String status,
        int capacity,
        boolean locked,
        long version) {

    public RoomPresenceState(
            long roomId,
            List<RoomParticipant> participants,
            String status,
            int capacity,
            boolean locked) {
        this(roomId, participants, status, capacity, locked, 0L);
    }

    public RoomPresenceState(long roomId, List<RoomParticipant> participants) {
        this(roomId, participants, "WAITING", 0, false, 0L);
    }

    public RoomPresenceState(long roomId, List<RoomParticipant> participants, String status) {
        this(roomId, participants, status, 0, false, 0L);
    }
}
