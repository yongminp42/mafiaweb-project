# SOL 작업 지시: QA 프로필 3 실패 심층 분석 및 수정

## UI design reference

For any UI repair, use the images and PDF files under the repository-root `design/` directory as the design reference. Inspect the matching page, state, and viewport before editing. Compare conflicting visual assertions with those references and the actual server-rendered page to distinguish application defects from outdated visual expectations. Record image paths and PDF paths/page numbers in the Korean report. Preserve functional behavior, required cases, timing, scope, and video gates; do not change UI merely to satisfy an outdated expectation. If a matching reference is missing or references conflict, ask the user before choosing a design. This policy follows AGENTS.md and the shared choices 1-6 QA policy.

이 문서는 2026-10-05 실패에 대한 별도 수정 작업 지시다. 일반 QA 프로필 3 실행만으로 앱 수정 권한이 생기지 않으며, 현재 실행에는 공통 QA 스크립트와 프로필 정책을 적용한다. 검사 전에 `node scripts/qa/inspect-environment.mjs`로 Windows/Linux 개발환경을 확인한다.

아래 경로는 저장소 루트에 대한 상대 경로다. 이전 실행의 산출물이 없으면 재현 자료 부재를 기록하고 현재 실행 결과로 대체하지 않는다.

## 목표

2026-10-05 Full(QA 프로필 3) 재실행에서 실패한 브라우저 시나리오를 원자료와 현재 코드로 독립 검증하고, 원인이 확인된 앱 결함과 테스트·증거 수집 결함을 각각 올바른 위치에서 수정한다. 수정 후 관련 회귀 검증과 Full QA를 실행하고 한국어 결과 보고서를 남긴다. 실패를 숨기거나 검증 기준을 낮춰 PASS로 바꾸지 않는다.

## 먼저 읽을 자료

1. `AGENTS.md`와 `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md`의 실행·녹화·정리 규칙
2. 실행 보고서:
   `output/test_output/2026-10-05/qa-run-qa-20261005-113733-106/MAFIAGAME_QA_REPORT_2026-10-05_qa-20261005-113733-106.md`
3. 보정 Full 실행의 구조화 결과와 gate:
   - `output/test_output/2026-10-05/playwright-qa-20261005-123146-108/core/results.json`
   - `output/test_output/2026-10-05/qa-run-qa-20261005-123146-108/playwright-core-result-gate.json`
   - `output/test_output/2026-10-05/qa-run-qa-20261005-123146-108/qa-e2e-lifecycle-result.json`
   - `output/test_output/2026-10-05/playwright-qa-20261005-123146-108/core/` 아래의 실패별 trace 및 부가 결과
4. 영상 증거:
   `output/test_output/2026-10-05/mafia-mvp-test-full-qa-20261005-123146-108/`

보고서의 결론을 그대로 가정하지 말고 Playwright 원결과, trace, validation JSON, 실제 코드와 대조한다. 특히 보고서의 6→5 사례는 표에는 보정 실행 PASS로, 바로 아래 설명에는 보정 실행에서 도달하지 못했다고 적혀 있으므로 구조화 결과의 정확한 식별자와 상태를 기준으로 모순을 확인하고 보고서를 바로잡는다.

## 현재까지 확인된 실행 사실

- 최초 실행 `qa-20261005-113733-106`에서는 trace 수집기가 공개 `/presence`만 모아 초기 private `/presence-snapshot`을 놓쳤다. `test/e2e/mafia-mvp.spec.js`의 수집기는 이후 두 destination을 모두 수집하도록 보정됐고, 보정 실행에서는 4~8인 모두 온라인 기준값 단계를 통과했다. 이 수정은 보존한다.
- 보정 실행 `qa-20261005-123146-108`의 공통 Java 181개, JavaScript 89개, release coverage 16개 항목은 통과했지만 필수 core E2E gate는 7개 중 1개만 통과해 Full은 FAIL이었다. 공통 회귀 PASS를 E2E PASS로 취급하지 않는다.
- 4·5·7·8인 core 사례는 `test/e2e/mafia-mvp.spec.js`의 사망자 카드 `participant-ready === true` 기대에서 실패했다. `src/main/resources/static/js/room-participants-ui.js`는 활성 게임 중 ready class를 제거하며 `test/js/chat.test.js`에도 같은 계약의 회귀 검사가 있다고 보고됐다. 두 자료와 현재 요구사항을 다시 확인한다.
- 6인 core는 지명 단계 제목을 모든 페이지가 표시한 시점에 화면 타이머가 5개 페이지에서 1초, 한 페이지에서 20초로 관찰돼 허용 오차 2초를 넘었다. 현재 UI는 `src/main/resources/static/js/room-game-ui.js`에서 해당 클라이언트의 `sharedState.gameState.phaseEndsAt`과 `Date.now()`로 타이머를 그린다. 보고서만으로 서버 상태 생성과 클라이언트 상태 적용 중 최초 원인은 확정되지 않았다.
- `deadline/reconnect` 사례는 의도적으로 Mafia 및 Spy 페이지를 닫은 뒤 `test/e2e/page-video.js`가 녹화 페이지도 닫혔다며 finalizer에서 실패했다. `reconnect-grace-result.png`와 필수 WebM이 없어서 기능 결과는 미확정이다.
- lifecycle gate는 `captureSource`가 companion `.webm.validation.json`에 있는데 다른 `core-video-validation.json`에서 찾는 것으로 보고됐다. 실제 산출물 스키마와 gate 입력을 확인해 수정한다.
- UI suite는 core 필수 실패 때문에 `NOT RUN`이다. 이번 수정 후에도 core 실패가 남으면 UI suite를 강제로 실행하거나 PASS로 기록하지 않는다.

## 작업 순서

### 1. 작업 트리와 증거 보존

- 수정 전에 `git status`와 관련 파일의 현재 diff를 확인한다. 작업 트리에는 사용자가 만든 대량의 미커밋 변경이 있으므로 무관한 수정은 건드리거나 되돌리지 않는다.
- `git reset`, `checkout`, `restore`, `clean`, 기존 QA 산출물 덮어쓰기, 임의 커밋은 하지 않는다. 새 검증 산출물은 QA 문서 규칙대로 고정한 날짜와 고유 run ID 아래 저장한다.
- 실패한 테스트의 원결과 JSON, trace, 기존 WebM 및 validation JSON을 보존한다. 기존 실행 ID의 산출물을 다시 사용하거나 덮어쓰지 않는다.

### 2. 6인 지명 타이머 불일치 원인 확정

`test/e2e/mafia-mvp.spec.js`의 `assertTimersAreSynchronized` 실패 trace를 열어 최소한 다음 값을 모든 플레이어 페이지에서 동일 관측 시점에 수집한다.

- `gameId`, `gameNumber`, `phase`, `phaseSequence`, `phaseEndsAt`, `remainingSeconds`
- 해당 상태가 각 페이지에 도착한 시각과 순서, 마지막으로 적용된 WebSocket game-state 메시지
- DOM의 phase 제목과 `#gameTimer` 표시, 페이지별 `Date.now()`

`src/main/resources/static/js/room-state.js`의 `isNewerGameState`, `room-game-ui.js`의 상태 적용/phase 전환, 서버의 `RoomGameService` phase 전환·메시지 생성 경로를 따라간다. 동일 phase/sequence에서 서버 payload deadline이 다른지, 서버 값은 같은데 한 브라우저가 오래된 payload를 적용·보유하는지, DOM 제목과 gameState가 서로 다른 세대인지 구분한다. 비교 가능한 per-page 증거를 새 trace/JSON으로 남긴다.

근거가 확인된 최초 원인만 최소 변경으로 수정한다. 오래된 상태를 최신으로 덮어쓰는 임의 우회, deadline을 클라이언트에서 재작성하는 방식, 타이머 assertion 완화로 문제를 숨기지 않는다. 서버가 원인이면 관련 Java 회귀를, 상태 순서/반영이 원인이면 관련 JS 회귀와 실제 6인 E2E를 보강한다. 재현되지 않으면 추측성 앱 패치를 만들지 말고 증거와 차단 사유를 기록한다.

### 3. 사망자 카드 assertion 정합화

- 게임 중 `participant-ready`의 의도된 계약을 UI 코드, 기존 JS 회귀, 제품 요구사항에서 확인한다.
- 의도된 계약이 보고서에 기록된 대로 활성 게임/사망 카드에서 ready class가 없다는 것이라면 E2E의 잘못된 `true` 기대를 바로잡고, dead 상태·표시 문구·ready class 부재 등 실제 요구사항을 검사한다.
- 제품 요구사항이 반대라면 기존 UI와 JS 회귀를 포함해 요구사항을 먼저 증거로 확정하고 일관되게 수정한다. 단지 E2E를 통과시키려고 UI 동작을 바꾸지 않는다.
- 최소 네 인원 사례 모두에서 동일한 검사 지점 이후의 전체 흐름이 통과하는지 확인한다.

### 4. deadline/reconnect 영상 수명과 시나리오 결과 분리

- `test/e2e/mafia-mvp.spec.js`에서 역할상 닫힐 수 있는 페이지와 `hostVideo` 소유 페이지, Playwright `BrowserContext`의 수명 관계를 분석한다.
- 테스트가 실제로 reconnect-grace 검증에 실패했는지, 아니면 finally의 녹화 예외가 앞선 실패를 가렸는지 분리한다. 검증 스크린샷/trace가 결과를 판별하기 전에 사라지지 않도록 정리 순서를 구성한다.
- 녹화는 프로젝트 지침대로 Playwright 내장 `recordVideo`만 사용한다. FFmpeg/FFprobe 직접 호출, 화면/데스크톱 녹화, 대체 캡처 경로를 추가하거나 사용하지 않는다.
- 닫히지 않는 실제 시나리오 페이지에서 시작부터 결과까지 필수 시나리오 전체가 기록되도록 설계한다. 필요한 모든 수동 생성 context의 `recordVideo`, context 종료, WebM 저장, sidecar 생성, 재생·프레임 검증, 경과 시간 검증을 보존한다. 닫힌 페이지의 짧은 영상을 전체 시나리오 영상인 것처럼 PASS 처리하지 않는다.
- 의도적 페이지 종료가 Playwright video API와 context 종료에 어떤 영향을 주는지 작고 격리된 검증으로 확인한 뒤 최소 수정한다. 녹화 실패는 `BLOCKED`, 기능 미실행은 `NOT RUN`으로 정확히 기록한다.

### 5. 영상 집계 gate 스키마 정합화

- core video producer가 기록하는 JSON과 lifecycle gate가 읽는 JSON의 실제 필드/경로를 비교한다.
- `captureSource`, status, 저장 경로, 파일 존재, EBML, 재생시간·크기·해상도·decoded frame 검증이 같은 산출물 계약을 사용하도록 producer와 consumer 중 필요한 곳만 수정한다.
- fixture 또는 기존 QA helper 회귀를 추가해 companion sidecar 스키마와 누락/잘못된 값도 검출한다. 실제 WebM 검증을 건너뛰면서 gate만 녹색으로 바꾸지 않는다.

### 6. QA 보고서 사실 정합화

- 구조화 결과로 6→5의 정확한 실행/통과 여부를 확인해 표와 서술을 일치시킨다.
- 새 수정 실행 결과가 나오면 같은 한국어 QA 보고서 규칙으로 새 고유 run 결과를 작성한다. 최초/보정 실행의 기존 기록은 보존한다.
- Java/JS 회귀, 필수 E2E 식별자별 PASS/FAIL/SKIPPED/INTERRUPTED/MISSING, 영상 증거, 미실행 UI, cleanup을 구분한다. 실행하지 않은 것을 PASS로 선언하지 않는다.

### 7. 검증 및 종료 조건

- 관련 JavaScript/Java 수정은 AGENTS.md의 검증 규칙에 따라 관련 Gradle 및 JS 회귀 명령을 실제 실행하고 출력·로그를 확인한다.
- 사용자가 요청한 QA 프로필 3 재실행은 `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md` 전체 절차를 따른다. DB는 실제 대상 주소/포트/스키마로 인증된 읽기 전용 `SELECT 1`을 확인하고, 권한 차단을 서비스 중지로 오인하거나 ACL/방화벽을 변경하지 않는다.
- Full의 필수 core 사례와 필수 WebM 각각의 정확한 식별자/구조화 결과를 확인한다. Core 또는 필수 영상이 실패/차단이면 UI suite를 시작하지 않는다. Core 전부와 필수 영상이 통과한 뒤에만 절차에 따라 UI suite를 실행한다.
- 실행에서 시작한 Spring Boot PID와 Gradle 트리만 공통 `finally` 정리로 종료하고 포트 해제를 확인한다. 기존/식별 불가 프로세스를 종료하지 않는다. 이번 테스트 계정만 정리하고 실행 후 0개 여부를 보고한다.
- 완료 조건은 (a) 타이머 불일치가 증거 기반 수정으로 재현되지 않음, (b) 사망 카드 검증이 의도된 계약과 일치, (c) deadline/reconnect 기능 결과와 필수 전체 WebM 검증이 분리되어 유효함, (d) video lifecycle gate가 실제 산출물을 정확히 판정, (e) 보고서와 구조화 결과가 서로 일치함이다. 환경 차단이나 재현 불능 항목은 명확히 `BLOCKED`/`NOT RUN`으로 남긴다.

## 최종 응답 형식

한국어로 아래 항목을 간결하게 보고한다.

1. 원인별로 앱 결함 / E2E 결함 / QA 집계 결함을 구분한 분석
2. 수정한 파일과 각 수정의 이유
3. 실행한 명령과 실제 결과, 실패·차단·미실행 범위
4. 새 QA 보고서와 산출물의 절대 경로
5. 남은 위험 또는 아직 확정하지 못한 원인
