package kr.or.mafia.mafiagame.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.security.Principal;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.simp.annotation.SendToUser;

import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessageRequest;
import kr.or.mafia.mafiagame.dto.RoomReadyRequest;
import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.dto.RoomLobbySnapshot;
import kr.or.mafia.mafiagame.service.ChatService;
import kr.or.mafia.mafiagame.service.RoomGameLifecycleService;
import kr.or.mafia.mafiagame.service.RoomPresenceService;
import kr.or.mafia.mafiagame.service.RoomGameService;

@ExtendWith(MockitoExtension.class)
class ControllerDelegationTest {
    @Mock
    private ChatService chatService;
    @Mock
    private RoomPresenceService roomPresenceService;
    @Mock
    private RoomGameLifecycleService roomGameLifecycleService;
    @Mock
    private RoomGameService roomGameService;

    @Test
    void chatControllerDelegatesMessageProcessingToService() {
        ChatController controller = new ChatController(chatService);
        ChatMessageRequest request = new ChatMessageRequest("hello");
        Principal principal = () -> "player";
        SimpMessageHeaderAccessor headers = SimpMessageHeaderAccessor.create();
        headers.setSessionId("session");

        controller.sendMessage(4L, request, headers, principal);

        verify(chatService).sendMessage(4L, request, principal, "session", ChatChannel.PUBLIC);
    }

    @Test
    void presenceControllerDelegatesSessionAwareOperations() {
        RoomPresenceController controller = new RoomPresenceController(
                roomPresenceService, roomGameLifecycleService);
        SimpMessageHeaderAccessor headers = SimpMessageHeaderAccessor.create();
        headers.setSessionId("session");
        Principal principal = () -> "player";
        RoomReadyRequest request = new RoomReadyRequest(true);
        RoomPresenceState joinedState = new RoomPresenceState(2L, List.of());
        when(roomPresenceService.join(2L, "session", principal, false)).thenReturn(joinedState);

        assertThat(controller.join(2L, headers, principal)).isEqualTo(joinedState);
        controller.updateReady(2L, request, headers);
        RoomLobbySnapshot lobbySnapshot = new RoomLobbySnapshot(List.of(), 1);
        when(roomPresenceService.currentLobbySnapshot()).thenReturn(lobbySnapshot);
        assertThat(controller.sendRoomCounts(headers)).isEqualTo(lobbySnapshot);

        verify(roomPresenceService).join(2L, "session", principal, false);
        verify(roomPresenceService).updateReady(2L, "session", request);
        verify(roomPresenceService).currentLobbySnapshot();
    }

    @Test
    void presenceControllerDelegatesGameStartToPresenceService() {
        RoomPresenceController controller = new RoomPresenceController(
                roomPresenceService, roomGameLifecycleService);
        SimpMessageHeaderAccessor headers = SimpMessageHeaderAccessor.create();
        headers.setSessionId("session");

        controller.startGame(2L, headers);

        verify(roomGameLifecycleService).startGame(2L, "session");
    }

    @Test
    void gameSyncKeepsTheRequestingWebSocketSession() {
        RoomGameController controller = new RoomGameController(roomGameService);
        SimpMessageHeaderAccessor headers = SimpMessageHeaderAccessor.create();
        headers.setSessionId("request-session");
        Principal principal = () -> "player";

        controller.syncState(7L, headers, principal);

        verify(roomGameService).broadcastCurrentState(7L, principal, "request-session");
    }

    @Test
    void websocketExceptionsAreConvertedToErrorPayloads() throws NoSuchMethodException {
        var exception = new kr.or.mafia.mafiagame.exception.RoomWebSocketException("권한이 없습니다.");
        var error = new RoomWebSocketExceptionAdvice().handle(exception);

        assertThat(error.type()).isEqualTo("ERROR");
        assertThat(error.message()).isEqualTo("권한이 없습니다.");
        assertThat(RoomWebSocketExceptionAdvice.class.getMethod("handle",
                kr.or.mafia.mafiagame.exception.RoomWebSocketException.class)
                .getAnnotation(MessageExceptionHandler.class).value())
                .containsExactly(kr.or.mafia.mafiagame.exception.RoomWebSocketException.class);
        assertThat(RoomWebSocketExceptionAdvice.class.getMethod("handle",
                kr.or.mafia.mafiagame.exception.RoomWebSocketException.class)
                .getAnnotation(SendToUser.class).broadcast()).isFalse();
        assertThat(List.of(ChatController.class, RoomGameController.class, RoomPresenceController.class))
                .allSatisfy(controller -> assertThat(controller.getDeclaredMethods())
                        .noneMatch(method -> method.isAnnotationPresent(MessageExceptionHandler.class)));
    }
}
