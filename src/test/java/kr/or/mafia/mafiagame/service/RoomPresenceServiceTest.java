package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.lang.reflect.Field;
import java.security.Principal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.Lock;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.dto.OnlinePlayerCount;
import kr.or.mafia.mafiagame.dto.RoomListUpdate;
import kr.or.mafia.mafiagame.dto.RoomLobbySnapshot;
import kr.or.mafia.mafiagame.dto.RoomReadyRequest;
import kr.or.mafia.mafiagame.dto.RoomSummary;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;
import kr.or.mafia.mafiagame.security.CustomUserDetails;

@ExtendWith(MockitoExtension.class)
class RoomPresenceServiceTest {
    @Mock
    private SimpMessagingTemplate messagingTemplate;
    @Mock
    private RoomService roomService;
    @Mock
    private RoomGameService roomGameService;

    private RoomPresenceService presenceService;
    private RoomGameLifecycleService lifecycleService;

    @AfterEach
    void stopPresenceWorkers() {
        presenceService.shutdownCleanupExecutor();
    }

    @BeforeEach
    void setUp() {
        presenceService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ZERO,
                Duration.ZERO,
                Duration.ZERO,
                roomGameService);
        lifecycleService = new RoomGameLifecycleService(presenceService, roomService, roomGameService);
        lenient().when(roomService.getRoom(anyLong())).thenAnswer(invocation -> switch (invocation.<Long>getArgument(0).intValue()) {
            case 1 -> room(1L, 10L);
            case 2 -> room(2L, 20L);
            case 3 -> room(3L, 30L, 2);
            case 4 -> lockedRoom(4L, 40L);
            case 5 -> room(5L, 50L, 9);
            default -> null;
        });
    }

    @Test
    void sameUserInMultipleSessionsCountsAsOneParticipantAndSharesReadyState() {
        Principal user = principal(10L, "host");

        presenceService.join(1L, "session-1", user);
        presenceService.join(1L, "session-2", user);
        presenceService.updateReady(1L, "session-2", new RoomReadyRequest(true));

        RoomPresenceState state = presenceService.currentState(1L);
        assertThat(state.participants()).hasSize(1);
        assertThat(state.participants().get(0).nickname()).isEqualTo("host");
        assertThat(state.participants().get(0).ready()).isTrue();
        assertThat(presenceService.currentCounts()).containsEntry(1L, 1);
        assertThat(presenceService.isParticipant(1L, "session-1")).isTrue();
        assertThat(presenceService.isParticipant(1L, "session-2")).isTrue();
    }

    @Test
    void currentCountReturnsDistinctLiveParticipantsForTheRequestedRoom() {
        Principal firstUser = principal(10L, "host");
        presenceService.join(1L, "room-1-tab-a", firstUser);
        presenceService.join(1L, "room-1-tab-b", firstUser);
        presenceService.join(2L, "room-2-tab", principal(20L, "guest"));

        assertThat(presenceService.currentCount(1L)).isEqualTo(1);
        assertThat(presenceService.currentCount(2L)).isEqualTo(1);
        assertThat(presenceService.currentCount(99L)).isZero();
    }

    @Test
    void closingOneTabKeepsParticipantUntilLastSessionLeaves() throws InterruptedException {
        Principal user = principal(10L, "host");
        presenceService.join(1L, "session-1", user);
        presenceService.join(1L, "session-2", user);

        presenceService.leave("session-1");

        assertThat(presenceService.currentState(1L).participants()).hasSize(1);
        assertThat(presenceService.isParticipant(1L, "session-1")).isFalse();
        assertThat(presenceService.isParticipant(1L, "session-2")).isTrue();
        verify(roomService, never()).deleteRoom(1L);

        presenceService.leave("session-2");
        awaitEmptyRoomCleanup(1L);
        assertThat(presenceService.currentState(1L)).isNull();
        verify(roomService).deleteRoom(1L);
    }

    private void awaitEmptyRoomCleanup(long roomId) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (System.nanoTime() < deadline) {
            if (presenceService.currentState(roomId) == null) {
                return;
            }
            Thread.sleep(10L);
        }
    }

    @Test
    void notifiesTheGameWhenTheLastSessionOfAPlayerLeaves() {
        presenceService.join(1L, "session-1", principal(10L, "host"));
        // Keep the room alive so empty-room deletion cannot supersede player departure.
        presenceService.join(1L, "guest-session", principal(11L, "guest"));

        presenceService.leave("session-1");

        verify(roomGameService).handlePlayerDeparture(1L, 10L);
        assertThat(presenceService.currentCount(1L)).isEqualTo(1);
        verify(roomGameService, never()).handlePlayerDeparture(1L, 11L);
    }

    @Test
    void cancelsGameDepartureWhenThePlayerReconnectsWithinTheGracePeriod() throws InterruptedException {
        RoomPresenceService reconnectingService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ZERO,
                Duration.ofSeconds(30),
                Duration.ofSeconds(10),
                roomGameService);
        RoomGameLifecycleService reconnectingLifecycleService = new RoomGameLifecycleService(
                reconnectingService, roomService, roomGameService);
        try {
            reconnectingService.join(1L, "old-session", principal(10L, "host"));
            reconnectingService.join(1L, "guest-2", principal(11L, "guest-2"));
            reconnectingService.join(1L, "guest-3", principal(12L, "guest-3"));
            reconnectingService.join(1L, "guest-4", principal(13L, "guest-4"));
            reconnectingService.updateReady(1L, "old-session", new RoomReadyRequest(true));
            reconnectingService.updateReady(1L, "guest-2", new RoomReadyRequest(true));
            reconnectingService.updateReady(1L, "guest-3", new RoomReadyRequest(true));
            reconnectingService.updateReady(1L, "guest-4", new RoomReadyRequest(true));
            when(roomService.startGame(1L)).thenReturn(true);
            reconnectingLifecycleService.startGame(1L, "old-session");
            reconnectingService.leave("old-session");
            reconnectingService.join(1L, "new-session", principal(10L, "host"));

            Thread.sleep(250L);

            verify(roomGameService, never()).handlePlayerDeparture(1L, 10L);
        } finally {
            reconnectingService.shutdownCleanupExecutor();
        }
    }

    @Test
    void secondDepartureUsesItsOwnReconnectGracePeriod() throws InterruptedException {
        RoomPresenceService reconnectingService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ofSeconds(5),
                Duration.ofMillis(500),
                Duration.ofMillis(100),
                roomGameService);
        try {
            reconnectingService.join(1L, "host-session", principal(10L, "host"));
            reconnectingService.join(1L, "guest-first-session", principal(11L, "guest"));
            reconnectingService.leave("guest-first-session");

            Thread.sleep(350L);
            reconnectingService.join(1L, "guest-reconnected-session", principal(11L, "guest"));
            reconnectingService.leave("guest-reconnected-session");

            // Past the first reservation's deadline, but still inside the replacement reservation.
            Thread.sleep(300L);
            verify(roomGameService, never()).handlePlayerDeparture(1L, 11L);

            await(Duration.ofSeconds(1), () ->
                    verify(roomGameService).handlePlayerDeparture(1L, 11L));
            verify(roomGameService, times(1)).handlePlayerDeparture(1L, 11L);
        } finally {
            reconnectingService.shutdownCleanupExecutor();
        }
    }

    @Test
    void joiningDifferentRoomRemovesEveryPreviousSession() throws InterruptedException {
        Principal user = principal(10L, "player");
        presenceService.join(1L, "old-1", user);
        presenceService.join(1L, "old-2", user);

        presenceService.join(2L, "new-1", user);

        awaitEmptyRoomCleanup(1L);
        assertThat(presenceService.currentState(1L)).isNull();
        assertThat(presenceService.currentState(2L).participants())
                .singleElement()
                .satisfies(participant -> assertThat(participant.userId()).isEqualTo(10L));
        assertThat(presenceService.isParticipant(1L, "old-1")).isFalse();
        assertThat(presenceService.isParticipant(1L, "old-2")).isFalse();
        assertThat(presenceService.isParticipant(2L, "new-1")).isTrue();
        verify(roomService).deleteRoom(1L);
    }

    @Test
    void leavingHostTransfersHostToRemainingParticipant() {
        presenceService.join(1L, "host-session", principal(10L, "host"));
        presenceService.join(1L, "guest-session", principal(11L, "guest"));

        presenceService.leave("host-session");

        assertThat(presenceService.currentState(1L).participants())
                .singleElement()
                .satisfies(participant -> {
                    assertThat(participant.userId()).isEqualTo(11L);
                    assertThat(participant.host()).isTrue();
                });
        verify(roomService).transferHost(1L, 11L);
    }

    @Test
    void keepsHostDuringReconnectGracePeriodForWaitingRoom() throws InterruptedException {
        RoomPresenceService reconnectingService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ZERO,
                Duration.ofMillis(100),
                Duration.ofMillis(100),
                roomGameService);
        try {
            reconnectingService.join(1L, "host-session", principal(10L, "host"));
            reconnectingService.join(1L, "guest-session", principal(11L, "guest"));

            reconnectingService.leave("host-session");

            assertThat(reconnectingService.currentState(1L).participants())
                    .singleElement()
                    .satisfies(participant -> {
                        assertThat(participant.userId()).isEqualTo(11L);
                        assertThat(participant.host()).isFalse();
                    });
            verify(roomService, never()).transferHost(1L, 11L);

            reconnectingService.join(1L, "reconnected-host-session", principal(10L, "host"));
            Thread.sleep(250L);

            assertThat(reconnectingService.currentState(1L).participants())
                    .filteredOn(participant -> participant.userId() == 10L)
                    .singleElement()
                    .satisfies(participant -> assertThat(participant.host()).isTrue());
            verify(roomService, never()).transferHost(1L, 11L);
        } finally {
            reconnectingService.shutdownCleanupExecutor();
        }
    }

    @Test
    void failedScheduledHostTransferKeepsThePreviousHostInMemory() throws InterruptedException {
        doThrow(new IllegalStateException("db unavailable"))
                .when(roomService).transferHost(1L, 11L);
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ofSeconds(5),
                Duration.ofSeconds(30),
                Duration.ofMillis(50),
                roomGameService);
        try {
            delayedService.join(1L, "host-session", principal(10L, "host"));
            delayedService.join(1L, "guest-session", principal(11L, "guest"));
            delayedService.leave("host-session");

            await(Duration.ofSeconds(1), () -> verify(roomService).transferHost(1L, 11L));
            assertThat(delayedService.currentState(1L).participants())
                    .singleElement()
                    .satisfies(participant -> {
                        assertThat(participant.userId()).isEqualTo(11L);
                        assertThat(participant.host()).isFalse();
                    });
        } finally {
            delayedService.shutdownCleanupExecutor();
        }
    }

    @Test
    void keepsEmptyRoomVisibleDuringCleanupGracePeriod() {
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate, roomService, Duration.ofSeconds(1));
        try {
            delayedService.join(1L, "delayed-session", principal(10L, "host"));
            delayedService.leave("delayed-session");

            assertThat(delayedService.currentState(1L).participants()).isEmpty();
            assertThat(delayedService.currentCounts()).containsEntry(1L, 0);
            verify(roomService, never()).deleteRoom(1L);
        } finally {
            delayedService.shutdownCleanupExecutor();
        }
    }

    @Test
    void deletesEmptyRoomAfterCleanupGracePeriodExpires() throws InterruptedException {
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate, roomService, Duration.ofMillis(100));
        try {
            delayedService.join(1L, "delayed-session", principal(10L, "host"));
            delayedService.leave("delayed-session");

            verify(roomService, never()).deleteRoom(1L);
            await(Duration.ofSeconds(2), () -> verify(roomService).deleteRoom(1L));
            assertThat(delayedService.currentState(1L)).isNull();
        } finally {
            delayedService.shutdownCleanupExecutor();
        }
    }

    @Test
    void rejoiningDuringCleanupGracePeriodCancelsRoomDeletion() throws InterruptedException {
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate, roomService, Duration.ofMillis(100));
        try {
            delayedService.join(1L, "first-session", principal(10L, "host"));
            delayedService.leave("first-session");
            delayedService.join(1L, "reconnected-session", principal(10L, "host"));

            Thread.sleep(300L);

            verify(roomService, never()).deleteRoom(1L);
            assertThat(delayedService.isParticipant(1L, "reconnected-session")).isTrue();
        } finally {
            delayedService.shutdownCleanupExecutor();
        }
    }

    @Test
    void shutdownCancelsPendingRoomCleanup() throws InterruptedException {
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ofMillis(150));
        delayedService.join(1L, "pending-cleanup-session", principal(10L, "host"));
        delayedService.leave("pending-cleanup-session");

        delayedService.shutdownCleanupExecutor();
        Thread.sleep(250L);

        verify(roomService, never()).deleteRoom(1L);
    }

    @Test
    void retriesEmptyRoomDeletionWhenDatabaseDeleteFails() throws InterruptedException {
        AtomicInteger deleteAttempts = new AtomicInteger();
        doAnswer(invocation -> {
            if (deleteAttempts.getAndIncrement() == 0) {
                throw new IllegalStateException("db unavailable");
            }
            return null;
        }).when(roomService).deleteRoom(1L);
        RoomPresenceService delayedService = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ofMillis(50),
                Duration.ZERO,
                Duration.ZERO,
                roomGameService);
        try {
            delayedService.join(1L, "delayed-session", principal(10L, "host"));
            delayedService.leave("delayed-session");

            await(Duration.ofSeconds(2), () -> verify(roomService, atLeast(2)).deleteRoom(1L));
            assertThat(delayedService.currentState(1L)).isNull();
            assertThat(deleteAttempts.get()).isGreaterThanOrEqualTo(2);
            await(Duration.ofSeconds(2), () -> verify(roomGameService).forgetDeletedRoom(1L));
        } finally {
            delayedService.shutdownCleanupExecutor();
        }
    }

    @Test
    void failedHostTransferLeavesPresenceStateUntouched() {
        presenceService.join(1L, "host-session", principal(10L, "host"));
        presenceService.join(1L, "guest-session", principal(11L, "guest"));
        reset(roomService);
        doThrow(new IllegalStateException("db unavailable"))
                .when(roomService).transferHost(1L, 11L);

        assertThatThrownBy(() -> presenceService.leave("host-session"))
                .isInstanceOf(IllegalStateException.class);

        assertThat(presenceService.isParticipant(1L, "host-session")).isTrue();
        assertThat(presenceService.currentState(1L).participants()).hasSize(2);
    }

    @Test
    void guestJoiningBeforePersistedHostDoesNotTakeHostRole() {
        presenceService.join(1L, "guest-session", principal(11L, "guest"));

        assertThat(presenceService.currentState(1L).participants())
                .singleElement()
                .satisfies(participant -> assertThat(participant.host()).isFalse());
        verify(roomService, never()).transferHost(1L, 11L);

        presenceService.join(1L, "host-session", principal(10L, "host"));
        assertThat(presenceService.currentState(1L).participants())
                .filteredOn(participant -> participant.userId() == 10L)
                .singleElement()
                .satisfies(participant -> assertThat(participant.host()).isTrue());
    }

    @Test
    void fullTargetRoomRejectsNewParticipantWithoutLeavingCurrentRoom() {
        Principal movingUser = principal(10L, "moving");
        presenceService.join(1L, "old-session", movingUser);
        presenceService.join(3L, "full-1", principal(30L, "one"));
        presenceService.join(3L, "full-2", principal(31L, "two"));

        assertThatThrownBy(() -> presenceService.join(3L, "new-session", movingUser))
                .isInstanceOf(RoomWebSocketException.class);

        assertThat(presenceService.isParticipant(1L, "old-session")).isTrue();
        assertThat(presenceService.currentState(3L).participants()).hasSize(2);
        assertThat(presenceService.isParticipant(3L, "new-session")).isFalse();
        assertThat(presenceService.currentOnlinePlayerCount()).isEqualTo(3);
    }

    @Test
    void rejectedJoinDoesNotRegisterAnOnlinePlayer() {
        presenceService.join(3L, "full-1", principal(30L, "one"));
        presenceService.join(3L, "full-2", principal(31L, "two"));

        assertThatThrownBy(() -> presenceService.join(3L, "rejected", principal(32L, "three")))
                .isInstanceOf(RoomWebSocketException.class);

        assertThat(presenceService.currentOnlinePlayerCount()).isEqualTo(2);
        assertThat(presenceService.currentState(3L).participants()).hasSize(2);
    }

    @Test
    void ongoingGameAllowsRejoinButRejectsNewParticipantWithoutChangingPresence() {
        Principal host = principal(10L, "host");
        presenceService.join(1L, "host-session", host);
        presenceService.join(1L, "guest-2", principal(11L, "guest-2"));
        presenceService.join(1L, "guest-3", principal(12L, "guest-3"));
        presenceService.join(1L, "guest-4", principal(13L, "guest-4"));
        presenceService.updateReady(1L, "host-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-2", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-3", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-4", new RoomReadyRequest(true));
        when(roomService.startGame(1L)).thenReturn(true);
        lifecycleService.startGame(1L, "host-session");

        assertThatThrownBy(() -> presenceService.join(1L, "new-session", principal(14L, "new")))
                .isInstanceOf(RoomWebSocketException.class);
        assertThat(presenceService.currentState(1L).status()).isEqualTo("PLAYING");
        assertThat(presenceService.currentOnlinePlayerCount()).isEqualTo(4);

        RoomPresenceState rejoined = presenceService.join(1L, "reconnected-session", host);
        assertThat(rejoined.status()).isEqualTo("PLAYING");
        assertThat(rejoined.participants()).hasSize(4);
    }

    @Test
    void slowGameStartDoesNotBlockOtherRoomsAndAppliesDisconnectAfterCommit() throws Exception {
        CountDownLatch databaseStartEntered = new CountDownLatch(1);
        CountDownLatch allowDatabaseStartToFinish = new CountDownLatch(1);
        when(roomService.startGame(1L)).thenAnswer(invocation -> {
            databaseStartEntered.countDown();
            if (!allowDatabaseStartToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test game start.");
            }
            return true;
        });
        presenceService.join(1L, "start-host", principal(10L, "host"));
        presenceService.join(1L, "start-guest-2", principal(11L, "guest-2"));
        presenceService.join(1L, "start-guest-3", principal(12L, "guest-3"));
        presenceService.join(1L, "start-guest-4", principal(13L, "guest-4"));
        presenceService.updateReady(1L, "start-host", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "start-guest-2", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "start-guest-3", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "start-guest-4", new RoomReadyRequest(true));

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<RoomPresenceState> start = executor.submit(
                    () -> lifecycleService.startGame(1L, "start-host"));
            assertThat(databaseStartEntered.await(2, TimeUnit.SECONDS)).isTrue();

            long unrelatedRoomRequestStarted = System.nanoTime();
            presenceService.join(2L, "unrelated-room", principal(20L, "other-room-user"));
            long unrelatedRoomJoinMillis = TimeUnit.NANOSECONDS.toMillis(
                    System.nanoTime() - unrelatedRoomRequestStarted);
            System.out.println("SLOW_START_OTHER_ROOM_JOIN {\"dbStartBlocked\":true,\"joinMillis\":"
                    + unrelatedRoomJoinMillis + ",\"runtime\":\"mock latch\"}");
            assertThat(unrelatedRoomJoinMillis).isLessThan(2_000L);
            assertThat(presenceService.currentCount(2L)).isEqualTo(1);
            assertThat(presenceService.currentCount(1L)).isEqualTo(4);
            assertThatThrownBy(() -> presenceService.updateReady(
                    1L, "start-guest-2", new RoomReadyRequest(false)))
                    .isInstanceOf(RoomWebSocketException.class);

            presenceService.leave("start-host");
            assertThat(presenceService.currentCount(1L))
                    .as("disconnect removal waits until startup has a committed game state")
                    .isEqualTo(4);
            allowDatabaseStartToFinish.countDown();
            assertThat(start.get(2, TimeUnit.SECONDS).status()).isEqualTo("PLAYING");
            verify(roomGameService).handlePlayerDeparture(1L, 10L);
            assertThat(presenceService.isParticipant(1L, "start-host")).isFalse();
            assertThat(presenceService.currentState(1L).status()).isEqualTo("PLAYING");
        } finally {
            allowDatabaseStartToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void slowFinishedRoomResetDoesNotBlockOtherRoomPresence() throws Exception {
        CountDownLatch resetStarted = new CountDownLatch(1);
        CountDownLatch allowResetToFinish = new CountDownLatch(1);
        when(roomService.startGame(1L)).thenReturn(true);
        when(roomService.resetGameToWaiting(1L)).thenAnswer(invocation -> {
            resetStarted.countDown();
            if (!allowResetToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test game reset.");
            }
            return true;
        });
        presenceService.join(1L, "reset-host", principal(10L, "host"));
        presenceService.join(1L, "reset-guest-2", principal(11L, "guest-2"));
        presenceService.join(1L, "reset-guest-3", principal(12L, "guest-3"));
        presenceService.join(1L, "reset-guest-4", principal(13L, "guest-4"));
        presenceService.updateReady(1L, "reset-host", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "reset-guest-2", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "reset-guest-3", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "reset-guest-4", new RoomReadyRequest(true));
        lifecycleService.startGame(1L, "reset-host");

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> reset = executor.submit(
                    () -> lifecycleService.handleGameFinished(new RoomGameFinishedEvent(1L)));
            assertThat(resetStarted.await(2, TimeUnit.SECONDS)).isTrue();
            long requestStarted = System.nanoTime();
            presenceService.join(2L, "during-reset-other-room", principal(20L, "other-room"));
            long otherRoomJoinMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - requestStarted);
            System.out.println("SLOW_RESET_OTHER_ROOM_JOIN {\"dbResetBlocked\":true,\"joinMillis\":"
                    + otherRoomJoinMillis + ",\"runtime\":\"mock latch\"}");
            assertThat(otherRoomJoinMillis).isLessThan(2_000L);
            assertThat(presenceService.currentState(1L).status()).isEqualTo("PLAYING");

            allowResetToFinish.countDown();
            reset.get(2, TimeUnit.SECONDS);
            assertThat(presenceService.currentState(1L).status()).isEqualTo("WAITING");
            assertThat(presenceService.currentState(1L).participants())
                    .allSatisfy(participant -> assertThat(participant.ready()).isFalse());
        } finally {
            allowResetToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void retriesGameResetAfterAnInFlightHostTransferCompletes() throws Exception {
        CountDownLatch transferStarted = new CountDownLatch(1);
        CountDownLatch allowTransferToFinish = new CountDownLatch(1);
        doAnswer(invocation -> {
            transferStarted.countDown();
            if (!allowTransferToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the host transfer.");
            }
            return null;
        }).when(roomService).transferHost(1L, 11L);
        when(roomService.resetGameToWaiting(1L)).thenReturn(true);
        presenceService.join(1L, "reset-transfer-host", principal(10L, "host"));
        presenceService.join(1L, "reset-transfer-successor", principal(11L, "successor"));

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> leavingHost = executor.submit(() -> presenceService.leave("reset-transfer-host"));
            assertThat(transferStarted.await(2, TimeUnit.SECONDS)).isTrue();

            // Model the final game action completing while the previously reserved transfer is pending.
            setRoomStatusForTest(1L, "PLAYING");
            lifecycleService.handleGameFinished(new RoomGameFinishedEvent(1L));
            verify(roomService, never()).resetGameToWaiting(1L);

            allowTransferToFinish.countDown();
            leavingHost.get(2, TimeUnit.SECONDS);

            verify(roomService).resetGameToWaiting(1L);
            assertThat(presenceService.currentState(1L).status()).isEqualTo("WAITING");
            assertThat(presenceService.currentState(1L).participants())
                    .allSatisfy(participant -> assertThat(participant.ready()).isFalse());
        } finally {
            allowTransferToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void slowImmediateHostTransferDoesNotBlockOtherRoomsAndDefersSameRoomLeaves() throws Exception {
        CountDownLatch transferStarted = new CountDownLatch(1);
        CountDownLatch allowTransferToFinish = new CountDownLatch(1);
        doAnswer(invocation -> {
            transferStarted.countDown();
            if (!allowTransferToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test host transfer.");
            }
            return null;
        }).when(roomService).transferHost(1L, 11L);
        presenceService.join(1L, "transfer-host", principal(10L, "host"));
        presenceService.join(1L, "transfer-successor", principal(11L, "successor"));

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> leavingHost = executor.submit(() -> presenceService.leave("transfer-host"));
            assertThat(transferStarted.await(2, TimeUnit.SECONDS)).isTrue();

            long requestStarted = System.nanoTime();
            presenceService.join(2L, "transfer-other-room", principal(20L, "other-room"));
            long unrelatedRoomJoinMillis = TimeUnit.NANOSECONDS.toMillis(
                    System.nanoTime() - requestStarted);
            System.out.println("SLOW_HOST_TRANSFER_OTHER_ROOM_JOIN {\"dbTransferBlocked\":true,\"joinMillis\":"
                    + unrelatedRoomJoinMillis + ",\"runtime\":\"mock latch\"}");
            assertThat(unrelatedRoomJoinMillis).isLessThan(2_000L);

            presenceService.leave("transfer-successor");
            assertThat(presenceService.currentCount(1L))
                    .as("same-room disconnect stays queued until the database host transfer is resolved")
                    .isEqualTo(2);
            allowTransferToFinish.countDown();
            leavingHost.get(2, TimeUnit.SECONDS);

            await(Duration.ofSeconds(2), () -> {
                assertThat(presenceService.currentState(1L)).isNull();
                verify(roomService).deleteRoom(1L);
            });
            assertThat(presenceService.currentOnlinePlayerCount()).isEqualTo(1);
            verify(roomService).transferHost(1L, 11L);
        } finally {
            allowTransferToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void slowScheduledHostTransferDoesNotBlockOtherRoomPresence() throws Exception {
        CountDownLatch transferStarted = new CountDownLatch(1);
        CountDownLatch allowTransferToFinish = new CountDownLatch(1);
        doAnswer(invocation -> {
            transferStarted.countDown();
            if (!allowTransferToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test scheduled host transfer.");
            }
            return null;
        }).when(roomService).transferHost(1L, 11L);

        RoomPresenceService delayedPresence = new RoomPresenceService(
                messagingTemplate,
                roomService,
                Duration.ZERO,
                Duration.ZERO,
                Duration.ofMillis(20),
                roomGameService);
        try {
            delayedPresence.join(1L, "scheduled-transfer-host", principal(10L, "host"));
            delayedPresence.join(1L, "scheduled-transfer-successor", principal(11L, "successor"));
            delayedPresence.leave("scheduled-transfer-host");
            assertThat(transferStarted.await(2, TimeUnit.SECONDS)).isTrue();

            long requestStarted = System.nanoTime();
            delayedPresence.join(2L, "scheduled-transfer-other-room", principal(20L, "other-room"));
            long unrelatedRoomJoinMillis = TimeUnit.NANOSECONDS.toMillis(
                    System.nanoTime() - requestStarted);
            System.out.println("SLOW_SCHEDULED_HOST_TRANSFER_OTHER_ROOM_JOIN "
                    + "{\"dbTransferBlocked\":true,\"joinMillis\":" + unrelatedRoomJoinMillis
                    + ",\"runtime\":\"mock latch\"}");
            assertThat(unrelatedRoomJoinMillis).isLessThan(2_000L);
            assertThat(delayedPresence.currentState(1L).participants())
                    .singleElement()
                    .satisfies(player -> assertThat(player.host()).isFalse());

            allowTransferToFinish.countDown();
            await(Duration.ofSeconds(2), () -> assertThat(delayedPresence.currentState(1L).participants())
                    .singleElement()
                    .satisfies(player -> {
                        assertThat(player.userId()).isEqualTo(11L);
                        assertThat(player.host()).isTrue();
                    }));
            verify(roomService).transferHost(1L, 11L);
        } finally {
            allowTransferToFinish.countDown();
            delayedPresence.shutdownCleanupExecutor();
        }
    }

    @Test
    void departedPlayerRejoinsPlayingRoomAsSpectatorButNewPlayerCannot() {
        presenceService.join(1L, "old-session", principal(10L, "host"));
        presenceService.join(1L, "guest-2", principal(11L, "guest-2"));
        presenceService.join(1L, "guest-3", principal(12L, "guest-3"));
        presenceService.join(1L, "guest-4", principal(13L, "guest-4"));
        presenceService.updateReady(1L, "old-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-2", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-3", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-4", new RoomReadyRequest(true));
        when(roomService.startGame(1L)).thenReturn(true);
        lifecycleService.startGame(1L, "old-session");
        presenceService.leave("old-session");
        when(roomGameService.isDepartedPlayer(1L, 10L)).thenReturn(true);

        RoomPresenceState state = presenceService.join(
                1L, "returned-session", principal(10L, "host"));

        assertThat(state.status()).isEqualTo("PLAYING");
        assertThat(state.participants()).hasSize(4);
        assertThatThrownBy(() -> presenceService.join(
                1L, "outsider-session", principal(14L, "outsider")))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void concurrentJoinsNeverExceedRoomCapacity() throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(8);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        try {
            for (int index = 0; index < 10; index++) {
                long userId = 100L + index;
                String sessionId = "concurrent-" + index;
                results.add(executor.submit(() -> {
                    start.await();
                    try {
                        presenceService.join(3L, sessionId, principal(userId, "user" + userId));
                        return true;
                    } catch (RoomWebSocketException exception) {
                        return false;
                    }
                }));
            }

            start.countDown();
            long successfulJoins = 0;
            for (Future<Boolean> result : results) {
                if (result.get()) {
                    successfulJoins++;
                }
            }

            assertThat(successfulJoins).isEqualTo(2);
            assertThat(presenceService.currentState(3L).participants()).hasSize(2);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void roomSnapshotsUseCachedSettingsWithoutFurtherDatabaseQueries() {
        presenceService.join(1L, "cached-room-session", principal(10L, "host"));
        clearInvocations(roomService);

        presenceService.updateReady(1L, "cached-room-session", new RoomReadyRequest(true));
        RoomPresenceState currentState = presenceService.currentState(1L);

        assertThat(currentState.capacity()).isEqualTo(8);
        assertThat(currentState.status()).isEqualTo("WAITING");
        assertThat(currentState.locked()).isFalse();
        assertThat(currentState.participants()).singleElement()
                .satisfies(participant -> assertThat(participant.ready()).isTrue());
        verify(roomService, never()).getRoom(anyLong());
    }

    @Test
    void databaseRoomLookupDoesNotHoldThePresenceWriteLock() throws Exception {
        CountDownLatch lookupStarted = new CountDownLatch(1);
        CountDownLatch allowLookupToFinish = new CountDownLatch(1);
        when(roomService.getRoom(1L)).thenAnswer(invocation -> {
            lookupStarted.countDown();
            if (!allowLookupToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test room lookup.");
            }
            return room(1L, 10L);
        });

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<RoomPresenceState> joining = executor.submit(() ->
                    presenceService.join(1L, "slow-lookup-session", principal(10L, "host")));
            assertThat(lookupStarted.await(2, TimeUnit.SECONDS)).isTrue();

            Future<Map<Long, Integer>> counts = executor.submit(presenceService::currentCounts);
            assertThat(counts.get(2, TimeUnit.SECONDS)).isEmpty();

            allowLookupToFinish.countDown();
            assertThat(joining.get(2, TimeUnit.SECONDS).participants()).hasSize(1);
        } finally {
            allowLookupToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void staleRoomLookupCannotRejoinAfterEmptyRoomDeletionCompletes() throws Exception {
        presenceService.join(1L, "deleting-room-host", principal(10L, "host"));
        clearInvocations(roomService);

        CountDownLatch staleLookupStarted = new CountDownLatch(1);
        CountDownLatch allowStaleLookupToFinish = new CountDownLatch(1);
        AtomicInteger lookupCount = new AtomicInteger();
        when(roomService.getRoom(1L)).thenAnswer(invocation -> {
            if (lookupCount.incrementAndGet() == 1) {
                staleLookupStarted.countDown();
                if (!allowStaleLookupToFinish.await(5, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("Timed out waiting to release the stale room lookup.");
                }
                return room(1L, 10L);
            }
            return null;
        });

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<RoomPresenceState> joining = executor.submit(() ->
                    presenceService.join(1L, "stale-lookup-session", principal(11L, "guest")));
            assertThat(staleLookupStarted.await(2, TimeUnit.SECONDS)).isTrue();

            presenceService.leave("deleting-room-host");
            await(Duration.ofSeconds(2), () -> assertThat(presenceService.currentState(1L)).isNull());
            allowStaleLookupToFinish.countDown();

            assertThatThrownBy(() -> joining.get(2, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(RoomWebSocketException.class);
            assertThat(presenceService.currentOnlinePlayerCount()).isZero();
            verify(roomService, times(2)).getRoom(1L);
        } finally {
            allowStaleLookupToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void lobbyCountBroadcastsOnlyWhenParticipantCountChanges() {
        presenceService.join(1L, "count-host", principal(10L, "host"));
        presenceService.join(1L, "count-guest", principal(11L, "guest"));
        clearInvocations(messagingTemplate);

        presenceService.updateReady(1L, "count-guest", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "count-guest", new RoomReadyRequest(false));

        verify(messagingTemplate, never()).convertAndSend(
                eq("/topic/rooms/presence"), any(RoomListUpdate.class));
        verify(messagingTemplate, never()).convertAndSend(
                eq("/topic/rooms/presence"), any(OnlinePlayerCount.class));

        presenceService.join(1L, "count-third", principal(12L, "third"));

        verify(messagingTemplate).convertAndSend(
                eq("/topic/rooms/presence"), any(RoomListUpdate.class));
        verify(messagingTemplate).convertAndSend(
                eq("/topic/rooms/presence"), any(OnlinePlayerCount.class));
    }

    @Test
    void lobbySnapshotReturnsRoomSummaryAndOnlineCountWithoutBroadcastingItToEveryone() {
        presenceService.join(1L, "snapshot-host", principal(10L, "host"));
        clearInvocations(messagingTemplate);

        RoomLobbySnapshot snapshot = presenceService.currentLobbySnapshot();

        assertThat(snapshot.onlinePlayers()).isEqualTo(1);
        assertThat(snapshot.rooms()).singleElement().satisfies(room -> {
            assertThat(room.roomId()).isEqualTo(1L);
            assertThat(room.currentPlayers()).isEqualTo(1);
            assertThat(room.status()).isEqualTo("WAITING");
        });
        verify(messagingTemplate, never()).convertAndSend(eq("/topic/rooms/presence"), any(Object.class));
    }

    @Test
    void staleRoomCountBroadcastDoesNotOverwriteTheLatestPresenceCount() throws Exception {
        CountDownLatch staleRoomBroadcastStarted = new CountDownLatch(1);
        CountDownLatch allowStaleRoomBroadcastToContinue = new CountDownLatch(1);
        ConcurrentLinkedQueue<Integer> sentRoomCounts = new ConcurrentLinkedQueue<>();
        doAnswer(invocation -> {
            String destination = invocation.getArgument(0);
            Object payload = invocation.getArgument(1);
            if ("/topic/rooms/1/presence".equals(destination)
                    && payload instanceof RoomPresenceState state
                    && state.participants().size() == 1
                    && staleRoomBroadcastStarted.getCount() > 0) {
                staleRoomBroadcastStarted.countDown();
                if (!allowStaleRoomBroadcastToContinue.await(5, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("Timed out waiting to release the stale room broadcast.");
                }
            }
            if ("/topic/rooms/presence".equals(destination)
                    && payload instanceof RoomListUpdate update
                    && update.roomId() == 1L) {
                sentRoomCounts.add(update.currentPlayers());
            }
            return null;
        }).when(messagingTemplate).convertAndSend(any(String.class), any(Object.class));

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<RoomPresenceState> firstJoin = executor.submit(() ->
                    presenceService.join(1L, "first-count-session", principal(10L, "host")));
            assertThat(staleRoomBroadcastStarted.await(2, TimeUnit.SECONDS)).isTrue();

            Future<RoomPresenceState> secondJoin = executor.submit(() ->
                    presenceService.join(1L, "second-count-session", principal(11L, "guest")));
            assertThat(secondJoin.get(2, TimeUnit.SECONDS).participants()).hasSize(2);

            allowStaleRoomBroadcastToContinue.countDown();
            assertThat(firstJoin.get(2, TimeUnit.SECONDS).participants()).hasSize(1);
        } finally {
            allowStaleRoomBroadcastToContinue.countDown();
            executor.shutdownNow();
        }

        assertThat(sentRoomCounts).containsExactly(2);
    }

    @Test
    void lobbySnapshotReflectsTheLatestPresenceWhenAnotherJoinCompletes() throws Exception {
        presenceService.join(1L, "snapshot-race-host", principal(10L, "host"));
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<RoomPresenceState> secondJoin = executor.submit(() ->
                    presenceService.join(1L, "snapshot-race-guest", principal(11L, "guest")));
            assertThat(secondJoin.get(2, TimeUnit.SECONDS).participants()).hasSize(2);
            RoomLobbySnapshot snapshot = presenceService.currentLobbySnapshot();
            assertThat(snapshot.rooms()).singleElement()
                    .extracting(RoomListUpdate::currentPlayers).isEqualTo(2);
            assertThat(snapshot.onlinePlayers()).isEqualTo(2);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void lobbySnapshotDoesNotPublishRoomStateOrBlockAnotherRoomsPresenceWrite() throws Exception {
        presenceService.join(1L, "snapshot-write-host", principal(10L, "host"));
        clearInvocations(messagingTemplate);
        ExecutorService executor = Executors.newFixedThreadPool(3);
        try {
            RoomLobbySnapshot snapshot = presenceService.currentLobbySnapshot();
            assertThat(snapshot.rooms()).singleElement()
                    .extracting(RoomListUpdate::currentPlayers).isEqualTo(1);

            Future<RoomPresenceState> otherRoomJoin = executor.submit(() ->
                    presenceService.join(2L, "other-room-session", principal(20L, "other")));
            Future<?> readyUpdate = executor.submit(() ->
                    presenceService.updateReady(1L, "snapshot-write-host", new RoomReadyRequest(true)));
            await(Duration.ofSeconds(2), () -> assertThat(presenceService.currentState(1L)
                    .participants().get(0).ready()).isTrue());

            assertThat(otherRoomJoin.get(2, TimeUnit.SECONDS).participants()).hasSize(1);
            readyUpdate.get(2, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void lobbySnapshotIsAvailableWhileRoomDeletionWorkersAreBlocked() throws Exception {
        CountDownLatch maintenanceDeletesStarted = new CountDownLatch(2);
        CountDownLatch allowMaintenanceDeletesToFinish = new CountDownLatch(1);
        doAnswer(invocation -> {
            maintenanceDeletesStarted.countDown();
            if (!allowMaintenanceDeletesToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release maintenance deletion tasks.");
            }
            return null;
        }).when(roomService).deleteRoom(anyLong());

        presenceService.join(1L, "first-maintenance-host", principal(10L, "first"));
        presenceService.join(2L, "second-maintenance-host", principal(20L, "second"));
        presenceService.leave("first-maintenance-host");
        presenceService.leave("second-maintenance-host");
        try {
            assertThat(maintenanceDeletesStarted.await(2, TimeUnit.SECONDS)).isTrue();
            clearInvocations(messagingTemplate);

            RoomLobbySnapshot snapshot = presenceService.currentLobbySnapshot();
            assertThat(snapshot.onlinePlayers()).isZero();
            assertThat(snapshot.rooms()).hasSize(2)
                    .allSatisfy(room -> assertThat(room.currentPlayers()).isZero());
        } finally {
            allowMaintenanceDeletesToFinish.countDown();
        }
        await(Duration.ofSeconds(2), () -> {
            assertThat(presenceService.currentState(1L)).isNull();
            assertThat(presenceService.currentState(2L)).isNull();
        });
    }

    @Test
    void emptyRoomDatabaseDeleteDoesNotHoldThePresenceWriteLock() throws Exception {
        CountDownLatch deleteStarted = new CountDownLatch(1);
        CountDownLatch allowDeleteToFinish = new CountDownLatch(1);
        doAnswer(invocation -> {
            deleteStarted.countDown();
            if (!allowDeleteToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test room deletion.");
            }
            return null;
        }).when(roomService).deleteRoom(1L);

        presenceService.join(1L, "delete-room-host", principal(10L, "host"));
        presenceService.join(2L, "other-room-host", principal(20L, "other"));
        ExecutorService observer = Executors.newSingleThreadExecutor();
        try {
            presenceService.leave("delete-room-host");
            assertThat(deleteStarted.await(2, TimeUnit.SECONDS)).isTrue();

            Future<Map<Long, Integer>> counts = observer.submit(presenceService::currentCounts);
            assertThat(counts.get(2, TimeUnit.SECONDS))
                    .containsEntry(1L, 0)
                    .containsEntry(2L, 1);
        } finally {
            allowDeleteToFinish.countDown();
            observer.shutdownNow();
        }

        await(Duration.ofSeconds(2), () -> assertThat(presenceService.currentState(1L)).isNull());
    }

    @Test
    void rejectsInvalidJoinAndReadyRequests() {
        assertThatThrownBy(() -> presenceService.join(1L, "", principal(10L, "host")))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> presenceService.join(999L, "session", principal(10L, "host")))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> presenceService.updateReady(1L, "unknown", new RoomReadyRequest(true)))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void lockedRoomRequiresVerifiedHttpSessionAccess() {
        Principal host = principal(40L, "host");
        Principal user = principal(41L, "guest");

        presenceService.join(4L, "host-session", host, false);
        assertThat(presenceService.isParticipant(4L, "host-session")).isTrue();

        assertThatThrownBy(() -> presenceService.join(4L, "locked-session", user, false))
                .isInstanceOf(RoomWebSocketException.class);

        presenceService.join(4L, "locked-session", user, true);
        assertThat(presenceService.isParticipant(4L, "locked-session")).isTrue();
    }

    @Test
    void broadcastsUpdatedCapacityAndLockStateToAllRoomParticipants() {
        RoomSummary room = room(1L, 10L, 8);
        when(roomService.getRoom(1L)).thenReturn(room);
        RoomService.PreparedRoomSettings prepared = new RoomService.PreparedRoomSettings(
                1L, 10L, 6, true, "encoded-password", false);
        when(roomService.prepareRoomSettings(1L, 10L, 6, true, "secret", 2))
                .thenReturn(prepared);
        doAnswer(invocation -> {
            room.setMaxPlayers(prepared.maxPlayers());
            room.setLocked(prepared.passwordEnabled());
            return null;
        }).when(roomService).applyRoomSettings(prepared, 2);

        presenceService.join(1L, "host-session", principal(10L, "host"));
        presenceService.join(1L, "guest-session", principal(11L, "guest"));

        RoomPresenceState updated = presenceService.updateRoomSettings(
                1L,
                10L,
                6,
                true,
                "secret");

        assertThat(updated).isNotNull();
        assertThat(updated.participants()).hasSize(2);
        assertThat(updated.capacity()).isEqualTo(6);
        assertThat(updated.locked()).isTrue();
        verify(roomService).prepareRoomSettings(1L, 10L, 6, true, "secret", 2);
        verify(roomService).applyRoomSettings(prepared, 2);
        verify(messagingTemplate).convertAndSend("/topic/rooms/1/presence", updated);
    }

    @Test
    void roomSettingsRechecksCapacityAfterThePasswordHashPreparationRuns() throws Exception {
        CountDownLatch preparationStarted = new CountDownLatch(1);
        CountDownLatch allowPreparationToFinish = new CountDownLatch(1);
        RoomService.PreparedRoomSettings prepared = new RoomService.PreparedRoomSettings(
                1L, 10L, 4, true, "encoded-password", false);
        doAnswer(invocation -> {
            preparationStarted.countDown();
            if (!allowPreparationToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release room settings preparation.");
            }
            return prepared;
        }).when(roomService).prepareRoomSettings(1L, 10L, 4, true, "secret", 1);

        presenceService.join(1L, "settings-host", principal(10L, "host"));
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<RoomPresenceState> update = executor.submit(() -> presenceService.updateRoomSettings(
                    1L, 10L, 4, true, "secret"));
            assertThat(preparationStarted.await(2, TimeUnit.SECONDS)).isTrue();
            presenceService.join(1L, "settings-guest-1", principal(11L, "guest-1"));
            presenceService.join(1L, "settings-guest-2", principal(12L, "guest-2"));
            presenceService.join(1L, "settings-guest-3", principal(13L, "guest-3"));
            presenceService.join(1L, "settings-guest-4", principal(14L, "guest-4"));
            allowPreparationToFinish.countDown();

            assertThatThrownBy(() -> update.get(2, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(RoomService.RoomSettingsException.class);
            verify(roomService, never()).applyRoomSettings(any(RoomService.PreparedRoomSettings.class), any(Integer.class));
        } finally {
            allowPreparationToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void deferredRoomDeletionWaitsForAnInFlightSettingsWrite() throws Exception {
        CountDownLatch settingsWriteStarted = new CountDownLatch(1);
        CountDownLatch allowSettingsWriteToFinish = new CountDownLatch(1);
        RoomService.PreparedRoomSettings prepared = new RoomService.PreparedRoomSettings(
                1L, 10L, 8, true, "encoded-password", false);
        when(roomService.prepareRoomSettings(1L, 10L, 8, true, "secret", 1))
                .thenReturn(prepared);
        doAnswer(invocation -> {
            settingsWriteStarted.countDown();
            if (!allowSettingsWriteToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test settings update.");
            }
            return null;
        }).when(roomService).applyRoomSettings(prepared, 1);

        presenceService.join(1L, "settings-delete-host", principal(10L, "host"));
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<RoomPresenceState> settings = executor.submit(() -> presenceService.updateRoomSettings(
                    1L, 10L, 8, true, "secret"));
            assertThat(settingsWriteStarted.await(2, TimeUnit.SECONDS)).isTrue();

            presenceService.leave("settings-delete-host");
            Thread.sleep(150L);
            verify(roomService, never()).deleteRoom(1L);

            allowSettingsWriteToFinish.countDown();
            settings.get(2, TimeUnit.SECONDS);
            await(Duration.ofSeconds(2), () -> verify(roomService).deleteRoom(1L));
            assertThat(presenceService.currentState(1L)).isNull();
            assertThat(presenceService.retainedRoomStateCount()).isZero();
        } finally {
            allowSettingsWriteToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void slowSettingsDatabaseWriteDoesNotBlockOtherRoomPresenceOperations() throws Exception {
        CountDownLatch settingsWriteStarted = new CountDownLatch(1);
        CountDownLatch allowSettingsWriteToFinish = new CountDownLatch(1);
        RoomService.PreparedRoomSettings prepared = new RoomService.PreparedRoomSettings(
                1L, 10L, 8, true, "encoded-password", false);
        when(roomService.prepareRoomSettings(1L, 10L, 8, true, "secret", 1))
                .thenReturn(prepared);
        doAnswer(invocation -> {
            settingsWriteStarted.countDown();
            if (!allowSettingsWriteToFinish.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting to release the test settings write.");
            }
            return null;
        }).when(roomService).applyRoomSettings(prepared, 1);

        presenceService.join(1L, "slow-settings-host", principal(10L, "host"));
        presenceService.join(2L, "other-room-host", principal(20L, "other-host"));
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<RoomPresenceState> settingsWrite = executor.submit(() -> presenceService.updateRoomSettings(
                    1L, 10L, 8, true, "secret"));
            assertThat(settingsWriteStarted.await(2, TimeUnit.SECONDS)).isTrue();

            assertThatThrownBy(() -> presenceService.join(
                    1L, "same-room-during-settings", principal(12L, "same-room"), true))
                    .isInstanceOf(RoomWebSocketException.class);

            long startedAt = System.nanoTime();
            presenceService.join(3L, "other-room-join", principal(30L, "third-room-host"));
            long otherRoomJoinMicros = TimeUnit.NANOSECONDS.toMicros(System.nanoTime() - startedAt);

            startedAt = System.nanoTime();
            presenceService.updateReady(2L, "other-room-host", new RoomReadyRequest(true));
            long otherRoomReadyMicros = TimeUnit.NANOSECONDS.toMicros(System.nanoTime() - startedAt);

            startedAt = System.nanoTime();
            RoomPresenceState synced = presenceService.syncPresence(2L, "other-room-host");
            long otherRoomSyncMicros = TimeUnit.NANOSECONDS.toMicros(System.nanoTime() - startedAt);

            assertThat(synced.participants()).singleElement().satisfies(player ->
                    assertThat(player.ready()).isTrue());
            assertThat(otherRoomJoinMicros).isLessThan(2_000_000L);
            assertThat(otherRoomReadyMicros).isLessThan(2_000_000L);
            assertThat(otherRoomSyncMicros).isLessThan(2_000_000L);
            System.out.println("SLOW_SETTINGS_OTHER_ROOM_OPERATIONS {\"dbWriteBlocked\":true"
                    + ",\"sameRoomJoinRejected\":true"
                    + ",\"otherRoomJoinMicros\":" + otherRoomJoinMicros
                    + ",\"otherRoomReadyMicros\":" + otherRoomReadyMicros
                    + ",\"otherRoomSyncMicros\":" + otherRoomSyncMicros
                    + ",\"runtime\":\"mock latch\"}");

            allowSettingsWriteToFinish.countDown();
            RoomPresenceState updated = settingsWrite.get(2, TimeUnit.SECONDS);
            assertThat(updated.locked()).isTrue();
            assertThat(updated.capacity()).isEqualTo(8);
            verify(roomService).applyRoomSettings(prepared, 1);
        } finally {
            allowSettingsWriteToFinish.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void resetsInterruptedPlayingRoomsWhenApplicationBecomesReady() {
        when(roomService.resetInterruptedGamesToWaiting()).thenReturn(2);

        presenceService.resetInterruptedGamesAfterRestart();

        verify(roomService).resetInterruptedGamesToWaiting();
    }

    @Test
    void returnsFinishedRoomToWaitingAndClearsReadyState() {
        presenceService.join(1L, "host-session", principal(10L, "host"));
        presenceService.join(1L, "guest-session", principal(11L, "guest"));
        presenceService.join(1L, "third-session", principal(12L, "third"));
        presenceService.join(1L, "fourth-session", principal(13L, "fourth"));
        presenceService.updateReady(1L, "host-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "third-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "fourth-session", new RoomReadyRequest(true));
        when(roomService.startGame(1L)).thenReturn(true);
        when(roomService.resetGameToWaiting(1L)).thenReturn(true);

        lifecycleService.startGame(1L, "host-session");
        lifecycleService.handleGameFinished(new RoomGameFinishedEvent(1L));

        RoomPresenceState state = presenceService.currentState(1L);
        assertThat(state.status()).isEqualTo("WAITING");
        assertThat(state.participants())
                .hasSize(4)
                .allSatisfy(participant -> assertThat(participant.ready()).isFalse());
        verify(roomService).resetGameToWaiting(1L);
    }

    @Test
    void rejectsStartingGameWithFewerThanFourPlayers() {
        presenceService.join(1L, "host-session", principal(10L, "host"));
        presenceService.join(1L, "guest-session", principal(11L, "guest"));
        presenceService.join(1L, "third-session", principal(12L, "third"));
        presenceService.updateReady(1L, "host-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "guest-session", new RoomReadyRequest(true));
        presenceService.updateReady(1L, "third-session", new RoomReadyRequest(true));

        assertThatThrownBy(() -> lifecycleService.startGame(1L, "host-session"))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("게임 시작에는 최소 4명의 참가자가 필요합니다.");
        verify(roomService, never()).startGame(1L);
    }

    @Test
    void rejectsStartingGameWithMoreThanEightPlayers() {
        for (int index = 0; index < 9; index++) {
            long userId = 50L + index;
            presenceService.join(5L, "session-" + index, principal(userId, "user" + userId));
            presenceService.updateReady(5L, "session-" + index, new RoomReadyRequest(true));
        }

        assertThatThrownBy(() -> lifecycleService.startGame(5L, "session-0"))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("게임 시작에는 최대 8명의 참가자만 허용됩니다.");
        verify(roomService, never()).startGame(5L);
    }

    @Test
    void usesTheCurrentFivePlayersWhenTheSixthLeavesBeforeStart() {
        for (int index = 0; index < 6; index++) {
            long userId = 10L + index;
            presenceService.join(1L, "threshold-session-" + index, principal(userId, "user" + userId));
        }
        presenceService.leave("threshold-session-5");

        for (int index = 0; index < 5; index++) {
            presenceService.updateReady(
                    1L,
                    "threshold-session-" + index,
                    new RoomReadyRequest(true));
        }
        when(roomService.startGame(1L)).thenReturn(true);

        RoomPresenceState state = lifecycleService.startGame(1L, "threshold-session-0");

        assertThat(state.status()).isEqualTo("PLAYING");
        assertThat(state.participants()).hasSize(5);
        assertThat(state.participants()).allSatisfy(participant ->
                assertThat(participant.ready()).isTrue());

        InOrder startOrder = inOrder(roomService, roomGameService);
        startOrder.verify(roomService).startGame(1L);
        startOrder.verify(roomGameService).startGame(
                1L,
                state.participants(),
                Map.of(
                        10L, "user10@example.com",
                        11L, "user11@example.com",
                        12L, "user12@example.com",
                        13L, "user13@example.com",
                        14L, "user14@example.com"));
    }

    @Test
    void restoresWaitingStatusWhenCreatingTheGameInstanceFails() {
        for (int index = 0; index < 4; index++) {
            long userId = 10L + index;
            String sessionId = "start-failure-session-" + index;
            presenceService.join(1L, sessionId, principal(userId, "user" + userId));
            presenceService.updateReady(1L, sessionId, new RoomReadyRequest(true));
        }
        when(roomService.startGame(1L)).thenReturn(true);
        when(roomService.resetGameToWaiting(1L)).thenReturn(true);
        doThrow(new IllegalStateException("game initialization failed"))
                .when(roomGameService)
                .startGame(anyLong(), anyList(), anyMap());

        assertThatThrownBy(() -> lifecycleService.startGame(1L, "start-failure-session-0"))
                .isInstanceOf(RoomWebSocketException.class)
                .hasCauseInstanceOf(IllegalStateException.class);

        assertThat(presenceService.currentState(1L).status()).isEqualTo("WAITING");
        verify(roomService).resetGameToWaiting(1L);
    }

    private static RoomSummary room(long roomId, long hostUserId) {
        return room(roomId, hostUserId, 8);
    }

    private static RoomSummary room(long roomId, long hostUserId, int maxPlayers) {
        RoomSummary room = new RoomSummary();
        room.setRoomId(roomId);
        room.setHostUserId(hostUserId);
        room.setTitle("room-" + roomId);
        room.setHostName("host");
        room.setMaxPlayers(maxPlayers);
        room.setStatus("WAITING");
        return room;
    }

    private static RoomSummary lockedRoom(long roomId, long hostUserId) {
        RoomSummary room = room(roomId, hostUserId);
        room.setLocked(true);
        return room;
    }

    private static Principal principal(long userId, String nickname) {
        User user = User.builder()
                .userId(userId)
                .userName(nickname)
                .email(nickname + "@example.com")
                .password("encoded")
                .user_level(1)
                .build();
        CustomUserDetails details = new CustomUserDetails(user, UserStats.DEFAULT_RATING);
        return new UsernamePasswordAuthenticationToken(details, details.getPassword(), details.getAuthorities());
    }

    @SuppressWarnings("unchecked")
    private void setRoomStatusForTest(long roomId, String status) throws ReflectiveOperationException {
        Field lockField = RoomPresenceService.class.getDeclaredField("writeLock");
        Field statusField = RoomPresenceService.class.getDeclaredField("roomStatusByRoom");
        lockField.setAccessible(true);
        statusField.setAccessible(true);
        Lock lock = (Lock) lockField.get(presenceService);
        Map<Long, String> statuses = (Map<Long, String>) statusField.get(presenceService);
        lock.lock();
        try {
            statuses.put(roomId, status);
        } finally {
            lock.unlock();
        }
    }

    private static void await(Duration timeout, Runnable assertion) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        AssertionError lastFailure = null;
        while (System.nanoTime() < deadline) {
            try {
                assertion.run();
                return;
            } catch (AssertionError failure) {
                lastFailure = failure;
                Thread.sleep(10L);
            }
        }
        if (lastFailure != null) {
            throw lastFailure;
        }
        assertion.run();
    }
}
