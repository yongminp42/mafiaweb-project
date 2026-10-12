# 프런트엔드 교체 샘플

이 폴더는 앱 화면을 생성하는 편집 원본과 빌드 도구를 담습니다. 화면은 기존 Spring MVC 라우트, Thymeleaf 모델, 폼 필드, CSRF 및 게임용 DOM 계약을 유지하며 실제 데이터는 서버 모델과 실시간 응답에서 가져옵니다.

## 빌드와 앱 반영

저장소 루트에서 다음 명령을 실행합니다.

```sh
npm --prefix sample ci
npm --prefix sample run build
npm --prefix sample run sync-to-main
npm --prefix sample run sync-check
```

`build`는 편집 원본 HTML 7개를 `sample/templates/`로 생성하고 Tailwind CSS를 `sample/static/css/tailwind.css`에 출력합니다. 생성된 페이지를 직접 고치면 다음 빌드에서 덮어써지므로 `sample/*.html`과 `sample/static/css/tailwind-source.css`를 수정한 뒤 다시 빌드합니다.

`sync-to-main.mjs`는 아래 허용 목록만 앱 경로에 복사합니다. CSS나 JavaScript 디렉터리 전체를 덮어쓰지 않으므로 `app.css`, `room-detail.css`, 기존 방·채팅 스크립트와 WebJar가 보존됩니다. `sync-check`는 복사 없이 샘플 출력과 앱 파일이 같은지 확인합니다.

| 샘플 원본 또는 생성 파일 | 앱 경로 | 라우트 |
|---|---|---|
| `login-tailwind.html` → `templates/auth/login.html` | `src/main/resources/templates/auth/login.html` | GET/POST `/login` |
| `signup-tailwind.html` → `templates/auth/signup.html` | `src/main/resources/templates/auth/signup.html` | GET/POST `/signup` |
| `rooms-lobby.html` → `templates/rooms/list.html` | `src/main/resources/templates/rooms/list.html` | GET `/`, `/rooms` |
| `rooms-new-tailwind.html` → `templates/rooms/create.html` | `src/main/resources/templates/rooms/create.html` | GET `/rooms/new`, POST `/rooms` |
| `rooms-317-access-tailwind.html` → `templates/rooms/access.html` | `src/main/resources/templates/rooms/access.html` | GET `/rooms/{roomId}`, POST `/rooms/{roomId}/access` |
| `rooms-314-host-tailwind.html` → `templates/rooms/detail.html` | `src/main/resources/templates/rooms/detail.html` | GET `/rooms/{roomId}` |
| `users-42-profile-tailwind.html` → `templates/users/detail.html` | `src/main/resources/templates/users/detail.html` | GET `/users/{userId}` |
| `templates/fragments/user-menu.html` | `src/main/resources/templates/fragments/user-menu.html` | 공용 조각 |
| `templates/rooms/room-card.html` | `src/main/resources/templates/rooms/room-card.html` | 로비·실시간 카드 조각 |
| `static/css/tailwind.css` | `src/main/resources/static/css/tailwind.css` | 공용 스타일 |
| 샘플 방 UI JavaScript 5개 | 대응하는 `src/main/resources/static/js/` 경로 | 로비·방 UI |

## 유지하는 앱 계약

- 로그인은 `username`, `password`와 CSRF를 사용하고 로그인·로그아웃·가입 완료 안내를 유지합니다.
- 회원가입은 `nickname`, `email`, `password`, `agreement`와 CSRF를 전송합니다. 이용약관과 개인정보 동의를 모두 선택해야 `agreement=true`가 됩니다.
- 방 생성은 `title`, `maxPlayers`, `password`와 기존 서버 검증 및 오류 표시를 사용합니다. 잠금 방은 기존 비밀번호 확인 경로를 유지합니다.
- 방 목록·프로필·잠금 상태·게임 상태는 고정 예시가 아니라 기존 모델과 WebSocket 응답을 표시합니다.
- 참가자·채팅·게임·메모 DOM ID와 스크립트 순서를 유지합니다. 기존 `room-detail.js`가 제공하는 데스크톱 분할 크기 조절·저장 동작을 새 방 화면에도 연결합니다.
- 방 설정 폼, 역할 비공개 시점, 패치 노트 버전과 하루 숨김 fingerprint는 기존 동작을 유지합니다.
- 화면의 Tailwind CSS는 로컬 파일로 제공하며 정적 URL과 화면 이동 URL은 Thymeleaf 경로로 해석됩니다. Google Fonts를 사용할 수 없는 경우 시스템 글꼴로 표시됩니다.

## 검증 기록

2026-10-07 구현 확인:

- `npm --prefix sample run build`, `sync-to-main`, `sync-check`가 성공했고 15개 허용 파일이 앱 경로와 일치합니다.
- `node --test --test-isolation=none test/js/room-list.test.js test/js/chat.test.js` 결과는 49개 통과, 실패 0개입니다.
- JDK 17, 메모리 H2를 사용하는 Spring Boot 서버에서 Chromium 프리뷰를 실행했습니다. 로그인, 회원가입, 로비, 공개·잠금 방 생성, 방 상세, 프로필, 잠금 방 입장 화면을 데스크톱과 모바일 폭으로 확인했습니다. Tailwind CSS 응답은 HTTP 200이었고 로컬 요청 실패와 브라우저 JavaScript 오류는 없었습니다.
- 회원가입 두 필수 동의, 공개·잠금 방 생성, 잘못된 비밀번호 오류와 정상 입장, 도움말 모달, 패치 노트 하루 숨김 저장, 방 카드 표시를 확인했습니다. 데스크톱 분할선을 키보드로 조절했을 때 너비 `50%`와 방별 저장값이 반영되었고 모바일에서는 분할선이 숨겨졌습니다.
- 화면 캡처 23개와 확인 결과 JSON은 `output/test_output/2026-10-07/frontend-migration/`에 있습니다. 외부 Google Fonts는 프리뷰에서 차단해 시스템 폰트 대체 화면을 확인했습니다. 이 과정은 실제 애플리케이션 브라우저 프리뷰이며 Playwright E2E suite를 실행한 것은 아닙니다.
