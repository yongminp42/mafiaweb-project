package kr.or.mafia.mafiagame.service;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Keeps phase deadlines independent from blocking work in another room. */
final class GamePhaseScheduler implements AutoCloseable {
    private static final Logger log = LoggerFactory.getLogger(GamePhaseScheduler.class);
    private static final long FAILURE_RETRY_DELAY_MILLIS = 1_000L;
    private static final long SATURATION_RETRY_DELAY_MILLIS = 100L;
    private static final int MAX_CONCURRENT_PHASES = 4;
    private static final int MAX_QUEUED_PHASES = 128;

    private final ScheduledThreadPoolExecutor timer;
    private final ThreadPoolExecutor phaseWorkers;
    private final Map<Long, ScheduledTask> tasksByRoom = new HashMap<>();

    GamePhaseScheduler() {
        AtomicInteger timerThreadNumber = new AtomicInteger();
        ThreadFactory timerThreadFactory = runnable -> {
            Thread thread = new Thread(
                    runnable,
                    "room-game-deadline-" + timerThreadNumber.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        timer = new ScheduledThreadPoolExecutor(1, timerThreadFactory);
        timer.setRemoveOnCancelPolicy(true);
        timer.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);

        AtomicInteger workerThreadNumber = new AtomicInteger();
        ThreadFactory workerThreadFactory = runnable -> {
            Thread thread = new Thread(
                    runnable,
                    "room-game-phase-worker-" + workerThreadNumber.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        phaseWorkers = new ThreadPoolExecutor(
                2,
                MAX_CONCURRENT_PHASES,
                30L,
                TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(MAX_QUEUED_PHASES),
                workerThreadFactory,
                new ThreadPoolExecutor.AbortPolicy());
        phaseWorkers.allowCoreThreadTimeOut(true);
    }

    synchronized void schedule(long roomId, String gameId, long delayMillis, Runnable task) {
        cancelLocked(roomId, null);
        scheduleLocked(new ScheduledTask(roomId, gameId, task), delayMillis);
    }

    synchronized void scheduleRetry(long roomId, String gameId, long delayMillis, Runnable task) {
        ScheduledTask current = tasksByRoom.get(roomId);
        if (current != null && !current.gameId.equals(gameId)) {
            return;
        }
        cancelLocked(roomId, gameId);
        scheduleLocked(new ScheduledTask(roomId, gameId, task), delayMillis);
    }

    synchronized void cancel(long roomId) {
        cancelLocked(roomId, null);
    }

    synchronized void cancel(long roomId, String gameId) {
        cancelLocked(roomId, gameId);
    }

    synchronized void complete(long roomId, String gameId) {
        cancelLocked(roomId, gameId);
    }

    synchronized int pendingTaskCount() {
        return tasksByRoom.size();
    }

    int queuedTimerTaskCount() {
        return timer.getQueue().size();
    }

    int queuedPhaseWorkCount() {
        return phaseWorkers.getQueue().size();
    }

    private void scheduleLocked(ScheduledTask task, long delayMillis) {
        tasksByRoom.put(task.roomId, task);
        task.future = timer.schedule(
                () -> dispatch(task),
                Math.max(1L, delayMillis),
                TimeUnit.MILLISECONDS);
    }

    private void dispatch(ScheduledTask task) {
        synchronized (this) {
            if (tasksByRoom.get(task.roomId) != task) {
                return;
            }
            task.future = null;
        }

        try {
            phaseWorkers.execute(() -> run(task));
        } catch (RejectedExecutionException saturated) {
            synchronized (this) {
                if (tasksByRoom.get(task.roomId) == task) {
                    task.future = timer.schedule(
                            () -> dispatch(task),
                            SATURATION_RETRY_DELAY_MILLIS,
                            TimeUnit.MILLISECONDS);
                }
            }
        }
    }

    private void run(ScheduledTask task) {
        try {
            task.callback.run();
            clearIfCurrent(task);
        } catch (RuntimeException failure) {
            log.error("Game phase callback failed; retrying room transition. roomId={}, gameId={}",
                    task.roomId, task.gameId, failure);
            retryIfNoReplacement(task);
        }
    }

    private synchronized void retryIfNoReplacement(ScheduledTask failedTask) {
        ScheduledTask current = tasksByRoom.get(failedTask.roomId);
        if (current != failedTask) {
            // A replacement owns the room, or the callback deliberately completed/cancelled itself.
            return;
        }
        tasksByRoom.remove(failedTask.roomId);
        scheduleLocked(new ScheduledTask(
                failedTask.roomId,
                failedTask.gameId,
                failedTask.callback),
                FAILURE_RETRY_DELAY_MILLIS);
    }

    private synchronized void clearIfCurrent(ScheduledTask task) {
        if (tasksByRoom.get(task.roomId) == task) {
            tasksByRoom.remove(task.roomId);
        }
    }

    private void cancelLocked(long roomId, String expectedGameId) {
        ScheduledTask current = tasksByRoom.get(roomId);
        if (current == null || (expectedGameId != null && !current.gameId.equals(expectedGameId))) {
            return;
        }
        tasksByRoom.remove(roomId);
        if (current.future != null) {
            current.future.cancel(false);
        }
    }

    @Override
    public synchronized void close() {
        tasksByRoom.values().forEach(task -> {
            if (task.future != null) {
                task.future.cancel(false);
            }
        });
        tasksByRoom.clear();
        timer.shutdownNow();
        phaseWorkers.shutdownNow();
    }

    private static final class ScheduledTask {
        private final long roomId;
        private final String gameId;
        private final Runnable callback;
        private ScheduledFuture<?> future;

        private ScheduledTask(long roomId, String gameId, Runnable callback) {
            this.roomId = roomId;
            this.gameId = gameId;
            this.callback = callback;
        }
    }
}
