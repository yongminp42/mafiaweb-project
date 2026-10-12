package kr.or.mafia.mafiagame.service;

import java.util.HashMap;
import java.util.Map;
import java.util.Iterator;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.IntSupplier;

import org.springframework.messaging.simp.SimpMessagingTemplate;

import kr.or.mafia.mafiagame.dto.OnlinePlayerCount;
import kr.or.mafia.mafiagame.dto.RoomListUpdate;

/** Publishes changed room-card summaries and the separately measured online count. */
final class LobbyPresenceBroadcaster {
    private static final String DESTINATION = "/topic/rooms/presence";
    private static final long TOMBSTONE_RETENTION_MILLIS = 5 * 60 * 1_000L;
    private static final int MAX_TOMBSTONES = 4_096;

    private final SimpMessagingTemplate messagingTemplate;
    private final ReentrantLock broadcastLock = new ReentrantLock();
    private final Map<Long, RoomListUpdate> lastBroadcastRooms = new HashMap<>();
    private final Map<Long, RoomTombstone> deletedRooms = new HashMap<>();
    private int lastBroadcastOnlinePlayerCount = -1;
    private volatile long onlineCountVersion;

    LobbyPresenceBroadcaster(SimpMessagingTemplate messagingTemplate) {
        this.messagingTemplate = messagingTemplate;
    }

    void roomPresenceChanged(RoomListUpdate update, IntSupplier onlinePlayerCount) {
        if (update == null) {
            return;
        }
        broadcastLock.lock();
        try {
            pruneTombstones(System.currentTimeMillis());
            RoomTombstone tombstone = deletedRooms.get(update.roomId());
            if (tombstone != null && update.version() <= tombstone.version()) {
                broadcastOnlinePlayerCount(onlinePlayerCount.getAsInt());
                return;
            }
            if (tombstone != null) {
                deletedRooms.remove(update.roomId());
            }
            RoomListUpdate previous = lastBroadcastRooms.get(update.roomId());
            if (previous == null || update.version() >= previous.version()) {
                if (hasVisibleChange(previous, update)) {
                    messagingTemplate.convertAndSend(DESTINATION, update);
                }
                lastBroadcastRooms.put(update.roomId(), update);
            }
            broadcastOnlinePlayerCount(onlinePlayerCount.getAsInt());
        } finally {
            broadcastLock.unlock();
        }
    }

    void onlinePlayerCountChanged(IntSupplier onlinePlayerCount) {
        broadcastLock.lock();
        try {
            broadcastOnlinePlayerCount(onlinePlayerCount.getAsInt());
        } finally {
            broadcastLock.unlock();
        }
    }

    void removeRoom(long roomId, long version) {
        broadcastLock.lock();
        try {
            long now = System.currentTimeMillis();
            pruneTombstones(now);
            RoomListUpdate previous = lastBroadcastRooms.get(roomId);
            long tombstoneVersion = Math.max(version,
                    previous == null ? 0L : previous.version() + 1L);
            RoomListUpdate tombstone = new RoomListUpdate(
                    roomId, 0, "WAITING", 0, false, tombstoneVersion, true);
            lastBroadcastRooms.remove(roomId);
            deletedRooms.put(roomId, new RoomTombstone(tombstoneVersion, now + TOMBSTONE_RETENTION_MILLIS));
            pruneTombstones(now);
            messagingTemplate.convertAndSend(DESTINATION, tombstone);
        } finally {
            broadcastLock.unlock();
        }
    }

    long currentOnlineVersion() {
        return onlineCountVersion;
    }

    int retainedRoomStateCount() {
        broadcastLock.lock();
        try {
            pruneTombstones(System.currentTimeMillis());
            return lastBroadcastRooms.size() + deletedRooms.size();
        } finally {
            broadcastLock.unlock();
        }
    }

    void shutdown() {
        // No background executor is needed: lobby snapshots are returned to their requester.
    }

    private void broadcastOnlinePlayerCount(int onlinePlayers) {
        if (lastBroadcastOnlinePlayerCount == onlinePlayers) {
            return;
        }
        lastBroadcastOnlinePlayerCount = onlinePlayers;
        messagingTemplate.convertAndSend(DESTINATION,
                new OnlinePlayerCount(onlinePlayers, ++onlineCountVersion));
    }

    private static boolean hasVisibleChange(RoomListUpdate previous, RoomListUpdate current) {
        return previous == null
                || previous.currentPlayers() != current.currentPlayers()
                || !java.util.Objects.equals(previous.status(), current.status())
                || previous.capacity() != current.capacity()
                || previous.locked() != current.locked()
                || previous.removed() != current.removed();
    }

    private void pruneTombstones(long now) {
        Iterator<Map.Entry<Long, RoomTombstone>> iterator = deletedRooms.entrySet().iterator();
        while (iterator.hasNext()) {
            if (iterator.next().getValue().expiresAtMillis() <= now) {
                iterator.remove();
            }
        }
        while (deletedRooms.size() > MAX_TOMBSTONES) {
            Long oldestRoomId = deletedRooms.entrySet().stream()
                    .min(java.util.Comparator.comparingLong(entry -> entry.getValue().expiresAtMillis()))
                    .map(entry -> java.util.Objects.requireNonNull(entry).getKey())
                    .orElse(null);
            if (oldestRoomId == null) return;
            deletedRooms.remove(oldestRoomId);
        }
    }

    private record RoomTombstone(long version, long expiresAtMillis) {
    }
}
