package kr.or.mafia.mafiagame.service;

import java.util.Collection;
import java.util.List;

import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.GameRole;

/** Evaluates chat permissions and private-channel recipients from a locked state snapshot. */
final class RoomGameChatPolicy {
    private RoomGameChatPolicy() {
    }

    static String validationError(
            GamePhase phase,
            boolean completionPending,
            ChatChannel channel,
            Member sender,
            Long nominatedUserId,
            long senderId) {
        if (phase == GamePhase.FINISHED) {
            return channel == ChatChannel.PUBLIC
                    ? null
                    : "게임이 종료되어 전체 채널만 사용할 수 있습니다.";
        }
        if (completionPending) {
            return channel == ChatChannel.PUBLIC
                    ? null
                    : "게임 결과를 저장하고 있어 개인 채널을 사용할 수 없습니다.";
        }
        if (sender == null) {
            return "게임 참가자 정보를 찾을 수 없습니다.";
        }
        if (phase == GamePhase.ROLE_ASSIGNMENT) {
            return "역할 확인 중에는 채팅할 수 없습니다.";
        }
        if (channel == ChatChannel.DEAD) {
            return canSendDeadChat(sender) ? null : "사망자 채널을 사용할 수 없습니다.";
        }
        if (!sender.alive()) {
            return channel == ChatChannel.MAFIA
                    ? "사망한 참가자는 마피아 채널을 사용할 수 없습니다."
                    : null;
        }
        if (channel == ChatChannel.MAFIA && !canUseMafiaChat(sender)) {
            return "마피아 채팅을 사용할 수 없습니다.";
        }
        if (phase == GamePhase.FINAL_DEFENSE && channel == ChatChannel.PUBLIC
                && !Long.valueOf(senderId).equals(nominatedUserId)) {
            return "최종 변론 중에는 지목된 참가자만 전체 채팅을 할 수 있습니다.";
        }
        if (phase == GamePhase.NIGHT && channel == ChatChannel.PUBLIC) {
            return "밤에는 마피아 채널만 사용할 수 있습니다.";
        }
        return null;
    }

    static boolean canUseMafiaChat(Member member) {
        return member != null && member.alive()
                && (member.role() == GameRole.MAFIA
                        || (member.role() == GameRole.SPY && member.mafiaChatUnlocked()));
    }

    static boolean canSendDeadChat(Member member) {
        return member != null && (!member.alive() || member.role() == GameRole.MEDIUM);
    }

    static boolean publicMessageUsesRoomTopic(boolean deadSender, boolean gameComplete) {
        return !deadSender || gameComplete;
    }

    static List<String> mafiaChatRecipients(Collection<Member> members) {
        return members.stream()
                .filter(RoomGameChatPolicy::canUseMafiaChat)
                .map(member -> member == null ? null : member.principalName())
                .filter(RoomGameChatPolicy::hasPrincipal)
                .toList();
    }

    static List<String> deadChatRecipients(Collection<Member> members) {
        return members.stream()
                .filter(RoomGameChatPolicy::canSendDeadChat)
                .map(member -> member == null ? null : member.principalName())
                .filter(RoomGameChatPolicy::hasPrincipal)
                .toList();
    }

    private static boolean hasPrincipal(String principalName) {
        return principalName != null && !principalName.isBlank();
    }

    record Member(
            long userId,
            String principalName,
            boolean alive,
            GameRole role,
            boolean mafiaChatUnlocked) {
    }
}
