package kr.or.mafia.mafiagame.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import java.lang.reflect.Field;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.context.ApplicationEventPublisher;
import kr.or.mafia.mafiagame.dto.*;

class CompletionPublicationProbeTest {
    @Test
    void syncMustNotPublishFinishedResultsWhileStatisticsRetryIsPending() throws Exception {
        SimpMessagingTemplate messages = mock(SimpMessagingTemplate.class);
        GameResultStatsService statistics = mock(GameResultStatsService.class);
        doThrow(new IllegalStateException("probe: statistics unavailable"))
                .when(statistics).recordCompletedGame(anyString(), anyLong(), any(), any());
        RoomGameService service = new RoomGameService(messages, mock(ApplicationEventPublisher.class), statistics);
        try {
            service.startGame(7L, List.of(new RoomParticipant(1L,"p1",true,true), new RoomParticipant(2L,"p2",false,true), new RoomParticipant(3L,"p3",false,true), new RoomParticipant(4L,"p4",false,true)), Map.of());
            Field gamesField = RoomGameService.class.getDeclaredField("gamesByRoom");
            gamesField.setAccessible(true);
            Object game = ((Map<?, ?>) gamesField.get(service)).get(7L);
            Field playersField = game.getClass().getDeclaredField("players");
            playersField.setAccessible(true);
            Map<?, ?> players = (Map<?, ?>) playersField.get(game);
            for (long id = 1; id <= 4; id++) {
                Object player = players.get(id);
                Field roleField = player.getClass().getDeclaredField("role");
                roleField.setAccessible(true);
                roleField.set(player, id == 1 ? GameRole.MAFIA : GameRole.CITIZEN);
            }
            assertThrows(IllegalStateException.class, () -> service.handlePlayerDeparture(7L, 1L));
            Field recordedField = game.getClass().getDeclaredField("statisticsRecorded");
            recordedField.setAccessible(true);
            assertFalse(recordedField.getBoolean(game));
            clearInvocations(messages);
            service.broadcastCurrentState(7L, null);
            ArgumentCaptor<RoomGameState> sentState = ArgumentCaptor.forClass(RoomGameState.class);
            verify(messages).convertAndSend(eq("/topic/rooms/7/game"), sentState.capture());
            assertFalse(sentState.getValue().gameOver(), "sync exposed FINISHED and roles before statistics persistence succeeded");
        } finally {
            service.shutdownPhaseExecutor();
        }
    }
}
