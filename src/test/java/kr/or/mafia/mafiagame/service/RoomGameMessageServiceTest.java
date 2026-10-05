package kr.or.mafia.mafiagame.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;

import org.junit.jupiter.api.Test;
import org.springframework.messaging.Message;
import org.springframework.messaging.converter.MappingJackson2MessageConverter;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.DefaultUserDestinationResolver;
import org.springframework.messaging.simp.user.SimpSession;
import org.springframework.messaging.simp.user.SimpSubscription;
import org.springframework.messaging.simp.user.SimpUser;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import org.springframework.messaging.support.ExecutorSubscribableChannel;

import kr.or.mafia.mafiagame.dto.GameResult;
import kr.or.mafia.mafiagame.dto.GameRoleAssignment;
import kr.or.mafia.mafiagame.dto.GamePlayer;
import kr.or.mafia.mafiagame.dto.RoomGameState;

class RoomGameMessageServiceTest {
    private static final String PRINCIPAL = "user-10";

    @Test
    void syncResponsesResolveOnlyToTheRequestingSessionForAllPrivateGameStreams() {
        var channel = new ExecutorSubscribableChannel();
        List<Message<?>> sentMessages = new ArrayList<>();
        channel.subscribe(sentMessages::add);
        var template = new SimpMessagingTemplate(channel);
        template.setMessageConverter(new MappingJackson2MessageConverter());
        var service = new RoomGameMessageService(template);
        var state = gameState();

        service.sendGameState(PRINCIPAL, state, "session-A");
        service.sendRoleAssignment(PRINCIPAL,
                new GameRoleAssignment(7, "CITIZEN", "시민", true, false, List.of(), "game-8", 8, 2),
                "session-A");
        service.sendGameResult(PRINCIPAL,
                new GameResult(7, "CITIZEN", "시민 승리", "CITIZEN", "시민", true, "game-8", 8),
                "session-A");

        assertEquals(3, sentMessages.size());
        var resolver = new DefaultUserDestinationResolver(twoSessionsForUser());
        assertPrivateDestination(resolver, sentMessages.get(0), "session-A", "/queue/game-state-usersession-A");
        assertPrivateDestination(resolver, sentMessages.get(1), "session-A", "/queue/game-role-usersession-A");
        assertPrivateDestination(resolver, sentMessages.get(2), "session-A", "/queue/game-result-usersession-A");
    }

    @Test
    void ordinaryGameStateDeliveryStillTargetsAllUserSessionsAndRoomBroadcastsStayPublic() {
        var channel = new ExecutorSubscribableChannel();
        List<Message<?>> sentMessages = new ArrayList<>();
        channel.subscribe(sentMessages::add);
        var template = new SimpMessagingTemplate(channel);
        template.setMessageConverter(new MappingJackson2MessageConverter());
        var service = new RoomGameMessageService(template);
        var state = gameState();

        service.sendGameState(PRINCIPAL, state);
        service.sendRoleAssignment(PRINCIPAL,
                new GameRoleAssignment(7, "CITIZEN", "시민", false, false, List.of(), "game-8", 8, 1));
        service.sendGameResult(PRINCIPAL,
                new GameResult(7, "CITIZEN", "시민 승리", "CITIZEN", "시민", true, "game-8", 8));
        service.broadcastGameState(state);

        assertEquals(4, sentMessages.size());
        var resolver = new DefaultUserDestinationResolver(twoSessionsForUser());
        assertAllSessionDestinations(resolver, sentMessages.get(0), "/queue/game-state");
        assertAllSessionDestinations(resolver, sentMessages.get(1), "/queue/game-role");
        assertAllSessionDestinations(resolver, sentMessages.get(2), "/queue/game-result");

        var roomBroadcast = sentMessages.get(3);
        assertEquals("/topic/rooms/7/game", roomBroadcast.getHeaders().get("simpDestination"));
        assertNull(roomBroadcast.getHeaders().get(SimpMessageHeaderAccessor.SESSION_ID_HEADER));
    }

    private static void assertPrivateDestination(DefaultUserDestinationResolver resolver,
            Message<?> message, String expectedSessionId, String expectedDestination) {
        assertEquals(expectedSessionId,
                message.getHeaders().get(SimpMessageHeaderAccessor.SESSION_ID_HEADER),
                "The session ID must be a top-level Spring routing header");
        var resolved = resolver.resolveDestination(message);
        assertEquals(Set.of(expectedDestination), resolved.getTargetDestinations(),
                "The private sync response must not fan out to another session");
    }

    private static void assertAllSessionDestinations(DefaultUserDestinationResolver resolver,
            Message<?> message, String baseDestination) {
        assertNull(message.getHeaders().get(SimpMessageHeaderAccessor.SESSION_ID_HEADER));
        var resolved = resolver.resolveDestination(message);
        assertEquals(Set.of(baseDestination + "-usersession-A", baseDestination + "-usersession-B"),
                resolved.getTargetDestinations());
    }

    private static SimpUserRegistry twoSessionsForUser() {
        SimpSession sessionA = simpSession("session-A");
        SimpSession sessionB = simpSession("session-B");
        Set<SimpSession> sessions = Set.of(sessionA, sessionB);
        Map<String, SimpSession> sessionsById = Map.of("session-A", sessionA, "session-B", sessionB);
        SimpUser user = proxy(SimpUser.class, (proxy, method, arguments) -> switch (method.getName()) {
            case "getName" -> PRINCIPAL;
            case "hasSessions" -> true;
            case "getSessions" -> sessions;
            case "getSessionIds" -> sessionsById.keySet();
            case "getSession" -> sessionsById.get(arguments[0]);
            default -> defaultValue(method.getReturnType());
        });
        return proxy(SimpUserRegistry.class, (proxy, method, arguments) -> switch (method.getName()) {
            case "getUser" -> PRINCIPAL.equals(arguments[0]) ? user : null;
            case "getUsers" -> Set.<SimpUser>of(user);
            case "getUserCount" -> 1;
            default -> defaultValue(method.getReturnType());
        });
    }

    private static SimpSession simpSession(String id) {
        return proxy(SimpSession.class, (proxy, method, arguments) -> switch (method.getName()) {
            case "getId" -> id;
            case "getSubscriptions" -> Set.<SimpSubscription>of();
            default -> defaultValue(method.getReturnType());
        });
    }

    private static <T> T proxy(Class<T> type, InvocationHandler handler) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[] { type }, handler));
    }

    private static Object defaultValue(Class<?> type) {
        if (!type.isPrimitive()) return null;
        if (type == boolean.class) return false;
        if (type == char.class) return '\0';
        if (type == byte.class) return (byte) 0;
        if (type == short.class) return (short) 0;
        if (type == int.class) return 0;
        if (type == long.class) return 0L;
        if (type == float.class) return 0.0f;
        if (type == double.class) return 0.0d;
        return null;
    }

    private static RoomGameState gameState() {
        return new RoomGameState(7, "ROLE_ASSIGNMENT", 1_800_000_000_000L, 15,
                List.<GamePlayer>of(), null, 0, 0, "", false, null,
                "game-8", 8, 1, 1, false);
    }
}
