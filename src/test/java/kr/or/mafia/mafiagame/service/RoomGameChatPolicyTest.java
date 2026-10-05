package kr.or.mafia.mafiagame.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.GameRole;

class RoomGameChatPolicyTest {
    @Test
    void keepsNightAndDefenseChatPermissionsBasedOnTheAuthoritativePhaseAndRole() {
        RoomGameChatPolicy.Member mafia = member("mafia", true, GameRole.MAFIA, false);
        RoomGameChatPolicy.Member citizen = member("citizen", true, GameRole.CITIZEN, false);
        RoomGameChatPolicy.Member lockedSpy = member("spy-locked", true, GameRole.SPY, false);
        RoomGameChatPolicy.Member unlockedSpy = member("spy-unlocked", true, GameRole.SPY, true);

        assertThat(error(GamePhase.NIGHT, ChatChannel.MAFIA, mafia, null, 1L)).isNull();
        assertThat(error(GamePhase.NIGHT, ChatChannel.PUBLIC, citizen, null, 2L))
                .isEqualTo("밤에는 마피아 채널만 사용할 수 있습니다.");
        assertThat(error(GamePhase.NIGHT, ChatChannel.MAFIA, lockedSpy, null, 3L))
                .isEqualTo("마피아 채팅을 사용할 수 없습니다.");
        assertThat(error(GamePhase.NIGHT, ChatChannel.MAFIA, unlockedSpy, null, 4L)).isNull();
        assertThat(error(GamePhase.FINAL_DEFENSE, ChatChannel.PUBLIC, citizen, 2L, 2L)).isNull();
        assertThat(error(GamePhase.FINAL_DEFENSE, ChatChannel.PUBLIC, mafia, 2L, 1L))
                .isEqualTo("최종 변론 중에는 지목된 참가자만 전체 채팅을 할 수 있습니다.");
    }

    @Test
    void keepsPrivateChannelRecipientsRestrictedToEligiblePrincipals() {
        List<RoomGameChatPolicy.Member> members = List.of(
                member("mafia@example.test", true, GameRole.MAFIA, false),
                member("spy-open@example.test", true, GameRole.SPY, true),
                member("spy-closed@example.test", true, GameRole.SPY, false),
                member("medium@example.test", true, GameRole.MEDIUM, false),
                member("dead@example.test", false, GameRole.CITIZEN, false),
                member(null, false, GameRole.CITIZEN, false),
                member("citizen@example.test", true, GameRole.CITIZEN, false));

        assertThat(RoomGameChatPolicy.mafiaChatRecipients(members))
                .containsExactly("mafia@example.test", "spy-open@example.test");
        assertThat(RoomGameChatPolicy.deadChatRecipients(members))
                .containsExactly("medium@example.test", "dead@example.test");
        assertThat(RoomGameChatPolicy.publicMessageUsesRoomTopic(false, false)).isTrue();
        assertThat(RoomGameChatPolicy.publicMessageUsesRoomTopic(true, false)).isFalse();
        assertThat(RoomGameChatPolicy.publicMessageUsesRoomTopic(true, true)).isTrue();
    }

    @Test
    void neverAllowsPrivateChatDuringResultPersistenceRetry() {
        RoomGameChatPolicy.Member mafia = member("mafia", true, GameRole.MAFIA, false);

        assertThat(RoomGameChatPolicy.validationError(
                GamePhase.NIGHT, true, ChatChannel.PUBLIC, mafia, null, 1L)).isNull();
        assertThat(RoomGameChatPolicy.validationError(
                GamePhase.NIGHT, true, ChatChannel.MAFIA, mafia, null, 1L))
                .isEqualTo("게임 결과를 저장하고 있어 개인 채널을 사용할 수 없습니다.");
    }

    private static String error(
            GamePhase phase,
            ChatChannel channel,
            RoomGameChatPolicy.Member sender,
            Long nominee,
            long senderId) {
        return RoomGameChatPolicy.validationError(phase, false, channel, sender, nominee, senderId);
    }

    private static RoomGameChatPolicy.Member member(
            String principal,
            boolean alive,
            GameRole role,
            boolean spyUnlocked) {
        return new RoomGameChatPolicy.Member(1L, principal, alive, role, spyUnlocked);
    }
}
