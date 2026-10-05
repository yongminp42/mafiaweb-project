package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.management.ManagementFactory;
import java.security.Principal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessage;
import kr.or.mafia.mafiagame.dto.GameActionRequest;
import kr.or.mafia.mafiagame.dto.GameFaction;
import kr.or.mafia.mafiagame.dto.GameInvestigationResult;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.GameResult;
import kr.or.mafia.mafiagame.dto.GameRole;
import kr.or.mafia.mafiagame.dto.GameRoleAssignment;
import kr.or.mafia.mafiagame.dto.RoomGameState;
import kr.or.mafia.mafiagame.dto.RoomParticipant;
import kr.or.mafia.mafiagame.exception.RoomWebSocketException;
import kr.or.mafia.mafiagame.security.CustomUserDetails;

@ExtendWith(MockitoExtension.class)
class RoomGameServiceTest {
    private static final long ROOM_ID = 1L;

    @Mock
    private SimpMessagingTemplate messagingTemplate;
    @Mock
    private ApplicationEventPublisher eventPublisher;
    @Mock
    private GameResultStatsService gameResultStatsService;

    private RoomGameService gameService;

    @BeforeEach
    void setUp() {
        gameService = new RoomGameService(
                messagingTemplate, eventPublisher, gameResultStatsService);
    }

    @AfterEach
    void tearDown() {
        gameService.shutdownPhaseExecutor();
    }

    @Test
    void assignsRolesAndSendsEachRoleOnlyToItsPrincipal() {
        Map<Long, String> principalNames = Map.of(
                1L, "alice@example.com",
                2L, "bob@example.com",
                3L, "carol@example.com",
                4L, "dave@example.com");

        gameService.startGame(ROOM_ID, List.of(
                new RoomParticipant(1L, "alice", true, true),
                new RoomParticipant(2L, "bob", false, true),
                new RoomParticipant(3L, "carol", false, true),
                new RoomParticipant(4L, "dave", false, true)), principalNames);

        ArgumentCaptor<String> principalCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<GameRoleAssignment> roleCaptor =
                ArgumentCaptor.forClass(GameRoleAssignment.class);
        verify(messagingTemplate, times(4)).convertAndSendToUser(
                principalCaptor.capture(), eq("/queue/game-role"), roleCaptor.capture());

        assertThat(principalCaptor.getAllValues())
                .containsExactlyInAnyOrderElementsOf(principalNames.values());
        assertThat(roleCaptor.getAllValues())
                .extracting(GameRoleAssignment::role)
                .containsExactlyInAnyOrder("MAFIA", "DOCTOR", "POLICE", "CITIZEN");
        assertThat(roleCaptor.getAllValues())
                .allSatisfy(assignment -> assertThat(assignment.roomId()).isEqualTo(ROOM_ID));
        assertThat(roleCaptor.getAllValues())
                .filteredOn(assignment -> "MAFIA".equals(assignment.role()))
                .singleElement()
                .satisfies(assignment -> assertThat(assignment.mafiaTeammates()).isEmpty());
    }

    @Test
    void assignsExactRoleCountsAtTheSupportedPlayerBoundaries() {
        for (int playerCount : List.of(4, 5, 6, 7, 8)) {
            clearInvocations(messagingTemplate);

            gameService.startGame(
                    ROOM_ID,
                    participantsForCount(playerCount),
                    principalNamesForCount(playerCount));

            ArgumentCaptor<GameRoleAssignment> roleCaptor =
                    ArgumentCaptor.forClass(GameRoleAssignment.class);
            verify(messagingTemplate, times(playerCount)).convertAndSendToUser(
                    anyString(), eq("/queue/game-role"), roleCaptor.capture());

            List<String> roles = roleCaptor.getAllValues().stream()
                    .map(GameRoleAssignment::role)
                    .toList();
            assertThat(roles).hasSize(playerCount);
            List<String> expectedRoles = switch (playerCount) {
                case 4 -> List.of("MAFIA", "POLICE", "DOCTOR", "CITIZEN");
                case 5 -> List.of("MAFIA", "POLICE", "DOCTOR", "CITIZEN", "CITIZEN");
                case 6 -> List.of("MAFIA", "SPY", "POLICE", "DOCTOR", "SOLDIER", "CITIZEN");
                case 7 -> List.of("MAFIA", "MAFIA", "POLICE", "DOCTOR", "SOLDIER", "MEDIUM", "CITIZEN");
                case 8 -> List.of("MAFIA", "MAFIA", "SPY", "POLICE", "DOCTOR", "SOLDIER", "MEDIUM", "CITIZEN");
                default -> throw new IllegalArgumentException("unexpected player count");
            };
            assertThat(roles).containsExactlyInAnyOrderElementsOf(expectedRoles);
        }
    }

    @Test
    void privatelyShowsEachMafiaTheOtherMafiaAndKeepsPublicRolesHidden() {
        Map<Long, String> principalNames = principalNamesForCount(7);
        Map<String, String> nicknameByPrincipal = Map.of(
                "user1@example.com", "user1",
                "user2@example.com", "user2",
                "user3@example.com", "user3",
                "user4@example.com", "user4",
                "user5@example.com", "user5",
                "user6@example.com", "user6",
                "user7@example.com", "user7");

        gameService.startGame(ROOM_ID, participantsForCount(7), principalNames);

        ArgumentCaptor<String> principalCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<GameRoleAssignment> assignmentCaptor =
                ArgumentCaptor.forClass(GameRoleAssignment.class);
        verify(messagingTemplate, times(7)).convertAndSendToUser(
                principalCaptor.capture(), eq("/queue/game-role"), assignmentCaptor.capture());

        Map<String, GameRoleAssignment> assignmentByPrincipal = new java.util.HashMap<>();
        for (int index = 0; index < principalCaptor.getAllValues().size(); index++) {
            assignmentByPrincipal.put(
                    principalCaptor.getAllValues().get(index), assignmentCaptor.getAllValues().get(index));
        }
        List<String> mafiaNicknames = assignmentByPrincipal.entrySet().stream()
                .filter(entry -> "MAFIA".equals(entry.getValue().role()))
                .map(entry -> nicknameByPrincipal.get(entry.getKey()))
                .toList();

        assertThat(mafiaNicknames).hasSize(2);
        assignmentByPrincipal.forEach((principalName, assignment) -> {
            assertThat(assignment.roomId()).isEqualTo(ROOM_ID);
            if ("MAFIA".equals(assignment.role())) {
                String ownNickname = nicknameByPrincipal.get(principalName);
                assertThat(assignment.mafiaTeammates())
                        .containsExactly(mafiaNicknames.stream()
                                .filter(nickname -> !nickname.equals(ownNickname))
                                .findFirst()
                                .orElseThrow());
            } else {
                assertThat(assignment.mafiaTeammates()).isEmpty();
            }
        });
        assertThat(latestPublicState().players())
                .allSatisfy(player -> assertThat(player.role()).isNull());
    }

    @Test
    void removesPartiallyStartedGameWhenPublishingTheInitialStateFails() throws Exception {
        doThrow(new IllegalStateException("broker unavailable"))
                .when(messagingTemplate)
                .convertAndSend(eq("/topic/rooms/1/game"), any(RoomGameState.class));

        assertThatThrownBy(() -> gameService.startGame(ROOM_ID, nightParticipants()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("broker unavailable");

        assertThat(gamesByRoom()).doesNotContainKey(ROOM_ID);
    }

    @Test
    void forgetsTheGameOnlyAfterTheRoomDeletionCoordinatorConfirmsDeletion() throws Exception {
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());
        RoomGameState deletedGameState = latestPublicState();

        gameService.forgetDeletedRoom(ROOM_ID);

        assertThat(gamesByRoom()).doesNotContainKey(ROOM_ID);
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());
        RoomGameState nextGameState = latestPublicState();
        assertThat(nextGameState.gameId()).isNotEqualTo(deletedGameState.gameId());
        assertThat(nextGameState.gameNumber()).isGreaterThan(deletedGameState.gameNumber());
        gameService.forgetDeletedRoom(ROOM_ID);
        assertThat(gamesByRoom()).doesNotContainKey(ROOM_ID);
    }

    @Test
    void confirmsRolesPrivatelyAndStartsTheFirstNightWhenEveryLivingPlayerConfirms() throws Exception {
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());
        RoomGameState initial = latestPublicState();
        assertThat(initial.phase()).isEqualTo("ROLE_ASSIGNMENT");
        assertThat(initial.phaseEndsAt() - System.currentTimeMillis()).isBetween(13_000L, 15_000L);
        assertThat(initial.players()).allSatisfy(player -> assertThat(player.role()).isNull());

        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null)))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("역할을 확인해 주세요.");
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.PUBLIC))
                .isInstanceOf(RoomWebSocketException.class);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, null, "ROLE_CONFIRM"));
        assertThat(latestPublicState().submittedVotes()).isEqualTo(1);
        clearInvocations(messagingTemplate);
        gameService.broadcastCurrentState(ROOM_ID, principal(1L, "alice"));
        ArgumentCaptor<GameRoleAssignment> confirmation =
                ArgumentCaptor.forClass(GameRoleAssignment.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("alice@example.com"), eq("/queue/game-role"), confirmation.capture());
        assertThat(confirmation.getValue().confirmed()).isTrue();
        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, null, "ROLE_CONFIRM")))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("이미 역할을 확인했습니다.");

        for (long userId = 2L; userId <= 4L; userId++) {
            String nickname = switch ((int) userId) {
                case 2 -> "bob";
                case 3 -> "carol";
                default -> "dave";
            };
            gameService.submitAction(ROOM_ID, principal(userId, nickname),
                    new GameActionRequest(null, null, "ROLE_CONFIRM"));
        }
        RoomGameState firstNight = latestPublicState();
        assertThat(firstNight.phase()).isEqualTo("NIGHT");
        assertThat(firstNight.phaseEndsAt() - System.currentTimeMillis()).isBetween(30_000L, 35_000L);

        advanceCurrentPhase();

        assertThat(latestPublicState().phase()).isEqualTo("DAY_DISCUSSION");
    }

    @Test
    void startsTheFirstNightWhenTheRoleConfirmationTimerExpiresInRealTime() throws Exception {
        long startedAt = System.currentTimeMillis();
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());

        long deadline = startedAt + 30_000L;
        while ("ROLE_ASSIGNMENT".equals(currentPhase())
                && System.currentTimeMillis() < deadline) {
            Thread.sleep(100L);
        }

        RoomGameState firstNight = latestPublicState();
        assertThat(firstNight.phase()).isEqualTo("NIGHT");
        assertThat(firstNight.phaseEndsAt() - System.currentTimeMillis()).isBetween(30_000L, 35_000L);
        assertThat(System.currentTimeMillis() - startedAt).isGreaterThanOrEqualTo(13_000L);
    }

    @Test
    void recordsOneOutcomeForEveryParticipantWhenTheGameFinishes() throws Exception {
        gameService.startGame(
                ROOM_ID,
                participantsForCount(4),
                principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.POLICE);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.CITIZEN);

        gameService.handlePlayerDeparture(ROOM_ID, 1L);
        gameService.handlePlayerDeparture(ROOM_ID, 1L);

        @SuppressWarnings({"rawtypes", "unchecked"})
        ArgumentCaptor<List<GameResultStatsService.PlayerOutcome>> outcomes =
                (ArgumentCaptor) ArgumentCaptor.forClass(List.class);
        ArgumentCaptor<String> gameId = ArgumentCaptor.forClass(String.class);
        verify(gameResultStatsService).recordCompletedGame(
                gameId.capture(), eq(ROOM_ID), eq(GameFaction.CITIZEN), outcomes.capture());
        assertThat(gameId.getValue()).isNotBlank();
        assertThat(outcomes.getValue()).containsExactlyInAnyOrder(
                new GameResultStatsService.PlayerOutcome(1L, false),
                new GameResultStatsService.PlayerOutcome(2L, true),
                new GameResultStatsService.PlayerOutcome(3L, true),
                new GameResultStatsService.PlayerOutcome(4L, true));
    }

    @Test
    void retriesFailedCompletionStatisticsWithoutPublishingAnIncompleteResult() throws Exception {
        doThrow(new IllegalStateException("statistics storage unavailable"))
                .doNothing()
                .when(gameResultStatsService)
                .recordCompletedGame(anyString(), eq(ROOM_ID), eq(GameFaction.CITIZEN), any());
        gameService.startGame(ROOM_ID, participantsForCount(4), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.POLICE);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.CITIZEN);

        assertThatThrownBy(() -> gameService.handlePlayerDeparture(ROOM_ID, 1L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("statistics storage unavailable");
        assertThat(currentPhase()).isEqualTo("ROLE_ASSIGNMENT");
        gameService.broadcastCurrentState(ROOM_ID);
        RoomGameState pendingCompletion = latestPublicState();
        assertThat(pendingCompletion.completionPending()).isTrue();
        assertThat(pendingCompletion.gameOver()).isFalse();
        assertThat(pendingCompletion.winningFaction()).isNull();
        assertThat(pendingCompletion.players()).allSatisfy(player -> assertThat(player.role()).isNull());
        verify(gameResultStatsService).recordCompletedGame(
                anyString(), eq(ROOM_ID), eq(GameFaction.CITIZEN), any());

        verify(gameResultStatsService, timeout(4_000).times(2)).recordCompletedGame(
                anyString(), eq(ROOM_ID), eq(GameFaction.CITIZEN), any());
        verify(eventPublisher, timeout(4_000)).publishEvent(new RoomGameFinishedEvent(ROOM_ID));
        assertThat(latestPublicState().gameOver()).isTrue();
        gameService.handlePlayerDeparture(ROOM_ID, 1L);
        verify(gameResultStatsService, times(2)).recordCompletedGame(
                anyString(), eq(ROOM_ID), eq(GameFaction.CITIZEN), any());
    }

    @Test
    void repeatedDeletedGamesReleaseRetainedStateAndCancelledTimerQueueEntries() {
        List<Long> usedHeapSamples = new java.util.ArrayList<>();
        usedHeapSamples.add(usedHeapAfterGc());
        for (long roomId = 100L; roomId < 200L; roomId++) {
            gameService.startGame(roomId, participantsForCount(4), principalNamesForFourPlayers());
            assertThat(gameService.retainedGameCount()).isEqualTo(1);
            gameService.forgetDeletedRoom(roomId);
            if ((roomId - 99L) % 25L == 0L) {
                clearInvocations(messagingTemplate);
                usedHeapSamples.add(usedHeapAfterGc());
                assertThat(gameService.retainedGameCount()).isZero();
                assertThat(gameService.pendingPhaseTaskCount()).isZero();
                assertThat(gameService.queuedTimerTaskCount()).isZero();
            }
        }

        assertThat(gameService.retainedGameCount()).isZero();
        assertThat(gameService.pendingPhaseTaskCount()).isZero();
        assertThat(gameService.queuedTimerTaskCount()).isZero();
        assertThat(gameService.queuedPhaseWorkCount()).isZero();
        System.out.println("ROOM_DELETE_STRESS {\"iterations\":100,\"retainedGames\":"
                + gameService.retainedGameCount()
                + ",\"pendingPhaseTasks\":" + gameService.pendingPhaseTaskCount()
                + ",\"queuedTimerTasks\":" + gameService.queuedTimerTaskCount()
                + ",\"heapUsedBytesAfterGc\":" + usedHeapSamples + "}");
    }

    @Test
    void doesNotRecordStatisticsBeforeACompletedGame() {
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());

        verify(gameResultStatsService, never()).recordCompletedGame(
                anyString(), eq(ROOM_ID), any(), any());
    }

    @Test
    void usesTheMvpServerDurationsForEveryTimedPhase() {
        assertThat(GamePhase.ROLE_ASSIGNMENT.durationSeconds()).isEqualTo(15L);
        assertThat(GamePhase.DAY_DISCUSSION.durationSeconds()).isEqualTo(60L);
        assertThat(GamePhase.NOMINATION_VOTE.durationSeconds()).isEqualTo(20L);
        assertThat(GamePhase.FINAL_DEFENSE.durationSeconds()).isEqualTo(20L);
        assertThat(GamePhase.EXECUTION_VOTE.durationSeconds()).isEqualTo(20L);
        assertThat(GamePhase.NIGHT.durationSeconds()).isEqualTo(35L);
    }

    @Test
    void broadcastsSystemGuidanceWhenAGamePhaseStarts() throws Exception {
        gameService.startGame(ROOM_ID, nightParticipants(), principalNamesForFourPlayers());

        ArgumentCaptor<ChatMessage> initialMessage = ArgumentCaptor.forClass(ChatMessage.class);
        verify(messagingTemplate).convertAndSend(
                eq("/topic/rooms/1/chat"), initialMessage.capture());
        assertThat(initialMessage.getValue().type()).isEqualTo("SYSTEM");
        assertThat(initialMessage.getValue().content())
                .contains("역할 확인")
                .contains("역할 확인 완료");

        clearInvocations(messagingTemplate);
        advancePhaseOnce();

        ArgumentCaptor<ChatMessage> nightMessage = ArgumentCaptor.forClass(ChatMessage.class);
        verify(messagingTemplate).convertAndSend(
                eq("/topic/rooms/1/chat"), nightMessage.capture());
        assertThat(nightMessage.getValue().type()).isEqualTo("SYSTEM");
        assertThat(nightMessage.getValue().content())
                .contains("첫 밤");

        clearInvocations(messagingTemplate);
        advancePhaseOnce();

        ArgumentCaptor<ChatMessage> dayMessage = ArgumentCaptor.forClass(ChatMessage.class);
        verify(messagingTemplate).convertAndSend(
                eq("/topic/rooms/1/chat"), dayMessage.capture());
        assertThat(dayMessage.getValue().type()).isEqualTo("SYSTEM");
        assertThat(dayMessage.getValue().content())
                .contains("낮 토론")
                .contains("지목 투표");
    }

    @Test
    void resendsOnlyTheCurrentPlayersRoleWhenStateIsSynchronized() {
        Map<Long, String> principalNames = Map.of(
                1L, "alice@example.com",
                2L, "bob@example.com",
                3L, "carol@example.com",
                4L, "dave@example.com");
        gameService.startGame(ROOM_ID, List.of(
                new RoomParticipant(1L, "alice", true, true),
                new RoomParticipant(2L, "bob", false, true),
                new RoomParticipant(3L, "carol", false, true),
                new RoomParticipant(4L, "dave", false, true)), principalNames);
        clearInvocations(messagingTemplate);

        gameService.broadcastCurrentState(ROOM_ID, principal(2L, "bob"));

        verify(messagingTemplate).convertAndSendToUser(
                eq("bob@example.com"),
                eq("/queue/game-role"),
                any(GameRoleAssignment.class));
    }

    @Test
    void sendsEachPlayerTheirPrivateResultWithRoleAndAliveState() throws Exception {
        Map<Long, String> principalNames = Map.of(
                1L, "alice@example.com",
                2L, "bob@example.com",
                3L, "carol@example.com");
        gameService.startGame(ROOM_ID, participants(), principalNames);
        advanceToNominationVote();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advanceCurrentPhase();
        setRole(1L, GameRole.CITIZEN);
        setRole(2L, GameRole.MAFIA);
        setRole(3L, GameRole.CITIZEN);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, true));
        advanceCurrentPhase();

        ArgumentCaptor<GameResult> resultCaptor = ArgumentCaptor.forClass(GameResult.class);
        verify(messagingTemplate, times(3)).convertAndSendToUser(
                anyString(), eq("/queue/game-result"), resultCaptor.capture());
        assertThat(resultCaptor.getAllValues())
                .extracting(GameResult::role)
                .containsExactlyInAnyOrder("CITIZEN", "MAFIA", "CITIZEN");
        assertThat(resultCaptor.getAllValues())
                .filteredOn(result -> result.role().equals("MAFIA"))
                .singleElement()
                .satisfies(result -> {
                    assertThat(result.alive()).isFalse();
                    assertThat(result.winningFaction()).isEqualTo("CITIZEN");
                    assertThat(result.winningFactionLabel()).isEqualTo("시민 진영");
                });
        verify(eventPublisher).publishEvent(new RoomGameFinishedEvent(ROOM_ID));
    }

    @Test
    void acceptsOnlyTheFirstNominationVoteFromEachUser() throws Exception {
        startNominationVote();

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(3L, null)))
                .isInstanceOf(RoomWebSocketException.class);

        assertThat(latestPublicState().submittedVotes()).isEqualTo(1);
    }

    @Test
    void acceptsOnlyTheFirstExecutionVoteFromEachUser() throws Exception {
        startExecutionVote();

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, true));

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(null, false)))
                .isInstanceOf(RoomWebSocketException.class);

        assertThat(latestPublicState().submittedVotes()).isEqualTo(1);
    }

    @Test
    void rejectsExecutionVoteFromTheNominatedPlayer() throws Exception {
        startExecutionVote();

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(2L, "bob"), new GameActionRequest(null, true)))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("지목된 참가자는 처형 투표에 참여할 수 없습니다.");

        assertThat(latestPublicState().submittedVotes()).isEqualTo(0);
    }

    @Test
    void rejectsNominationVoteFromADeadPlayer() throws Exception {
        startNominationVote(nightParticipants());
        setAlive(1L, false);

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(1L, "alice"),
                new GameActionRequest(2L, null)))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("사망한 참가자는 행동할 수 없습니다.");
        assertThat(latestPublicState().submittedVotes()).isEqualTo(0);
    }

    @Test
    void rejectsSelfNominationAndUnknownPlayers() throws Exception {
        startNominationVote();

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(1L, null)))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(999L, null)))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(999L, "outsider"), new GameActionRequest(2L, null)))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void skipsExecutionWhenNominationVotesAreTied() throws Exception {
        startNominationVote(nightParticipants());

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(1L, null));
        gameService.submitAction(ROOM_ID, principal(3L, "carol"),
                new GameActionRequest(4L, null));
        gameService.submitAction(ROOM_ID, principal(4L, "dave"),
                new GameActionRequest(3L, null));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("NIGHT");
        assertThat(result.nominatedUserId()).isNull();
        assertThat(result.gameOver()).isFalse();
    }

    @Test
    void skipsExecutionWhenNoNominationVotesAreSubmitted() throws Exception {
        startNominationVote(nightParticipants());
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("NIGHT");
        assertThat(result.nominatedUserId()).isNull();
        assertThat(result.gameOver()).isFalse();
    }

    @Test
    void givesTheNomineeASeparateDefensePhaseBeforeExecutionVoting() throws Exception {
        startNominationVote(nightParticipants());
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advancePhaseOnce();

        RoomGameState defense = latestPublicState();
        assertThat(defense.phase()).isEqualTo("FINAL_DEFENSE");
        assertThat(defense.nominatedUserId()).isEqualTo(2L);
        assertThat(defense.phaseEndsAt() - System.currentTimeMillis()).isBetween(18_000L, 20_000L);
        assertThatCode(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.PUBLIC))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.PUBLIC))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessageContaining("최종 변론");
        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, true)))
                .isInstanceOf(RoomWebSocketException.class);

        advancePhaseOnce();
        assertThat(latestPublicState().phase()).isEqualTo("EXECUTION_VOTE");
        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(null, true)))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessageContaining("지목된 참가자");
    }

    @Test
    void skipsExecutionWhenTheDefendantLeavesDuringFinalDefense() throws Exception {
        startNominationVote(nightParticipants());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advancePhaseOnce();
        assertThat(latestPublicState().phase()).isEqualTo("FINAL_DEFENSE");

        gameService.handlePlayerDeparture(ROOM_ID, 2L);

        assertThat(latestPublicState().phase()).isEqualTo("NIGHT");
        assertThat(isAlive(2L)).isFalse();
    }

    @Test
    void rejectsActionsOutsideVotingPhase() {
        gameService.startGame(ROOM_ID, participants());

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(2L, null)))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void rejectsActionAtTheServerDeadlineAndStillAdvancesThePhase() throws Exception {
        startExecutionVote(nightParticipants());
        expireCurrentPhase();

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(2L, "bob"),
                new GameActionRequest(null, true)))
                .isInstanceOf(RoomWebSocketException.class);

        advanceCurrentPhase();

        assertThat(latestPublicState().phase()).isEqualTo("NIGHT");
    }

    @Test
    void countsOnlyOneOfTwoConcurrentVotesFromTheSamePlayer() throws Exception {
        startNominationVote(nightParticipants());
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(() -> submitVoteAfter(start, 2L));
            Future<Boolean> second = executor.submit(() -> submitVoteAfter(start, 3L));
            start.countDown();

            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(true, false);
            assertThat(latestPublicState().submittedVotes()).isEqualTo(1);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void rejectsConcurrentRequestsAfterTheServerDeadline() throws Exception {
        startNominationVote(nightParticipants());
        expireCurrentPhase();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(() -> submitVoteAfter(start, 2L));
            Future<Boolean> second = executor.submit(() -> submitVoteAfter(start, 3L));
            start.countDown();

            assertThat(List.of(first.get(), second.get())).containsExactly(false, false);
            advanceCurrentPhase();
            assertThat(latestPublicState().phase()).isEqualTo("NIGHT");
            assertThat(latestPublicState().nominatedUserId()).isNull();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void enforcesNightChatPermissionsByRoleAndAliveState() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);

        assertThatCode(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.MAFIA))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.PUBLIC))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.PUBLIC))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 4L, ChatChannel.MAFIA))
                .isInstanceOf(RoomWebSocketException.class);

        setAlive(2L, false);
        assertThatCode(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.PUBLIC))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.MAFIA))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void routesDeadChatOnlyToDeadPlayers() throws Exception {
        gameService.startGame(
                ROOM_ID,
                nightParticipants(),
                principalNamesForFourPlayers());
        setAlive(2L, false);
        clearInvocations(messagingTemplate);

        ChatMessage message = new ChatMessage(
                ROOM_ID,
                "CHAT",
                "bob",
                "dead-only",
                ChatChannel.PUBLIC,
                Instant.now());
        gameService.broadcastPublicChat(message, 2L);

        verify(messagingTemplate).convertAndSendToUser(
                eq("bob@example.com"),
                eq("/queue/dead-chat"),
                eq(message));
        verify(messagingTemplate, never()).convertAndSend(anyString(), eq(message));
    }

    @Test
    void declaresCitizenVictoryImmediatelyAfterTheLastMafiaIsExecuted() throws Exception {
        startExecutionVote();
        setRole(1L, GameRole.CITIZEN);
        setRole(2L, GameRole.MAFIA);
        setRole(3L, GameRole.CITIZEN);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, true));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("CITIZEN");
        assertThat(result.message()).isEqualTo("시민 진영 승리!");
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID, principal(1L, "alice"), new GameActionRequest(null, true)))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatCode(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.PUBLIC))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 1L, ChatChannel.MAFIA))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.DEAD))
                .isInstanceOf(RoomWebSocketException.class);

        ChatMessage finishedMessage = new ChatMessage(
                ROOM_ID, "CHAT", "bob", "finished-public", ChatChannel.PUBLIC, Instant.now());
        clearInvocations(messagingTemplate);
        gameService.broadcastPublicChat(finishedMessage, 2L);
        verify(messagingTemplate).convertAndSend("/topic/rooms/1/chat", finishedMessage);
        verify(messagingTemplate, never()).convertAndSendToUser(
                anyString(), eq("/queue/dead-chat"), eq(finishedMessage));
    }

    @Test
    void declaresMafiaVictoryImmediatelyWhenMafiaOutnumberTheCitizenFaction() throws Exception {
        startExecutionVote();
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.MAFIA);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, true));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("MAFIA");
        assertThat(result.message()).isEqualTo("마피아 진영 승리!");
    }

    @Test
    void endsOneMafiaOneDoctorGameAtParityBeforeTheNightCanRepeat() throws Exception {
        startExecutionVote(nightParticipants());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.DOCTOR);
        setRole(3L, GameRole.CITIZEN);
        setRole(4L, GameRole.CITIZEN);
        setAlive(3L, false);
        setAlive(4L, false);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, false));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("MAFIA");
    }

    @Test
    void excludesADisconnectedPlayerFromAliveCountsAndVictoryEvaluation() throws Exception {
        gameService.startGame(
                ROOM_ID,
                participantsForCount(4),
                principalNamesForCount(4));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.DOCTOR);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.CITIZEN);

        gameService.handlePlayerDeparture(ROOM_ID, 4L);

        RoomGameState result = latestPublicState();
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 4L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isFalse());
        assertThat(result.eligibleVoters()).isEqualTo(3);
        assertThat(result.gameOver()).isFalse();
    }

    @Test
    void declaresCitizenVictoryImmediatelyWhenTheLastMafiaDisconnects() throws Exception {
        gameService.startGame(
                ROOM_ID,
                participantsForCount(4),
                principalNamesForCount(4));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.DOCTOR);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.CITIZEN);

        gameService.handlePlayerDeparture(ROOM_ID, 1L);

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("CITIZEN");
        verify(eventPublisher).publishEvent(new RoomGameFinishedEvent(ROOM_ID));
    }

    @Test
    void countsOnlyAContactedSpyTowardTheMafiaParityThreshold() throws Exception {
        gameService.startGame(
                ROOM_ID,
                participantsForCount(5),
                principalNamesForCount(5));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.SPY);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.DOCTOR);
        setRole(5L, GameRole.CITIZEN);

        gameService.handlePlayerDeparture(ROOM_ID, 5L);
        assertThat(latestPublicState().gameOver()).isFalse();

        setMafiaChatUnlocked(2L, true);
        gameService.handlePlayerDeparture(ROOM_ID, 4L);

        assertThat(latestPublicState().phase()).isEqualTo("FINISHED");
        assertThat(latestPublicState().winningFaction()).isEqualTo("MAFIA");
    }

    @Test
    void departedPlayerCanRejoinAsDeadWithoutReviving() throws Exception {
        gameService.startGame(ROOM_ID, participantsForCount(4), principalNamesForCount(4));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.DOCTOR);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.CITIZEN);

        gameService.handlePlayerDeparture(ROOM_ID, 4L);

        assertThat(gameService.isDepartedPlayer(ROOM_ID, 4L)).isTrue();
        assertThat(gameService.isDepartedPlayer(ROOM_ID, 99L)).isFalse();
        assertThat(isAlive(4L)).isFalse();

        gameService.broadcastCurrentState(ROOM_ID, principal(4L, "user4"));
        assertThat(latestPublicState().players())
                .filteredOn(player -> player.userId() == 4L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isFalse());
    }

    @Test
    void removesAQueuedNightActionWhenAPlayerLeavesAfterReconnectGrace() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.MAFIA);
        setRole(3L, GameRole.SPY);
        setRole(4L, GameRole.POLICE);
        setRole(5L, GameRole.DOCTOR);
        setRole(6L, GameRole.SOLDIER);
        setRole(7L, GameRole.CITIZEN);
        gameService.submitAction(ROOM_ID, principal(1L, "user1"),
                new GameActionRequest(5L, null, "MAFIA_KILL"));

        assertThat(pendingNightActionActorIds()).containsKey(1L);
        gameService.handlePlayerDeparture(ROOM_ID, 1L);
        assertThat(pendingNightActionActorIds()).doesNotContainKey(1L);

        advanceCurrentPhase();

        assertThat(isAlive(5L)).isTrue();
        assertThat(latestPublicState().phase()).isEqualTo("DAY_DISCUSSION");
    }

    @Test
    void checksForVictoryAgainAfterNightProcessing() throws Exception {
        startExecutionVote();
        setRole(1L, GameRole.CITIZEN);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.MAFIA);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, false));
        advanceCurrentPhase();
        setAlive(3L, false);
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("CITIZEN");
    }

    @Test
    void appliesMafiaKillAndDoctorProtectionDuringNight() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(3L, "carol"),
                new GameActionRequest(2L, null, "DOCTOR_PROTECT"));
        gameService.submitAction(ROOM_ID, principal(4L, "dave"),
                new GameActionRequest(1L, null, "POLICE_INVESTIGATE"));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(result.message()).contains("의사의 보호");
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 2L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isTrue());

        ArgumentCaptor<GameInvestigationResult> investigationCaptor =
                ArgumentCaptor.forClass(GameInvestigationResult.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("dave@example.com"),
                eq("/queue/night-result"),
                investigationCaptor.capture());
        assertThat(investigationCaptor.getValue().targetUserId()).isEqualTo(1L);
        assertThat(investigationCaptor.getValue().faction()).isEqualTo("MAFIA");
        assertThat(investigationCaptor.getValue().factionLabel()).isEqualTo("마피아팀");
    }

    @Test
    void endsFivePlayerGameAfterItsOnlyMafiaIsExecutedByMajorityVotes() throws Exception {
        assertThatAllMafiaTeamPlayersCanBeExecutedByMajority(5);
    }

    @Test
    void endsSixPlayerGameAfterMafiaAndSpyAreExecutedByMajorityVotes() throws Exception {
        assertThatAllMafiaTeamPlayersCanBeExecutedByMajority(6);
    }

    @Test
    void endsSevenPlayerGameAfterBothMafiaAreExecutedByMajorityVotes() throws Exception {
        assertThatAllMafiaTeamPlayersCanBeExecutedByMajority(7);
    }

    @Test
    void endsEightPlayerGameAfterBothMafiaAndSpyAreExecutedByMajorityVotes() throws Exception {
        assertThatAllMafiaTeamPlayersCanBeExecutedByMajority(8);
    }

    @Test
    void sendsCitizenInvestigationResultOnlyToTheInvestigatingPolice() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(4L, "dave"),
                new GameActionRequest(2L, null, "POLICE_INVESTIGATE"));
        advanceCurrentPhase();

        ArgumentCaptor<GameInvestigationResult> investigationCaptor =
                ArgumentCaptor.forClass(GameInvestigationResult.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("dave@example.com"),
                eq("/queue/night-result"),
                investigationCaptor.capture());
        assertThat(investigationCaptor.getValue().targetUserId()).isEqualTo(2L);
        assertThat(investigationCaptor.getValue().faction()).isEqualTo("CITIZEN");
        assertThat(investigationCaptor.getValue().factionLabel()).isEqualTo("시민팀");
        verify(messagingTemplate, times(1)).convertAndSendToUser(
                anyString(), eq("/queue/night-result"), any(GameInvestigationResult.class));
    }

    @Test
    void letsSpyJoinMafiaChatAndNotifiesLivingMafiaWhenSpyFindsMafia() throws Exception {
        startNightVote(participantsForCount(5), principalNamesForCount(5));
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.SPY);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.CITIZEN);
        setRole(5L, GameRole.CITIZEN);
        clearInvocations(messagingTemplate);

        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.MAFIA))
                .isInstanceOf(RoomWebSocketException.class);

        gameService.submitAction(ROOM_ID, principal(2L, "user2"),
                new GameActionRequest(1L, null, "SPY_INVESTIGATE"));
        advanceCurrentPhase();

        assertThat(gameService.canAccessMafiaChat(ROOM_ID, 2L)).isTrue();
        assertThatCode(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.MAFIA))
                .doesNotThrowAnyException();

        ArgumentCaptor<GameInvestigationResult> investigationCaptor =
                ArgumentCaptor.forClass(GameInvestigationResult.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("user2@example.com"),
                eq("/queue/night-result"),
                investigationCaptor.capture());
        assertThat(investigationCaptor.getValue().faction()).isEqualTo("MAFIA");
        assertThat(investigationCaptor.getValue().factionLabel()).isEqualTo("마피아팀");
        assertThat(investigationCaptor.getValue().role()).isEqualTo("MAFIA");
        assertThat(investigationCaptor.getValue().roleLabel()).isEqualTo("마피아");
        assertThat(investigationCaptor.getValue().mafiaPlayers())
                .extracting(player -> player.nickname())
                .containsExactly("user1");

        ArgumentCaptor<ChatMessage> chatCaptor = ArgumentCaptor.forClass(ChatMessage.class);
        verify(messagingTemplate, times(2)).convertAndSendToUser(
                anyString(), eq("/queue/mafia-chat"), chatCaptor.capture());
        assertThat(chatCaptor.getAllValues())
                .allSatisfy(message -> {
                    assertThat(message.type()).isEqualTo("SYSTEM");
                    assertThat(message.channel()).isEqualTo(ChatChannel.MAFIA);
                    assertThat(message.content()).contains("접선");
                });

        clearInvocations(messagingTemplate);
        gameService.broadcastCurrentState(ROOM_ID, principal(2L, "user2"));
        ArgumentCaptor<GameRoleAssignment> roleCaptor =
                ArgumentCaptor.forClass(GameRoleAssignment.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("user2@example.com"), eq("/queue/game-role"), roleCaptor.capture());
        assertThat(roleCaptor.getValue().mafiaChatUnlocked()).isTrue();
    }

    @Test
    void givesSpyOnlyTheExactRoleAndKeepsMafiaChatLockedForNonMafiaTarget() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.SPY);
        setRole(3L, GameRole.POLICE);
        setRole(4L, GameRole.CITIZEN);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(4L, null, "SPY_INVESTIGATE"));
        advanceCurrentPhase();

        assertThat(gameService.canAccessMafiaChat(ROOM_ID, 2L)).isFalse();
        ArgumentCaptor<GameInvestigationResult> investigationCaptor =
                ArgumentCaptor.forClass(GameInvestigationResult.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("bob@example.com"),
                eq("/queue/night-result"),
                investigationCaptor.capture());
        assertThat(investigationCaptor.getValue().role()).isEqualTo("CITIZEN");
        assertThat(investigationCaptor.getValue().roleLabel()).isEqualTo("시민");
        verify(messagingTemplate, never()).convertAndSendToUser(
                anyString(), eq("/queue/mafia-chat"), any(ChatMessage.class));
    }

    @Test
    void sendsMafiaChatOnlyToLivingMafiaPlayersBeforeSpyContact() throws Exception {
        startNightVote(participantsForCount(8), principalNamesForCount(8));
        assignExactRolesForCount(8);
        clearInvocations(messagingTemplate);

        gameService.broadcastMafiaChat(new ChatMessage(
                ROOM_ID,
                "CHAT",
                "alice",
                "private-mafia-message",
                ChatChannel.MAFIA,
                Instant.now()));

        ArgumentCaptor<String> principalCaptor = ArgumentCaptor.forClass(String.class);
        verify(messagingTemplate, times(2)).convertAndSendToUser(
                principalCaptor.capture(),
                eq("/queue/mafia-chat"),
                any(ChatMessage.class));
        assertThat(principalCaptor.getAllValues())
                .containsExactlyInAnyOrder("user1@example.com", "user2@example.com");
    }

    @Test
    void revealsSoldierAndConsumesItsOneTimeShieldWhenMafiaAttacks() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.SOLDIER);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.CITIZEN);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL"));
        clearInvocations(messagingTemplate);
        advanceCurrentPhase();

        assertThat(isAlive(2L)).isTrue();
        assertThat(currentPhase()).isEqualTo("DAY_DISCUSSION");
        assertThat(latestPublicState().message())
                .contains("군인의 능력")
                .contains("군인임이 공개");
        ArgumentCaptor<Object> publicCaptor = ArgumentCaptor.forClass(Object.class);
        verify(messagingTemplate, atLeastOnce()).convertAndSend(
                eq("/topic/rooms/1/chat"), publicCaptor.capture());
        assertThat(publicCaptor.getAllValues())
                .filteredOn(ChatMessage.class::isInstance)
                .extracting(message -> ((ChatMessage) message).content())
                .anySatisfy(content -> assertThat(content)
                        .contains("군인의 능력")
                        .contains("군인임이 공개"));

        advanceCurrentPhase();
        advanceCurrentPhase();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL"));
        advanceCurrentPhase();

        assertThat(isAlive(2L)).isFalse();
    }

    @Test
    void letsMediumInvestigateDeadPlayersAndUseTheDeadChannel() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.MEDIUM);
        setRole(3L, GameRole.CITIZEN);
        setRole(4L, GameRole.CITIZEN);
        setAlive(4L, false);
        clearInvocations(messagingTemplate);

        assertThatCode(() -> gameService.validateChat(ROOM_ID, 2L, ChatChannel.DEAD))
                .doesNotThrowAnyException();
        assertThatThrownBy(() -> gameService.validateChat(ROOM_ID, 3L, ChatChannel.DEAD))
                .isInstanceOf(RoomWebSocketException.class);

        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(4L, null, "MEDIUM_INVESTIGATE"));
        advanceCurrentPhase();

        ArgumentCaptor<GameInvestigationResult> investigationCaptor =
                ArgumentCaptor.forClass(GameInvestigationResult.class);
        verify(messagingTemplate).convertAndSendToUser(
                eq("bob@example.com"),
                eq("/queue/night-result"),
                investigationCaptor.capture());
        assertThat(investigationCaptor.getValue().role()).isEqualTo("CITIZEN");
        assertThat(investigationCaptor.getValue().roleLabel()).isEqualTo("시민");

        ChatMessage message = new ChatMessage(
                ROOM_ID, "CHAT", "dave", "dead-only", ChatChannel.DEAD, Instant.now());
        gameService.broadcastDeadChat(message, 4L);
        verify(messagingTemplate).convertAndSendToUser(
                eq("bob@example.com"), eq("/queue/dead-chat"), eq(message));
        verify(messagingTemplate).convertAndSendToUser(
                eq("dave@example.com"), eq("/queue/dead-chat"), eq(message));
        verify(messagingTemplate, never()).convertAndSendToUser(
                eq("carol@example.com"), eq("/queue/dead-chat"), eq(message));
    }

    @Test
    void keepsMafiaTargetAliveAndReportsNoNightDeathWhenDoctorProtectsThatTarget() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(3L, "carol"),
                new GameActionRequest(2L, null, "DOCTOR_PROTECT"));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(result.message()).contains("의사의 보호");
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 2L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isTrue());
    }

    @Test
    void oneSubmittedMafiaAttackIsResolvedAgainstTheDoctorsProtectionWhenTheOtherMafiaAbstains()
            throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);

        gameService.submitAction(ROOM_ID, principal(1L, "user1"),
                new GameActionRequest(7L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(4L, "user4"),
                new GameActionRequest(7L, null, "DOCTOR_PROTECT"));
        assertThat(pendingNightActionActorIds()).containsOnlyKeys(1L, 4L);
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(result.message()).contains("의사의 보호");
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 7L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isTrue());
        assertThat(isAlive(6L)).isTrue();
    }

    @Test
    void doesNotSaveAMafiaActionAcceptedAtOrAfterTheNightDeadline() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);
        expireCurrentPhase();

        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(1L, "user1"),
                new GameActionRequest(7L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("현재 페이즈가 종료되었습니다.");
        assertThat(pendingNightActionActorIds()).doesNotContainKey(1L);

        advanceCurrentPhase();
        assertThat(latestPublicState().phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(latestPublicState().players()).allSatisfy(player -> assertThat(player.alive()).isTrue());
    }

    @Test
    void appliesMafiaKillWhenDoctorAndPoliceSubmitNoAction() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL"));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 2L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isFalse());
        verify(messagingTemplate, never()).convertAndSendToUser(
                anyString(), eq("/queue/night-result"), any(GameInvestigationResult.class));
    }

    @Test
    void leavesEveryoneAliveWhenMafiaDoctorAndPoliceSubmitNoAction() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        clearInvocations(messagingTemplate);

        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("DAY_DISCUSSION");
        assertThat(result.players()).allSatisfy(player -> assertThat(player.alive()).isTrue());
        verify(messagingTemplate, never()).convertAndSendToUser(
                anyString(), eq("/queue/night-result"), any(GameInvestigationResult.class));
    }

    @Test
    void allowsDoctorToProtectThemselfOnConsecutiveNights() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);

        submitMafiaKillAndDoctorSelfProtection();
        advanceCurrentPhase();
        assertThat(isAlive(3L)).isTrue();

        // 다음 밤으로 이동할 때도 의사의 자기 보호 선택을 별도로 초기화하지 않는다.
        advanceCurrentPhase();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advanceCurrentPhase();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, false));
        advanceCurrentPhase();

        submitMafiaKillAndDoctorSelfProtection();
        advanceCurrentPhase();

        assertThat(isAlive(3L)).isTrue();
        assertThat(latestPublicState().phase()).isEqualTo("DAY_DISCUSSION");
    }

    @Test
    void doesNotSendInvestigationResultWhenPoliceDiesDuringTheSameNight() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.MAFIA);
        setRole(2L, GameRole.CITIZEN);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);
        clearInvocations(messagingTemplate);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(4L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(4L, "dave"),
                new GameActionRequest(1L, null, "POLICE_INVESTIGATE"));
        advanceCurrentPhase();

        assertThat(isAlive(4L)).isFalse();
        verify(messagingTemplate, never()).convertAndSendToUser(
                eq("dave@example.com"),
                eq("/queue/night-result"),
                any(GameInvestigationResult.class));
    }

    @Test
    void validatesNightActionRoleTargetAndDuplicateSubmission() throws Exception {
        startNightVote(nightParticipants(), Map.of());
        setRole(1L, GameRole.CITIZEN);
        setRole(2L, GameRole.MAFIA);
        setRole(3L, GameRole.DOCTOR);
        setRole(4L, GameRole.POLICE);

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(1L, "alice"),
                new GameActionRequest(2L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class);

        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(1L, null, "MAFIA_KILL"));
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(2L, "bob"),
                new GameActionRequest(3L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(4L, "dave"),
                new GameActionRequest(1L, null, "DOCTOR_PROTECT")))
                .isInstanceOf(RoomWebSocketException.class);
    }

    @Test
    void validatesSpyAndMediumNightActionTargetsAndBlocksSpyKilling() throws Exception {
        startNightVote(nightParticipants(), principalNamesForFourPlayers());
        setRole(1L, GameRole.SPY);
        setRole(2L, GameRole.MAFIA);
        setRole(3L, GameRole.MEDIUM);
        setRole(4L, GameRole.CITIZEN);

        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(1L, "alice"),
                new GameActionRequest(4L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(3L, "carol"),
                new GameActionRequest(4L, null, "MEDIUM_INVESTIGATE")))
                .isInstanceOf(RoomWebSocketException.class);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null, "SPY_INVESTIGATE"));
        setAlive(4L, false);
        gameService.submitAction(ROOM_ID, principal(3L, "carol"),
                new GameActionRequest(4L, null, "MEDIUM_INVESTIGATE"));
    }

    @Test
    void rejectsDeadAndDepartedNightActionTargets() throws Exception {
        startNightVote(participantsForCount(8), principalNamesForCount(8));
        assignExactRolesForCount(8);
        // Keep enough citizens alive after both target changes to exercise target validation.
        setRole(3L, GameRole.CITIZEN);

        setAlive(5L, false);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(1L, "user1"),
                new GameActionRequest(5L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("밤 행동 대상이 유효하지 않습니다.");

        gameService.handlePlayerDeparture(ROOM_ID, 6L);
        assertThatThrownBy(() -> gameService.submitAction(
                ROOM_ID,
                principal(2L, "user2"),
                new GameActionRequest(6L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("밤 행동 대상이 유효하지 않습니다.");
    }

    @Test
    void resolvesDifferentMafiaTargetsToOneOfTheSubmittedTargets() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(4L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(7L, null, "MAFIA_KILL"));
        advanceCurrentPhase();

        RoomGameState result = latestPublicState();
        assertThat(result.players())
                .filteredOn(player -> player.userId() == 4L || player.userId() == 7L)
                .extracting(player -> player.alive())
                .containsExactlyInAnyOrder(true, false);
    }

    @Test
    void countsOnlyTheSubmittedMafiaActionWhenTheOtherMafiaDoesNothing() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);

        gameService.submitAction(ROOM_ID, principal(1L, "user1"),
                new GameActionRequest(7L, null, "MAFIA_KILL"));
        advanceCurrentPhase();

        assertThat(isAlive(7L)).isFalse();
        assertThat(isAlive(6L)).isTrue();
    }

    @Test
    void rejectsNightActionAtTheExactPhaseDeadlineWithoutRecordingIt() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);
        expireCurrentPhase();

        assertThatThrownBy(() -> gameService.submitAction(ROOM_ID, principal(1L, "user1"),
                new GameActionRequest(7L, null, "MAFIA_KILL")))
                .isInstanceOf(RoomWebSocketException.class)
                .hasMessage("현재 페이즈가 종료되었습니다.");
        assertThat(pendingNightActionActorIds()).isEmpty();
    }

    @Test
    void resolvesConcurrentNightActionsFromBothMafiaWithoutDroppingAnAction() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);

        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(
                    () -> submitNightActionAfter(start, 1L, 4L));
            Future<Boolean> second = executor.submit(
                    () -> submitNightActionAfter(start, 2L, 7L));
            start.countDown();

            assertThat(List.of(first.get(), second.get())).containsExactly(true, true);
            advanceCurrentPhase();

            assertThat(List.of(isAlive(4L), isAlive(7L)))
                    .containsExactlyInAnyOrder(true, false);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void resolvesTheSharedTargetWhenBothMafiaSelectTheSamePlayer() throws Exception {
        startNightVote(participantsForCount(7), principalNamesForCount(7));
        assignExactRolesForCount(7);

        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(7L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(2L, "bob"),
                new GameActionRequest(7L, null, "MAFIA_KILL"));
        advanceCurrentPhase();

        assertThat(latestPublicState().players())
                .filteredOn(player -> player.userId() == 7L)
                .singleElement()
                .satisfies(player -> assertThat(player.alive()).isFalse());
    }

    private void startNominationVote() throws Exception {
        startNominationVote(participants());
    }

    private void startNominationVote(List<RoomParticipant> gameParticipants) throws Exception {
        gameService.startGame(ROOM_ID, gameParticipants);
        advanceToNominationVote();
    }

    private void startExecutionVote() throws Exception {
        startExecutionVote(participants());
    }

    private void startExecutionVote(List<RoomParticipant> gameParticipants) throws Exception {
        startNominationVote(gameParticipants);
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advanceCurrentPhase();
    }

    private void startNightVote(
            List<RoomParticipant> gameParticipants,
            Map<Long, String> principalNames) throws Exception {
        gameService.startGame(ROOM_ID, gameParticipants, principalNames);
        advanceToNominationVote();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(2L, null));
        advanceCurrentPhase();
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(null, false));
        advanceCurrentPhase();
    }

    private void submitMafiaKillAndDoctorSelfProtection() {
        gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                new GameActionRequest(3L, null, "MAFIA_KILL"));
        gameService.submitAction(ROOM_ID, principal(3L, "carol"),
                new GameActionRequest(3L, null, "DOCTOR_PROTECT"));
    }

    private boolean submitVoteAfter(CountDownLatch start, long targetId) throws InterruptedException {
        start.await();
        try {
            gameService.submitAction(ROOM_ID, principal(1L, "alice"),
                    new GameActionRequest(targetId, null));
            return true;
        } catch (RoomWebSocketException exception) {
            return false;
        }
    }

    private boolean submitNightActionAfter(
            CountDownLatch start,
            long actorId,
            long targetId) throws InterruptedException {
        start.await();
        try {
            gameService.submitAction(ROOM_ID, principal(actorId, "user" + actorId),
                    new GameActionRequest(targetId, null, "MAFIA_KILL"));
            return true;
        } catch (RoomWebSocketException exception) {
            return false;
        }
    }

    private void assertThatAllMafiaTeamPlayersCanBeExecutedByMajority(int playerCount)
            throws Exception {
        List<RoomParticipant> gameParticipants = participantsForCount(playerCount);
        gameService.startGame(ROOM_ID, gameParticipants, principalNamesForCount(playerCount));
        assignExactRolesForCount(playerCount);

        List<Long> mafiaTeamIds = playerCount == 8
                ? List.of(2L, 1L, 3L)
                : List.of(2L, 1L);
        List<Long> nominatorIds = List.of(1L, 4L, 5L);

        advanceToNominationVote();
        for (int index = 0; index < mafiaTeamIds.size(); index++) {
            long targetId = mafiaTeamIds.get(index);
            submitNominationAndMajorityExecution(
                    nominatorIds.get(index), targetId, playerCount);

            if (index < mafiaTeamIds.size() - 1) {
                advanceCurrentPhase();
                assertThat(latestPublicState().phase()).isEqualTo("DAY_DISCUSSION");
                assertThat(latestPublicState().gameOver()).isFalse();
                assertThat(isAlive(targetId)).isFalse();
                advanceCurrentPhase();
            }
        }

        RoomGameState result = latestPublicState();
        assertThat(result.phase()).isEqualTo("FINISHED");
        assertThat(result.gameOver()).isTrue();
        assertThat(result.winningFaction()).isEqualTo("CITIZEN");
        for (long mafiaId : mafiaTeamIds) {
            assertThat(isAlive(mafiaId)).isFalse();
        }
    }

    private void assignExactRolesForCount(int playerCount) throws Exception {
        List<GameRole> roles = switch (playerCount) {
            case 5 -> List.of(
                    GameRole.MAFIA,
                    GameRole.POLICE,
                    GameRole.DOCTOR,
                    GameRole.CITIZEN,
                    GameRole.CITIZEN);
            case 6 -> List.of(
                    GameRole.MAFIA,
                    GameRole.SPY,
                    GameRole.POLICE,
                    GameRole.DOCTOR,
                    GameRole.SOLDIER,
                    GameRole.CITIZEN);
            case 7 -> List.of(
                    GameRole.MAFIA,
                    GameRole.MAFIA,
                    GameRole.POLICE,
                    GameRole.DOCTOR,
                    GameRole.SOLDIER,
                    GameRole.MEDIUM,
                    GameRole.CITIZEN);
            case 8 -> List.of(
                    GameRole.MAFIA,
                    GameRole.MAFIA,
                    GameRole.SPY,
                    GameRole.POLICE,
                    GameRole.DOCTOR,
                    GameRole.SOLDIER,
                    GameRole.MEDIUM,
                    GameRole.CITIZEN);
            default -> throw new IllegalArgumentException("Unsupported role fixture: " + playerCount);
        };

        for (int index = 0; index < roles.size(); index++) {
            setRole(index + 1L, roles.get(index));
        }
    }

        private void submitNominationAndMajorityExecution(
                        long nominatorId, long nomineeId, int playerCount) throws Exception {
                gameService.submitAction(ROOM_ID, principal(nominatorId, "user" + nominatorId),
                                new GameActionRequest(nomineeId, null));
                advanceCurrentPhase();

                for (long userId = 1L; userId <= playerCount; userId++) {
                        if (userId != nomineeId && isAlive(userId)) {
                                gameService.submitAction(ROOM_ID, principal(userId, "user" + userId),
                                                new GameActionRequest(null, true));
                        }
                }
                advanceCurrentPhase();
        }

        private static List<RoomParticipant> participantsForCount(int playerCount) {
                List<RoomParticipant> participants = new java.util.ArrayList<>();
                for (int index = 1; index <= playerCount; index++) {
                        participants.add(new RoomParticipant(index, "user" + index, index == 1, true));
                }
                return participants;
        }

        private static Map<Long, String> principalNamesForCount(int playerCount) {
                Map<Long, String> principalNames = new java.util.HashMap<>();
                for (int index = 1; index <= playerCount; index++) {
                        principalNames.put((long) index, "user" + index + "@example.com");
                }
                return principalNames;
        }

    private void expireCurrentPhase() throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field phaseEndsAt = game.getClass().getDeclaredField("phaseEndsAt");
        phaseEndsAt.setAccessible(true);
        phaseEndsAt.setLong(game, 0L);
    }

    private static long usedHeapAfterGc() {
        System.gc();
        return ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed();
    }

    private void advanceCurrentPhase() throws Exception {
        if ("ROLE_ASSIGNMENT".equals(currentPhase())) {
            advancePhaseOnce();
        }
        advancePhaseOnce();
        if ("FINAL_DEFENSE".equals(currentPhase())) {
            advancePhaseOnce();
        }
    }

    private void advanceToNominationVote() throws Exception {
        if ("ROLE_ASSIGNMENT".equals(currentPhase()) || "NIGHT".equals(currentPhase())) {
            advanceCurrentPhase();
        }
        if ("DAY_DISCUSSION".equals(currentPhase())) {
            advanceCurrentPhase();
        }
        assertThat(currentPhase()).isEqualTo("NOMINATION_VOTE");
    }

    private String currentPhase() throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field phase = game.getClass().getDeclaredField("phase");
        phase.setAccessible(true);
        return phase.get(game).toString();
    }

    private void advancePhaseOnce() throws Exception {
        expireCurrentPhase();

        Method advancePhase = RoomGameService.class.getDeclaredMethod("advancePhase", long.class);
        advancePhase.setAccessible(true);
        advancePhase.invoke(gameService, ROOM_ID);
    }

    @SuppressWarnings("unchecked")
    private Map<Long, ?> gamesByRoom() throws Exception {
        Field gamesByRoom = RoomGameService.class.getDeclaredField("gamesByRoom");
        gamesByRoom.setAccessible(true);
        return (Map<Long, ?>) gamesByRoom.get(gameService);
    }

    @SuppressWarnings("unchecked")
    private Map<Long, ?> pendingNightActionActorIds() throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field nightActions = game.getClass().getDeclaredField("nightActions");
        nightActions.setAccessible(true);
        return (Map<Long, ?>) nightActions.get(game);
    }

    private RoomGameState latestPublicState() {
        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(messagingTemplate, atLeastOnce())
                .convertAndSend(anyString(), captor.capture());
        RoomGameState latest = null;
        for (Object message : captor.getAllValues()) {
            if (message instanceof RoomGameState state) {
                latest = state;
            }
        }
        assertThat(latest).isNotNull();
        return latest;
    }

    private void setRole(long userId, GameRole role) throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field playersField = game.getClass().getDeclaredField("players");
        playersField.setAccessible(true);
        Map<?, ?> players = (Map<?, ?>) playersField.get(game);
        Object player = players.get(userId);
        Field roleField = player.getClass().getDeclaredField("role");
        roleField.setAccessible(true);
        roleField.set(player, role);
    }

    private void setAlive(long userId, boolean alive) throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field playersField = game.getClass().getDeclaredField("players");
        playersField.setAccessible(true);
        Map<?, ?> players = (Map<?, ?>) playersField.get(game);
        Object player = players.get(userId);
        Field aliveField = player.getClass().getDeclaredField("alive");
        aliveField.setAccessible(true);
        aliveField.setBoolean(player, alive);
    }

    private void setMafiaChatUnlocked(long userId, boolean unlocked) throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field playersField = game.getClass().getDeclaredField("players");
        playersField.setAccessible(true);
        Map<?, ?> players = (Map<?, ?>) playersField.get(game);
        Object player = players.get(userId);
        Field unlockedField = player.getClass().getDeclaredField("mafiaChatUnlocked");
        unlockedField.setAccessible(true);
        unlockedField.setBoolean(player, unlocked);
    }

    private boolean isAlive(long userId) throws Exception {
        Object game = gamesByRoom().get(ROOM_ID);
        Field playersField = game.getClass().getDeclaredField("players");
        playersField.setAccessible(true);
        Map<?, ?> players = (Map<?, ?>) playersField.get(game);
        Object player = players.get(userId);
        Field aliveField = player.getClass().getDeclaredField("alive");
        aliveField.setAccessible(true);
        return aliveField.getBoolean(player);
    }

    private static List<RoomParticipant> participants() {
        return List.of(
                new RoomParticipant(1L, "alice", true, true),
                new RoomParticipant(2L, "bob", false, true),
                new RoomParticipant(3L, "carol", false, true));
    }

    private static List<RoomParticipant> nightParticipants() {
        return List.of(
                new RoomParticipant(1L, "alice", true, true),
                new RoomParticipant(2L, "bob", false, true),
                new RoomParticipant(3L, "carol", false, true),
                new RoomParticipant(4L, "dave", false, true));
    }

    private static Map<Long, String> principalNamesForFourPlayers() {
        return Map.of(
                1L, "alice@example.com",
                2L, "bob@example.com",
                3L, "carol@example.com",
                4L, "dave@example.com");
    }

    private static Principal principal(long userId, String nickname) {
        User user = User.builder()
                .userId(userId)
                .userName(nickname)
                .email(nickname + "@example.com")
                .password("encoded")
                .user_level(1)
                .build();
        CustomUserDetails details = new CustomUserDetails(user, UserStats.DEFAULT_RATING);
        return new UsernamePasswordAuthenticationToken(
                details, details.getPassword(), details.getAuthorities());
    }
}
