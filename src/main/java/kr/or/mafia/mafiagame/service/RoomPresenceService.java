package kr.or.mafia.mafiagame.service;

import java.security.Principal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.locks.Lock;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

import jakarta.annotation.PreDestroy;

import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.lang.NonNull;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.messaging.SessionConnectEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

import kr.or.mafia.mafiagame.dto.RoomParticipant;
import kr.or.mafia.mafiagame.dto.RoomLobbySnapshot;
import kr.or.mafia.mafiagame.dto.RoomListUpdate;
import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.dto.RoomReadyRequest;
import kr.or.mafia.mafiagame.dto.RoomSummary;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;
import kr.or.mafia.mafiagame.security.PrincipalIdentity;

@Service
public class RoomPresenceService {
    private static final Duration DEFAULT_GAME_DEPARTURE_GRACE_PERIOD = Duration.ofSeconds(30);
    private static final Duration DEFAULT_HOST_TRANSFER_GRACE_PERIOD = Duration.ofSeconds(10);
    private static final Logger log = LoggerFactory.getLogger(RoomPresenceService.class);
    private static final String PRESENCE_DESTINATION = "/topic/rooms/%d/presence";

    private final SimpMessagingTemplate messagingTemplate;
    private final RoomService roomService;
    private final RoomGameService roomGameService;
    private final LobbyPresenceBroadcaster lobbyPresenceBroadcaster;
    private final Duration gameDepartureGracePeriod;
    private final Duration hostTransferGracePeriod;
    private final ReentrantReadWriteLock presenceLock = new ReentrantReadWriteLock();
    private final Lock readLock = presenceLock.readLock();
    private final Lock writeLock = presenceLock.writeLock();
    private final Duration emptyRoomCleanupDelay;
    private final RoomPresenceLifecycleCoordinator lifecycleCoordinator;
    private final Map<Long, Map<String, ParticipantPresence>> participantsByRoom = new HashMap<>();
    private final Map<String, Long> roomBySession = new HashMap<>();
    private final Map<String, String> participantKeyBySession = new HashMap<>();
    private final Map<String, Set<String>> sessionsByParticipant = new HashMap<>();
    private final Map<String, String> onlineParticipantKeyBySession = new HashMap<>();
    private final Map<String, Set<String>> onlineSessionsByParticipant = new HashMap<>();
    private final Map<Long, Long> hostUserByRoom = new HashMap<>();
    private final Map<Long, String> roomStatusByRoom = new HashMap<>();
    private final Map<Long, RoomSettingsSnapshot> roomSettingsByRoom = new HashMap<>();
    private final Set<Long> emptyRoomsPendingCleanup = new LinkedHashSet<>();
    private final Set<Long> roomsBeingDeleted = new HashSet<>();
    private final Set<Long> roomSettingsUpdatesInFlight = new HashSet<>();
    private final Set<Long> gameStartsInFlight = new HashSet<>();
    private final Set<Long> pendingGameResets = new HashSet<>();
    private final Map<Long, Set<String>> disconnectsDuringGameStart = new HashMap<>();
    private final Set<Long> hostTransfersInFlight = new HashSet<>();
    private final Set<Long> roomTransitionsInFlight = new HashSet<>();
    private final Map<Long, Long> roomCleanupGenerationByRoom = new HashMap<>();
    private final Map<Long, Long> hostTransferGenerationByRoom = new HashMap<>();
    private final Map<DepartureKey, Long> departureGenerationByPlayer = new HashMap<>();
    private final AtomicLong nextPresenceVersion = new AtomicLong();
    private long roomDeletionGeneration;
    private long nextLifecycleGeneration;

    public RoomPresenceService(
            SimpMessagingTemplate messagingTemplate,
            RoomService roomService,
            @Value("${mafiagame.room.empty-cleanup-delay:15s}") Duration emptyRoomCleanupDelay) {
        this(
                messagingTemplate,
                roomService,
                emptyRoomCleanupDelay,
                DEFAULT_GAME_DEPARTURE_GRACE_PERIOD,
                DEFAULT_HOST_TRANSFER_GRACE_PERIOD,
                null);
    }

    public RoomPresenceService(
            SimpMessagingTemplate messagingTemplate,
            RoomService roomService,
            @Value("${mafiagame.room.empty-cleanup-delay:15s}") Duration emptyRoomCleanupDelay,
            @Value("${mafiagame.room.game-departure-grace-period:30s}") Duration gameDepartureGracePeriod,
            RoomGameService roomGameService) {
        this(
                messagingTemplate,
                roomService,
                emptyRoomCleanupDelay,
                gameDepartureGracePeriod,
                DEFAULT_HOST_TRANSFER_GRACE_PERIOD,
                roomGameService);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public RoomPresenceService(
            SimpMessagingTemplate messagingTemplate,
            RoomService roomService,
            @Value("${mafiagame.room.empty-cleanup-delay:15s}") Duration emptyRoomCleanupDelay,
            @Value("${mafiagame.room.game-departure-grace-period:30s}") Duration gameDepartureGracePeriod,
            @Value("${mafiagame.room.host-transfer-grace-period:10s}") Duration hostTransferGracePeriod,
            RoomGameService roomGameService) {
        this.messagingTemplate = messagingTemplate;
        this.roomService = roomService;
        this.roomGameService = roomGameService;
        this.lobbyPresenceBroadcaster = new LobbyPresenceBroadcaster(messagingTemplate);
        this.emptyRoomCleanupDelay = emptyRoomCleanupDelay.isNegative()
                ? Duration.ZERO
                : emptyRoomCleanupDelay;
        this.gameDepartureGracePeriod = gameDepartureGracePeriod.isNegative()
                ? Duration.ZERO
                : gameDepartureGracePeriod;
        this.hostTransferGracePeriod = hostTransferGracePeriod.isNegative()
                ? Duration.ZERO
                : hostTransferGracePeriod;
        this.lifecycleCoordinator = new RoomPresenceLifecycleCoordinator(
                roomService,
                roomGameService,
                this,
                this.emptyRoomCleanupDelay,
                this.gameDepartureGracePeriod,
                this.hostTransferGracePeriod);
    }

    public RoomPresenceState join(long roomId, String sessionId, Principal principal) {
        return join(roomId, sessionId, principal, false);
    }

    public RoomPresenceState join(long roomId, String sessionId, Principal principal, boolean roomAccessGranted) {
        if (sessionId == null || sessionId.isBlank() || principal == null) {
            throw new RoomWebSocketException("게임방 연결 정보를 확인할 수 없습니다.");
        }

        PrincipalIdentity identity = PrincipalIdentity.from(principal);
        String participantKey = participantKey(identity);
        RoomPresenceState currentState = null;
        Map<Long, RoomPresenceState> previousStates = Map.of();
        Set<Long> roomsToRetryAfterJoin = new LinkedHashSet<>();
        List<DepartedPlayer> departedPlayers = new ArrayList<>();

        while (true) {
            long observedDeletionGeneration;
            readLock.lock();
            try {
                observedDeletionGeneration = roomDeletionGeneration;
            } finally {
                readLock.unlock();
            }

            // DB 조회는 참가 상태 잠금 밖에서 수행한다. 삭제 작업이 이 조회와 잠금 획득
            // 사이에 완료되면 세대 번호가 바뀌므로 다시 읽고, 삭제 중인 방은 입장시키지 않는다.
            RoomSummary room = roomService.getRoom(roomId);
            writeLock.lock();
            try {
                if (observedDeletionGeneration != roomDeletionGeneration) {
                    continue;
                }
                if (roomsBeingDeleted.contains(roomId) || room == null) {
                    throw new RoomWebSocketException("존재하지 않는 게임방입니다.");
                }
                if (roomSettingsUpdatesInFlight.contains(roomId)) {
                    throw new RoomWebSocketException("게임방 설정을 저장하고 있습니다. 잠시 후 다시 입장해 주세요.");
                }
                if (roomTransitionsInFlight.contains(roomId)) {
                    throw new RoomWebSocketException("게임방 상태를 변경하고 있습니다. 잠시 후 다시 입장해 주세요.");
                }

                RoomSettingsSnapshot roomSettings = roomSettingsByRoom.computeIfAbsent(
                        roomId,
                        ignored -> new RoomSettingsSnapshot(room.getMaxPlayers(), room.isLocked()));
                long hostUserId = hostUserByRoom.computeIfAbsent(roomId, ignored -> room.getHostUserId());
                String roomStatus = roomStatusByRoom.computeIfAbsent(roomId, ignored -> room.getStatus());

                // 참가 검증은 상태 변경보다 먼저 수행한다. 실패한 입장 요청이 온라인 인원이나
                // 기존 방 참가 상태를 오염시키지 않도록 검증과 등록은 같은 쓰기 잠금 안에서 처리한다.
                boolean isRoomHost = hostUserId == identity.userId();
                if (roomSettings.locked() && !roomAccessGranted && !isRoomHost) {
                    throw new RoomWebSocketException("게임방 비밀번호를 먼저 확인해 주세요.");
                }
                Map<String, ParticipantPresence> targetParticipants = participantsByRoom.get(roomId);
                boolean alreadyJoined = targetParticipants != null && targetParticipants.containsKey(participantKey);
                if (gameStartsInFlight.contains(roomId) && !alreadyJoined) {
                    throw new RoomWebSocketException("게임 시작을 처리하고 있습니다. 잠시 후 다시 입장해 주세요.");
                }
                boolean returningDeadPlayer = "PLAYING".equals(roomStatus)
                        && !alreadyJoined
                        && roomGameService != null
                        && roomGameService.isDepartedPlayer(roomId, identity.userId());
                if ("PLAYING".equals(roomStatus) && !alreadyJoined && !returningDeadPlayer) {
                    throw new RoomWebSocketException("진행 중인 게임에는 새로 참가할 수 없습니다.");
                }
                if (!alreadyJoined && targetParticipants != null
                        && targetParticipants.size() >= roomSettings.capacity()) {
                    throw new RoomWebSocketException("게임방 정원이 가득 찼습니다.");
                }

                // 한 사용자가 다른 방으로 이동하거나 같은 세션을 다른 사용자로 재사용한 경우,
                // 이전 방의 세션을 먼저 제거해 한 사용자당 하나의 참가자만 유지한다.
                previousStates = new LinkedHashMap<>();
                Set<String> sessionsToLeave = new LinkedHashSet<>();
                Set<String> participantSessions = sessionsByParticipant.get(participantKey);
                if (participantSessions != null) {
                    for (String existingSessionId : participantSessions) {
                        Long existingRoomId = roomBySession.get(existingSessionId);
                        if (existingRoomId != null && !Long.valueOf(roomId).equals(existingRoomId)) {
                            sessionsToLeave.add(existingSessionId);
                        }
                    }
                }
                String currentParticipantKey = participantKeyBySession.get(sessionId);
                if (currentParticipantKey != null && !participantKey.equals(currentParticipantKey)) {
                    sessionsToLeave.add(sessionId);
                }

                for (String sessionToLeave : sessionsToLeave) {
                    Long previousRoomId = roomBySession.get(sessionToLeave);
                    if (previousRoomId == null) {
                        continue;
                    }
                    if (roomSettingsUpdatesInFlight.contains(previousRoomId)
                            || gameStartsInFlight.contains(previousRoomId)
                            || hostTransfersInFlight.contains(previousRoomId)
                            || roomTransitionsInFlight.contains(previousRoomId)) {
                        throw new RoomWebSocketException(
                                "이전 게임방 상태를 변경하고 있습니다. 잠시 후 다시 입장해 주세요.");
                    }
                    roomsToRetryAfterJoin.add(previousRoomId);
                    roomsToRetryAfterJoin.add(roomId);
                    SessionRemoval removal = removeSession(previousRoomId, sessionToLeave, roomId);
                    if (removal.state() != null) {
                        previousStates.put(previousRoomId, removal.state());
                    }
                    if (removal.departedUserId() != null) {
                        departedPlayers.add(new DepartedPlayer(previousRoomId, removal.departedUserId()));
                    }
                }

                roomStatusByRoom.put(roomId, roomStatus);
                registerOnlineSession(sessionId, principal);
                cancelRoomCleanup(roomId);

                Map<String, ParticipantPresence> participants = participantsByRoom
                        .computeIfAbsent(roomId, ignored -> new LinkedHashMap<>());
                if (Objects.equals(hostUserByRoom.get(roomId), identity.userId())) {
                    cancelHostTransfer(roomId);
                }

                ParticipantPresence participant = participants.computeIfAbsent(
                        participantKey,
                        ignored -> new ParticipantPresence(identity));
                participant.nickname = identity.nickname();
                participant.principalName = principal.getName();
                participant.sessions.add(sessionId);
                roomBySession.put(sessionId, roomId);
                participantKeyBySession.put(sessionId, participantKey);
                sessionsByParticipant.computeIfAbsent(participantKey, ignored -> new LinkedHashSet<>())
                        .add(sessionId);

                // 새 세션이 정상적으로 등록됐으므로 F5/재접속 대기 중이던 탈주 예약을 취소한다.
                cancelGameDeparture(roomId, identity.userId());

                currentState = snapshot(roomId);
                break;
            } finally {
                writeLock.unlock();
                roomsToRetryAfterJoin.forEach(roomIdToRetry ->
                        retryPendingGameReset(Objects.requireNonNull(roomIdToRetry)));
            }
        }

        // 브로커 전송은 잠금을 해제한 뒤 수행한다. 네트워크 전송이 느려도 참가자 상태
        // 갱신을 막지 않으며, 이동 전 방과 현재 방의 화면을 모두 최신 상태로 맞춘다.
        for (RoomPresenceState previousState : previousStates.values()) {
            broadcast(previousState);
        }
        scheduleDepartures(departedPlayers);
        broadcast(currentState);
        return currentState;
    }

    public Map<Long, String> currentPrincipalNames(long roomId) {
        readLock.lock();
        try {
            return principalNamesFor(participantsByRoom.get(roomId));
        } finally {
            readLock.unlock();
        }
    }

    private Map<Long, String> principalNamesFor(Map<String, ParticipantPresence> participants) {
        if (participants == null) {
            return Map.of();
        }

        Map<Long, String> principalNames = new HashMap<>();
        for (ParticipantPresence participant : participants.values()) {
            if (participant.principalName != null && !participant.principalName.isBlank()) {
                principalNames.put(participant.userId, participant.principalName);
            }
        }
        return Map.copyOf(principalNames);
    }

    public void registerSession(String sessionId, Principal principal) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }

        boolean registered;
        writeLock.lock();
        try {
            registered = registerOnlineSession(sessionId, principal);
        } finally {
            writeLock.unlock();
        }

        if (registered) {
            broadcastOnlinePlayerCount();
        }
    }

    private String participantKey(PrincipalIdentity identity) {
        if (identity.userId() > 0) {
            return "user:" + identity.userId();
        }
        return "principal:" + identity.nickname();
    }

    public RoomPresenceState currentState(long roomId) {
        readLock.lock();
        try {
            if (participantsByRoom.containsKey(roomId)) {
                return snapshot(roomId);
            }
            return emptyRoomsPendingCleanup.contains(roomId)
                    ? emptyState(roomId)
                    : null;
        } finally {
            readLock.unlock();
        }
    }

    public void updateNickname(long userId, String nickname) {
        if (userId <= 0 || nickname == null || nickname.isBlank()) {
            return;
        }

        List<Long> updatedRoomIds = new ArrayList<>();
        List<RoomPresenceState> updatedStates = new ArrayList<>();
        writeLock.lock();
        try {
            for (Map.Entry<Long, Map<String, ParticipantPresence>> roomEntry : participantsByRoom.entrySet()) {
                boolean changed = false;
                for (ParticipantPresence participant : roomEntry.getValue().values()) {
                    if (participant.userId == userId && !nickname.equals(participant.nickname)) {
                        participant.nickname = nickname;
                        changed = true;
                    }
                }
                if (changed) {
                    updatedRoomIds.add(roomEntry.getKey());
                    updatedStates.add(snapshot(roomEntry.getKey()));
                }
            }
        } finally {
            writeLock.unlock();
        }

        for (Long roomId : updatedRoomIds) {
            if (roomGameService != null) {
                roomGameService.updateNickname(roomId, userId, nickname);
            }
        }
        updatedStates.forEach(this::broadcast);
    }

    public Map<Long, Integer> currentCounts() {
        readLock.lock();
        try {
            Map<Long, Integer> counts = new HashMap<>();
            participantsByRoom.forEach((currentRoomId, participants) ->
                    counts.put(currentRoomId, participants.size()));
            emptyRoomsPendingCleanup.forEach(roomId -> counts.putIfAbsent(roomId, 0));
            return Map.copyOf(counts);
        } finally {
            readLock.unlock();
        }
    }

    public int currentCount(long roomId) {
        readLock.lock();
        try {
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            return participants == null ? 0 : participants.size();
        } finally {
            readLock.unlock();
        }
    }

    int retainedRoomStateCount() {
        readLock.lock();
        try {
            return participantsByRoom.size()
                    + roomBySession.size()
                    + participantKeyBySession.size()
                    + sessionsByParticipant.size()
                    + onlineParticipantKeyBySession.size()
                    + onlineSessionsByParticipant.size()
                    + hostUserByRoom.size()
                    + roomStatusByRoom.size()
                    + roomSettingsByRoom.size()
                    + emptyRoomsPendingCleanup.size()
                    + roomsBeingDeleted.size()
                    + roomCleanupGenerationByRoom.size()
                    + hostTransferGenerationByRoom.size()
                    + departureGenerationByPlayer.size()
                    + roomSettingsUpdatesInFlight.size()
                    + gameStartsInFlight.size()
                    + disconnectsDuringGameStart.values().stream()
                            .mapToInt(sessions -> Objects.requireNonNull(sessions).size())
                            .sum()
                    + hostTransfersInFlight.size()
                    + roomTransitionsInFlight.size();
        } finally {
            readLock.unlock();
        }
    }

    int pendingLifecycleTaskCount() {
        return lifecycleCoordinator.pendingTaskCount();
    }

    int queuedLifecycleTaskCount() {
        return lifecycleCoordinator.queuedTaskCount();
    }

    int retainedLobbyIndexCount() {
        return lobbyPresenceBroadcaster.retainedRoomStateCount();
    }

    public RoomPresenceState updateRoomSettings(
            long roomId,
            long hostUserId,
            Integer maxPlayers,
            boolean passwordEnabled,
            String password) {
        int observedPlayers = currentCount(roomId);
        RoomService.PreparedRoomSettings prepared = roomService.prepareRoomSettings(
                roomId,
                hostUserId,
                maxPlayers,
                passwordEnabled,
                password,
                observedPlayers);

        RoomPresenceState currentState = null;
        int reservedPlayerCount;
        writeLock.lock();
        try {
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            int currentPlayers = participants == null ? 0 : participants.size();
            Long currentHost = hostUserByRoom.get(roomId);
            if (currentHost != null && currentHost.longValue() != hostUserId) {
                throw new RoomService.RoomSettingsException("방장만 게임방 설정을 변경할 수 있어요.");
            }
            if (gameStartsInFlight.contains(roomId) || roomTransitionsInFlight.contains(roomId)) {
                throw new RoomService.RoomSettingsException("게임방 상태를 변경하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            if (!"WAITING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                throw new RoomService.RoomSettingsException("게임이 시작된 뒤에는 게임방 설정을 변경할 수 없어요.");
            }
            if (prepared.maxPlayers() < currentPlayers) {
                throw new RoomService.RoomSettingsException("현재 참가자 수보다 적은 인원으로 설정할 수 없어요.");
            }
            if (!roomSettingsUpdatesInFlight.add(roomId)) {
                throw new RoomService.RoomSettingsException("게임방 설정을 저장하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            reservedPlayerCount = currentPlayers;
        } finally {
            writeLock.unlock();
        }

        try {
            // A per-room reservation blocks entry, readiness, and start for this room while
            // the conditional DB update runs. Other rooms continue using the shared index lock.
            roomService.applyRoomSettings(prepared, reservedPlayerCount);
        } catch (RuntimeException | Error failure) {
            writeLock.lock();
            try {
                roomSettingsUpdatesInFlight.remove(roomId);
            } finally {
                writeLock.unlock();
            }
            retryPendingGameReset(roomId);
            throw failure;
        }

        writeLock.lock();
        try {
            roomSettingsUpdatesInFlight.remove(roomId);
            roomSettingsByRoom.put(roomId, new RoomSettingsSnapshot(maxPlayers, passwordEnabled));
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            if (participants != null) {
                currentState = snapshot(roomId);
            }
        } finally {
            writeLock.unlock();
        }

        retryPendingGameReset(roomId);
        if (currentState != null) {
            broadcast(currentState);
        }
        return currentState;
    }

    public int currentOnlinePlayerCount() {
        readLock.lock();
        try {
            return onlineSessionsByParticipant.size();
        } finally {
            readLock.unlock();
        }
    }

    public RoomLobbySnapshot currentLobbySnapshot() {
        readLock.lock();
        try {
            Set<Long> roomIds = new LinkedHashSet<>(participantsByRoom.keySet());
            roomIds.addAll(emptyRoomsPendingCleanup);
            List<RoomListUpdate> rooms = roomIds.stream()
                    .map(roomId -> currentRoomListUpdateLocked(roomId))
                    .toList();
            return new RoomLobbySnapshot(
                    rooms,
                    onlineSessionsByParticipant.size(),
                    lobbyPresenceBroadcaster.currentOnlineVersion());
        } finally {
            readLock.unlock();
        }
    }

    @EventListener(ApplicationReadyEvent.class)
    public void resetInterruptedGamesAfterRestart() {
        int recoveredRoomCount = roomService.resetInterruptedGamesToWaiting();
        if (recoveredRoomCount > 0) {
            log.warn("Reset {} interrupted game rooms to WAITING during startup.", recoveredRoomCount);
        }
    }

    public void updateReady(long roomId, String sessionId, RoomReadyRequest request) {
        if (request == null) {
            throw new RoomWebSocketException("준비 상태를 확인할 수 없습니다.");
        }

        RoomPresenceState currentState;
        writeLock.lock();
        try {
            if (roomSettingsUpdatesInFlight.contains(roomId)) {
                throw new RoomWebSocketException("게임방 설정을 저장하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            if (gameStartsInFlight.contains(roomId)) {
                throw new RoomWebSocketException("게임 시작을 처리하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            if (roomTransitionsInFlight.contains(roomId)) {
                throw new RoomWebSocketException("게임방 상태를 변경하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            // 준비 상태는 WAITING 방에서만 변경할 수 있다. PLAYING 상태에서는 클라이언트가
            // 임의로 준비를 되돌려 시작 조건을 바꾸지 못하게 한다.
            Long joinedRoomId = roomBySession.get(sessionId);
            String participantKey = participantKeyBySession.get(sessionId);
            if (!Long.valueOf(roomId).equals(joinedRoomId) || participantKey == null) {
                throw new RoomWebSocketException("먼저 게임방에 입장해 주세요.");
            }

            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            ParticipantPresence participant = participants == null
                    ? null
                    : participants.get(participantKey);
            if (participant == null || !participant.sessions.contains(sessionId)) {
                throw new RoomWebSocketException("게임방 참가자 정보를 찾을 수 없습니다.");
            }
            if (!"WAITING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                throw new RoomWebSocketException("이미 시작된 게임에서는 준비 상태를 변경할 수 없습니다.");
            }

            participant.ready = request.ready();
            currentState = snapshot(roomId);
        } finally {
            writeLock.unlock();
        }

        broadcast(currentState);
    }

    public RoomPresenceState syncPresence(long roomId, String sessionId) {
        RoomPresenceState currentState;
        readLock.lock();
        try {
            Long joinedRoomId = roomBySession.get(sessionId);
            String participantKey = participantKeyBySession.get(sessionId);
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            ParticipantPresence participant = participants == null
                    ? null
                    : participants.get(participantKey);
            if (!Long.valueOf(roomId).equals(joinedRoomId)
                    || participantKey == null
                    || participant == null
                    || !participant.sessions.contains(sessionId)) {
                throw new RoomWebSocketException("먼저 게임방에 입장해 주세요.");
            }
            currentState = snapshot(roomId);
        } finally {
            readLock.unlock();
        }

        return currentState;
    }

    RoomPresenceState withValidatedGameStart(
            long roomId,
            String sessionId,
            Consumer<RoomGameStartContext> startOperation) {
        RoomGameStartContext startContext;
        writeLock.lock();
        try {
            if (roomSettingsUpdatesInFlight.contains(roomId)
                    || gameStartsInFlight.contains(roomId)
                    || roomTransitionsInFlight.contains(roomId)) {
                throw new RoomWebSocketException("게임방 상태를 변경하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            // 유효한 시작 요청 동안 쓰기 잠금을 유지해 참가자 목록과 준비 상태가
            // 게임 엔진에 전달되는 시점까지 바뀌지 않도록 한다.
            Long joinedRoomId = roomBySession.get(sessionId);
            String participantKey = participantKeyBySession.get(sessionId);
            if (!Long.valueOf(roomId).equals(joinedRoomId) || participantKey == null) {
                throw new RoomWebSocketException("먼저 게임방에 입장해 주세요.");
            }

            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            if (participants == null) {
                throw new RoomWebSocketException("게임방 참가자 정보를 찾을 수 없습니다.");
            }
            ParticipantPresence participant = participants.get(participantKey);
            if (participant == null || !participant.sessions.contains(sessionId)) {
                throw new RoomWebSocketException("게임방 참가자 정보를 찾을 수 없습니다.");
            }
            if (!Objects.equals(hostUserByRoom.get(roomId), participant.userId)) {
                throw new RoomWebSocketException("방장만 게임을 시작할 수 있습니다.");
            }

            if (!"WAITING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                throw new RoomWebSocketException("이미 시작된 게임입니다.");
            }
            if (participants.size() < RoomGameRules.MIN_PLAYERS) {
                throw new RoomWebSocketException("게임 시작에는 최소 4명의 참가자가 필요합니다.");
            }
            if (participants.size() > RoomGameRules.MAX_PLAYERS) {
                throw new RoomWebSocketException("게임 시작에는 최대 8명의 참가자만 허용됩니다.");
            }
            if (participants.values().stream().anyMatch(candidate -> !candidate.ready)) {
                throw new RoomWebSocketException("모든 참가자가 준비를 완료해야 합니다.");
            }
            RoomPresenceState presence = snapshot(roomId);
            gameStartsInFlight.add(roomId);
            startContext = new RoomGameStartContext(
                    roomId,
                    presence,
                    principalNamesFor(participants),
                    () -> setReservedGameStatus(roomId, "PLAYING"),
                    () -> setReservedGameStatus(roomId, "WAITING"));
        } finally {
            writeLock.unlock();
        }

        RuntimeException startFailure = null;
        Error startError = null;
        try {
            // The room reservation stabilizes membership/readiness while the DB and game
            // initialization run without holding the cross-room presence index lock.
            startOperation.accept(startContext);
        } catch (RuntimeException failure) {
            startFailure = failure;
        } catch (Error failure) {
            startError = failure;
        }

        List<RoomPresenceState> deferredStates = new ArrayList<>();
        List<DepartedPlayer> deferredDepartures = new ArrayList<>();
        RoomPresenceState currentState;
        writeLock.lock();
        try {
            gameStartsInFlight.remove(roomId);
            Set<String> deferredSessions = disconnectsDuringGameStart.remove(roomId);
            if (deferredSessions != null) {
                for (String deferredSessionId : deferredSessions) {
                    if (!Long.valueOf(roomId).equals(roomBySession.get(deferredSessionId))) {
                        continue;
                    }
                    SessionRemoval removal = removeSession(roomId, deferredSessionId);
                    if (removal.state() != null) deferredStates.add(removal.state());
                    if (removal.departedUserId() != null) {
                        deferredDepartures.add(new DepartedPlayer(roomId, removal.departedUserId()));
                    }
                }
            }
            currentState = participantsByRoom.containsKey(roomId)
                    ? snapshot(roomId)
                    : (emptyRoomsPendingCleanup.contains(roomId) ? emptyState(roomId) : null);
        } finally {
            writeLock.unlock();
        }

        deferredStates.forEach(this::broadcast);
        scheduleDepartures(deferredDepartures);
        if (currentState == null) {
            retryPendingGameReset(roomId);
            if (startError != null) throw startError;
            if (startFailure != null) throw startFailure;
            throw new IllegalStateException("Game start completed without a room state.");
        }
        broadcast(currentState);
        retryPendingGameReset(roomId);
        if (startError != null) throw startError;
        if (startFailure != null) throw startFailure;
        return currentState;
    }

    private void setReservedGameStatus(long roomId, String status) {
        writeLock.lock();
        try {
            if (!gameStartsInFlight.contains(roomId)) {
                throw new IllegalStateException("The game start reservation is no longer current.");
            }
            roomStatusByRoom.put(roomId, status);
        } finally {
            writeLock.unlock();
        }
    }

    public void resetAfterGame(long roomId) {
        RoomPresenceState currentState = null;
        writeLock.lock();
        try {
            // 게임 서비스가 승리를 확정하면 방은 삭제되지 않고 다시 대기방으로 돌아간다.
            // 참가자는 유지하되 다음 게임을 위해 모든 준비 상태만 초기화한다.
            if (!"PLAYING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                pendingGameResets.remove(roomId);
                return;
            }
            if (roomTransitionsInFlight.contains(roomId)
                    || gameStartsInFlight.contains(roomId)
                    || roomSettingsUpdatesInFlight.contains(roomId)) {
                pendingGameResets.add(roomId);
                return;
            }
            pendingGameResets.remove(roomId);
            roomTransitionsInFlight.add(roomId);
        } finally {
            writeLock.unlock();
        }

        boolean resetSucceeded = false;
        try {
            resetSucceeded = roomService.resetGameToWaiting(roomId);
            if (!resetSucceeded) {
                log.warn("게임 종료 후 방 상태를 대기로 변경하지 못했습니다. roomId={}", roomId);
            }
        } finally {
            writeLock.lock();
            try {
                roomTransitionsInFlight.remove(roomId);
                if (resetSucceeded) {
                    pendingGameResets.remove(roomId);
                }
                if (resetSucceeded && "PLAYING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                    roomStatusByRoom.put(roomId, "WAITING");
                    Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
                    if (participants != null) {
                        participants.values().forEach(participant -> participant.ready = false);
                        currentState = snapshot(roomId);
                    }
                }
            } finally {
                writeLock.unlock();
            }
        }

        if (currentState != null) {
            broadcast(currentState);
        }
    }

    private void retryPendingGameReset(long roomId) {
        boolean shouldRetry = false;
        writeLock.lock();
        try {
            if (!pendingGameResets.contains(roomId)) {
                return;
            }
            if (!"PLAYING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))) {
                pendingGameResets.remove(roomId);
                return;
            }
            if (roomTransitionsInFlight.contains(roomId)
                    || gameStartsInFlight.contains(roomId)
                    || roomSettingsUpdatesInFlight.contains(roomId)) {
                return;
            }
            pendingGameResets.remove(roomId);
            shouldRetry = true;
        } finally {
            writeLock.unlock();
        }

        if (shouldRetry) {
            try {
                resetAfterGame(roomId);
            } catch (RuntimeException failure) {
                log.warn("전환 완료 후 보류된 게임 종료 초기화를 수행하지 못했습니다. roomId={}", roomId, failure);
            }
        }
    }

    public boolean isParticipant(long roomId, String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return false;
        }

        readLock.lock();
        try {
            Long joinedRoomId = roomBySession.get(sessionId);
            String participantKey = participantKeyBySession.get(sessionId);
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            ParticipantPresence participant = participants == null ? null : participants.get(participantKey);
            return Long.valueOf(roomId).equals(joinedRoomId)
                    && participantKey != null
                    && participant != null
                    && participant.sessions.contains(sessionId);
        } finally {
            readLock.unlock();
        }
    }

    public String nicknameForSession(String sessionId, String fallbackNickname) {
        if (sessionId == null || sessionId.isBlank()) {
            return fallbackNickname;
        }

        readLock.lock();
        try {
            Long roomId = roomBySession.get(sessionId);
            String participantKey = participantKeyBySession.get(sessionId);
            Map<String, ParticipantPresence> participants = roomId == null
                    ? null
                    : participantsByRoom.get(roomId);
            ParticipantPresence participant = participants == null || participantKey == null
                    ? null
                    : participants.get(participantKey);
            return participant == null || participant.nickname == null || participant.nickname.isBlank()
                    ? fallbackNickname
                    : participant.nickname;
        } finally {
            readLock.unlock();
        }
    }

    @EventListener
    public void handleConnect(SessionConnectEvent event) {
        StompHeaderAccessor headers = StompHeaderAccessor.wrap(event.getMessage());
        registerSession(headers.getSessionId(), headers.getUser());
    }

    @EventListener
    public void handleDisconnect(SessionDisconnectEvent event) {
        leave(event.getSessionId());
    }

    public void leave(String sessionId) {
        if (sessionId == null) {
            return;
        }

        RoomPresenceState state;
        boolean onlineSessionRemoved;
        Long retryRoomId = null;
        Long departedUserId = null;
        Long departedRoomId = null;
        writeLock.lock();
        try {
            // 한 사용자의 마지막 세션이 닫힌 경우에만 게임 참가자 이탈로 간주한다.
            // 같은 사용자가 여러 탭을 열고 있다면 다른 세션이 게임을 계속 유지한다.
            onlineSessionRemoved = unregisterOnlineSession(sessionId);
            Long roomId = roomBySession.get(sessionId);
            retryRoomId = roomId;
            if (roomId == null) {
                lifecycleCoordinator.cancelDeferredRoomLeave(sessionId);
                state = null;
            } else if (hostTransfersInFlight.contains(roomId)
                    || roomSettingsUpdatesInFlight.contains(roomId)
                    || roomTransitionsInFlight.contains(roomId)) {
                lifecycleCoordinator.scheduleDeferredRoomLeave(sessionId);
                state = null;
            } else if (gameStartsInFlight.contains(roomId)) {
                // Hold the participant snapshot stable until startup commits or rolls back.
                // Online session accounting can still be published after this lock is released.
                disconnectsDuringGameStart.computeIfAbsent(roomId, ignored -> new LinkedHashSet<>())
                        .add(sessionId);
                state = null;
            } else {
                SessionRemoval removal = removeSession(roomId, sessionId);
                lifecycleCoordinator.cancelDeferredRoomLeave(sessionId);
                state = removal.state();
                departedUserId = removal.departedUserId();
                departedRoomId = departedUserId == null ? null : roomId;
            }
        } finally {
            writeLock.unlock();
            if (retryRoomId != null) {
                retryPendingGameReset(retryRoomId);
            }
        }

        if (state != null) {
            broadcast(state);
        } else if (onlineSessionRemoved) {
            broadcastOnlinePlayerCount();
        }
        if (departedRoomId != null && departedUserId != null) {
            scheduleDeparture(departedRoomId, departedUserId);
        }
    }

    private SessionRemoval removeSession(long roomId, String sessionId) {
        return removeSession(roomId, sessionId, null);
    }

    private SessionRemoval removeSession(long roomId, String sessionId, Long additionalReservedRoomId) {
        if (!Long.valueOf(roomId).equals(roomBySession.get(sessionId))) {
            return new SessionRemoval(null, null);
        }

        Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
        if (participants == null) {
            return new SessionRemoval(null, null);
        }

        String participantKey = participantKeyBySession.get(sessionId);
        ParticipantPresence participant = participantKey == null ? null : participants.get(participantKey);
        boolean participantLeaves = participant != null && participant.sessions.size() == 1;
        Long departedUserId = participantLeaves && participant != null ? participant.userId : null;
        boolean participantIsHost = participant != null
                && Objects.equals(hostUserByRoom.get(roomId), participant.userId);
        ParticipantPresence activeSuccessor = participantLeaves && participantIsHost
                ? participants.values().stream()
                        .filter(candidate -> !candidate.equals(participant)
                                && !candidate.sessions.isEmpty())
                        .findFirst()
                        .orElse(null)
                : null;
        RoomPresenceLifecyclePolicy.SessionRemovalPlan removalPlan =
                RoomPresenceLifecyclePolicy.planSessionRemoval(
                        roomStatusByRoom.getOrDefault(roomId, "WAITING"),
                        participantLeaves,
                        participantIsHost,
                        participants.size() > 1,
                        activeSuccessor == null ? null : activeSuccessor.userId,
                        hostTransferGracePeriod);
        boolean retainForReconnect = removalPlan.retainParticipantForReconnect();
        boolean deferHostTransfer = removalPlan.deferHostTransfer();
        ParticipantPresence successor = removalPlan.immediateSuccessorUserId() == null
                ? null
                : activeSuccessor;

        boolean hostTransferReservationHeld = false;
        if (successor != null && successor.userId > 0) {
            if (!roomTransitionsInFlight.add(roomId)) {
                throw new RoomWebSocketException("게임방 상태를 변경하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            if (additionalReservedRoomId != null
                    && additionalReservedRoomId.longValue() != roomId
                    && !roomTransitionsInFlight.add(additionalReservedRoomId)) {
                roomTransitionsInFlight.remove(roomId);
                throw new RoomWebSocketException("입장할 게임방 상태를 변경하고 있습니다. 잠시 후 다시 시도해 주세요.");
            }
            hostTransfersInFlight.add(roomId);
            RuntimeException transferFailure = null;
            Error transferError = null;
            // 같은 방의 입장/준비/설정/시작/이탈은 예약으로 안정화하고,
            // DB 트랜잭션 동안 다른 방은 전역 참가자 색인을 계속 사용할 수 있게 한다.
            writeLock.unlock();
            try {
                roomService.transferHost(roomId, successor.userId);
            } catch (RuntimeException failure) {
                transferFailure = failure;
            } catch (Error failure) {
                transferError = failure;
            } finally {
                writeLock.lock();
            }
            if (transferFailure != null || transferError != null) {
                hostTransfersInFlight.remove(roomId);
                roomTransitionsInFlight.remove(roomId);
                if (additionalReservedRoomId != null && additionalReservedRoomId.longValue() != roomId) {
                    roomTransitionsInFlight.remove(additionalReservedRoomId);
                }
                if (transferFailure != null) {
                    lifecycleCoordinator.scheduleDeferredRoomLeave(sessionId);
                    throw transferFailure;
                }
                throw Objects.requireNonNull(transferError);
            }
            hostTransferReservationHeld = true;
        }

        roomBySession.remove(sessionId);
        participantKey = participantKeyBySession.remove(sessionId);
        if (participantKey != null) {
            Set<String> participantSessions = sessionsByParticipant.get(participantKey);
            if (participantSessions != null) {
                participantSessions.remove(sessionId);
                if (participantSessions.isEmpty()) {
                    sessionsByParticipant.remove(participantKey);
                }
            }
        }
        if (participant != null) {
            participant.sessions.remove(sessionId);
            if (participant.sessions.isEmpty() && !retainForReconnect) {
                participants.remove(participantKey);
            }
        }

        if (participants.isEmpty()) {
            // 마지막 참가자가 나가면 즉시 방을 지우지 않고 짧은 유예 시간을 둔다.
            // 새로고침으로 바로 재접속하는 사용자가 방을 잃지 않게 하기 위한 처리다.
            participantsByRoom.remove(roomId);
            cancelHostTransfer(roomId);
            hostUserByRoom.remove(roomId);
            roomStatusByRoom.remove(roomId);
            pendingGameResets.remove(roomId);
            emptyRoomsPendingCleanup.add(roomId);
            scheduleRoomCleanup(roomId);
            if (hostTransferReservationHeld) {
                releaseHostTransferReservation(roomId, additionalReservedRoomId);
            }
            return new SessionRemoval(emptyState(roomId), departedUserId);
        }
        if (deferHostTransfer && participant != null) {
            scheduleHostTransfer(roomId, participant.userId);
        }
        if (successor != null) {
            hostUserByRoom.put(roomId, successor.userId);
        }
        if (hostTransferReservationHeld) {
            releaseHostTransferReservation(roomId, additionalReservedRoomId);
        }
        return new SessionRemoval(snapshot(roomId), departedUserId);
    }

    private void releaseHostTransferReservation(long roomId, Long additionalReservedRoomId) {
        hostTransfersInFlight.remove(roomId);
        roomTransitionsInFlight.remove(roomId);
        if (additionalReservedRoomId != null && additionalReservedRoomId.longValue() != roomId) {
            roomTransitionsInFlight.remove(additionalReservedRoomId);
        }
    }

    private RoomPresenceState snapshot(long roomId) {
        Map<String, ParticipantPresence> currentParticipants = participantsByRoom.getOrDefault(roomId, Map.of());
        List<RoomParticipant> participants = new ArrayList<>(currentParticipants.size());
        for (ParticipantPresence participant : currentParticipants.values()) {
            participants.add(createParticipant(roomId, participant));
        }
        RoomSettingsSnapshot roomSettings = roomSettingsByRoom.get(roomId);
        return new RoomPresenceState(
                roomId,
                List.copyOf(participants),
                roomStatusByRoom.getOrDefault(roomId, "WAITING"),
                roomSettings == null ? 0 : roomSettings.capacity(),
                roomSettings != null && roomSettings.locked(),
                nextPresenceVersion.incrementAndGet());
    }

    private RoomPresenceState emptyState(long roomId) {
        RoomSettingsSnapshot roomSettings = roomSettingsByRoom.get(roomId);
        return new RoomPresenceState(
                roomId,
                List.of(),
                roomStatusByRoom.getOrDefault(roomId, "WAITING"),
                roomSettings == null ? 0 : roomSettings.capacity(),
                roomSettings != null && roomSettings.locked(),
                nextPresenceVersion.incrementAndGet());
    }

    private RoomListUpdate currentRoomListUpdateLocked(long roomId) {
        Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
        RoomSettingsSnapshot roomSettings = roomSettingsByRoom.get(roomId);
        return new RoomListUpdate(
                roomId,
                participants == null ? 0 : participants.size(),
                roomStatusByRoom.getOrDefault(roomId, "WAITING"),
                roomSettings == null ? 0 : roomSettings.capacity(),
                roomSettings != null && roomSettings.locked(),
                nextPresenceVersion.incrementAndGet());
    }

    private boolean registerOnlineSession(String sessionId, Principal principal) {
        String participantKey = onlineParticipantKey(sessionId, principal);
        String previousParticipantKey = onlineParticipantKeyBySession.put(sessionId, participantKey);
        if (Objects.equals(previousParticipantKey, participantKey)) {
            return false;
        }

        if (previousParticipantKey != null) {
            removeOnlineSession(previousParticipantKey, sessionId);
        }
        onlineSessionsByParticipant.computeIfAbsent(participantKey, ignored -> new LinkedHashSet<>())
                .add(sessionId);
        return true;
    }

    private boolean unregisterOnlineSession(String sessionId) {
        String participantKey = onlineParticipantKeyBySession.remove(sessionId);
        if (participantKey == null) {
            return false;
        }

        removeOnlineSession(participantKey, sessionId);
        return true;
    }

    private void removeOnlineSession(String participantKey, String sessionId) {
        Set<String> sessions = onlineSessionsByParticipant.get(participantKey);
        if (sessions == null) {
            return;
        }

        sessions.remove(sessionId);
        if (sessions.isEmpty()) {
            onlineSessionsByParticipant.remove(participantKey);
        }
    }

    private String onlineParticipantKey(String sessionId, Principal principal) {
        if (principal == null) {
            return "session:" + sessionId;
        }

        PrincipalIdentity identity = PrincipalIdentity.from(principal);
        if (identity.userId() > 0) {
            return "user:" + identity.userId();
        }
        return identity.nickname() == null || identity.nickname().isBlank()
                ? "session:" + sessionId
                : "principal:" + identity.nickname();
    }

    private RoomParticipant createParticipant(long roomId, ParticipantPresence participant) {
        return new RoomParticipant(
                participant.userId,
                participant.nickname,
                Objects.equals(hostUserByRoom.get(roomId), participant.userId),
                participant.ready);
    }

    private void scheduleRoomCleanup(long roomId) {
        long generation = nextLifecycleGeneration();
        roomCleanupGenerationByRoom.put(roomId, generation);
        lifecycleCoordinator.scheduleRoomCleanup(roomId, generation);
    }

    private void cancelRoomCleanup(long roomId) {
        emptyRoomsPendingCleanup.remove(roomId);
        roomCleanupGenerationByRoom.remove(roomId);
        lifecycleCoordinator.cancelRoomCleanup(roomId);
    }

    private void scheduleHostTransfer(long roomId, long departingHostUserId) {
        long generation = nextLifecycleGeneration();
        hostTransferGenerationByRoom.put(roomId, generation);
        lifecycleCoordinator.scheduleHostTransfer(roomId, departingHostUserId, generation);
    }

    private void cancelHostTransfer(long roomId) {
        hostTransferGenerationByRoom.remove(roomId);
        lifecycleCoordinator.cancelHostTransfer(roomId);
    }

    private long nextLifecycleGeneration() {
        return ++nextLifecycleGeneration;
    }

    RoomPresenceState applyScheduledHostTransferState(
            long roomId,
            long departingHostUserId,
            long generation) {
        ParticipantPresence successor;
        Long previousHostUserId;
        writeLock.lock();
        try {
            if (!Objects.equals(hostTransferGenerationByRoom.get(roomId), generation)) {
                return null;
            }
            if (roomSettingsUpdatesInFlight.contains(roomId)
                    || gameStartsInFlight.contains(roomId)
                    || hostTransfersInFlight.contains(roomId)
                    || roomTransitionsInFlight.contains(roomId)) {
                lifecycleCoordinator.retryHostTransfer(roomId, departingHostUserId, generation);
                return null;
            }
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            if (participants == null) {
                hostTransferGenerationByRoom.remove(roomId);
                return null;
            }
            boolean hostReconnected = participants.values().stream()
                    .anyMatch(candidate -> candidate.userId == departingHostUserId
                            && !candidate.sessions.isEmpty());
            if (hostReconnected) {
                hostTransferGenerationByRoom.remove(roomId);
                return null;
            }
            successor = participants.values().stream()
                    .filter(candidate -> !candidate.sessions.isEmpty())
                    .findFirst()
                    .orElse(null);
            boolean canTransfer = RoomPresenceLifecyclePolicy.shouldCompleteHostTransfer(
                    Objects.equals(hostUserByRoom.get(roomId), departingHostUserId),
                    "WAITING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING")),
                    hostReconnected,
                    successor == null ? null : successor.userId);
            if (!canTransfer || successor == null) {
                hostTransferGenerationByRoom.remove(roomId);
                return null;
            }
            previousHostUserId = hostUserByRoom.get(roomId);
            if (!roomTransitionsInFlight.add(roomId)) {
                lifecycleCoordinator.retryHostTransfer(roomId, departingHostUserId, generation);
                return null;
            }
            hostTransfersInFlight.add(roomId);
        } finally {
            writeLock.unlock();
        }

        RuntimeException transferFailure = null;
        Error transferError = null;
        try {
            roomService.transferHost(roomId, successor.userId);
        } catch (RuntimeException failure) {
            transferFailure = failure;
        } catch (Error failure) {
            transferError = failure;
        }

        writeLock.lock();
        try {
            if (transferFailure != null || transferError != null) {
                releaseHostTransferReservation(roomId, null);
                if (transferFailure != null) {
                    throw transferFailure;
                }
                throw Objects.requireNonNull(transferError);
            }

            Map<String, ParticipantPresence> currentParticipants = participantsByRoom.get(roomId);
            ParticipantPresence currentSuccessor = currentParticipants == null ? null
                    : currentParticipants.values().stream()
                            .filter(candidate -> candidate.userId == successor.userId
                                    && !candidate.sessions.isEmpty())
                            .findFirst()
                            .orElse(null);
            boolean stateStillMatches = Objects.equals(hostTransferGenerationByRoom.get(roomId), generation)
                    && Objects.equals(hostUserByRoom.get(roomId), departingHostUserId)
                    && "WAITING".equals(roomStatusByRoom.getOrDefault(roomId, "WAITING"))
                    && currentSuccessor != null;
            if (!stateStillMatches) {
                RuntimeException rollbackFailure = null;
                writeLock.unlock();
                try {
                    if (previousHostUserId != null) {
                        roomService.transferHost(roomId, previousHostUserId);
                    }
                } catch (RuntimeException failure) {
                    rollbackFailure = failure;
                } finally {
                    writeLock.lock();
                    releaseHostTransferReservation(roomId, null);
                }
                if (rollbackFailure != null) {
                    throw new IllegalStateException("Could not roll back a stale host transfer.", rollbackFailure);
                }
                lifecycleCoordinator.retryHostTransfer(roomId, departingHostUserId, generation);
                return null;
            }

            hostTransferGenerationByRoom.remove(roomId);
            hostUserByRoom.put(roomId, successor.userId);
            RoomPresenceState changedState = snapshot(roomId);
            releaseHostTransferReservation(roomId, null);
            return changedState;
        } finally {
            writeLock.unlock();
            retryPendingGameReset(roomId);
        }
    }

    RoomPresenceLifecycleCoordinator.CleanupClaim claimEmptyRoomCleanup(
            long roomId,
            long generation) {
        writeLock.lock();
        try {
            if (!Objects.equals(roomCleanupGenerationByRoom.get(roomId), generation)) {
                return RoomPresenceLifecycleCoordinator.CleanupClaim.STALE;
            }
            if (participantsByRoom.containsKey(roomId)) {
                cancelRoomCleanup(roomId);
                return RoomPresenceLifecycleCoordinator.CleanupClaim.STALE;
            }
            if (roomSettingsUpdatesInFlight.contains(roomId)
                    || gameStartsInFlight.contains(roomId)
                    || roomTransitionsInFlight.contains(roomId)) {
                return RoomPresenceLifecycleCoordinator.CleanupClaim.BUSY;
            }
            if (!roomsBeingDeleted.add(roomId)) {
                return RoomPresenceLifecycleCoordinator.CleanupClaim.ALREADY_DELETING;
            }
            roomDeletionGeneration++;
            return RoomPresenceLifecycleCoordinator.CleanupClaim.CLAIMED;
        } finally {
            writeLock.unlock();
        }
    }

    RoomPresenceLifecycleCoordinator.CleanupCompletion completeEmptyRoomCleanup(
            long roomId,
            long generation,
            boolean deleted) {
        writeLock.lock();
        try {
            if (!Objects.equals(roomCleanupGenerationByRoom.get(roomId), generation)
                    || !roomsBeingDeleted.contains(roomId)) {
                return RoomPresenceLifecycleCoordinator.CleanupCompletion.STALE;
            }
            roomsBeingDeleted.remove(roomId);
            // 삭제 중 시작된 DB 조회가 삭제 전 스냅샷으로 입장하지 않도록 완료 시 세대도 바꾼다.
            roomDeletionGeneration++;
            if (deleted) {
                emptyRoomsPendingCleanup.remove(roomId);
                pendingGameResets.remove(roomId);
                roomSettingsByRoom.remove(roomId);
                hostUserByRoom.remove(roomId);
                roomStatusByRoom.remove(roomId);
                roomCleanupGenerationByRoom.remove(roomId);
                hostTransferGenerationByRoom.remove(roomId);
                departureGenerationByPlayer.keySet().removeIf(key -> key.roomId() == roomId);
                return RoomPresenceLifecycleCoordinator.CleanupCompletion.DELETED;
            }
            if (!participantsByRoom.containsKey(roomId)) {
                return RoomPresenceLifecycleCoordinator.CleanupCompletion.RETRY;
            } else {
                cancelRoomCleanup(roomId);
                return RoomPresenceLifecycleCoordinator.CleanupCompletion.CANCELLED;
            }
        } finally {
            writeLock.unlock();
        }
    }

    boolean reserveAndScheduleEmptyRoomCleanupRetry(
            long roomId,
            long failedGeneration,
            long delayMillis) {
        writeLock.lock();
        try {
            if (!Objects.equals(roomCleanupGenerationByRoom.get(roomId), failedGeneration)
                    || roomsBeingDeleted.contains(roomId)
                    || participantsByRoom.containsKey(roomId)
                    || !emptyRoomsPendingCleanup.contains(roomId)) {
                return false;
            }
            long retryGeneration = nextLifecycleGeneration();
            roomCleanupGenerationByRoom.put(roomId, retryGeneration);
            lifecycleCoordinator.scheduleRoomCleanup(roomId, retryGeneration, delayMillis);
            return true;
        } finally {
            writeLock.unlock();
        }
    }

    @PreDestroy
    void shutdownCleanupExecutor() {
        lifecycleCoordinator.close();
        lobbyPresenceBroadcaster.shutdown();
    }

    void broadcastLifecycleState(RoomPresenceState state) {
        broadcast(state);
    }

    void forgetLobbyRoomCount(long roomId) {
        lobbyPresenceBroadcaster.removeRoom(roomId, nextPresenceVersion.incrementAndGet());
    }

    private void broadcast(RoomPresenceState state) {
        RoomPresenceState publishedState = state.version() > 0L
                ? state
                : new RoomPresenceState(
                        state.roomId(), state.participants(), state.status(), state.capacity(),
                        state.locked(), nextPresenceVersion.incrementAndGet());
        // 방 참가자 화면에는 방별 상태를, 로비에는 방 인원과 전체 온라인 인원을 각각 보낸다.
        messagingTemplate.convertAndSend(
                formatDestination(PRESENCE_DESTINATION, publishedState.roomId()),
                publishedState);

        lobbyPresenceBroadcaster.roomPresenceChanged(
                new RoomListUpdate(
                        publishedState.roomId(),
                        publishedState.participants().size(),
                        publishedState.status(),
                        publishedState.capacity(),
                        publishedState.locked(),
                        publishedState.version(),
                        false),
                this::currentOnlinePlayerCount);
    }

    private static @NonNull String formatDestination(String template, long roomId) {
        String destination = template.formatted(roomId);
        if (destination == null) {
            throw new IllegalStateException("WebSocket destination must not be null.");
        }
        return destination;
    }

    private void broadcastOnlinePlayerCount() {
        lobbyPresenceBroadcaster.onlinePlayerCountChanged(this::currentOnlinePlayerCount);
    }

    private void scheduleDepartures(List<DepartedPlayer> departedPlayers) {
        for (DepartedPlayer departedPlayer : departedPlayers) {
            scheduleDeparture(departedPlayer.roomId(), departedPlayer.userId());
        }
    }

    private void scheduleDeparture(long roomId, long userId) {
        if (roomGameService == null) {
            return;
        }

        Long generation;
        boolean notifyImmediately;
        writeLock.lock();
        try {
            if (!participantsByRoom.containsKey(roomId)
                    && !emptyRoomsPendingCleanup.contains(roomId)) {
                // 방 삭제가 완료된 뒤 leave/join 이동 경로에서 늦게 도착한 후처리는
                // 방별 세대 키나 예약 작업을 다시 만들지 않는다.
                return;
            }
            // 게임 중 연결이 잠시 끊긴 F5/네트워크 재접속은 정상 이탈로 처리하지 않는다.
            // 유예 시간 안에 같은 사용자가 다시 들어오지 않을 때만 게임 서비스에 알린다.
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            boolean reconnected = participants != null
                    && participants.values().stream().anyMatch(participant -> participant.userId == userId
                            && !participant.sessions.isEmpty());
            if (reconnected) {
                cancelGameDeparture(roomId, userId);
                return;
            }

            generation = nextLifecycleGeneration();
            departureGenerationByPlayer.put(new DepartureKey(roomId, userId), generation);
            notifyImmediately = gameDepartureGracePeriod.isZero();
            if (!notifyImmediately) {
                lifecycleCoordinator.scheduleDeparture(roomId, userId, generation);
            }
        } finally {
            writeLock.unlock();
        }
        if (notifyImmediately) {
            lifecycleCoordinator.scheduleDeparture(roomId, userId, generation);
        }
    }

    RoomPresenceLifecycleCoordinator.DepartureCompletion applyScheduledDepartureState(
            long roomId,
            long userId,
            long generation) {
        boolean notify = false;
        RoomPresenceState state = null;
        DepartureKey departureKey = new DepartureKey(roomId, userId);
        writeLock.lock();
        try {
            if (!Objects.equals(departureGenerationByPlayer.get(departureKey), generation)) {
                return RoomPresenceLifecycleCoordinator.DepartureCompletion.stale();
            }
            departureGenerationByPlayer.remove(departureKey);
            Map<String, ParticipantPresence> participants = participantsByRoom.get(roomId);
            if (participants == null) {
                notify = true;
            } else {
                String participantKey = null;
                for (Map.Entry<String, ParticipantPresence> entry : participants.entrySet()) {
                    ParticipantPresence participant = entry.getValue();
                    if (participant != null && participant.userId == userId
                            && participant.sessions.isEmpty()) {
                        participantKey = entry.getKey();
                        break;
                    }
                }
                if (participantKey == null) {
                    notify = participants.values().stream()
                            .noneMatch(participant -> participant.userId == userId);
                } else {
                    ParticipantPresence departingParticipant = participants.get(participantKey);
                    boolean departingUserIsHost = Objects.equals(hostUserByRoom.get(roomId), userId);
                    ParticipantPresence successor = departingUserIsHost
                            ? participants.values().stream()
                                    .filter(candidate -> !candidate.equals(departingParticipant)
                                            && !candidate.sessions.isEmpty())
                                    .findFirst()
                                    .orElse(null)
                            : null;
                    RoomPresenceLifecyclePolicy.DepartureRemovalPlan removalPlan =
                            RoomPresenceLifecyclePolicy.planScheduledDeparture(
                                    departingParticipant != null
                                            && departingParticipant.sessions.isEmpty(),
                                    departingUserIsHost,
                                    successor == null ? null : successor.userId);
                    if (!removalPlan.removeParticipant()) {
                        return RoomPresenceLifecycleCoordinator.DepartureCompletion.stale();
                    }
                    participants.remove(participantKey);
                    if (departingUserIsHost) {
                        if (removalPlan.successorHostUserId() == null) {
                            hostUserByRoom.remove(roomId);
                        } else {
                            hostUserByRoom.put(roomId, removalPlan.successorHostUserId());
                        }
                    }
                    notify = true;
                    if (participants.isEmpty()) {
                        participantsByRoom.remove(roomId);
                        cancelHostTransfer(roomId);
                        hostUserByRoom.remove(roomId);
                        roomStatusByRoom.remove(roomId);
                        emptyRoomsPendingCleanup.add(roomId);
                        scheduleRoomCleanup(roomId);
                        state = emptyState(roomId);
                    } else {
                        state = snapshot(roomId);
                    }
                }
            }
        } finally {
            writeLock.unlock();
        }

        return new RoomPresenceLifecycleCoordinator.DepartureCompletion(
                true,
                notify,
                state);
    }

    private void cancelGameDeparture(long roomId, long userId) {
        if (userId <= 0) {
            return;
        }
        writeLock.lock();
        try {
            departureGenerationByPlayer.remove(new DepartureKey(roomId, userId));
            lifecycleCoordinator.cancelDeparture(roomId, userId);
        } finally {
            writeLock.unlock();
        }
    }

    private record DepartureKey(long roomId, long userId) {
    }

    private record SessionRemoval(
            RoomPresenceState state,
            Long departedUserId) {
    }

    private record DepartedPlayer(
            long roomId,
            long userId) {
    }

    private record RoomSettingsSnapshot(
            int capacity,
            boolean locked) {
    }

    private static final class ParticipantPresence {
        private final long userId;
        private String nickname;
        private String principalName;
        private boolean ready;
        private final Set<String> sessions = new LinkedHashSet<>();

        private ParticipantPresence(PrincipalIdentity identity) {
            this.userId = identity.userId();
            this.nickname = identity.nickname();
        }
    }

}
