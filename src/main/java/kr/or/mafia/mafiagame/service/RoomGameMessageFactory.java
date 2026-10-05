package kr.or.mafia.mafiagame.service;

import java.util.List;

import kr.or.mafia.mafiagame.dto.ChatChannel;
import kr.or.mafia.mafiagame.dto.ChatMessage;
import kr.or.mafia.mafiagame.dto.GameFaction;
import kr.or.mafia.mafiagame.dto.GameInvestigationResult;
import kr.or.mafia.mafiagame.dto.GameNightAction;
import kr.or.mafia.mafiagame.dto.GamePlayer;
import kr.or.mafia.mafiagame.dto.GameResult;
import kr.or.mafia.mafiagame.dto.GameRole;
import kr.or.mafia.mafiagame.dto.GameRoleAssignment;
import kr.or.mafia.mafiagame.dto.GamePhase;
import kr.or.mafia.mafiagame.dto.RoomGameState;

/** Builds game-facing messages and private result payloads without owning delivery. */
final class RoomGameMessageFactory {
    private RoomGameMessageFactory() {
    }

    static ChatMessage phaseNotice(GamePhase previousPhase, RoomGameState state) {
        if (state == null || state.phase() == null
                || (previousPhase != null && previousPhase.name().equals(state.phase()))) {
            return null;
        }
        return ChatMessage.system(state.roomId(), phaseSystemMessage(state));
    }

    static ChatMessage spyContactNotice(long roomId, String nickname) {
        return ChatMessage.system(
                roomId,
                nickname + "님이 마피아를 찾아 접선했습니다. 이제 마피아 채널을 사용할 수 있습니다.",
                ChatChannel.MAFIA);
    }

    static GameRoleAssignment roleAssignment(
            long roomId,
            GameRole role,
            boolean confirmed,
            boolean mafiaChatUnlocked,
            List<String> mafiaTeammates,
            String gameId,
            long gameNumber,
            long roleVersion) {
        return new GameRoleAssignment(
                roomId,
                role.name(),
                role.label(),
                confirmed,
                mafiaChatUnlocked,
                mafiaTeammates,
                gameId,
                gameNumber,
                roleVersion);
    }

    static GameResult gameResult(
            long roomId,
            GameFaction winner,
            GameRole role,
            boolean alive,
            String gameId,
            long gameNumber) {
        return new GameResult(
                roomId,
                winner.name(),
                winner.label(),
                role.name(),
                role.label(),
                alive,
                gameId,
                gameNumber);
    }

    static GameInvestigationResult policeResult(
            long roomId,
            GamePlayer target,
            GameFaction faction) {
        return new GameInvestigationResult(
                roomId,
                target.userId(),
                target.nickname(),
                faction.name(),
                faction.investigationLabel());
    }

    static GameInvestigationResult roleInvestigationResult(
            long roomId,
            GamePlayer target,
            GameFaction faction,
            List<GamePlayer> mafiaPlayers) {
        return new GameInvestigationResult(
                roomId,
                target.userId(),
                target.nickname(),
                faction.name(),
                faction.investigationLabel(),
                target.role() == null ? null : target.role().name(),
                target.role() == null ? null : target.role().label(),
                mafiaPlayers);
    }

    static GameInvestigationResult investigationResult(
            long roomId,
            RoomGameRules.InvestigationOutcome outcome) {
        return investigationResult(roomId, outcome, null, 0L, 0L);
    }

    static GameInvestigationResult investigationResult(
            long roomId,
            RoomGameRules.InvestigationOutcome outcome,
            String gameId,
            long gameNumber,
            long phaseSequence) {
        if (outcome.action() == GameNightAction.POLICE_INVESTIGATE) {
            return new GameInvestigationResult(
                    roomId,
                    outcome.target().userId(),
                    outcome.target().nickname(),
                    outcome.faction().name(),
                    outcome.faction().investigationLabel(),
                    null,
                    null,
                    null,
                    gameId,
                    gameNumber,
                    phaseSequence);
        }
        return new GameInvestigationResult(
                roomId,
                outcome.target().userId(),
                outcome.target().nickname(),
                outcome.faction().name(),
                outcome.faction().investigationLabel(),
                outcome.target().role() == null ? null : outcome.target().role().name(),
                outcome.target().role() == null ? null : outcome.target().role().label(),
                outcome.unlockMafiaChat() ? outcome.mafiaPlayers() : null,
                gameId,
                gameNumber,
                phaseSequence);
    }

    private static String phaseSystemMessage(RoomGameState state) {
        String title;
        String guidance;
        switch (state.phase()) {
            case "ROLE_ASSIGNMENT" -> {
                title = "역할 확인";
                guidance = "각자에게 전달된 역할을 확인하고 역할 확인 완료를 눌러 주세요. "
                        + "자신의 역할은 다른 참가자에게 공개하지 마세요.";
            }
            case "DAY_DISCUSSION" -> {
                title = "낮 토론";
                guidance = "생존자들은 자유롭게 토론하세요. 밤의 결과와 참가자들의 발언을 근거로 "
                        + "마피아를 추리합니다. 시간이 끝나면 지목 투표가 시작됩니다.";
            }
            case "NOMINATION_VOTE" -> {
                title = "지목 투표";
                guidance = "살아있는 참가자 중 의심되는 한 명을 지목하세요. 최다 득표자가 최종 변론을 하며, "
                        + "동률이면 처형 없이 밤으로 넘어갑니다.";
            }
            case "FINAL_DEFENSE" -> {
                title = "최종 변론";
                guidance = "지목된 참가자만 전체 채널에서 최종 변론을 할 수 있습니다. "
                        + "다른 생존자는 변론을 들은 뒤 처형 여부를 판단하세요.";
            }
            case "EXECUTION_VOTE" -> {
                title = "처형 투표";
                guidance = "지목된 참가자를 처형할지 찬반 투표하세요. 지목된 참가자는 투표할 수 없으며, "
                        + "찬성이 반대보다 많으면 처형됩니다.";
            }
            case "NIGHT" -> {
                title = "밤";
                guidance = "밤 행동을 제출하세요. 마피아는 제거, 스파이는 직업 조사, 의사는 보호, "
                        + "경찰은 진영 조사, 영매사는 사망자 직업 조사를 선택합니다. "
                        + "군인은 마피아 공격을 한 번 막을 수 있고, 시민은 행동 없이 기다립니다. "
                        + "역할별 밤 행동은 한 번만 제출할 수 있습니다.";
            }
            case "FINISHED" -> {
                title = "게임 종료";
                guidance = "게임이 종료되었습니다. 공개된 역할과 승리 진영을 확인하고 다음 게임을 준비하세요.";
            }
            default -> {
                title = "게임 안내";
                guidance = "현재 게임 진행 상황을 확인해 주세요.";
            }
        }

        String transition = state.message();
        if (transition == null || transition.isBlank()) {
            transition = title + " 페이즈가 시작되었습니다.";
        }
        return "【" + title + " 안내】\n" + transition + "\n" + guidance;
    }
}
