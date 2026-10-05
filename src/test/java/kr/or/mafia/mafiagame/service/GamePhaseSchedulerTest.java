package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

class GamePhaseSchedulerTest {
    @Test
    void retriesAFailedRoomCallbackWithoutBlockingAnotherRoomDeadline() throws Exception {
        GamePhaseScheduler scheduler = new GamePhaseScheduler();
        CountDownLatch firstRoomEntered = new CountDownLatch(1);
        CountDownLatch releaseFirstRoom = new CountDownLatch(1);
        CountDownLatch secondRoomCompleted = new CountDownLatch(1);
        AtomicInteger firstRoomAttempts = new AtomicInteger();
        try {
            scheduler.schedule(1L, "game-a", 1L, () -> {
                firstRoomEntered.countDown();
                if (firstRoomAttempts.incrementAndGet() == 1) {
                    try {
                        if (!releaseFirstRoom.await(3, TimeUnit.SECONDS)) {
                            throw new IllegalStateException("test did not release the first room");
                        }
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw new IllegalStateException(interrupted);
                    }
                    throw new IllegalStateException("transient statistics failure");
                }
            });
            scheduler.schedule(2L, "game-b", 1L, secondRoomCompleted::countDown);

            assertThat(firstRoomEntered.await(2, TimeUnit.SECONDS)).isTrue();
            assertThat(secondRoomCompleted.await(1, TimeUnit.SECONDS)).isTrue();
            releaseFirstRoom.countDown();

            long retryDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (firstRoomAttempts.get() < 2 && System.nanoTime() < retryDeadline) {
                Thread.sleep(10L);
            }
            assertThat(firstRoomAttempts.get()).isGreaterThanOrEqualTo(2);
        } finally {
            releaseFirstRoom.countDown();
            scheduler.close();
        }
    }

    @Test
    void cancellingADeletedOldGameDoesNotCancelTheNextGameInTheSameRoom() throws Exception {
        GamePhaseScheduler scheduler = new GamePhaseScheduler();
        CountDownLatch nextGameRan = new CountDownLatch(1);
        try {
            scheduler.schedule(9L, "new-game", 10L, nextGameRan::countDown);
            scheduler.cancel(9L, "deleted-old-game");

            assertThat(nextGameRan.await(2, TimeUnit.SECONDS)).isTrue();
        } finally {
            scheduler.close();
        }
    }

    @Test
    void doesNotRetryAFailedCallbackAfterItsGameWasCancelled() throws Exception {
        GamePhaseScheduler scheduler = new GamePhaseScheduler();
        CountDownLatch failedCallback = new CountDownLatch(1);
        AtomicInteger attempts = new AtomicInteger();
        try {
            scheduler.schedule(3L, "deleted-game", 1L, () -> {
                attempts.incrementAndGet();
                scheduler.cancel(3L, "deleted-game");
                failedCallback.countDown();
                throw new IllegalStateException("room was deleted during callback");
            });

            assertThat(failedCallback.await(2, TimeUnit.SECONDS)).isTrue();
            Thread.sleep(1_200L);
            assertThat(attempts.get()).isEqualTo(1);
        } finally {
            scheduler.close();
        }
    }
}
