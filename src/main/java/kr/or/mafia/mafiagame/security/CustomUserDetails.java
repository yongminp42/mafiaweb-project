package kr.or.mafia.mafiagame.security;

import java.util.List;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;

public class CustomUserDetails extends org.springframework.security.core.userdetails.User {
    private static final long serialVersionUID = 1L;
    private final long userId;
    private volatile String nickname;
    private final int level;

    public CustomUserDetails(User user, int experience) {
        super(user.getEmail(), user.getPassword(), List.of(new SimpleGrantedAuthority("ROLE_USER")));
        this.userId = user.getUserId();
        this.nickname = user.getUserName();
        this.level = UserStats.levelForExperience(experience);
    }

    public long getUserId() { return userId; }

    public String getNickname() { return nickname; }

    public int getLevel() { return level; }

    public void updateNickname(String nextNickname) {
        this.nickname = nextNickname;
    }
}
