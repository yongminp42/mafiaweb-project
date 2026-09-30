package kr.or.mafia.mafiagame.service;

import java.util.Locale;

import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;
import kr.or.mafia.mafiagame.dao.UserMapper;
import kr.or.mafia.mafiagame.domain.User;
import kr.or.mafia.mafiagame.domain.UserStats;
import kr.or.mafia.mafiagame.security.CustomUserDetails;

@Service
public class CustomUserDetailsService implements UserDetailsService {
    private final UserMapper userMapper;

    public CustomUserDetailsService(UserMapper userMapper) {
        this.userMapper = userMapper;
    }

    @Override
    public UserDetails loadUserByUsername(String email) throws UsernameNotFoundException {
        String normalizedEmail = email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
        User user = userMapper.findByEmail(normalizedEmail)
                .orElseThrow(() -> new UsernameNotFoundException("Invalid credentials"));
        UserStats stats = userMapper.findStatsByUserId(user.getUserId());
        int experience = stats == null ? UserStats.DEFAULT_RATING : stats.getExperience();
        return new CustomUserDetails(user, experience);
    }
}
