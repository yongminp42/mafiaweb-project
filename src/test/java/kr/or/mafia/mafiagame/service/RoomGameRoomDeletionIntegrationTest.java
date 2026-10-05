package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import kr.or.mafia.mafiagame.dao.UserMapper;
import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.dto.RoomParticipant;
import kr.or.mafia.mafiagame.security.CustomUserDetails;

@SpringBootTest
class RoomGameRoomDeletionIntegrationTest {
    @Autowired
    private UserMapper userMapper;

    @Autowired
    private RoomService roomService;

    @Autowired
    private RoomGameService roomGameService;

    @Autowired
    private RoomPresenceService roomPresenceService;

    @Test
    void repeatedlyDeletesPersistedRoomsThroughFinalParticipantLeaveAfterGameStateWasCreated()
            throws InterruptedException {
        String unique = UUID.randomUUID().toString();
        User host = User.builder()
                .email("delete-stress-" + unique + "@example.test")
                .password("test-only")
                .userName("delete-" + unique.substring(0, 12))
                .user_level(1)
                .build();
        assertThat(userMapper.insert(host)).isEqualTo(1);

        List<Long> heapSamples = new ArrayList<>();
        int initialLobbyTombstoneCount = roomPresenceService.retainedLobbyIndexCount();
        heapSamples.add(usedHeapAfterGc());
        for (int iteration = 0; iteration < 100; iteration++) {
            long roomId = roomService.createRoom(host.getUserId(), "delete stress " + iteration, 4, null);
            String sessionPrefix = "delete-stress-" + iteration + "-";
            roomPresenceService.join(roomId, sessionPrefix + "host", principal(host.getUserId(), host.getUserName()));
            for (int participant = 1; participant < 4; participant++) {
                long userId = 100_000L + iteration * 4L + participant;
                roomPresenceService.join(roomId, sessionPrefix + participant, principal(userId, "stress-" + userId));
            }
            List<RoomParticipant> participants = roomPresenceService.currentState(roomId).participants();
            roomGameService.startGame(roomId, participants, Map.of());
            assertThat(roomGameService.retainedGameCount()).isEqualTo(1);

            for (int participant = 1; participant < 4; participant++) {
                roomPresenceService.leave(sessionPrefix + participant);
            }
            roomPresenceService.leave(sessionPrefix + "host");
            awaitRoomDeletionAndLifecycleCleanup(roomId);

            assertThat(roomGameService.retainedGameCount()).isZero();
            assertThat(roomGameService.pendingPhaseTaskCount()).isZero();
            assertThat(roomGameService.queuedTimerTaskCount()).isZero();
            assertThat(roomGameService.queuedPhaseWorkCount()).isZero();
            assertThat(roomPresenceService.retainedRoomStateCount()).isZero();
            assertThat(roomPresenceService.pendingLifecycleTaskCount()).isZero();
            assertThat(roomPresenceService.queuedLifecycleTaskCount()).isZero();
            assertThat(roomPresenceService.currentState(roomId)).isNull();
            assertThat(roomPresenceService.currentLobbySnapshot().rooms())
                    .noneMatch(room -> room.roomId() == roomId);
            if ((iteration + 1) % 25 == 0) {
                heapSamples.add(usedHeapAfterGc());
            }
        }

        assertThat(roomService.getRooms())
                .noneMatch(room -> room.title().startsWith("delete stress "));
        int retainedLobbyTombstoneCount = roomPresenceService.retainedLobbyIndexCount()
                - initialLobbyTombstoneCount;
        assertThat(retainedLobbyTombstoneCount).isEqualTo(100);
        System.out.println("ROOM_DATABASE_DELETE_STRESS {\"iterations\":100,\"roomsRemaining\":0"
                + ",\"retainedGames\":" + roomGameService.retainedGameCount()
                + ",\"pendingPhaseTasks\":" + roomGameService.pendingPhaseTaskCount()
                + ",\"queuedTimerTasks\":" + roomGameService.queuedTimerTaskCount()
                + ",\"retainedPresenceState\":" + roomPresenceService.retainedRoomStateCount()
                + ",\"pendingLifecycleTasks\":" + roomPresenceService.pendingLifecycleTaskCount()
                + ",\"queuedLifecycleTasks\":" + roomPresenceService.queuedLifecycleTaskCount()
                + ",\"retainedLobbyTombstones\":" + retainedLobbyTombstoneCount
                + ",\"heapUsedBytesAfterGc\":" + heapSamples + "}");
    }

    private void awaitRoomDeletionAndLifecycleCleanup(long roomId) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (System.nanoTime() < deadline) {
            if (roomService.getRoom(roomId) == null
                    && roomPresenceService.currentState(roomId) == null
                    && roomPresenceService.retainedRoomStateCount() == 0
                    && roomPresenceService.pendingLifecycleTaskCount() == 0
                    && roomPresenceService.queuedLifecycleTaskCount() == 0
                    && roomGameService.retainedGameCount() == 0
                    && roomGameService.pendingPhaseTaskCount() == 0
                    && roomGameService.queuedTimerTaskCount() == 0
                    && roomGameService.queuedPhaseWorkCount() == 0) {
                return;
            }
            Thread.sleep(5L);
        }
        assertThat(roomService.getRoom(roomId)).isNull();
        assertThat(roomPresenceService.currentState(roomId)).isNull();
        if (roomPresenceService.retainedRoomStateCount() != 0) {
            throw new AssertionError("Room state indexes remain after successful deletion: "
                    + retainedPresenceIndexSizes());
        }
        assertThat(roomPresenceService.retainedRoomStateCount()).isZero();
        assertThat(roomPresenceService.pendingLifecycleTaskCount()).isZero();
        assertThat(roomPresenceService.queuedLifecycleTaskCount()).isZero();
        assertThat(roomGameService.retainedGameCount()).isZero();
        assertThat(roomGameService.pendingPhaseTaskCount()).isZero();
        assertThat(roomGameService.queuedTimerTaskCount()).isZero();
        assertThat(roomGameService.queuedPhaseWorkCount()).isZero();
    }

    private Map<String, Integer> retainedPresenceIndexSizes() {
        Map<String, Integer> sizes = new LinkedHashMap<>();
        for (String name : List.of(
                "participantsByRoom",
                "roomBySession",
                "participantKeyBySession",
                "sessionsByParticipant",
                "onlineParticipantKeyBySession",
                "onlineSessionsByParticipant",
                "hostUserByRoom",
                "roomStatusByRoom",
                "roomSettingsByRoom",
                "emptyRoomsPendingCleanup",
                "roomsBeingDeleted",
                "roomCleanupGenerationByRoom",
                "hostTransferGenerationByRoom",
                "departureGenerationByPlayer",
                "roomSettingsUpdatesInFlight",
                "gameStartsInFlight",
                "disconnectsDuringGameStart",
                "hostTransfersInFlight",
                "roomTransitionsInFlight")) {
            try {
                Field field = RoomPresenceService.class.getDeclaredField(name);
                field.setAccessible(true);
                Object value = field.get(roomPresenceService);
                int size = value instanceof Map<?, ?> map ? map.size()
                        : value instanceof java.util.Collection<?> collection ? collection.size()
                        : 0;
                if (size > 0) {
                    sizes.put(name, size);
                }
            } catch (ReflectiveOperationException failure) {
                throw new AssertionError("Could not inspect test-only room presence counts.", failure);
            }
        }
        return sizes;
    }

    private static java.security.Principal principal(long userId, String nickname) {
        User user = User.builder()
                .userId(userId)
                .userName(nickname)
                .email(nickname + "@example.test")
                .password("test-only")
                .user_level(1)
                .build();
        CustomUserDetails details = new CustomUserDetails(user, UserStats.DEFAULT_RATING);
        return new UsernamePasswordAuthenticationToken(details, details.getPassword(), details.getAuthorities());
    }

    private static long usedHeapAfterGc() {
        System.gc();
        return java.lang.management.ManagementFactory.getMemoryMXBean()
                .getHeapMemoryUsage()
                .getUsed();
    }
}
