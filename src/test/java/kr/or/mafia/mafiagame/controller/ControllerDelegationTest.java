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

import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessageRequest;
import kr.or.mafia.mafiagame.dto.RoomReadyRequest;
import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.service.ChatService;
import kr.or.mafia.mafiagame.service.RoomGameLifecycleService;
import kr.or.mafia.mafiagame.service.RoomPresenceService;

@ExtendWith(MockitoExtension.class)
class ControllerDelegationTest {
    @Mock
    private ChatService chatService;
    @Mock
    private RoomPresenceService roomPresenceService;
    @Mock
    private RoomGameLifecycleService roomGameLifecycleService;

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
        controller.sendRoomCounts(headers);

        verify(roomPresenceService).join(2L, "session", principal, false);
        verify(roomPresenceService).updateReady(2L, "session", request);
        verify(roomPresenceService).broadcastRoomCounts("session");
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
    void websocketExceptionsAreConvertedToErrorPayloads() {
        ChatController chatController = new ChatController(chatService);
        RoomPresenceController presenceController = new RoomPresenceController(
                roomPresenceService, roomGameLifecycleService);
        var exception = new kr.or.mafia.mafiagame.exception.RoomWebSocketException("failed");

        assertThat(chatController.handleRoomWebSocketException(exception).message()).isEqualTo("failed");
        assertThat(presenceController.handlePresenceException(exception).message()).isEqualTo("failed");
    }
}
