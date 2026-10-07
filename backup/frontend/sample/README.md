# PDF UI 마이그레이션 샘플

수정 범위는 이 `sample` 폴더입니다. 현재 애플리케이션의 컨트롤러·DB·게임 로직에는 적용하지 않았습니다. HTML + 로컬 Tailwind CSS + Thymeleaf 바인딩으로 구성했습니다.

## 라우트 매핑

| 편집 원본 | 생성되는 템플릿 | 실제 라우트 |
|---|---|---|
| login-tailwind.html | templates/auth/login.html | GET/POST /login |
| signup-tailwind.html | templates/auth/signup.html | GET/POST /signup |
| rooms-lobby.html | templates/rooms/list.html | GET /rooms |
| rooms-new-tailwind.html | templates/rooms/create.html | GET /rooms/new, POST /rooms |
| rooms-317-access-tailwind.html | templates/rooms/access.html | 잠금 방 GET /rooms/{id}, 비밀번호 POST /rooms/{id}/access |
| rooms-314-host-tailwind.html | templates/rooms/detail.html | /rooms/{id} |
| users-42-profile-tailwind.html | templates/users/detail.html | /users/{id} |

파일명의 숫자는 원래 샘플 이름입니다. 렌더링되는 URL·사용자·방 정보는 서버 모델을 사용합니다. `templates/rooms/room-card.html`, 방 대화상자, 사용자 메뉴는 별도 프래그먼트입니다.

## 빌드와 적용 방식

저장소 루트에서 `npm --prefix sample ci`, `npm --prefix sample run build`를 실행합니다. 빌드는 원본 HTML을 위 경로로 복사하고 `static/css/tailwind.css`를 생성합니다. `templates`의 생성된 일곱 페이지를 직접 수정하면 다음 빌드에서 덮어씁니다.

현재 서버에 연결할 때 템플릿 prefix를 `file:./sample/templates/`로 지정하고, 정적 리소스 경로를 `file:./sample/static/,classpath:/static/,classpath:/META-INF/resources/` 순서로 지정합니다. 원래 게임 JS·CSS와 WebJar는 기존 서버에서 제공됩니다. 서버 클래스나 의존성을 이 샘플에 별도로 구현하지 않았습니다.

## 현재 프로젝트와 맞춘 계약

- 실제 POST URL, CSRF, 서버 오류·알림, 사용자 메뉴, 방장 권한, 준비·채팅·게임·메모 DOM ID를 연결했습니다.
- 임의 로그인 정보·고정 방 목록·고정 프로필 통계·강제 오류 상태를 실제 모델로 교체했습니다.
- 방 제목 2–100자, 인원 4–8명, 닉네임 2–30자, 비밀번호 8자 이상·UTF-8 72바이트 이하 등 현재 검증 기준을 사용합니다.
- 회원가입 동의는 두 필수 동의를 모두 선택했을 때 서버의 `agreement` 필드에 반영됩니다. 현재 애플리케이션 약관·개인정보 내용을 사용합니다.
- PDF의 색상·간격·카드·모달·인증 화면과 모바일 순서를 적용했습니다. PDF의 예시 통계·전체 역할 공개는 실제 데이터·역할 비공개 규칙으로 대체했습니다. 레벨 진행은 현재 1000 XP 규칙을 따릅니다.
- Bootstrap CSS를 요구하지 않습니다. 기존 모달·드롭다운 컨트롤러를 위해 Bootstrap JS와 Tailwind 호환 스타일을 사용합니다.
- 외부 Google Fonts 연결이 실패하면 시스템 sans-serif/monospace로 표시됩니다.

## 실제 화면 검증

2026-10-07 현재 프로젝트의 실제 Spring Boot 클래스에 이 샘플 템플릿과 정적 리소스를 연결했습니다. MariaDB 대신 메모리 H2로 로컬 서버 렌더링을 확인했습니다. 합성 계정으로 회원가입·로그인·방 생성·준비·채팅·8명 게임 시작·역할 확인·직업 메모·방 설정·잠금 방 정상/오류 입장을 확인했습니다. Playwright E2E suite와 운영 DB 검증은 실행하지 않았습니다.

프리뷰·빌드 로그·상세 확인 결과는 `preview/2026-10-07/pdf-ui-migration/`에 있습니다. 최초 발견된 템플릿 파싱 오류 로그도 보존했으며, 해당 오류 수정 후 생성 화면과 실제 방 생성을 확인했습니다. 프리뷰 서버는 검증 후 종료합니다.
