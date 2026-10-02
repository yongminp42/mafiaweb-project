package kr.or.mafia.mafiagame.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;

@Service
public class RoomGameLifecycleService {
    private static final Logger log = LoggerFactory.getLogger(RoomGameLifecycleService.class);

    private final RoomPresenceService roomPresenceService;
    private final RoomService roomService;
    private final RoomGameService roomGameService;

    public RoomGameLifecycleService(
            RoomPresenceService roomPresenceService,
            RoomService roomService,
            RoomGameService roomGameService) {
        this.roomPresenceService = roomPresenceService;
        this.roomService = roomService;
        this.roomGameService = roomGameService;
    }

    public RoomPresenceState startGame(long roomId, String sessionId) {
        return roomPresenceService.withValidatedGameStart(
                roomId,
                sessionId,
                this::startValidatedGame);
    }

    @EventListener
    public void handleGameFinished(RoomGameFinishedEvent event) {
        roomPresenceService.resetAfterGame(event.roomId());
    }

    private void startValidatedGame(RoomGameStartContext context) {
        long roomId = context.roomId();
        if (!roomService.startGame(roomId)) {
            throw new RoomWebSocketException("게임을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }

        context.markPlaying();
        try {
            roomGameService.startGame(
                    roomId,
                    context.presence().participants(),
                    context.principalNames());
        } catch (RuntimeException | Error startFailure) {
            try {
                if (!roomService.resetGameToWaiting(roomId)) {
                    throw new IllegalStateException("Could not restore the room to WAITING.");
                }
                context.restoreWaiting();
            } catch (RuntimeException | Error rollbackFailure) {
                context.markPlaying();
                startFailure.addSuppressed(rollbackFailure);
                log.error("Game startup and room status rollback both failed. roomId={}", roomId, startFailure);
                throw new IllegalStateException(
                        "Game startup failed and room status rollback also failed.",
                        startFailure);
            }

            if (startFailure instanceof Error error) {
                throw error;
            }
            log.warn("Game startup failed; restored room status to WAITING. roomId={}", roomId, startFailure);
            throw new RoomWebSocketException(
                    "게임을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.",
                    startFailure);
        }
    }
}
