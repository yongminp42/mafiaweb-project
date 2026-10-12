# `sample` 프런트엔드 교체 계획서

## 목적과 범위

`sample`의 새 화면을 실제 Spring Boot 앱이 제공하는 `src/main/resources/templates`와 `src/main/resources/static`에 반영한다. 화면과 정적 리소스를 교체하되 컨트롤러 라우트, 모델 속성, 폼 파라미터, 인증·CSRF, DB, WebSocket 게임 동작은 유지한다. 현재 단계는 계획 작성이며 애플리케이션 코드는 변경하지 않는다.

작업은 현재 체크아웃된 `codex_dev`에서 진행한다. 기존 `backup/` 삭제와 `backup_front.zip` 생성은 별도의 작업 변경 사항이므로 보존하고, 향후 구현 시 프런트엔드 변경만 선별해 다룬다.

## 현재 파일 비교

### 템플릿

`sample/templates`와 `src/main/resources/templates`에는 각각 11개 파일이 있다. 이 중 9개가 서로 다르며, 다음 두 파일은 현재 내용이 같다.

- `rooms/fragments/room-dialogs.html`
- `rooms/room-card-fragment.html`

일곱 개 화면 원본과 생성 템플릿의 매핑은 다음과 같다.

| `sample` 원본 | 생성 템플릿 및 적용 대상 | 서버 라우트 |
|---|---|---|
| `login-tailwind.html` | `templates/auth/login.html` | `GET/POST /login` |
| `signup-tailwind.html` | `templates/auth/signup.html` | `GET/POST /signup` |
| `rooms-lobby.html` | `templates/rooms/list.html` | `GET /`, `GET /rooms` |
| `rooms-new-tailwind.html` | `templates/rooms/create.html` | `GET /rooms/new`, `POST /rooms` |
| `rooms-317-access-tailwind.html` | `templates/rooms/access.html` | 잠금 방 `GET /rooms/{roomId}`, `POST /rooms/{roomId}/access` |
| `rooms-314-host-tailwind.html` | `templates/rooms/detail.html` | `GET /rooms/{roomId}` |
| `users-42-profile-tailwind.html` | `templates/users/detail.html` | `GET /users/{userId}` |

공용 조각 중 `fragments/user-menu.html`과 `rooms/room-card.html`도 샘플 버전으로 교체한다. 동일한 두 템플릿은 무조건 덮어쓰지 않고, 구현 시 다시 비교해 차이가 생긴 경우에만 반영한다.

### CSS와 JavaScript

- `sample/static/css/tailwind-source.css`와 생성물 `tailwind.css`가 있다. 앱에는 `src/main/resources/static/css/tailwind.css`를 추가해야 한다.
- 앱의 `app.css`와 `room-detail.css`는 샘플의 방 생성·상세 화면에서도 참조하므로 CSS 디렉토리를 통째로 교체하거나 두 파일을 삭제하지 않는다. 화면별 CSS 로드 순서와 겹치는 규칙을 실제 렌더링으로 확인한다.
- 샘플 JS에는 앱과 내용이 다른 공용 파일 4개(`room-chat-ui.js`, `room-game-ui.js`, `room-list.js`, `room-participants-ui.js`)와 신규 파일 `room-mobile-layout.js`가 있다.
- 앱에만 있는 `chat.js`, `room-chat.js`, `room-connection.js`, `room-detail.js`, `room-state.js`, `stomp-client.js`, `user-level.js`는 유지한다. 정적 JS 디렉토리를 샘플 것으로 통째로 바꾸지 않는다.
- 샘플은 Bootstrap CSS 없이 Bootstrap JS 기반 모달·드롭다운 동작을 사용한다. 기존 WebJar 스크립트와 폼 호환 스타일을 확인하고 필요한 의존성을 제거하지 않는다.

### 생성 절차와 URL

`npm --prefix sample run build`는 일곱 HTML 원본에서 `sample/templates`를 생성하고 Tailwind CSS를 `sample/static/css/tailwind.css`로 빌드한다. 이 출력은 앱의 classpath 디렉토리가 아니므로 `src/main`에 반영하는 명시적인 동기화 단계가 필요하다.

샘플 템플릿 일부는 `/css/...`, `/js/...` 절대 경로를 사용한다. 구현 시 정적 리소스 참조를 Thymeleaf의 `@{...}` 방식으로 맞춰 컨텍스트 경로가 있는 배포에서도 올바르게 해석되는지 확인한다. 샘플 화면의 외부 Google Fonts 요청과 시스템 폰트 대체 동작도 확인한다.

## 기존 기능 유지와 샘플에서 바뀌는 부분

화면 교체는 기존 기능을 걷어내는 작업이 아니다. 아래의 유지 항목은 마이그레이션 완료 조건으로 본다. 바뀌는 항목은 샘플이 의도한 화면·사용 흐름이며 서버 계약을 변경하지 않는다.

| 화면 | 기존 화면에서 유지할 기능 | 샘플 적용으로 바뀌거나 추가되는 부분 |
|---|---|---|
| 로그인 | 이메일·비밀번호 POST 로그인, CSRF, 로그인 실패·로그아웃·가입 완료 안내, 회원가입 이동 | 분할형 인증 화면, 문구·색상·입력 UI 재구성, 비밀번호 표시 토글. 샘플은 안내를 URL query를 읽어 표시하므로 세 가지 query 안내가 모두 계속 표시되는지 확인 |
| 회원가입 | 닉네임·이메일·비밀번호·비밀번호 확인, 기존 길이 제한, 비밀번호 일치 확인, 서버 오류와 입력값 보존, CSRF, 실제 약관·개인정보 안내 내용 | 두 개의 필수 동의 체크박스를 하나의 정책 모달 안에서 안내하고, 둘 다 선택될 때만 서버의 `agreement=true`로 집계. 필드별 오류 표시와 비밀번호 표시 토글을 추가. 약관 본문은 현재 내용을 유지하고 표시 방식만 합침 |
| 로비 | 서버가 만든 방 목록·온라인 수, 방 상태·인원·잠금 정보, 방 입장·생성, 제목 검색, 상태 필터, 패치 노트와 오늘 하루 숨김 동작 | 목록을 반응형 카드형 화면으로 재배치. 검색을 방 제목뿐 아니라 방장 이름까지 확장하고 전체/대기/진행 필터 칩과 검색 초기화·빈 결과 안내를 추가. 패치 노트의 내용·버전·숨김 동작은 바꾸지 않음 |
| 방 생성 | 제목 2–100자, 인원 4–8명, 공개/비밀번호 방 선택, 비밀번호 4–20자, 서버 검증·오류 및 실패 시 입력 상태 보존, 취소, CSRF | 인원 선택을 카드형 컨트롤로 표시하고 기존 공개/비공개 체크박스를 접근 가능한 스위치 UI로 변경. 비밀번호 표시, 안내·오류 표시와 레이아웃을 개선하되 `password` 전송과 공개/잠금 의미는 유지 |
| 잠금 방 입장 | 방 제목, 비밀번호 POST와 CSRF, 잘못된 비밀번호 오류, 성공 시 같은 방으로 진입, 로비 복귀 | 잠금 화면을 새 스타일로 바꾸고 방장·현재 인원·최대 인원·진행 상태를 추가 표시. 잠금 검증이나 입장 권한은 변경하지 않음 |
| 방 상세·게임 | 방 상태·정원·참가자·준비 상태의 실시간 갱신, 방장 전용 설정과 게임 시작, 도움말·설정 모달, 투표·처형·밤 행동·게임 결과, 역할 공개 시점, 채팅 채널·연결 상태·전송, 알림 및 WebSocket 흐름을 유지 | 참가자·게임·채팅 패널을 새 반응형 레이아웃으로 구성하고 모바일에서 방 도구 위치를 조정. 행동 제목·설명과 선택 취소 버튼을 추가. 기존 게임 동작과 역할 비공개 규칙은 유지 |
| 사용자 프로필 | 아바타, 닉네임, 소개, 가입일, 총 게임·승·패, 레벨·경험치·진행 막대, 실제 사용자 데이터 | 통계 카드와 경험치 영역을 새 디자인으로 재배치하고 승률을 추가 표시. 샘플 기본 문구·숫자는 Thymeleaf의 실제 모델값으로 대체 |
| 사용자 메뉴 | 비로그인 상태의 로그인·가입, 로그인 상태의 마이페이지·로그아웃 POST와 CSRF | 기존 메뉴 동작을 유지하면서 버튼과 드롭다운 스타일을 새 화면에 맞춤 |
| 로비 방 카드 | 방 제목·방장·잠금 여부·현재/최대 인원·진행 상태와 입장 링크 | 행형 목록을 반응형 카드/행으로 재구성하고 잠금·상태·방장 표시를 정리. 기존 순번 표시는 빠지며, 방 제목·방장 검색 및 필터로 탐색 기능을 보완 |

### 교체 시 발견된 기능 차이와 필수 처리

- 기존 `rooms/detail.html`에는 `#roomSplitter`가 있어 데스크톱에서 참가자 패널과 채팅 패널 너비를 마우스·키보드로 조절하고 방별 너비를 `localStorage`에 기억한다. 샘플 상세 화면에는 이 요소가 없고, 기존 `room-detail.js`는 요소가 없으면 즉시 종료한다. 새 모바일 레이아웃 스크립트는 이 조절 기능을 대체하지 않는다. 따라서 데스크톱 분할 조절과 저장 기능은 새 화면에 다시 연결하고, 모바일에서는 샘플의 세로형 레이아웃을 적용한다.
- 기존 회원가입은 약관과 개인정보 안내를 별도 모달로 열고 한 개의 동의 입력을 보낸다. 샘플은 한 모달에서 두 내용을 보여 주고 개별 체크박스를 둔다. 서버가 받는 `agreement`는 두 체크 모두 선택된 경우에만 `true`가 되게 하며, 서버 검증을 계속 최종 기준으로 둔다.
- 기존 패치 노트의 하루 숨김 fingerprint와 버전 문구는 UI 마이그레이션 범위에 포함하지 않는다. 새 로비의 모달·상세보기 연결만 기존 동작에 맞춰 유지한다.
- 샘플 화면의 모든 숫자·계정·방 예시는 정적 값으로 굳히지 않는다. 프로필, 방 목록, 잠금 방, 게임 상태는 기존 컨트롤러 모델과 실시간 응답을 표시한다.

## 구현 순서

### 1. 사전 기준선 확인

- `codex_dev`와 작업 트리 상태를 확인하고, 현재 화면 파일 및 테스트·브라우저 프리뷰 결과를 기준선으로 기록한다.
- `backup/` 삭제와 `backup_front.zip`은 기존 사용자 변경으로 취급한다. `git add .`, 전체 작업 트리 복원, 광범위한 reset으로 이 변경을 섞거나 되돌리지 않는다.
- 라우트, 컨트롤러 모델 속성, 폼 파라미터, CSRF 필드, Thymeleaf fragment 참조, JS가 조회하는 DOM ID·data 속성을 샘플과 대조한다.

### 2. 샘플 산출물 생성과 동기화 자동화

- `npm --prefix sample ci`와 `npm --prefix sample run build`로 잠금 파일 기준의 의존성과 생성물을 확인한다.
- 생성된 일곱 화면을 `src/main/resources/templates`의 대응 경로로 복사하고, 변경된 `user-menu.html`, `room-card.html`을 반영한다.
- 반복 적용 시 사람이 수동 복사하지 않도록 허용 목록만 처리하는 `sync-to-main` 스크립트나 동등한 명시적 절차를 둔다. 동기화 범위는 템플릿 매핑, `tailwind.css`, 샘플 JS 5개로 제한한다.
- 빌드와 동기화 명령 및 각 원본·출력 경로를 `sample/README.md`에 기록한다. 빌드 산출물과 원본 HTML을 구분하고, 생성 템플릿을 직접 수정하면 다음 빌드에서 덮어써질 수 있음을 명시한다.

### 3. 템플릿과 정적 리소스 반영

- 샘플에서 생성된 템플릿 7개와 공용 조각 2개를 경로 대응에 맞춰 적용한다.
- `tailwind.css`를 앱의 static CSS 경로에 추가하고 템플릿의 링크를 컨텍스트 경로를 고려한 Thymeleaf URL로 정리한다.
- 샘플의 변경된 JS 4개를 반영하고 `room-mobile-layout.js`를 추가한다. 앱 전용 JS 7개는 유지하고 화면의 로드 순서 및 중복 실행 여부를 확인한다.
- 기존 `app.css`, `room-detail.css`, Bootstrap WebJar, Thymeleaf fragment를 제거하지 않는다. 새 화면에서 참조되는 동안 호환성을 확인한다.

### 4. 서버 계약과 상호작용 확인

- 로그인: `POST /login`의 기본 `username`·`password` 필드 및 CSRF 연동을 유지한다.
- 회원가입: `POST /signup`의 `nickname`, `email`, `password`, `agreement`를 유지한다. 두 동의 체크가 모두 선택된 경우에만 서버로 `agreement=true`가 전송되는지 확인한다.
- 방 생성: `POST /rooms`의 `title`, `maxPlayers`, `password`; 오류 반환 시 입력값과 서버 오류가 다시 표시되는지 확인한다.
- 방 입장: `POST /rooms/{roomId}/access`의 `password`, 정상·오류 응답과 잠금 방 접근 흐름을 확인한다.
- 로비와 방 상세: `rooms`, `onlinePlayerCount`, `room`, `roomId`, `nickname`, `userId`, `members`, `isHost`, 게임 역할·페이즈 메타데이터를 사용한다. 카드 fragment, 접속자·채팅·게임 상태 갱신과 DOM 계약을 보존한다.
- 방 설정: 기존 `room-dialogs.html`의 `POST /rooms/{roomId}/settings` 폼과 `maxPlayers`, `passwordEnabled`, `password`를 유지한다.
- 프로필: `/users/{userId}`와 `/users/me/level`을 사용하는 모델 및 레벨 스크립트를 유지한다.
- 모든 POST 폼의 CSRF 토큰, 서버 측 검증, 권한별 버튼 표시, 서버 오류·성공 메시지 동작을 확인한다.
- 위 표의 기존 기능 유지 목록을 화면별 완료 체크리스트로 사용한다. 특히 로그인 query 안내, 회원가입 동의 집계, 방 비밀번호 설정, 패치 노트 하루 숨김, 게임 역할 공개 규칙, 데스크톱 분할 조절·너비 복원을 확인한다.

### 5. 검증과 완료 기준

- Tailwind 생성 및 동기화 명령을 성공적으로 반복 실행할 수 있고, 동기화 후 파일 차이가 허용 목록과 일치한다.
- 변경된 라우트가 실제 Thymeleaf 서버 렌더링에서 CSS·JS 누락이나 템플릿 파싱 오류 없이 열린다. 로그인, 회원가입, 로비, 방 생성, 잠금 방 접근, 방 상세, 사용자 프로필을 데스크톱과 모바일 폭에서 확인한다.
- 서버 계약 체크리스트의 폼 제출, 검증 오류, 모달·드롭다운, 채팅·참가자·게임 UI가 기존 동작을 유지한다.
- 구현 시 Java 또는 JavaScript 변경분에 맞는 Gradle 테스트/빌드를 실행한다. UI 변경은 실제 서버 페이지 브라우저 프리뷰로 확인하며, E2E suite는 별도 명시 요청이 있을 때만 실행한다. 외부 DB가 없어 해당 경로를 검증할 수 없으면 H2 등 허용된 로컬 프리뷰로 범위를 분리하고 미검증 범위를 기록한다.
- 사용하지 않는 CSS/JS 정리는 화면 교체와 별도 diff로 확인한 뒤 수행한다. 교체 과정에서 무관한 백엔드·DB·게임 규칙 변경이 생기지 않는다.

## 주요 위험과 대응

| 위험 | 대응 |
|---|---|
| 새 화면의 DOM ID·클래스가 기존 게임 JS와 어긋남 | 샘플 JS와 앱 전용 JS의 selector·이벤트 계약을 사전 대조하고 실제 방 화면에서 상호작용 확인 |
| Tailwind와 기존 CSS가 충돌하거나 기존 fragment의 Bootstrap 호환성이 깨짐 | 기존 CSS와 WebJar를 보존하고 CSS 로드 순서 및 모달·드롭다운을 브라우저에서 점검 |
| 생성 CSS/템플릿이 `sample`에만 남아 앱에서 사용되지 않음 | 허용 목록 동기화 명령을 추가하고 실제 앱 classpath URL에서 응답 여부 확인 |
| 절대 URL 때문에 컨텍스트 경로 배포에서 정적 파일이 누락됨 | 템플릿 리소스 URL을 Thymeleaf 방식으로 맞추고 경로 검증 |
| 샘플 외부 폰트 요청 실패 | 네트워크 없이도 시스템 폰트로 레이아웃이 유지되는지 확인 |
| 기존 백업 삭제 변경이 마이그레이션 작업에 섞임 | `backup/` 삭제 및 `backup_front.zip`을 별도 변경으로 유지하고, 파일별 선택 작업만 수행 |

## 구현 완료 후 Git 처리

이 계획 자체는 커밋이나 push를 포함하지 않는다. 구현 후에도 프런트엔드 변경 파일만 검토·선별하고, 기존 백업 파일 삭제와 ZIP 추가는 별도로 남긴다. 커밋이나 push는 사용자가 별도로 요청할 때 진행한다.
