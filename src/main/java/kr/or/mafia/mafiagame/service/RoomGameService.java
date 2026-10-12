package kr.or.mafia.mafiagame.service;

import java.security.Principal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongConsumer;

import jakarta.annotation.PreDestroy;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.lang.NonNull;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import kr.or.mafia.mafiagame.dto.GameActionRequest;
import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessage;
import kr.or.mafia.mafiagame.dto.GameFaction;
import kr.or.mafia.mafiagame.dto.GameInvestigationResult;
import kr.or.mafia.mafiagame.dto.GameNightAction;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.GamePlayer;
import kr.or.mafia.mafiagame.dto.GameResult;
import kr.or.mafia.mafiagame.dto.GameRole;
import kr.or.mafia.mafiagame.dto.GameRoleAssignment;
import kr.or.mafia.mafiagame.dto.RoomGameState;
import kr.or.mafia.mafiagame.dto.RoomParticipant;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;
import kr.or.mafia.mafiagame.security.PrincipalIdentity;

@Service
public class RoomGameService {
    private final RoomGameMessageService messageService;
    private final LongConsumer gameFinishedNotifier;
    private final GameResultStatsService gameResultStatsService;
    private final GamePhaseScheduler phaseScheduler;
    private final Map<Long, GameRoom> gamesByRoom = new ConcurrentHashMap<>();
    private final AtomicLong nextGameNumber = new AtomicLong();
    private static final long STATISTICS_RETRY_DELAY_MILLIS = 1_000L;

    public RoomGameService(SimpMessagingTemplate messagingTemplate) {
        this(new RoomGameMessageService(messagingTemplate), (LongConsumer) ignored -> { }, null);
    }

    public RoomGameService(
            SimpMessagingTemplate messagingTemplate,
            ApplicationEventPublisher eventPublisher,
            GameResultStatsService gameResultStatsService) {
        this(
                new RoomGameMessageService(messagingTemplate),
                (LongConsumer) roomId -> eventPublisher.publishEvent(new RoomGameFinishedEvent(roomId)),
                gameResultStatsService);
    }

    @Autowired
    public RoomGameService(
            RoomGameMessageService messageService,
            ApplicationEventPublisher eventPublisher,
            GameResultStatsService gameResultStatsService) {
        this(
                messageService,
                (LongConsumer) roomId -> eventPublisher.publishEvent(new RoomGameFinishedEvent(roomId)),
                gameResultStatsService);
    }

    private RoomGameService(
            RoomGameMessageService messageService,
            LongConsumer gameFinishedNotifier,
            GameResultStatsService gameResultStatsService) {
        this.messageService = messageService;
        this.gameFinishedNotifier = gameFinishedNotifier;
        this.gameResultStatsService = gameResultStatsService;
        this.phaseScheduler = new GamePhaseScheduler();
    }

    public void startGame(long roomId, List<RoomParticipant> participants) {
        startGame(roomId, participants, Map.of());
    }

    public void updateNickname(long roomId, long userId, String nickname) {
        if (nickname == null || nickname.isBlank()) {
            return;
        }

        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            return;
        }

        RoomGameState updatedState = null;
        game.lock.lock();
        try {
            GamePlayerState player = game.players.get(userId);
            if (player == null || nickname.equals(player.nickname)) {
                return;
            }
            player.nickname = nickname;
            updatedState = snapshot(game, System.currentTimeMillis());
        } finally {
            game.lock.unlock();
        }

        if (updatedState != null) {
            broadcast(updatedState);
        }
    }

    public void startGame(
            long roomId,
            List<RoomParticipant> participants,
            Map<Long, String> principalNames) {
        if (participants == null || participants.isEmpty()) {
            throw new RoomWebSocketException("게임 시작에는 참가자가 필요합니다.");
        }

        GameRoom game = new GameRoom(roomId, nextGameNumber.incrementAndGet());
        for (RoomParticipant participant : participants) {
            game.players.putIfAbsent(
                    participant.userId(),
                    new GamePlayerState(participant.userId(), participant.nickname()));
        }
        if (principalNames != null) {
            game.principalNames.putAll(principalNames);
        }
        // 새 게임을 공개하기 전에 역할을 배정한다. 공개 후의 페이즈 변경과
        // 타이머 예약은 방별 잠금 안에서 처리한다.
        RoomGameRules.assignRoles(game.players);

        try {
            RoomGameState state;
            List<RoleDelivery> roleDeliveries;
            game.lock.lock();
            try {
                GameRoom previousGame = gamesByRoom.get(roomId);
                if (previousGame != null) {
                    phaseScheduler.cancel(roomId, previousGame.gameId);
                }
                gamesByRoom.put(roomId, game);
                moveTo(game, GamePhase.ROLE_ASSIGNMENT, System.currentTimeMillis(),
                        "본인의 역할을 확인해 주세요.");
                state = snapshot(game, System.currentTimeMillis());
                roleDeliveries = roleDeliveries(game);
                scheduleNextPhase(game);
            } finally {
                game.lock.unlock();
            }

            broadcast(state);
            broadcastPhaseSystemMessage(null, state);
            broadcastRoleAssignments(roleDeliveries);
        } catch (RuntimeException | Error startFailure) {
            if (gamesByRoom.remove(roomId, game)) {
                phaseScheduler.cancel(roomId, game.gameId);
            }
            throw startFailure;
        }
    }

    public void broadcastCurrentState(long roomId) {
        broadcastCurrentState(roomId, null);
    }

    public void broadcastCurrentState(long roomId, Principal principal) {
        broadcastCurrentState(roomId, principal, null);
    }

    public void broadcastCurrentState(long roomId, Principal principal, String sessionId) {
        RoomGameState state;
        GameRoleAssignment roleAssignment = null;
        GameResult gameResult = null;
        String principalName = principal == null ? null : principal.getName();
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            state = null;
        } else {
            game.lock.lock();
            try {
                if (!isCurrentGame(game)) {
                    state = null;
                } else {
                    // 새로고침한 클라이언트에는 공개 상태를 재전송하고, 인증된 사용자에게만
                    // 자신의 역할과 종료 결과를 복원한다.
                    state = snapshot(game, System.currentTimeMillis());
                    if (principal != null) {
                        long userId = PrincipalIdentity.from(principal).userId();
                        String assignedPrincipalName = game.principalNames.get(userId);
                        GamePlayerState player = game.players.get(userId);
                        if (player != null
                                && player.role != null
                                && Objects.equals(assignedPrincipalName, principalName)) {
                            roleAssignment = toRoleAssignment(game, player);
                            if (game.phase == GamePhase.FINISHED && game.statisticsRecorded
                                    && game.winningFaction != null) {
                                gameResult = toGameResult(game, player);
                            }
                        }
                    }
                }
            } finally {
                game.lock.unlock();
            }
        }

        if (state != null) {
            if (principalName == null || principalName.isBlank()) {
                broadcast(state);
            } else {
                if (sessionId == null || sessionId.isBlank()) {
                    messageService.sendGameState(principalName, state);
                } else {
                    messageService.sendGameState(principalName, state, sessionId);
                }
            }
        }
        if (roleAssignment != null && principalName != null) {
            if (sessionId == null || sessionId.isBlank()) {
                messageService.sendRoleAssignment(principalName, roleAssignment);
            } else {
                messageService.sendRoleAssignment(principalName, roleAssignment, sessionId);
            }
        }
        if (gameResult != null && principalName != null) {
            if (sessionId == null || sessionId.isBlank()) {
                messageService.sendGameResult(principalName, gameResult);
            } else {
                messageService.sendGameResult(principalName, gameResult, sessionId);
            }
        }
    }

    /** Releases retained results and timers only after the room row was deleted successfully. */
    void forgetDeletedRoom(long roomId) {
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            return;
        }
        game.lock.lock();
        try {
            if (gamesByRoom.remove(roomId, game)) {
                phaseScheduler.cancel(roomId, game.gameId);
            }
        } finally {
            game.lock.unlock();
        }
    }

    public void submitAction(
            long roomId,
            Principal principal,
            GameActionRequest request) {
        if (principal == null) {
            throw new RoomWebSocketException("로그인 후 이용해 주세요.");
        }
        if (request == null) {
            throw new RoomWebSocketException("게임 행동을 확인할 수 없습니다.");
        }
        String principalName = principal.getName();
        if (principalName == null) {
            throw new RoomWebSocketException("로그인 정보를 확인할 수 없습니다.");
        }

        long userId = PrincipalIdentity.from(principal).userId();
        RoomGameState state;
        GameRoleAssignment confirmedRole = null;
        GamePhase previousPhase = null;
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            throw new RoomWebSocketException("아직 게임이 시작되지 않았습니다.");
        }
        game.lock.lock();
        try {
            // 행동 검증과 기록을 같은 잠금 안에서 수행해 중복 제출과 타이머 경계의 경쟁 상태를 막는다.
            if (!isCurrentGame(game)) {
                throw new RoomWebSocketException("게임 세션이 변경되었습니다.");
            }
            if (game.winningFaction != null) {
                throw new RoomWebSocketException("게임 결과를 저장하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            previousPhase = game.phase;
            if (game.phase == GamePhase.FINISHED) {
                throw new RoomWebSocketException("게임이 이미 종료되었습니다.");
            }
            if (System.currentTimeMillis() >= game.phaseEndsAt) {
                throw new RoomWebSocketException("현재 페이즈가 종료되었습니다.");
            }

            GamePlayerState player = game.players.get(userId);
            if (player == null) {
                throw new RoomWebSocketException("게임 참가자 정보를 찾을 수 없습니다.");
            }
            if (!player.alive) {
                throw new RoomWebSocketException("사망한 참가자는 행동할 수 없습니다.");
            }

            if (game.phase == GamePhase.ROLE_ASSIGNMENT) {
                if (!"ROLE_CONFIRM".equals(request.action())) {
                    throw new RoomWebSocketException("역할을 확인해 주세요.");
                }
                if (!game.confirmedRoleUserIds.add(userId)) {
                    throw new RoomWebSocketException("이미 역할을 확인했습니다.");
                }
                confirmedRole = toRoleAssignment(game, player);
                // 모두 확인하면 대기 시간을 줄인다. 확인하지 않은 참가자가 있어도
                // 역할 확인 타이머가 끝나면 게임이 진행된다.
                if (game.confirmedRoleUserIds.size() == game.players.values().stream()
                        .filter(candidate -> candidate.alive).count()) {
                    moveTo(game, GamePhase.NIGHT, System.currentTimeMillis(),
                            "첫 밤이 시작되었습니다.");
                    scheduleNextPhase(game);
                }
            } else if (game.phase == GamePhase.NOMINATION_VOTE) {
                // 낮 지목 투표는 대상 ID를 기록하고, 페이즈 종료 시 단독 최다 득표를 확정한다.
                submitNomination(game, userId, request.targetUserId());
            } else if (game.phase == GamePhase.EXECUTION_VOTE) {
                // 처형 투표는 찬반만 저장하며, 실제 처형 여부는 타이머 종료 시 과반으로 결정한다.
                submitExecutionVote(game, userId, request.execute());
            } else if (game.phase == GamePhase.NIGHT) {
                // 밤 행동은 역할별로 한 번만 허용한다. 경찰 조사 결과는 밤 정산 후
                // 조사 경찰의 생존 여부를 확인해 개인 큐로 전달한다.
                submitNightAction(game, userId, request);
            } else {
                throw new RoomWebSocketException("현재는 투표할 수 있는 시간이 아닙니다.");
            }
            state = snapshot(game, System.currentTimeMillis());
        } finally {
            game.lock.unlock();
        }

        broadcast(state);
        broadcastPhaseSystemMessage(previousPhase, state);
        if (confirmedRole != null) {
            messageService.sendRoleAssignment(principalName, confirmedRole);
        }
    }

    /**
     * Chat permissions are checked against the authoritative game state so a client cannot
     * bypass the channel selector by sending a different STOMP destination.
     */
    public void validateChat(long roomId, long userId, ChatChannel requestedChannel) {
        ChatChannel channel = requestedChannel == null ? ChatChannel.PUBLIC : requestedChannel;
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            if (channel == ChatChannel.MAFIA || channel == ChatChannel.DEAD) {
                throw new RoomWebSocketException("해당 채팅 채널을 사용할 수 없습니다.");
            }
            return;
        }

        game.lock.lock();
        try {
            if (!isCurrentGame(game)) {
                throw new RoomWebSocketException("게임 세션이 변경되었습니다.");
            }
            GamePlayerState player = game.players.get(userId);
            String error = RoomGameChatPolicy.validationError(
                    game.phase,
                    game.winningFaction != null,
                    channel,
                    chatMember(player, null),
                    game.nominatedUserId,
                    userId);
            if (error != null) {
                throw new RoomWebSocketException(error);
            }
        } finally {
            game.lock.unlock();
        }
    }

    /**
     * The private channel is sent to current living mafia principals individually. This avoids
     * stale topic subscriptions leaking a previous game's mafia messages during replay.
     */
    public void broadcastMafiaChat(ChatMessage message) {
        if (message == null || message.channel() != ChatChannel.MAFIA) {
            return;
        }

        List<String> recipients = new ArrayList<>();
        GameRoom game = gamesByRoom.get(message.roomId());
        if (game == null) {
            return;
        }
        game.lock.lock();
        try {
            if (!isCurrentGame(game) || game.phase == GamePhase.FINISHED
                    || game.winningFaction != null) {
                return;
            }
            recipients.addAll(RoomGameChatPolicy.mafiaChatRecipients(chatMembers(game)));
        } finally {
            game.lock.unlock();
        }

        for (String principalName : recipients) {
            if (principalName == null) {
                continue;
            }
            messageService.sendMafiaChat(principalName, message);
        }
    }

    /**
     * Dead players and the living medium share a private channel. The message is never sent to
     * the public room topic, because living players other than the medium must not see it.
     */
    public void broadcastDeadChat(ChatMessage message, long senderId) {
        if (message == null || message.channel() != ChatChannel.DEAD) {
            return;
        }

        List<String> recipients = new ArrayList<>();
        GameRoom game = gamesByRoom.get(message.roomId());
        if (game == null) {
            return;
        }
        game.lock.lock();
        try {
            if (!isCurrentGame(game) || game.phase == GamePhase.FINISHED
                    || game.winningFaction != null) {
                return;
            }
            GamePlayerState sender = game.players.get(senderId);
            if (!RoomGameChatPolicy.canSendDeadChat(chatMember(sender, null))) {
                return;
            }
            recipients.addAll(RoomGameChatPolicy.deadChatRecipients(chatMembers(game)));
        } finally {
            game.lock.unlock();
        }

        for (String principalName : recipients) {
            if (principalName == null || principalName.isBlank()) {
                continue;
            }
            messageService.sendDeadChat(principalName, message);
        }
    }

    /**
     * Living players use the public topic. A dead sender is routed only to dead users so the
     * public topic can never expose a dead player's message to living users.
     */
    public void broadcastPublicChat(ChatMessage message, long senderId) {
        if (message == null || message.channel() != ChatChannel.PUBLIC) {
            return;
        }

        List<String> deadRecipients = new ArrayList<>();
        boolean deadSender = false;
        boolean finishedGame = false;
        GameRoom game = gamesByRoom.get(message.roomId());
        if (game == null) {
            messageService.broadcastRoomChat(message);
            return;
        }

        game.lock.lock();
        try {
            if (!isCurrentGame(game)) {
                return;
            }
            GamePlayerState sender = game.players.get(senderId);
            deadSender = sender != null && !sender.alive;
            finishedGame = game.phase == GamePhase.FINISHED || game.winningFaction != null;
            if (deadSender) {
                deadRecipients.addAll(RoomGameChatPolicy.deadChatRecipients(chatMembers(game)));
            }
        } finally {
            game.lock.unlock();
        }

        if (RoomGameChatPolicy.publicMessageUsesRoomTopic(deadSender, finishedGame)) {
            messageService.broadcastRoomChat(message);
            return;
        }

        for (String principalName : deadRecipients) {
            if (principalName == null) {
                continue;
            }
            messageService.sendDeadChat(principalName, message);
        }
    }

    private @NonNull List<RoomGameChatPolicy.Member> chatMembers(GameRoom game) {
        List<RoomGameChatPolicy.Member> members = new ArrayList<>();
        for (Map.Entry<Long, String> entry : game.principalNames.entrySet()) {
            GamePlayerState player = game.players.get(entry.getKey());
            if (player != null) {
                members.add(Objects.requireNonNull(chatMember(player, entry.getValue())));
            }
        }
        return List.copyOf(members);
    }

    private static RoomGameChatPolicy.Member chatMember(GamePlayerState player, String principalName) {
        return player == null ? null : new RoomGameChatPolicy.Member(
                player.userId,
                principalName,
                player.alive,
                player.role,
                player.mafiaChatUnlocked);
    }

    public boolean canAccessMafiaChat(long roomId, long userId) {
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            return false;
        }
        game.lock.lock();
        try {
            GamePlayerState player = game.players.get(userId);
            return isCurrentGame(game)
                    && game.phase != GamePhase.FINISHED
                    && player != null
                    && RoomGameChatPolicy.canUseMafiaChat(chatMember(player, null));
        } finally {
            game.lock.unlock();
        }
    }

    public boolean isDepartedPlayer(long roomId, long userId) {
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            return false;
        }
        game.lock.lock();
        try {
            GamePlayerState player = game.players.get(userId);
            return isCurrentGame(game)
                    && game.phase != GamePhase.FINISHED
                    && player != null
                    && !player.alive;
        } finally {
            game.lock.unlock();
        }
    }

    /**
     * 재접속 유예 시간이 지난 뒤에도 돌아오지 않은 참가자를 게임에서 탈락시킨다.
     * 방 세션이 하나라도 남아 있거나 재접속한 참가자는 생존 상태를 유지한다.
     */
    public void handlePlayerDeparture(long roomId, long userId) {
        RoomGameState state = null;
        List<GameResultDelivery> resultDeliveries = List.of();
        GamePhase previousPhase = null;
        GameRoom game = gamesByRoom.get(roomId);
        if (game == null) {
            return;
        }
        game.lock.lock();
        try {
            GamePlayerState player = game.players.get(userId);
            if (!isCurrentGame(game)
                    || player == null
                    || game.phase == GamePhase.FINISHED
                    || !player.alive) {
                return;
            }

            // 이탈자는 투표와 밤 행동에서도 즉시 제외한다.
            previousPhase = game.phase;
            player.alive = false;
            game.nominationVotes.remove(userId);
            game.executionVotes.remove(userId);
            game.nightActions.remove(userId);
            game.confirmedRoleUserIds.remove(userId);

            // 탈주로 생존자 수가 바뀌었으므로 처형과 동일하게 승리 조건을 다시 계산한다.
            GameFaction winner = RoomGameRules.determineWinner(game.players.values());
            if (winner != null) {
                finishGame(game, System.currentTimeMillis(), winner);
                resultDeliveries = gameResultDeliveries(game);
            } else if (game.phase == GamePhase.FINAL_DEFENSE
                    && Objects.equals(game.nominatedUserId, userId)) {
                moveTo(game, GamePhase.NIGHT, System.currentTimeMillis(),
                        "지목된 참가자가 퇴장하여 처형 없이 밤으로 넘어갑니다.");
                scheduleNextPhase(game);
            } else if (game.phase == GamePhase.ROLE_ASSIGNMENT
                    && game.confirmedRoleUserIds.size() == game.players.values().stream()
                            .filter(candidate -> candidate.alive).count()) {
                moveTo(game, GamePhase.NIGHT, System.currentTimeMillis(),
                        "첫 밤이 시작되었습니다.");
                scheduleNextPhase(game);
            }
            state = snapshot(game, System.currentTimeMillis());
        } finally {
            game.lock.unlock();
        }

        broadcast(state);
        broadcastPhaseSystemMessage(previousPhase, state);
        broadcastGameResults(resultDeliveries);
        if (state.gameOver()) {
            gameFinishedNotifier.accept(roomId);
        }
    }

    private void submitNomination(GameRoom game, long voterId, Long targetUserId) {
        if (targetUserId == null) {
            throw new RoomWebSocketException("지목할 참가자를 선택해 주세요.");
        }
        if (voterId == targetUserId) {
            throw new RoomWebSocketException("자기 자신은 지목할 수 없습니다.");
        }

        GamePlayerState target = game.players.get(targetUserId);
        if (target == null || !target.alive) {
            throw new RoomWebSocketException("지목할 수 없는 참가자입니다.");
        }
        if (game.nominationVotes.containsKey(voterId)) {
            throw new RoomWebSocketException("이미 지목 투표를 제출했습니다.");
        }
        game.nominationVotes.put(voterId, targetUserId);
    }

    private void submitExecutionVote(GameRoom game, long voterId, Boolean execute) {
        if (game.nominatedUserId == null) {
            throw new RoomWebSocketException("처형할 참가자가 정해지지 않았습니다.");
        }
        if (voterId == game.nominatedUserId) {
            throw new RoomWebSocketException("지목된 참가자는 처형 투표에 참여할 수 없습니다.");
        }
        if (game.players.get(game.nominatedUserId) == null
                || !game.players.get(game.nominatedUserId).alive) {
            throw new RoomWebSocketException("처형 투표 대상이 유효하지 않습니다.");
        }
        if (execute == null) {
            throw new RoomWebSocketException("처형 여부를 선택해 주세요.");
        }
        if (game.executionVotes.containsKey(voterId)) {
            throw new RoomWebSocketException("이미 처형 투표를 제출했습니다.");
        }
        game.executionVotes.put(voterId, execute);
    }

    private void submitNightAction(
            GameRoom game,
            long actorId,
            GameActionRequest request) {
        GamePlayerState actor = game.players.get(actorId);
        if (game.nightActions.containsKey(actorId)) {
            throw new RoomWebSocketException("이번 밤 행동을 이미 제출했습니다.");
        }

        GamePlayerState target = game.players.get(request.targetUserId());
        GameNightAction action;
        try {
            action = RoomGameRules.validateNightAction(actor, target, request.action());
        } catch (IllegalArgumentException exception) {
            throw new RoomWebSocketException(exception.getMessage());
        }

        // 마피아 제거·의사 보호·경찰 조사는 밤 정산 시점에 함께 확정한다.
        game.nightActions.put(actorId, new NightAction(actorId, action, target.userId));
    }

    @SuppressWarnings("unused")
    private void advancePhase(long roomId) {
        advancePhase(gamesByRoom.get(roomId));
    }

    private void advancePhase(GameRoom game) {
        RoomGameState state = null;
        List<GameResultDelivery> resultDeliveries = List.of();
        NightDeliveries nightDeliveries = NightDeliveries.empty();
        GamePhase previousPhase = null;
        if (!isCurrentGame(game)) {
            return;
        }
        game.lock.lock();
        try {
            // 이전 게임의 콜백이 새 게임을 변경하지 않도록 현재 세션인지 다시 확인한다.
            if (!isCurrentGame(game)) {
                return;
            }
            previousPhase = game.phase;
            long now = System.currentTimeMillis();
            if (game.winningFaction != null && !game.statisticsRecorded) {
                // Retry completion before checking the previous phase deadline. A failed
                // persistence attempt must not replay that phase's resolution.
                persistGameStatistics(game);
                moveTo(game, GamePhase.FINISHED, now, game.winningFaction.label() + " 승리!");
            } else if (now < game.phaseEndsAt) {
                // 이전 예약이 조금 일찍 실행됐으면 남은 시간만큼 다시 예약한다.
                scheduleNextPhase(game);
                return;
            } else {
                // 타이머 콜백은 현재 페이즈의 종료 시점에서 다음 페이즈와 결과를 확정한다.
                switch (game.phase) {
                    case ROLE_ASSIGNMENT -> moveTo(game, GamePhase.NIGHT, now,
                            "첫 밤이 시작되었습니다.");
                    case DAY_DISCUSSION -> moveTo(
                            game,
                            GamePhase.NOMINATION_VOTE,
                            now,
                            "지목할 참가자를 선택해 주세요.");
                    case NOMINATION_VOTE -> moveAfterNominationVote(game, now);
                    case FINAL_DEFENSE -> moveTo(game, GamePhase.EXECUTION_VOTE, now,
                            "지목된 참가자를 처형할지 투표해 주세요.");
                    case EXECUTION_VOTE -> moveAfterExecutionVote(game, now);
                    case NIGHT -> nightDeliveries = moveAfterNight(game, now);
                    case FINISHED -> persistGameStatistics(game);
                }
            }

            state = snapshot(game, now);
            if (game.phase != GamePhase.FINISHED) {
                scheduleNextPhase(game);
            } else {
                // 종료 상태에서는 더 이상 타이머를 예약하지 않고 개인별 결과를 전송한다.
                resultDeliveries = gameResultDeliveries(game);
            }
        } finally {
            game.lock.unlock();
        }

        if (!isCurrentGame(game)) {
            return;
        }
        if (state != null) {
            broadcast(state);
            broadcastPhaseSystemMessage(previousPhase, state);
        }
        broadcastInvestigationResults(nightDeliveries.investigationDeliveries());
        broadcastSpyContactMessages(nightDeliveries.spyContactDeliveries());
        broadcastGameResults(resultDeliveries);
        if (state != null && state.gameOver()) {
            gameFinishedNotifier.accept(game.roomId);
        }
    }

    private void moveAfterNominationVote(GameRoom game, long now) {
        Long nominee = RoomGameRules.findNominee(game.players, game.nominationVotes);
        game.nominatedUserId = nominee;
        if (nominee == null) {
            // 최다 득표가 동률이거나 유효한 투표가 없으면 처형 없이 밤으로 넘어간다.
            moveTo(game, GamePhase.NIGHT, now, "지목 대상이 없어 밤으로 넘어갑니다.");
            return;
        }

        GamePlayerState target = game.players.get(nominee);
        moveTo(game, GamePhase.FINAL_DEFENSE, now,
                target.nickname + "님의 최종 변론 시간입니다.");
    }

    private void moveAfterExecutionVote(GameRoom game, long now) {
        GamePlayerState target = game.nominatedUserId == null
                ? null
                : game.players.get(game.nominatedUserId);
        boolean executed = target != null
                && target.alive
                && RoomGameRules.hasExecutionMajority(game.players, game.executionVotes);
        if (executed && target != null) {
            // 지목된 참가자 본인의 표는 제외한 찬성표가 반대표보다 많을 때만 처형한다.
            target.alive = false;
        }

        // 사망 반영 후 승리를 판정한다. 마피아 전멸이면 시민 승리가 우선한다.
        GameFaction winner = RoomGameRules.determineWinner(game.players.values());
        if (winner != null) {
            finishGame(game, now, winner);
        } else if (executed && target != null) {
            moveTo(game, GamePhase.NIGHT, now, target.nickname + "님이 처형되었습니다. 밤이 시작됩니다.");
        } else {
            moveTo(game, GamePhase.NIGHT, now, "처형되지 않았습니다. 밤이 시작됩니다.");
        }
    }

    private NightDeliveries moveAfterNight(GameRoom game, long now) {
        // 마피아팀의 공격과 의사의 보호를 합산해 밤 결과를 먼저 확정한다.
        RoomGameRules.NightOutcome resolution = RoomGameRules.resolveNightActions(
                game.players,
                game.nightActions.values(),
                ThreadLocalRandom.current());
        // 경찰이 같은 밤에 사망했다면 조사 결과를 보내지 않는다. 행동 제출 시점이
        // 아니라 밤 결과가 확정된 뒤 생존 여부를 확인해야 이 규칙을 지킬 수 있다.
        NightDeliveries nightDeliveries = buildInvestigationDeliveries(game);
        GameFaction winner = RoomGameRules.determineWinner(game.players.values());
        if (winner != null) {
            finishGame(game, now, winner);
            return nightDeliveries;
        }
        GamePlayerState killedPlayer = resolution.killedPlayerId() == null
                ? null
                : game.players.get(resolution.killedPlayerId());
        if (killedPlayer != null) {
            moveTo(game, GamePhase.DAY_DISCUSSION, now,
                    killedPlayer.nickname + "님이 밤에 사망했습니다. 낮 토론이 시작되었습니다.");
        } else if (resolution.soldierSavedPlayerId() != null) {
            GamePlayerState soldier = game.players.get(resolution.soldierSavedPlayerId());
            moveTo(game, GamePhase.DAY_DISCUSSION, now,
                    (soldier == null ? "군인" : soldier.nickname)
                            + "님은 군인의 능력으로 마피아의 공격을 막아냈습니다. 군인임이 공개되었습니다. "
                            + "낮 토론이 시작됩니다.");
        } else if (resolution.protectedTarget()) {
            moveTo(game, GamePhase.DAY_DISCUSSION, now,
                    "의사의 보호로 밤 동안 사망자가 없었습니다. 낮 토론이 시작되었습니다.");
        } else {
            moveTo(game, GamePhase.DAY_DISCUSSION, now,
                    "밤 동안 사망자가 없었습니다. 낮 토론이 시작되었습니다.");
        }
        return nightDeliveries;
    }

    private void finishGame(GameRoom game, long now, GameFaction winner) {
        if (game.winningFaction == null) {
            game.winningFaction = winner;
        }
        persistGameStatistics(game);
        if (game.phase != GamePhase.FINISHED) {
            moveTo(game, GamePhase.FINISHED, now, game.winningFaction.label() + " 승리!");
        }
    }

    private void persistGameStatistics(GameRoom game) {
        if (gameResultStatsService == null || game.statisticsRecorded) {
            game.statisticsRecorded = true;
            phaseScheduler.complete(game.roomId, game.gameId);
            return;
        }

        List<GameResultStatsService.PlayerOutcome> outcomes = game.players.values().stream()
                .map(player -> {
                    boolean mafiaTeam = player.role != null && player.role.isMafiaTeam();
                    boolean won = (game.winningFaction == GameFaction.MAFIA) == mafiaTeam;
                    return new GameResultStatsService.PlayerOutcome(player.userId, won);
                })
                .toList();
        try {
            gameResultStatsService.recordCompletedGame(
                    game.gameId, game.roomId, game.winningFaction, outcomes);
            game.statisticsRecorded = true;
            phaseScheduler.complete(game.roomId, game.gameId);
        } catch (RuntimeException failure) {
            phaseScheduler.scheduleRetry(
                    game.roomId,
                    game.gameId,
                    STATISTICS_RETRY_DELAY_MILLIS,
                    () -> advancePhase(game));
            throw failure;
        }
    }

    private void moveTo(GameRoom game, GamePhase phase, long now, String message) {
        // 페이즈 전환 시 새 페이즈에서만 유효한 투표와 행동을 초기화한다.
        game.phase = phase;
        game.phaseSequence++;
        game.phaseEndsAt = now + phase.durationSeconds() * 1_000L;
        game.message = message;
        if (phase == GamePhase.ROLE_ASSIGNMENT) {
            game.confirmedRoleUserIds.clear();
            game.nominatedUserId = null;
            game.nominationVotes.clear();
            game.executionVotes.clear();
            game.nightActions.clear();
        } else if (phase == GamePhase.DAY_DISCUSSION) {
            game.nominatedUserId = null;
            game.nominationVotes.clear();
            game.executionVotes.clear();
            game.nightActions.clear();
        } else if (phase == GamePhase.NOMINATION_VOTE) {
            game.nominatedUserId = null;
            game.nominationVotes.clear();
            game.executionVotes.clear();
        } else if (phase == GamePhase.EXECUTION_VOTE) {
            game.executionVotes.clear();
        } else if (phase == GamePhase.FINISHED) {
            game.nominationVotes.clear();
            game.executionVotes.clear();
            game.nightActions.clear();
        } else if (phase == GamePhase.NIGHT) {
            game.nightActions.clear();
        }
    }

    private void scheduleNextPhase(GameRoom game) {
        // 방마다 하나의 타이머만 유지해 이전 페이즈 콜백이 중복 실행되지 않게 한다.
        long delay = Math.max(1L, game.phaseEndsAt - System.currentTimeMillis());
        phaseScheduler.schedule(game.roomId, game.gameId, delay, () -> advancePhase(game));
    }

    private boolean isCurrentGame(GameRoom game) {
        return game != null && gamesByRoom.get(game.roomId) == game;
    }

    private RoomGameState snapshot(GameRoom game, long now) {
        // 공개 상태에는 역할을 포함하지 않는다. 역할과 결과는 개인 큐에서 별도로 전달한다.
        List<GamePlayer> players = new ArrayList<>(game.players.size());
        int eligibleVoters = 0;
        boolean publishFinished = game.phase == GamePhase.FINISHED && game.statisticsRecorded;
        for (GamePlayerState player : game.players.values()) {
            GameRole publicRole = publishFinished ? player.role : null;
            players.add(new GamePlayer(player.userId, player.nickname, player.alive, publicRole));
            if (player.alive) {
                eligibleVoters++;
            }
        }

        int submittedVotes = switch (game.phase) {
            case ROLE_ASSIGNMENT -> game.confirmedRoleUserIds.size();
            case NOMINATION_VOTE -> game.nominationVotes.size();
            case EXECUTION_VOTE -> game.executionVotes.size();
            default -> 0;
        };
        long remainingMillis = Math.max(0L, game.phaseEndsAt - now);
        int remainingSeconds = (int) Math.min(
                Integer.MAX_VALUE,
                (remainingMillis + 999L) / 1_000L);
        return new RoomGameState(
                game.roomId,
                game.phase.name(),
                game.phaseEndsAt,
                remainingSeconds,
                List.copyOf(players),
                game.nominatedUserId,
                submittedVotes,
                eligibleVoters,
                game.message,
                publishFinished,
                publishFinished && game.winningFaction != null ? game.winningFaction.name() : null,
                game.gameId,
                game.gameNumber,
                game.phaseSequence,
                ++game.stateVersion,
                game.winningFaction != null && !game.statisticsRecorded);
    }

    private void broadcastPhaseSystemMessage(GamePhase previousPhase, RoomGameState state) {
        messageService.broadcastPhaseNotice(previousPhase, state);
    }

    private void broadcast(RoomGameState state) {
        messageService.broadcastGameState(state);
    }

    private List<RoleDelivery> roleDeliveries(GameRoom game) {
        List<RoleDelivery> deliveries = new ArrayList<>();
        for (Map.Entry<Long, String> entry : game.principalNames.entrySet()) {
            GamePlayerState player = game.players.get(entry.getKey());
            if (player == null || player.role == null
                    || entry.getValue() == null || entry.getValue().isBlank()) {
                continue;
            }
            deliveries.add(new RoleDelivery(
                    entry.getValue(),
                    toRoleAssignment(game, player)));
        }
        return List.copyOf(deliveries);
    }

    private GameRoleAssignment toRoleAssignment(GameRoom game, GamePlayerState player) {
        return RoomGameMessageFactory.roleAssignment(
                game.roomId,
                player.role,
                game.confirmedRoleUserIds.contains(player.userId),
                player.mafiaChatUnlocked,
                mafiaTeammates(game, player),
                game.gameId,
                game.gameNumber,
                ++game.roleVersion);
    }

    private List<String> mafiaTeammates(GameRoom game, GamePlayerState player) {
        if (player.role != GameRole.MAFIA) {
            return List.of();
        }
        return game.players.values().stream()
                .filter(teammate -> teammate.userId != player.userId
                        && teammate.role == GameRole.MAFIA)
                .map(teammate -> teammate.nickname)
                .filter(nickname -> nickname != null && !nickname.isBlank())
                .toList();
    }

    private GameResult toGameResult(GameRoom game, GamePlayerState player) {
        return RoomGameMessageFactory.gameResult(
                game.roomId,
                game.winningFaction,
                player.role,
                player.alive,
                game.gameId,
                game.gameNumber);
    }

    private List<GameResultDelivery> gameResultDeliveries(GameRoom game) {
        if (game.winningFaction == null || !game.statisticsRecorded
                || game.phase != GamePhase.FINISHED) {
            return List.of();
        }

        List<GameResultDelivery> deliveries = new ArrayList<>();
        for (Map.Entry<Long, String> entry : game.principalNames.entrySet()) {
            GamePlayerState player = game.players.get(entry.getKey());
            if (player == null || player.role == null
                    || entry.getValue() == null || entry.getValue().isBlank()) {
                continue;
            }
            deliveries.add(new GameResultDelivery(
                    entry.getValue(),
                    toGameResult(game, player)));
        }
        return List.copyOf(deliveries);
    }

    private void broadcastRoleAssignments(List<RoleDelivery> deliveries) {
        for (RoleDelivery delivery : deliveries) {
            String principalName = delivery.principalName();
            GameRoleAssignment assignment = delivery.assignment();
            if (principalName == null || assignment == null) {
                continue;
            }
            messageService.sendRoleAssignment(principalName, assignment);
        }
    }

    private void broadcastGameResults(List<GameResultDelivery> deliveries) {
        for (GameResultDelivery delivery : deliveries) {
            String principalName = delivery.principalName();
            GameResult result = delivery.result();
            if (principalName == null || result == null) {
                continue;
            }
            messageService.sendGameResult(principalName, result);
        }
    }

    private NightDeliveries buildInvestigationDeliveries(GameRoom game) {
        List<InvestigationDelivery> investigationDeliveries = new ArrayList<>();
        List<SpyContactDelivery> spyContactDeliveries = new ArrayList<>();
        List<RoomGameRules.InvestigationInput> investigationInputs = new ArrayList<>();
        for (NightAction action : game.nightActions.values()) {
            GamePlayerState investigator = game.players.get(action.actorId);
            GamePlayerState target = game.players.get(action.targetUserId);
            investigationInputs.add(new RoomGameRules.InvestigationInput(
                    action.actorId,
                    action.action,
                    investigator != null && investigator.alive,
                    target == null ? null : new GamePlayer(
                            target.userId,
                            target.nickname,
                            target.alive,
                            target.role)));
        }

        List<RoomGameRules.InvestigationOutcome> outcomes = RoomGameRules.resolveInvestigations(
                investigationInputs,
                mafiaPlayers(game));
        for (RoomGameRules.InvestigationOutcome outcome : outcomes) {
            String principalName = game.principalNames.get(outcome.investigatorId());
            if (principalName == null || principalName.isBlank()) {
                continue;
            }

            GamePlayerState investigator = game.players.get(outcome.investigatorId());
            if (outcome.unlockMafiaChat()) {
                if (investigator != null) {
                    // GamePlayerState is protected by GameRoom.lock throughout phase settlement.
                    investigator.mafiaChatUnlocked = true;
                }
            }
            investigationDeliveries.add(new InvestigationDelivery(
                    principalName,
                    RoomGameMessageFactory.investigationResult(
                            game.roomId,
                            outcome,
                            game.gameId,
                            game.gameNumber,
                            game.phaseSequence)));
            if (outcome.unlockMafiaChat() && investigator != null) {
                spyContactDeliveries.add(new SpyContactDelivery(
                        game.roomId,
                        investigator.nickname));
            }
        }
        return new NightDeliveries(
                List.copyOf(investigationDeliveries),
                List.copyOf(spyContactDeliveries));
    }

    private static List<GamePlayer> mafiaPlayers(GameRoom game) {
        List<GamePlayer> mafiaPlayers = new ArrayList<>();
        for (GamePlayerState player : game.players.values()) {
            if (player.role == GameRole.MAFIA) {
                mafiaPlayers.add(new GamePlayer(
                        player.userId,
                        player.nickname,
                        player.alive,
                        player.role));
            }
        }
        return List.copyOf(mafiaPlayers);
    }

    private void broadcastInvestigationResults(List<InvestigationDelivery> deliveries) {
        for (InvestigationDelivery delivery : deliveries) {
            String principalName = delivery.principalName();
            GameInvestigationResult result = delivery.result();
            if (principalName == null || result == null) {
                continue;
            }
            messageService.sendInvestigationResult(principalName, result);
        }
    }

    private void broadcastSpyContactMessages(List<SpyContactDelivery> deliveries) {
        for (SpyContactDelivery delivery : deliveries) {
            broadcastMafiaChat(RoomGameMessageFactory.spyContactNotice(
                    delivery.roomId(),
                    delivery.nickname()));
        }
    }

    @PreDestroy
    void shutdownPhaseExecutor() {
        phaseScheduler.close();
    }

    int retainedGameCount() {
        return gamesByRoom.size();
    }

    int pendingPhaseTaskCount() {
        return phaseScheduler.pendingTaskCount();
    }

    int queuedTimerTaskCount() {
        return phaseScheduler.queuedTimerTaskCount();
    }

    int queuedPhaseWorkCount() {
        return phaseScheduler.queuedPhaseWorkCount();
    }

    private static final class GameRoom {
        private final ReentrantLock lock = new ReentrantLock();
        private final String gameId = UUID.randomUUID().toString();
        private final long gameNumber;
        private final long roomId;
        private final Map<Long, GamePlayerState> players = new LinkedHashMap<>();
        private final Map<Long, String> principalNames = new HashMap<>();
        private final Map<Long, Long> nominationVotes = new HashMap<>();
        private final Map<Long, Boolean> executionVotes = new HashMap<>();
        private final Map<Long, NightAction> nightActions = new HashMap<>();
        private final Set<Long> confirmedRoleUserIds = new HashSet<>();
        private GamePhase phase;
        private long phaseEndsAt;
        private Long nominatedUserId;
        private String message;
        private GameFaction winningFaction;
        private long phaseSequence;
        private long stateVersion;
        private long roleVersion;
        private boolean statisticsRecorded;

        private GameRoom(long roomId, long gameNumber) {
            this.roomId = roomId;
            this.gameNumber = gameNumber;
        }
    }

    private static final class GamePlayerState implements RoomGameRules.GameRulePlayer {
        private final long userId;
        private String nickname;
        private GameRole role;
        private boolean alive = true;
        private boolean mafiaChatUnlocked;
        private boolean soldierShieldAvailable = true;

        private GamePlayerState(long userId, String nickname) {
            this.userId = userId;
            this.nickname = nickname;
        }

        @Override
        public long userId() {
            return userId;
        }

        @Override
        public GameRole role() {
            return role;
        }

        @Override
        public boolean alive() {
            return alive;
        }

        @Override
        public boolean mafiaChatUnlocked() {
            return mafiaChatUnlocked;
        }

        @Override
        public void setRole(GameRole role) {
            this.role = role;
        }

        @Override
        public void setAlive(boolean alive) {
            this.alive = alive;
        }

        @Override
        public boolean soldierShieldAvailable() {
            return role == GameRole.SOLDIER && soldierShieldAvailable;
        }

        @Override
        public boolean consumeSoldierShield() {
            if (!soldierShieldAvailable()) {
                return false;
            }
            soldierShieldAvailable = false;
            return true;
        }
    }

    private record RoleDelivery(
            String principalName,
            GameRoleAssignment assignment) {
    }

    private record GameResultDelivery(
            String principalName,
            GameResult result) {
    }

    private record InvestigationDelivery(
            String principalName,
            GameInvestigationResult result) {
    }

    private record SpyContactDelivery(
            long roomId,
            String nickname) {
    }

    private record NightDeliveries(
            List<InvestigationDelivery> investigationDeliveries,
            List<SpyContactDelivery> spyContactDeliveries) {

        private static NightDeliveries empty() {
            return new NightDeliveries(List.of(), List.of());
        }
    }

    private record NightAction(
            long actorId,
            GameNightAction action,
            long targetUserId) implements RoomGameRules.GameRuleNightAction {
    }

}
