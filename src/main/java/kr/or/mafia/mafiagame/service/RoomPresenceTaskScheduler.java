package kr.or.mafia.mafiagame.service;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Owns delayed presence lifecycle work without owning participant state. */
final class RoomPresenceTaskScheduler implements AutoCloseable {
    private final Object lock = new Object();
    private final ScheduledExecutorService executor;
    private final Map<TaskKey, ScheduledTask> tasks = new HashMap<>();

    RoomPresenceTaskScheduler() {
        AtomicInteger threadNumber = new AtomicInteger();
        ThreadFactory threadFactory = runnable -> {
            Thread thread = new Thread(
                    runnable,
                    "room-presence-maintenance-" + threadNumber.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        executor = Executors.newScheduledThreadPool(2, threadFactory);
    }

    void scheduleRoomCleanup(long roomId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.ROOM_CLEANUP, roomId, 0), delayMillis, task);
    }

    void cancelRoomCleanup(long roomId) {
        cancel(new TaskKey(TaskType.ROOM_CLEANUP, roomId, 0));
    }

    void scheduleHostTransfer(long roomId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.HOST_TRANSFER, roomId, 0), delayMillis, task);
    }

    void cancelHostTransfer(long roomId) {
        synchronized (lock) {
            tasks.keySet().stream()
                    .filter(key -> key.type() == TaskType.HOST_TRANSFER && key.roomId() == roomId)
                    .toList()
                    .forEach(this::cancelLocked);
        }
    }

    void scheduleDeparture(long roomId, long userId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.GAME_DEPARTURE, roomId, userId), delayMillis, task);
    }

    void cancelDeparture(long roomId, long userId) {
        cancel(new TaskKey(TaskType.GAME_DEPARTURE, roomId, userId));
    }

    private void schedule(TaskKey key, long delayMillis, Runnable callback) {
        synchronized (lock) {
            cancelLocked(key);
            ScheduledTask scheduledTask = new ScheduledTask();
            tasks.put(key, scheduledTask);
            scheduledTask.future = executor.schedule(
                    () -> runIfCurrent(key, scheduledTask, callback),
                    Math.max(0L, delayMillis),
                    TimeUnit.MILLISECONDS);
        }
    }

    private void runIfCurrent(TaskKey key, ScheduledTask scheduledTask, Runnable callback) {
        synchronized (lock) {
            if (tasks.get(key) != scheduledTask) {
                return;
            }
            tasks.remove(key);
        }
        callback.run();
    }

    private void cancel(TaskKey key) {
        synchronized (lock) {
            cancelLocked(key);
        }
    }

    private void cancelLocked(TaskKey key) {
        ScheduledTask previous = tasks.remove(key);
        if (previous != null && previous.future != null) {
            previous.future.cancel(false);
        }
    }

    @Override
    public void close() {
        synchronized (lock) {
            tasks.values().forEach(task -> {
                if (task.future != null) {
                    task.future.cancel(false);
                }
            });
            tasks.clear();
        }
        executor.shutdownNow();
    }

    private enum TaskType {
        ROOM_CLEANUP,
        HOST_TRANSFER,
        GAME_DEPARTURE
    }

    private record TaskKey(TaskType type, long roomId, long userId) {
    }

    private static final class ScheduledTask {
        private ScheduledFuture<?> future;
    }
}
