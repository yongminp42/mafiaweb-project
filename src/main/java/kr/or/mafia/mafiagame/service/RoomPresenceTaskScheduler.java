package kr.or.mafia.mafiagame.service;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Owns delayed presence lifecycle work without owning participant state. */
final class RoomPresenceTaskScheduler implements AutoCloseable {
    private final Object lock = new Object();
    private final ScheduledThreadPoolExecutor executor;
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
        executor = new ScheduledThreadPoolExecutor(2, threadFactory);
        executor.setRemoveOnCancelPolicy(true);
        executor.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }

    void scheduleRoomCleanup(long roomId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.ROOM_CLEANUP, roomId, 0, null), delayMillis, task);
    }

    void cancelRoomCleanup(long roomId) {
        cancel(new TaskKey(TaskType.ROOM_CLEANUP, roomId, 0, null));
    }

    void scheduleHostTransfer(long roomId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.HOST_TRANSFER, roomId, 0, null), delayMillis, task);
    }

    void cancelHostTransfer(long roomId) {
        cancel(new TaskKey(TaskType.HOST_TRANSFER, roomId, 0, null));
    }

    void cancelRoomTasks(long roomId) {
        synchronized (lock) {
            var iterator = tasks.entrySet().iterator();
            while (iterator.hasNext()) {
                Map.Entry<TaskKey, ScheduledTask> entry = iterator.next();
                if (entry.getKey().roomId() != roomId || entry.getKey().type() == TaskType.DEFERRED_ROOM_LEAVE) {
                    continue;
                }
                ScheduledTask task = entry.getValue();
                if (task.future != null) {
                    task.future.cancel(false);
                }
                iterator.remove();
            }
        }
    }

    void scheduleDeparture(long roomId, long userId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.GAME_DEPARTURE, roomId, userId, null), delayMillis, task);
    }

    void cancelDeparture(long roomId, long userId) {
        cancel(new TaskKey(TaskType.GAME_DEPARTURE, roomId, userId, null));
    }

    void scheduleDeferredRoomLeave(String sessionId, long delayMillis, Runnable task) {
        schedule(new TaskKey(TaskType.DEFERRED_ROOM_LEAVE, 0, 0, sessionId), delayMillis, task);
    }

    void cancelDeferredRoomLeave(String sessionId) {
        cancel(new TaskKey(TaskType.DEFERRED_ROOM_LEAVE, 0, 0, sessionId));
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

    int pendingTaskCount() {
        synchronized (lock) {
            return tasks.size();
        }
    }

    int queuedTaskCount() {
        return executor.getQueue().size();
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
        GAME_DEPARTURE,
        DEFERRED_ROOM_LEAVE
    }

    private record TaskKey(TaskType type, long roomId, long userId, String sessionId) {
    }

    private static final class ScheduledTask {
        private ScheduledFuture<?> future;
    }
}
