package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import kr.or.mafia.mafiagame.dto.GameFaction;
import kr.or.mafia.mafiagame.dto.GameNightAction;
import kr.or.mafia.mafiagame.dto.GamePlayer;
import kr.or.mafia.mafiagame.dto.GameRole;

class RoomGameRulesTest {
    @Test
    void exposesTheExactRoleCompositionForEverySupportedRoomCapacity() {
        assertThat(RoomGameRules.roleCountsForPlayerCount(4))
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        GameRole.MAFIA, 1, GameRole.POLICE, 1,
                        GameRole.DOCTOR, 1, GameRole.CITIZEN, 1));
        assertThat(RoomGameRules.roleCountsForPlayerCount(5))
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        GameRole.MAFIA, 1, GameRole.POLICE, 1,
                        GameRole.DOCTOR, 1, GameRole.CITIZEN, 2));
        assertThat(RoomGameRules.roleCountsForPlayerCount(6))
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        GameRole.MAFIA, 1, GameRole.SPY, 1, GameRole.POLICE, 1,
                        GameRole.DOCTOR, 1, GameRole.SOLDIER, 1, GameRole.CITIZEN, 1));
        assertThat(RoomGameRules.roleCountsForPlayerCount(7))
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        GameRole.MAFIA, 2, GameRole.POLICE, 1, GameRole.DOCTOR, 1,
                        GameRole.SOLDIER, 1, GameRole.MEDIUM, 1, GameRole.CITIZEN, 1));
        assertThat(RoomGameRules.roleCountsForPlayerCount(8))
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        GameRole.MAFIA, 2, GameRole.SPY, 1, GameRole.POLICE, 1,
                        GameRole.DOCTOR, 1, GameRole.SOLDIER, 1, GameRole.MEDIUM, 1,
                        GameRole.CITIZEN, 1));
    }

    @Test
    void uncontactedLivingSpyDoesNotTurnMafiaMinorityIntoParityVictory() {
        List<RulePlayer> players = List.of(
                new RulePlayer(1L, GameRole.MAFIA, true, false),
                new RulePlayer(2L, GameRole.SPY, true, false),
                new RulePlayer(3L, GameRole.POLICE, true, false),
                new RulePlayer(4L, GameRole.DOCTOR, true, false));

        assertThat(RoomGameRules.determineWinner(players)).isNull();
    }

    @Test
    void contactedLivingSpyCountsTowardMafiaParityVictory() {
        List<RulePlayer> players = List.of(
                new RulePlayer(1L, GameRole.MAFIA, true, false),
                new RulePlayer(2L, GameRole.SPY, true, true),
                new RulePlayer(3L, GameRole.POLICE, true, false),
                new RulePlayer(4L, GameRole.DOCTOR, true, false));

        assertThat(RoomGameRules.determineWinner(players)).isEqualTo(GameFaction.MAFIA);
    }

    @Test
    void validatesNightActionsWithinTheRuleEngine() {
        RulePlayer spy = new RulePlayer(1L, GameRole.SPY, true, false);
        RulePlayer target = new RulePlayer(2L, GameRole.CITIZEN, true, false);
        RulePlayer deadTarget = new RulePlayer(3L, GameRole.MAFIA, false, false);

        assertThat(RoomGameRules.validateNightAction(spy, target, "SPY_INVESTIGATE"))
                .isEqualTo(GameNightAction.SPY_INVESTIGATE);
        assertThat(RoomGameRules.validateNightAction(
                new RulePlayer(4L, GameRole.MEDIUM, true, false),
                deadTarget,
                "MEDIUM_INVESTIGATE"))
                .isEqualTo(GameNightAction.MEDIUM_INVESTIGATE);
        assertThatThrownBy(() -> RoomGameRules.validateNightAction(spy, spy, "SPY_INVESTIGATE"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("스파이는 다른 참가자를 조사해야 합니다.");
        assertThatThrownBy(() -> RoomGameRules.validateNightAction(spy, target, "MAFIA_KILL"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("현재 역할로는 선택할 수 없는 밤 행동입니다.");
    }

    @Test
    void calculatesInvestigationResultsAndSpyContactWithoutChangingGameState() {
        GamePlayer mafia = new GamePlayer(1L, "mafia", true, GameRole.MAFIA);
        GamePlayer deadCitizen = new GamePlayer(2L, "dead-citizen", false, GameRole.CITIZEN);
        List<RoomGameRules.InvestigationInput> inputs = List.of(
                new RoomGameRules.InvestigationInput(
                        10L, GameNightAction.POLICE_INVESTIGATE, true, mafia),
                new RoomGameRules.InvestigationInput(
                        11L, GameNightAction.SPY_INVESTIGATE, true, mafia),
                new RoomGameRules.InvestigationInput(
                        12L, GameNightAction.MEDIUM_INVESTIGATE, true, deadCitizen),
                new RoomGameRules.InvestigationInput(
                        13L, GameNightAction.SPY_INVESTIGATE, false, mafia),
                new RoomGameRules.InvestigationInput(
                        14L, GameNightAction.MAFIA_KILL, true, deadCitizen));

        List<RoomGameRules.InvestigationOutcome> outcomes =
                RoomGameRules.resolveInvestigations(inputs, List.of(mafia));

        assertThat(outcomes).hasSize(3);
        assertThat(outcomes.get(0).faction()).isEqualTo(GameFaction.MAFIA);
        assertThat(outcomes.get(0).unlockMafiaChat()).isFalse();
        assertThat(outcomes.get(0).mafiaPlayers()).isEmpty();
        assertThat(outcomes.get(1).investigatorId()).isEqualTo(11L);
        assertThat(outcomes.get(1).unlockMafiaChat()).isTrue();
        assertThat(outcomes.get(1).mafiaPlayers()).containsExactly(mafia);
        assertThat(outcomes.get(2).target().alive()).isFalse();
        assertThat(outcomes.get(2).target().role()).isEqualTo(GameRole.CITIZEN);
        assertThat(outcomes.get(2).faction()).isEqualTo(GameFaction.CITIZEN);
    }

    private static final class RulePlayer implements RoomGameRules.GameRulePlayer {
        private final long userId;
        private GameRole role;
        private boolean alive;
        private final boolean mafiaChatUnlocked;

        private RulePlayer(long userId, GameRole role, boolean alive, boolean mafiaChatUnlocked) {
            this.userId = userId;
            this.role = role;
            this.alive = alive;
            this.mafiaChatUnlocked = mafiaChatUnlocked;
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
        public void setRole(GameRole role) {
            this.role = role;
        }

        @Override
        public void setAlive(boolean alive) {
            this.alive = alive;
        }

        @Override
        public boolean mafiaChatUnlocked() {
            return mafiaChatUnlocked;
        }
    }
}
