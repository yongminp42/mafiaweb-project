package kr.or.mafia.mafiagame.controller;

import java.util.Map;

import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

import kr.or.mafia.mafiagame.dto.UserProfile;
import kr.or.mafia.mafiagame.security.CustomUserDetails;
import kr.or.mafia.mafiagame.service.RoomPresenceService;
import kr.or.mafia.mafiagame.service.UserService;

@Controller
public class UserController {
    private final UserService userService;
    private final RoomPresenceService roomPresenceService;

    public UserController(UserService userService, RoomPresenceService roomPresenceService) {
        this.userService = userService;
        this.roomPresenceService = roomPresenceService;
    }

    @GetMapping("/users/{userId}")
    public String userDetail(
            @PathVariable("userId") long userId,
            @AuthenticationPrincipal CustomUserDetails principal,
            Model model) {
        UserProfile profile = userService.getProfile(userId);
        if (profile == null) {
            return "redirect:/rooms";
        }

        model.addAttribute("user", profile);
        model.addAttribute("isOwnProfile", principal != null && principal.getUserId() == profile.id());
        return "users/detail";
    }

    @PostMapping("/users/me/nickname")
    public String updateNickname(
            @RequestParam(name = "nickname", required = false) String requestedNickname,
            @AuthenticationPrincipal CustomUserDetails principal,
            RedirectAttributes redirectAttributes) {
        if (principal == null) {
            return "redirect:/login";
        }

        try {
            String nickname = userService.updateNickname(principal.getUserId(), requestedNickname);
            principal.updateNickname(nickname);
            roomPresenceService.updateNickname(principal.getUserId(), nickname);
            redirectAttributes.addFlashAttribute("nicknameSuccess", "닉네임이 변경되었습니다.");
        } catch (UserService.NicknameChangeException exception) {
            redirectAttributes.addFlashAttribute("nicknameError", exception.getMessage());
            redirectAttributes.addFlashAttribute("nicknameInput", requestedNickname == null ? "" : requestedNickname);
        }
        return "redirect:/users/" + principal.getUserId();
    }

    @GetMapping(value = "/users/me/level", produces = MediaType.APPLICATION_JSON_VALUE)
    @ResponseBody
    public Map<String, Integer> currentPlayerLevel(@AuthenticationPrincipal CustomUserDetails principal) {
        return Map.of("level", userService.getLevel(principal.getUserId()));
    }

}
