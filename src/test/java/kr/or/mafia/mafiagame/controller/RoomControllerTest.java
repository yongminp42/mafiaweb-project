package kr.or.mafia.mafiagame.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.support.RedirectAttributesModelMap;

import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.dto.GameRole;
import kr.or.mafia.mafiagame.dto.GameRoleView;
import kr.or.mafia.mafiagame.dto.GamePhaseView;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.RoomParticipant;
import kr.or.mafia.mafiagame.dto.RoomPresenceState;
import kr.or.mafia.mafiagame.dto.RoomView;
import kr.or.mafia.mafiagame.security.CustomUserDetails;
import kr.or.mafia.mafiagame.service.RoomPresenceService;
import kr.or.mafia.mafiagame.service.RoomService;

@ExtendWith(MockitoExtension.class)
class RoomControllerTest {
    @Mock
    private RoomService roomService;
    @Mock
    private RoomPresenceService roomPresenceService;

    private RoomController controller;

    @BeforeEach
    void setUp() {
        controller = new RoomController(roomService, roomPresenceService);
    }

    @Test
    void roomListKeepsOnlineUsersSeparateFromRoomParticipantCounts() {
        RoomView room = room(1L, 5);
        when(roomService.getRooms()).thenReturn(List.of(room));
        when(roomPresenceService.currentCounts()).thenReturn(Map.of(1L, 2));
        when(roomPresenceService.currentOnlinePlayerCount()).thenReturn(6);
        ExtendedModelMap model = new ExtendedModelMap();

        String view = controller.roomList(model);

        assertThat(view).isEqualTo("rooms/list");
        @SuppressWarnings("unchecked")
        List<RoomView> rooms = (List<RoomView>) model.get("rooms");
        assertThat(rooms).singleElement().extracting(RoomView::players).isEqualTo(2);
        assertThat(model.get("onlinePlayerCount")).isEqualTo(6);
    }

    @Test
    void roomCardReturnsOneFragmentWithTheLatestLiveCount() {
        when(roomService.getRoomView(99L)).thenReturn(room(99L, 0));
        when(roomPresenceService.currentCount(99L)).thenReturn(3);
        ExtendedModelMap model = new ExtendedModelMap();

        String view = controller.roomCard(99L, model);

        assertThat(view).isEqualTo("rooms/room-card-fragment");
        assertThat(((RoomView) model.get("room")).players()).isEqualTo(3);
        assertThat(model.get("roomIndex")).isEqualTo(-1);
        verify(roomPresenceService, never()).currentCounts();
    }

    @Test
    void roomCardReturnsNotFoundWhenTheRoomWasDeletedBeforeItWasFetched() {
        when(roomService.getRoomView(99L)).thenReturn(null);

        assertThatThrownBy(() -> controller.roomCard(99L, new ExtendedModelMap()))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(exception -> assertThat(((ResponseStatusException) exception).getStatusCode())
                        .isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void roomDetailUsesLiveParticipantsInsteadOfDatabaseMembers() {
        when(roomService.getRoomView(1L)).thenReturn(room(1L, 5));
        when(roomPresenceService.currentState(1L)).thenReturn(new RoomPresenceState(
                1L,
                List.of(
                        new RoomParticipant(10L, "one", true, false),
                        new RoomParticipant(11L, "two", false, true))));
        ExtendedModelMap model = new ExtendedModelMap();

        String view = controller.roomDetail(1L, null, new MockHttpSession(), model);

        assertThat(view).isEqualTo("rooms/detail");
        assertThat(model.get("members")).isEqualTo(List.of("one", "two"));
        assertThat(((RoomView) model.get("room")).players()).isEqualTo(2);
        @SuppressWarnings("unchecked")
        Map<Integer, Map<GameRole, Integer>> compositions =
                (Map<Integer, Map<GameRole, Integer>>) model.get("gameRoleCompositions");
        assertThat(compositions).containsOnlyKeys(4, 5, 6, 7, 8);
        assertThat(compositions.get(5)).containsEntry(GameRole.CITIZEN, 2);
        assertThat(compositions.get(7)).containsEntry(GameRole.MAFIA, 2)
                .containsEntry(GameRole.SOLDIER, 1)
                .containsEntry(GameRole.MEDIUM, 1)
                .doesNotContainKey(GameRole.SPY);
        @SuppressWarnings("unchecked")
        List<GameRoleView> roleMetadata = (List<GameRoleView>) model.get("gameRoleMetadata");
        assertThat(roleMetadata).hasSize(GameRole.values().length);
        assertThat(roleMetadata).filteredOn(role -> role.code().equals("SPY")).singleElement()
                .satisfies(role -> {
                    assertThat(role.label()).isEqualTo("스파이");
                    assertThat(role.factionLabel()).isEqualTo("마피아팀");
                    assertThat(role.action()).isEqualTo("SPY_INVESTIGATE");
                    assertThat(role.actionTitle()).isEqualTo("직업을 조사할 참가자");
                    assertThat(role.targetType()).isEqualTo("ALIVE_OTHER");
                    assertThat(role.description()).contains("마피아 채널");
                });
        @SuppressWarnings("unchecked")
        List<GamePhaseView> phaseMetadata = (List<GamePhaseView>) model.get("gamePhaseMetadata");
        assertThat(phaseMetadata).hasSize(7);
        assertThat(phaseMetadata).filteredOn(phase -> phase.code().equals("DAY_DISCUSSION"))
                .singleElement()
                .satisfies(phase -> {
                    assertThat(phase.label()).isEqualTo("낮");
                    assertThat(phase.durationSeconds()).isEqualTo(60L);
                    assertThat(phase.activeDurationSeconds()).isIn(
                            GamePhase.DAY_DISCUSSION.standardDurationSeconds(),
                            GamePhase.DAY_DISCUSSION.durationSeconds());
                });
        assertThat(model.get("minimumGamePlayers")).isEqualTo(4);
        @SuppressWarnings("unchecked")
        List<RoomController.HelpPhaseStep> helpSteps =
                (List<RoomController.HelpPhaseStep>) model.get("gamePhaseHelpSteps");
        assertThat(helpSteps).extracting(RoomController.HelpPhaseStep::durationSeconds)
                .containsExactly(15L, 35L, 60L, 20L, 20L, 20L, 35L);
        verify(roomService, never()).getMemberNames(1L);
        verify(roomPresenceService, never()).currentCount(1L);
    }

    @Test
    void roomDetailDoesNotRenderStaleDatabaseMembersAndRedirectsMissingRoom() {
        when(roomService.getRoomView(1L)).thenReturn(room(1L, 1));
        when(roomPresenceService.currentState(1L)).thenReturn(null);
        ExtendedModelMap model = new ExtendedModelMap();

        assertThat(controller.roomDetail(1L, null, new MockHttpSession(), model)).isEqualTo("rooms/detail");
        assertThat(model.get("members")).isEqualTo(List.of());
        assertThat(((RoomView) model.get("room")).players()).isZero();
        verify(roomService, never()).getMemberNames(1L);

        when(roomService.getRoomView(404L)).thenReturn(null);
        assertThat(controller.roomDetail(404L, null, new MockHttpSession(), new ExtendedModelMap()))
                .isEqualTo("redirect:/rooms");
    }

    @Test
    void lockedRoomRequiresPasswordAndGrantsSessionAccess() {
        RoomView lockedRoom = new RoomView(2L, "locked", "description", "host", 1, 8, "WAITING", true);
        when(roomService.getRoomView(2L)).thenReturn(lockedRoom);
        when(roomPresenceService.currentCount(2L)).thenReturn(2);
        MockHttpSession session = new MockHttpSession();
        ExtendedModelMap accessModel = new ExtendedModelMap();

        assertThat(controller.roomDetail(2L, null, session, accessModel)).isEqualTo("rooms/access");
        assertThat(((RoomView) accessModel.get("room")).players()).isEqualTo(2);

        when(roomService.verifyRoomPassword(2L, "secret")).thenReturn(true);
        assertThat(controller.accessRoom(2L, "secret", session, new ExtendedModelMap()))
                .isEqualTo("redirect:/rooms/2");

        when(roomPresenceService.currentState(2L)).thenReturn(null);
        assertThat(controller.roomDetail(2L, null, session, new ExtendedModelMap()))
                .isEqualTo("rooms/detail");
    }

    @Test
    void roomHostCanReopenLockedRoomWithoutSessionPasswordGrant() {
        RoomView lockedRoom = new RoomView(2L, 40L, "locked", "description", "host", 1, 8, "WAITING", true);
        when(roomService.getRoomView(2L)).thenReturn(lockedRoom);
        when(roomPresenceService.currentState(2L)).thenReturn(null);
        CustomUserDetails host = new CustomUserDetails(User.builder()
                .userId(40L)
                .userName("host")
                .email("host@example.com")
                .password("encoded")
                .user_level(1)
                .build(), UserStats.DEFAULT_RATING);

        ExtendedModelMap model = new ExtendedModelMap();
        assertThat(controller.roomDetail(2L, host, new MockHttpSession(), model))
                .isEqualTo("rooms/detail");
        assertThat(model.get("isHost")).isEqualTo(true);
    }

    @Test
    void savingRoomSettingsFlashesTheSuccessMessageForTheModal() {
        CustomUserDetails host = new CustomUserDetails(User.builder()
                .userId(40L)
                .userName("host")
                .email("host@example.com")
                .password("encoded")
                .user_level(1)
                .build(), UserStats.DEFAULT_RATING);
        RedirectAttributesModelMap redirectAttributes = new RedirectAttributesModelMap();

        String view = controller.updateRoomSettings(
                2L, 6, false, null, host, redirectAttributes);

        assertThat(view).isEqualTo("redirect:/rooms/2");
        assertThat(redirectAttributes.getFlashAttributes().get("roomSettingsSuccess"))
                .isEqualTo("방 설정이 저장되었습니다.");
    }

    private static RoomView room(long roomId, int players) {
        return new RoomView(roomId, "room", "description", "host", players, 8, "WAITING", false);
    }
}
