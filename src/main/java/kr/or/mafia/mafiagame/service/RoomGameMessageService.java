package kr.or.mafia.mafiagame.service;

import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.MessageHeaders;
import org.springframework.stereotype.Service;

import kr.or.mafia.mafiagame.dto.ChatMessage;
import kr.or.mafia.mafiagame.dto.GameInvestigationResult;
import kr.or.mafia.mafiagame.dto.GameResult;
import kr.or.mafia.mafiagame.dto.GameRoleAssignment;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.RoomGameState;

/** Owns STOMP destinations, game notices, and message transport. */
@Service
public class RoomGameMessageService {
    private static final String GAME_DESTINATION = "/topic/rooms/%d/game";
    private static final String ROLE_DESTINATION = "/queue/game-role";
    private static final String RESULT_DESTINATION = "/queue/game-result";
    private static final String NIGHT_RESULT_DESTINATION = "/queue/night-result";
    private static final String MAFIA_CHAT_DESTINATION = "/queue/mafia-chat";
    private static final String DEAD_CHAT_DESTINATION = "/queue/dead-chat";
    private static final String CHAT_DESTINATION = "/topic/rooms/%d/chat";

    private final SimpMessagingTemplate messagingTemplate;

    public RoomGameMessageService(SimpMessagingTemplate messagingTemplate) {
        this.messagingTemplate = messagingTemplate;
    }

    void broadcastGameState(RoomGameState state) {
        messagingTemplate.convertAndSend(formatDestination(GAME_DESTINATION, state.roomId()), state);
    }

    void sendGameState(String principalName, RoomGameState state) {
        messagingTemplate.convertAndSendToUser(principalName, "/queue/game-state", state);
    }

    void sendGameState(String principalName, RoomGameState state, String sessionId) {
        messagingTemplate.convertAndSendToUser(principalName, "/queue/game-state", state,
                sessionHeaders(sessionId));
    }

    void broadcastPhaseNotice(GamePhase previousPhase, RoomGameState state) {
        ChatMessage notice = RoomGameMessageFactory.phaseNotice(previousPhase, state);
        if (notice != null) {
            broadcastRoomChat(notice);
        }
    }

    void sendRoleAssignment(String principalName, GameRoleAssignment assignment) {
        messagingTemplate.convertAndSendToUser(principalName, ROLE_DESTINATION, assignment);
    }

    void sendRoleAssignment(String principalName, GameRoleAssignment assignment, String sessionId) {
        messagingTemplate.convertAndSendToUser(principalName, ROLE_DESTINATION, assignment,
                sessionHeaders(sessionId));
    }

    void sendGameResult(String principalName, GameResult result) {
        messagingTemplate.convertAndSendToUser(principalName, RESULT_DESTINATION, result);
    }

    void sendGameResult(String principalName, GameResult result, String sessionId) {
        messagingTemplate.convertAndSendToUser(principalName, RESULT_DESTINATION, result,
                sessionHeaders(sessionId));
    }

    void sendInvestigationResult(String principalName, GameInvestigationResult result) {
        messagingTemplate.convertAndSendToUser(principalName, NIGHT_RESULT_DESTINATION, result);
    }

    void broadcastRoomChat(ChatMessage message) {
        messagingTemplate.convertAndSend(
                formatDestination(CHAT_DESTINATION, message.roomId()),
                message);
    }

    void sendMafiaChat(String principalName, ChatMessage message) {
        messagingTemplate.convertAndSendToUser(
                principalName,
                MAFIA_CHAT_DESTINATION,
                message);
    }

    void sendDeadChat(String principalName, ChatMessage message) {
        messagingTemplate.convertAndSendToUser(
                principalName,
                DEAD_CHAT_DESTINATION,
                message);
    }

    private static String formatDestination(String template, long roomId) {
        return template.formatted(roomId);
    }

    private static MessageHeaders sessionHeaders(String sessionId) {
        SimpMessageHeaderAccessor accessor = SimpMessageHeaderAccessor.create();
        accessor.setSessionId(sessionId);
        return accessor.getMessageHeaders();
    }
}
