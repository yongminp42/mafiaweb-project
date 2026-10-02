package kr.or.mafia.mafiagame.service;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.IntSupplier;
import java.util.function.Supplier;

import jakarta.annotation.PreDestroy;

import org.springframework.messaging.simp.SimpMessagingTemplate;

import kr.or.mafia.mafiagame.dto.OnlinePlayerCount;
import kr.or.mafia.mafiagame.dto.RoomPresenceCount;

/** Owns lobby count throttling and notification delivery, not participant session state. */
final class LobbyPresenceBroadcaster {
    private static final long REQUEST_INTERVAL_NANOS = TimeUnit.SECONDS.toNanos(1);
    private static final long BROADCAST_INTERVAL_NANOS = TimeUnit.MILLISECONDS.toNanos(250);
    private static final String DESTINATION = "/topic/rooms/presence";

    private final SimpMessagingTemplate messagingTemplate;
    private final ReentrantLock schedulingLock = new ReentrantLock();
    private final ReentrantLock broadcastLock = new ReentrantLock();
    private final ScheduledExecutorService executor;
    private final Map<String, Long> lastRequestNanosBySession = new HashMap<>();
    private final Map<Long, Integer> lastBroadcastRoomCounts = new HashMap<>();
    private Long lastBroadcastNanos;
    private ScheduledFuture<?> pendingBroadcast;
    private int lastBroadcastOnlinePlayerCount = -1;

    LobbyPresenceBroadcaster(SimpMessagingTemplate messagingTemplate) {
        this.messagingTemplate = messagingTemplate;
        AtomicInteger threadNumber = new AtomicInteger();
        ThreadFactory threadFactory = runnable -> {
            Thread thread = new Thread(
                    runnable,
                    "room-presence-lobby-count-" + threadNumber.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        this.executor = Executors.newSingleThreadScheduledExecutor(threadFactory);
    }

    void broadcastRoomCounts(
            String sessionId,
            Supplier<Map<Long, Integer>> roomCounts,
            IntSupplier onlinePlayerCount) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }

        boolean broadcastNow = false;
        schedulingLock.lock();
        try {
            long now = System.nanoTime();
            Long lastRequest = lastRequestNanosBySession.get(sessionId);
            if (lastRequest != null && now - lastRequest < REQUEST_INTERVAL_NANOS) {
                return;
            }
            lastRequestNanosBySession.put(sessionId, now);

            if (lastBroadcastNanos == null || now - lastBroadcastNanos >= BROADCAST_INTERVAL_NANOS) {
                lastBroadcastNanos = now;
                broadcastNow = true;
            } else {
                scheduleBroadcast(now, roomCounts, onlinePlayerCount);
            }
        } finally {
            schedulingLock.unlock();
        }

        if (broadcastNow) {
            broadcastSnapshot(roomCounts, onlinePlayerCount);
        }
    }

    void roomPresenceChanged(
            long roomId,
            IntSupplier roomPlayerCount,
            IntSupplier onlinePlayerCount) {
        broadcastLock.lock();
        try {
            int currentPlayers = roomPlayerCount.getAsInt();
            int onlinePlayers = onlinePlayerCount.getAsInt();
            if (shouldBroadcastRoomCount(roomId, currentPlayers)) {
                messagingTemplate.convertAndSend(
                        DESTINATION,
                        new RoomPresenceCount(roomId, currentPlayers));
            }
            if (shouldBroadcastOnlinePlayerCount(onlinePlayers)) {
                messagingTemplate.convertAndSend(
                        DESTINATION,
                        new OnlinePlayerCount(onlinePlayers));
            }
        } finally {
            broadcastLock.unlock();
        }
    }

    void onlinePlayerCountChanged(IntSupplier onlinePlayerCount) {
        broadcastLock.lock();
        try {
            int count = onlinePlayerCount.getAsInt();
            if (shouldBroadcastOnlinePlayerCount(count)) {
                messagingTemplate.convertAndSend(DESTINATION, new OnlinePlayerCount(count));
            }
        } finally {
            broadcastLock.unlock();
        }
    }

    void forgetRoom(long roomId) {
        broadcastLock.lock();
        try {
            lastBroadcastRoomCounts.remove(roomId);
        } finally {
            broadcastLock.unlock();
        }
    }

    void forgetSession(String sessionId) {
        schedulingLock.lock();
        try {
            lastRequestNanosBySession.remove(sessionId);
        } finally {
            schedulingLock.unlock();
        }
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    private void scheduleBroadcast(
            long now,
            Supplier<Map<Long, Integer>> roomCounts,
            IntSupplier onlinePlayerCount) {
        if (pendingBroadcast != null && !pendingBroadcast.isDone()) {
            return;
        }
        long elapsed = now - lastBroadcastNanos;
        long delay = Math.max(1L, BROADCAST_INTERVAL_NANOS - elapsed);
        pendingBroadcast = executor.schedule(
                () -> broadcastPending(roomCounts, onlinePlayerCount),
                delay,
                TimeUnit.NANOSECONDS);
    }

    private void broadcastPending(
            Supplier<Map<Long, Integer>> roomCounts,
            IntSupplier onlinePlayerCount) {
        boolean broadcastNow = false;
        schedulingLock.lock();
        try {
            pendingBroadcast = null;
            long now = System.nanoTime();
            if (lastBroadcastNanos != null && now - lastBroadcastNanos < BROADCAST_INTERVAL_NANOS) {
                scheduleBroadcast(now, roomCounts, onlinePlayerCount);
            } else {
                lastBroadcastNanos = now;
                broadcastNow = true;
            }
        } finally {
            schedulingLock.unlock();
        }

        if (broadcastNow) {
            broadcastSnapshot(roomCounts, onlinePlayerCount);
        }
    }

    private void broadcastSnapshot(
            Supplier<Map<Long, Integer>> roomCounts,
            IntSupplier onlinePlayerCount) {
        broadcastLock.lock();
        try {
            List<RoomPresenceCount> counts = roomCounts.get().entrySet().stream()
                    .map(entry -> new RoomPresenceCount(entry.getKey(), entry.getValue()))
                    .toList();
            int onlineCount = onlinePlayerCount.getAsInt();
            for (RoomPresenceCount count : counts) {
                lastBroadcastRoomCounts.put(count.roomId(), count.currentPlayers());
            }
            lastBroadcastOnlinePlayerCount = onlineCount;
            messagingTemplate.convertAndSend(DESTINATION, counts);
            messagingTemplate.convertAndSend(DESTINATION, new OnlinePlayerCount(onlineCount));
        } finally {
            broadcastLock.unlock();
        }
    }

    private boolean shouldBroadcastRoomCount(long roomId, int currentPlayers) {
        Integer previousCount = lastBroadcastRoomCounts.put(roomId, currentPlayers);
        return previousCount == null || previousCount.intValue() != currentPlayers;
    }

    private boolean shouldBroadcastOnlinePlayerCount(int onlinePlayerCount) {
        if (lastBroadcastOnlinePlayerCount == onlinePlayerCount) {
            return false;
        }
        lastBroadcastOnlinePlayerCount = onlinePlayerCount;
        return true;
    }
}
