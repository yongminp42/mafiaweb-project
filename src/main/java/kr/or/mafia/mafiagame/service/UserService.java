package kr.or.mafia.mafiagame.service;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import kr.or.mafia.mafiagame.dao.UserMapper;
import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.dto.UserProfile;

@Service
public class UserService {
    private static final DateTimeFormatter JOINED_AT_FORMAT = DateTimeFormatter.ofPattern("yyyy년 M월");

    private final UserMapper userMapper;

    public UserService(UserMapper userMapper) {
        this.userMapper = userMapper;
    }

    @Transactional(readOnly = true)
    public UserProfile getProfile(long userId) {
        User user = userMapper.findById(userId).orElse(null);
        if (user == null) {
            return null;
        }

        UserStats stats = userMapper.findStatsByUserId(userId);
        if (stats == null) {
            stats = new UserStats();
        }

        UserProfile profile = new UserProfile(
                user.getUserId(),
                user.getUserName(),
                normalizeBio(user.getBio()),
                stats.getTotalGames(),
                stats.getWins(),
                stats.getLosses(),
                stats.getExperience(),
                formatJoinedAt(user.getCreatedAt()));

        return profile;
    }

    @Transactional(readOnly = true)
    public int getLevel(long userId) {
        UserStats stats = userMapper.findStatsByUserId(userId);
        int experience = stats == null ? UserStats.DEFAULT_RATING : stats.getExperience();
        return UserStats.levelForExperience(experience);
    }

    @Transactional
    public String updateNickname(long userId, String requestedNickname) {
        String normalizedNickname = requestedNickname == null ? "" : requestedNickname.trim();
        if (normalizedNickname.length() < 2 || normalizedNickname.length() > 30) {
            throw new NicknameChangeException("닉네임은 2자 이상 30자 이하로 입력해 주세요.");
        }

        User currentUser = userMapper.findById(userId)
                .orElseThrow(() -> new NicknameChangeException("계정을 확인할 수 없습니다."));
        if (normalizedNickname.equals(currentUser.getUserName())) {
            return normalizedNickname;
        }
        if (userMapper.existsByNickname(normalizedNickname)) {
            throw new NicknameChangeException("이미 사용 중인 닉네임입니다.");
        }

        try {
            if (userMapper.updateNickname(userId, normalizedNickname) != 1) {
                throw new NicknameChangeException("닉네임을 저장하지 못했습니다.");
            }
        } catch (DataIntegrityViolationException exception) {
            if (userMapper.existsByNickname(normalizedNickname)) {
                throw new NicknameChangeException("이미 사용 중인 닉네임입니다.");
            }
            throw new NicknameChangeException("닉네임을 저장하지 못했습니다.");
        }

        return normalizedNickname;
    }

    private String normalizeBio(String bio) {
        return bio == null || bio.isBlank() ? "아직 소개가 없습니다." : bio;
    }

    private String formatJoinedAt(LocalDateTime createdAt) {
        return createdAt == null ? "가입일 정보 없음" : JOINED_AT_FORMAT.format(createdAt) + " 가입";
    }

    public static class NicknameChangeException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        public NicknameChangeException(String message) {
            super(message);
        }
    }
}
