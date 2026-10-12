# SOL 작업 지시: 8인 야간 결과 및 historical stage gate 실패 분석·수정

> 과거 실행을 기록한 문서다. 현재 프로필은 기능 중심 core 시나리오만 실행하며 별도 UI 시각검사 단계는 없다. 이 문서를 현재 실행 절차로 사용하지 않는다.

아래 지시 전체를 작업 대상으로 사용한다.

## 목표

2026-10-05 Regression(QA 프로필 2) 실행 `qa-20261005-171927-164`에서 관찰된 브라우저 실패와 historical stage gate의 원인을 기존 증거와 현재 코드로 분리해 확인한다.

1. 8인 흐름에서 DAY 페이즈와 타이머 동기화 후 경찰의 `#nightResultPanel`이 hidden으로 남은 원인
2. 위 core 실패 때문에 historical visual stage가 `NOT RUN`으로 기록된 gate 경로

원인이 확인된 앱 또는 테스트 결함만 최소 수정한다. 원인을 입증하지 못하면 임의 패치를 하지 말고 미확정 근거와 다음에 필요한 증거를 보고한다. Assertion, 비디오 기준 또는 gate를 낮춰 실패를 숨기지 않는다.

## 실행 제한

- 이번 작업에서는 Smoke, Regression, Full 등 QA 프로필을 실행하지 않는다. 특히 사용자가 Full 프로필 실행을 금지했으므로 Full QA를 시작하지 않는다.
- Playwright E2E, 전체 브라우저 시나리오, 애플리케이션 서버 기동, DB 접속·변경, 테스트 계정 생성·정리를 하지 않는다.
- 기존 산출물만으로 먼저 분석한다. 코드 변경이 필요하면 변경 파일에 직접 연관된 비-E2E JavaScript/Java 단위 검증만 실행한다. 검증 명령은 현재 `package.json`, Gradle 설정과 프로젝트 지침에서 확인한다.
- 수정한 JavaScript/Java의 필수 관련 검증을 이 제한 안에서 실행할 수 없으면 임의로 PASS 처리하지 말고 `NOT RUN` 또는 환경 차단 시 `BLOCKED`로 보고한다. 별도 E2E 재현이 필요하면 지금 실행하지 말고 후속 필요사항으로 적는다.
- Playwright 내장 녹화 규칙은 유지한다. 외부 FFmpeg/FFprobe, 화면 녹화, 대체 녹화기를 실행하거나 추가하지 않는다.

## 먼저 읽을 자료

1. `AGENTS.md`와 `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md`
2. 기존 한국어 QA 보고서:
   `output/test_output/2026-10-05/qa-run-qa-20261005-171927-164/MAFIAGAME_QA_REPORT_2026-10-05_qa-20261005-171927-164.md`
3. 단계별 구조화 결과:
   `output/test_output/2026-10-05/qa-run-qa-20261005-171927-164/qa-stage-results.json`
4. 필수 core 결과:
   - `output/test_output/2026-10-05/playwright-qa-20261005-171927-164/core/results.json`
   - 해당 실행의 `playwright-core-result-gate.json`, `playwright-core.log`, 영상 sidecar JSON 및 video gate JSON
5. 8인 오류 자료:
   `output/test_output/2026-10-05/playwright-qa-20261005-171927-164/core/mafia-mvp-MVP-8인-핵심-게임-흐름-인증부터-한-사이클까지-동기화-검증/error-context.md`
6. 현재 구현과 관련 테스트:
   - `test/e2e/mafia-mvp.spec.js` (읽기 전용 분석; 이번 작업에서 E2E 실행 금지)
   - `src/main/resources/static/js/room-list.js`
   - `src/main/resources/static/js/room-connection.js`
   - `src/main/resources/static/js/room-state.js`
   - `src/main/resources/static/js/room-game-ui.js`
   - 관련 STOMP/controller/DTO/server service 코드와 기존 JavaScript·Java 단위 테스트

보고서 요약을 그대로 원인으로 채택하지 말고 원본 JSON, 오류 문맥, trace의 실제 이벤트와 현행 소스를 대조한다. 기존 QA 결과·영상·로그는 수정하거나 덮어쓰지 않는다.

## 현재까지 입증된 사실과 미확정 사항

### 8인 경찰 야간 조사 결과

- 실패 locator는 경찰 페이지의 `#nightResultPanel`이며 10초 동안 hidden이었다. 오류 스냅샷에서는 게임이 DAY 페이즈이고 경찰 역할이 표시됐다.
- E2E 흐름은 경찰을 포함한 역할별 야간 행동을 제출하고, reconnect 페이지를 reload한 다음 DAY 페이즈와 타이머 동기화를 기다린 뒤 경찰 결과 패널을 확인한다. 기존 trace가 action 접수나 private 결과 전달을 증명한다고 가정하지 않는다.
- `room-game-ui.js`의 `renderNightResult`는 room ID와 `MafiaRoomState.matchesCurrentNightResult(result, sharedState.gameState)` 검증을 통과해야 패널을 표시한다. `room-state.js`의 현재 계약은 같은 게임이며 결과의 phase sequence 바로 다음 DAY/FINISHED 페이즈여야 한다.
- `room-connection.js`는 `/user/queue/night-result`를 구독해 결과를 `renderNightResult`로 넘긴다. 서버의 `RoomGameService` 야간 종료/개인 결과 생성과 `RoomGameMessageService` 전송, STOMP principal 및 queue 구독 경로까지 추적한다.
- 조사 결과를 받아야 할 경찰 action이 서버에서 수락됐는지, 경찰이 생존해 있는지, queue 구독과 principal이 올바른지, 결과 frame이 발송·수신됐는지, payload의 `roomId/gameId/gameNumber/phaseSequence`가 현재 state와 일치했는지 순서대로 구분한다. 기존 자료에 payload/frame이 없으면 전송 실패와 클라이언트 필터링 중 어느 쪽인지 단정하지 않는다.
- 추가 계측이 필요하면 테스트용으로 최소화하고 `output/test_output/YYYY-MM-DD/<test-name>/`에 새 산출물로 남긴다. 자격 증명·쿠키·세션 토큰은 기록하지 않는다. private 조사 결과를 모든 플레이어에게 공개하거나 공개 topic으로 옮기지 않는다.
- Assertion을 제거하거나 야간 결과를 숨기도록 앱 동작을 바꿔 녹색 처리하지 않는다.

### Historical downstream-stage result

- `qa-stage-results.json`은 UI 단계를 `NOT RUN`으로 기록하고 다음 사유를 명시한다: `Shared historical stage gate denied execution: core=FAIL; coreExit=1; verifier=1; coreVideo=BLOCKED; serverHttp=200.`
- 이는 historical visual stage 자체의 실패가 아니다. 서버 HTTP 200이어도 공통 gate가 요구하는 core 실행·검증 통과와 필수 core video 검증을 충족하지 못해 UI 실행을 생략한 결과다.
- 현행 runbook의 gate 구현과 위 구조화 결과를 대조한다. 기존 보고서의 상태를 소급해 바꾸거나 historical visual stage를 강제로 실행하지 않는다.
- 기존 영상이 당시 기준에서 `BLOCKED`였더라도 현재 `AGENTS.md`의 기준으로 다시 평가하는 경우, 새 기준을 충족한 영상의 duration surplus를 실패로 보지 않는다. 영상 길이가 시나리오 측정 구간보다 500ms 넘게 짧을 때만 coverage 실패다. 단, 나머지 WebM/EBML/metadata/frame 검증은 별도로 충족해야 한다. 과거 보고서와 새 정적 재평가는 구분하고 역사적 기록을 덮어쓰지 않는다.

## 수행 절차

1. `git status --short`와 대상 파일의 기존 diff를 확인한다. 사용자가 만든 미커밋 작업을 보존하고 무관한 파일은 수정하지 않는다. commit/reset/revert/checkout/restore/clean/push는 하지 않는다.
2. 위 증거를 읽어 8인 사례와 historical stage gate를 `관찰 사실 → 현재 코드 계약 → 확인된 최초 원인 또는 미확정` 순서로 분석한다. UI `NOT RUN` gate는 독립적으로 설명한다.
3. 수정 전에 실패별 원인 분류표를 작성한다: `QA 실행기 / E2E 테스트 / 애플리케이션 JavaScript / 서버 Java·메시징 / 환경·증거 부족`. 증거 없는 분류는 “미확정”으로 표시한다.
4. 확인된 결함만 최소 수정한다. 동작 계약과 개인정보 경계를 유지하고, 기존 테스트 구조와 디렉터리 구조를 보존한다. QA gate·기준·시나리오 요구사항을 완화하지 않는다.
5. 변경 파일에 직접 연결된 비-E2E JavaScript/Java 검증만 수행한다. 실행한 명령과 실제 콘솔 결과를 확인한다. E2E 재현이 필요한 부분은 이번 제한 때문에 `NOT RUN`으로 남기며, 정적 분석만으로 수정이 완전히 검증됐다고 표현하지 않는다.
6. 새 분석 보고서나 검증 산출물을 만들면 고정한 현재 날짜와 새 실행 ID를 사용해 `output/test_output/YYYY-MM-DD/<test-name>/` 아래 기록한다. 이전 보고서와 evidence는 보존한다.

## 완료 보고 형식

한국어로 다음 항목을 보고한다.

1. **결론** — 8인과 historical stage gate의 원인 확정 여부
2. **원인 분류** — QA 스크립트 / 테스트 코드 / 메인 소스 / 서버 전달 / 증거 부족 중 근거와 함께 분류
3. **수정** — 실제 변경 파일과 변경 이유, 또는 미수정 사유
4. **검증** — 실행한 비-E2E 명령과 결과; 실행하지 않은 QA/E2E/환경은 `NOT RUN` 또는 `BLOCKED`
5. **후속 확인** — 별도 승인/요청이 있어야 가능한 E2E 재현 사항

PASS를 선언할 때는 실제 관련 명령 결과가 있어야 한다. 정적 분석, suite 등록, 기존 실행의 UI `NOT RUN`을 테스트 통과로 표현하지 않는다.
