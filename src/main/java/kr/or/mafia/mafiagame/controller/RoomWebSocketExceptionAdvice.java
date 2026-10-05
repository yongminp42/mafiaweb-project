package kr.or.mafia.mafiagame.controller;

import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.simp.annotation.SendToUser;
import org.springframework.web.bind.annotation.ControllerAdvice;

import kr.or.mafia.mafiagame.dto.ChatError;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;

/** Converts expected room command failures into a private response to the requesting session. */
@ControllerAdvice
public class RoomWebSocketExceptionAdvice {
    @MessageExceptionHandler(RoomWebSocketException.class)
    @SendToUser(value = "/queue/errors", broadcast = false)
    public ChatError handle(RoomWebSocketException exception) {
        return ChatError.of(exception.getMessage());
    }
}
