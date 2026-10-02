package kr.or.mafia.mafiagame.service;

import java.time.Duration;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import kr.or.mafia.mafiagame.dto.RoomPresenceState;

/** Coordinates delayed room cleanup, player departure, and host transfer flows. */
final class RoomPresenceLifecycleCoordinator implements AutoCloseable {
    private static final Logger log = LoggerFactory.getLogger(RoomPresenceLifecycleCoordinator.class);

    private final RoomPresenceTaskScheduler taskScheduler = new RoomPresenceTaskScheduler();
    private final RoomService roomService;
    private final RoomGameService roomGameService;
    private final RoomPresenceService state;
    private final long emptyRoomCleanupDelayMillis;
    private final long gameDepartureGracePeriodMillis;
    private final long hostTransferGracePeriodMillis;

    RoomPresenceLifecycleCoordinator(
            RoomService roomService,
            RoomGameService roomGameService,
            RoomPresenceService state,
            Duration emptyRoomCleanupDelay,
            Duration gameDepartureGracePeriod,
            Duration hostTransferGracePeriod) {
        this.roomService = roomService;
        this.roomGameService = roomGameService;
        this.state = state;
        this.emptyRoomCleanupDelayMillis = emptyRoomCleanupDelay.toMillis();
        this.gameDepartureGracePeriodMillis = gameDepartureGracePeriod.toMillis();
        this.hostTransferGracePeriodMillis = hostTransferGracePeriod.toMillis();
    }

    void scheduleRoomCleanup(long roomId, long generation) {
        scheduleRoomCleanup(roomId, generation, emptyRoomCleanupDelayMillis);
    }

    void scheduleRoomCleanup(long roomId, long generation, long delayMillis) {
        taskScheduler.scheduleRoomCleanup(
                roomId,
                delayMillis,
                () -> cleanupRoomIfStillEmpty(roomId, generation));
    }

    void cancelRoomCleanup(long roomId) {
        taskScheduler.cancelRoomCleanup(roomId);
    }

    void scheduleHostTransfer(long roomId, long departingHostUserId, long generation) {
        taskScheduler.cancelHostTransfer(roomId);
        if (hostTransferGracePeriodMillis == 0) {
            completeScheduledHostTransfer(roomId, departingHostUserId, generation);
            return;
        }

        taskScheduler.scheduleHostTransfer(
                roomId,
                hostTransferGracePeriodMillis,
                () -> completeScheduledHostTransfer(roomId, departingHostUserId, generation));
    }

    void cancelHostTransfer(long roomId) {
        taskScheduler.cancelHostTransfer(roomId);
    }

    void scheduleDeparture(long roomId, long userId, long generation) {
        if (gameDepartureGracePeriodMillis == 0) {
            completeScheduledDeparture(roomId, userId, generation);
            return;
        }

        taskScheduler.scheduleDeparture(
                roomId,
                userId,
                gameDepartureGracePeriodMillis,
                () -> completeScheduledDeparture(roomId, userId, generation));
    }

    void cancelDeparture(long roomId, long userId) {
        taskScheduler.cancelDeparture(roomId, userId);
    }

    private void completeScheduledHostTransfer(long roomId, long departingHostUserId, long generation) {
        RoomPresenceState changedState;
        try {
            changedState = state.applyScheduledHostTransferState(roomId, departingHostUserId, generation);
        } catch (RuntimeException exception) {
            log.warn("방장 변경 예약 작업에 실패했습니다. roomId={}", roomId, exception);
            return;
        }

        if (changedState != null) {
            state.broadcastLifecycleState(changedState);
        }
    }

    private void cleanupRoomIfStillEmpty(long roomId, long generation) {
        CleanupClaim claim = state.claimEmptyRoomCleanup(roomId, generation);
        if (claim != CleanupClaim.CLAIMED) {
            return;
        }

        RuntimeException deletionFailure = null;
        try {
            roomService.deleteRoom(roomId);
        } catch (RuntimeException exception) {
            deletionFailure = exception;
        }

        CleanupCompletion completion = state.completeEmptyRoomCleanup(
                roomId,
                generation,
                deletionFailure == null);
        if (completion == CleanupCompletion.DELETED) {
            taskScheduler.cancelRoomCleanup(roomId);
            state.forgetLobbyRoomCount(roomId);
        } else if (completion == CleanupCompletion.RETRY) {
            state.reserveAndScheduleEmptyRoomCleanupRetry(
                    roomId,
                    generation,
                    Math.max(1L, emptyRoomCleanupDelayMillis));
        }

        if (deletionFailure != null) {
            log.warn("방 정리 작업에 실패했습니다. 재시도합니다. roomId={}", roomId, deletionFailure);
        }
    }

    private void completeScheduledDeparture(long roomId, long userId, long generation) {
        DepartureCompletion completion = state.applyScheduledDepartureState(roomId, userId, generation);
        if (!completion.current()) {
            return;
        }

        if (completion.state() != null) {
            state.broadcastLifecycleState(completion.state());
        }
        if (completion.notifyGame() && roomGameService != null) {
            roomGameService.handlePlayerDeparture(roomId, userId);
        }
    }

    @Override
    public void close() {
        taskScheduler.close();
    }

    record DepartureCompletion(
            boolean current,
            boolean notifyGame,
            RoomPresenceState state) {
        static DepartureCompletion stale() {
            return new DepartureCompletion(false, false, null);
        }
    }

    enum CleanupClaim {
        CLAIMED,
        STALE,
        ALREADY_DELETING
    }

    enum CleanupCompletion {
        DELETED,
        RETRY,
        CANCELLED,
        STALE
    }
}
