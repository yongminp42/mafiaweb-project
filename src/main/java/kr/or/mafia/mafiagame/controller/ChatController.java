package kr.or.mafia.mafiagame.controller;

import java.security.Principal;

import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.annotation.SendToUser;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;

import kr.or.mafia.mafiagame.dto.ChatError;
import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessageRequest;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;
import kr.or.mafia.mafiagame.service.ChatService;

@Controller
public class ChatController {
    private final ChatService chatService;

    public ChatController(ChatService chatService) {
        this.chatService = chatService;
    }

    @MessageMapping("/rooms/{roomId}/chat")
    public void sendMessage(
            @DestinationVariable("roomId") long roomId,
            ChatMessageRequest request,
            SimpMessageHeaderAccessor headers,
            Principal principal) {
        chatService.sendMessage(
                roomId,
                request,
                principal,
                headers == null ? null : headers.getSessionId(),
                ChatChannel.PUBLIC);
    }

    @MessageMapping("/rooms/{roomId}/mafia-chat")
    public void sendMafiaMessage(
            @DestinationVariable("roomId") long roomId,
            ChatMessageRequest request,
            SimpMessageHeaderAccessor headers,
            Principal principal) {
        sendPrivateMessage(roomId, request, headers, principal, ChatChannel.MAFIA);
    }

    @MessageMapping("/rooms/{roomId}/dead-chat")
    public void sendDeadMessage(
            @DestinationVariable("roomId") long roomId,
            ChatMessageRequest request,
            SimpMessageHeaderAccessor headers,
            Principal principal) {
        sendPrivateMessage(roomId, request, headers, principal, ChatChannel.DEAD);
    }

    private void sendPrivateMessage(
            long roomId,
            ChatMessageRequest request,
            SimpMessageHeaderAccessor headers,
            Principal principal,
            ChatChannel channel) {
        chatService.sendMessage(
                roomId,
                request,
                principal,
                headers == null ? null : headers.getSessionId(),
                channel);
    }

    @MessageExceptionHandler(RoomWebSocketException.class)
    @SendToUser(value = "/queue/errors", broadcast = false)
    public ChatError handleRoomWebSocketException(RoomWebSocketException exception) {
        return ChatError.of(exception.getMessage());
    }
}
