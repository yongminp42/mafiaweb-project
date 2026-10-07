# PDF UI 매핑·검증 결과

작업일: 2026-10-07. 수정 파일과 산출물은 sample 내부에 있습니다.

PDF 21페이지를 렌더링하여 로그인·가입·로비·빈 목록·패치노트·방 생성·잠금 입장·대기실·게임·프로필·메모·모바일 화면을 비교했습니다. PDF는 디자인 참고 자료로 사용했습니다. 실제 데이터와 게임 규칙이 다른 부분은 현재 서버 계약을 우선했습니다.

## 실행한 확인

| 항목 | 결과와 근거 |
|---|---|
| Tailwind 빌드 | PASS — `npm --prefix sample run build` 종료 코드 0, sample-build.log |
| 수정한 외부 JS 문법 | PASS — room-list.js, room-detail.js에 `node --check` 종료 코드 0 |
| Spring Boot 실제 렌더링 | PASS — 현재 클래스와 sample/templates, sample/static을 연결한 18080 서버 |
| 회원가입·로그인 | PASS — 로컬 합성 계정 가입 후 로그인하여 로비 접근 |
| 방 생성 | PASS — 실제 POST로 방 생성 후 /rooms/1 진입 |
| 준비·채팅·시작 | PASS — 8명 실제 WebSocket 참가, 7/8에서 시작 비활성, 전원 준비 후 역할 확인 단계 진입, 채팅 전송 표시 |
| 직업 메모 | PASS — 실제 모달의 직업 선택 후 저장, 추정 메모는 다른 사용자에게 공개하지 않음 |
| 방 설정·잠금 입장 | PASS — 설정 저장 알림, 잘못된 비밀번호 오류, 올바른 비밀번호로 게임방 진입 |
| 로비 검색·초기화 | PASS — 방장 이름 검색 결과 표시, 없는 검색어 빈 상태 표시, 초기화 후 목록 복구 |
| 프로필 | PASS — 실제 가입일·레벨·0게임 통계·1000 XP 기준 표시 |
| 모바일 | PASS — 390px 로비/게임 DOM에서 가로 넘침 없음, 채팅 위·참가자 2열 배치 확인 |
| 운영 MariaDB | NOT RUN — 로컬 프리뷰는 메모리 H2 사용 |
| Playwright E2E suite | NOT RUN — 별도 실행 요청 없음 |
| 전체 QA / 게임 종료·전 직업·전 오류 조합 | NOT RUN — 이번 작업은 화면 마이그레이션과 해당 흐름 확인 범위 |

## 발견 및 수정한 문제

1. 데모 계정 자동 입력, 고정 방/통계와 강제 오류를 실제 서버 모델로 교체했습니다.
2. 방 생성 JavaScript 배열을 Thymeleaf가 식으로 해석하여 응답이 끊겼습니다. 관측: current-server.log의 TemplateInputException 및 불완전 생성 화면. 일반 스크립트의 인라인 해석을 끄고, 서버 역할·단계 메타데이터 스크립트만 javascript 인라인으로 유지했습니다. 수정 후 실제 방 생성과 한글 단계·역할 표시에 성공했습니다. 원인 판단 신뢰도: 높음.
3. 이전 패키징 JAR와 현재 회원가입 소스의 필드 계약이 달랐습니다. 이전 서버 로그를 보존하고 현재 컴파일된 애플리케이션 클래스로 프리뷰를 교체했습니다. 원인 판단 신뢰도: 높음.
4. PDF의 예시 제목 길이·닉네임 길이·XP·역할 표시를 현재 애플리케이션 계약으로 맞췄습니다. 제목/닉네임 검증 규칙과 비공개 역할은 디자인 차이로 남깁니다.

PDF와 픽셀 단위 완전 일치를 주장하지 않습니다. 실제 참가자·채널·게임 단계에 따른 UI를 보존했고, 주 레이아웃·색상·카드·인증 분할 화면·모바일 순서를 육안 비교하여 조정했습니다. 현재 게임 모듈과 WebJar는 애플리케이션 리소스를 함께 사용합니다.

## 산출물

- login.png, signup.png, room-create.png, profile.png
- lobby.png, lobby-mobile.png, lobby-empty.png
- room-waiting.png, room-playing.png, room-playing-mobile.png, role-dialog.png
- pdf-overview.png, pdf-01.png부터 pdf-21.png, pdf-text.txt
- sample-build.log, build.log, room-list-test.log, 서버 로그

build.log와 room-list-test.log는 작업 초반의 현재 애플리케이션 빌드 및 관련 기존 11개 JS 테스트 실행 증거입니다. 최종 sample 검증과 별개로 구분합니다. 최초 오류 로그는 수정 이후 성공 결과로 덮어쓰지 않았습니다. 프리뷰 DB는 메모리 전용이며 서버 종료 시 폐기됩니다.
