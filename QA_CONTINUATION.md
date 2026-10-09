# QA 재개 메모

## 재개 상태

- 선택 프로필: Full Self-Healing, 6번 (`full-self-healing`)
- 기준 범위: Full 전체 프로필
- 통합 수정 한도: 22회
- 이미 사용한 수정: 11회; 남은 한도: 11회
- 마지막 전체 실행: `qafull-20261008-016`, 결과 `FAIL`
- 실패 뒤 정리: 테스트 계정과 실행 서버 모두 `PASS`
- 사용자가 이번 QA를 중지하도록 요청했다. 다음 QA 요청 전까지 추가 테스트·브라우저 사례·재실행을 시작하지 않는다.

## 이번 전체 실행의 실패

8인 핵심 게임 흐름에서 사망한 방장 카드의 낮 배경색 검증이 실패했다.

- 검증 위치: `test/e2e/mafia-mvp.spec.js:1403`
- 기대값: `rgb(238, 240, 242)`
- 실제값: `rgb(255, 255, 255)`
- 같은 계산 상태: `isHost=true`, `isDead=true`, `isNightPhase=false`, `lifeStatus=dead`; 상태 글자색은 죽음 상태의 `rgb(244, 93, 77)`이고 장식 배지는 `none`
- 실패한 필수 사례 전까지 4·5·6·7인 핵심 흐름은 모두 통과했고 각 영상도 검증됐다.
- `--max-failures=1`로 두 Full 확장 사례는 `NOT RUN`; core 실패 gate 때문에 UI suite와 UI 영상도 `NOT RUN`이다.
- 테스트 계정 30개 삭제·잔여 0개, 실행 서버 프로세스 종료·포트 해제는 모두 `PASS`다.

## 원인 가설

가능성이 가장 높은 원인은 사망한 방장 카드에서 배경색 CSS가 host/선택 상태의 규칙 또는 전환 중 상태와 충돌하는 것이다. 직접 관측된 값은 죽음 클래스·문구·글자색은 반영됐는데 배경만 흰색이라는 점이다. CSS에는 `body[data-room-id] #memberGrid .member.participant-dead`에 낮 배경색 `#eef0f2`가 선언돼 있다. 해당 선언을 덮는 규칙, 선택 상태 속성, inline style, CSS 전환 시점은 아직 확인하지 않았다. 신뢰도 **중간**.

## 다음 QA에서 이어서 할 일

1. 새 QA 실행을 시작하기 전에 이 메모와 `MAFIAGAME_QA_REPORT_2026-10-08_qafull-20261008-016.md`를 확인한다. 결과 `FAIL` 및 수정 한도 11/22를 유지한다.
2. 새 고유 실행 ID를 사용한다. 같은 날짜와 실행 규칙이 유지되면 `qafull-20261008-017`을 사용할 수 있다. 새 날짜라면 해당 실행 날짜에 맞는 ID와 고정 산출물 날짜를 새로 정한다.
3. `trace.zip`, `results.json`, `error-context.md`, `core-8/core-video-validation.json`을 확인해 실패 카드의 전체 class, `aria-pressed`, inline `style`, body 속성, background 관련 matched CSS 선언과 transition 완료 상태를 대조한다. 필요하면 Playwright 페이지 내 read-only 진단으로 계산값과 matched rule을 기록한다.
4. 현재 선언 `body[data-room-id] #memberGrid .member.participant-dead { background-color: #eef0f2; }`와 `room-detail.css`의 `.member.host`, `[aria-pressed]` 규칙, 로드 순서 `app.css` → `room-detail.css` → `tailwind.css`를 함께 확인한다. 원인이 확인되면 해당 앱 스타일 또는 상태 갱신을 최소 수정한다.
5. 회귀를 숨기기 위해 색상 assertion, 8인 필수 사례, 범위, timeout 또는 증거 gate를 약화하지 않는다. 수정 #12는 원인과 수정 파일이 확인된 뒤에만 사용한다.
6. 수정 후 새 실행 ID로 8인 실패 사례를 집중 검증하고 영상까지 확인한다. 집중 검증이 통과하면 새 ID로 필터 없는 Full Self-Healing 전체 프로필을 실행한다. 실패해도 이번 실패 후 정리를 마친 다음 원인을 다시 분류하고, 통합 수정 한도 22회 또는 전체 PASS까지 같은 세션에서 이어간다.
7. 모든 새 실행은 기존 실패 보고서와 산출물을 보존하고 별도 경로에 기록한다. 첫 실패 뒤 해당 실행의 후속 suite는 `NOT RUN`으로 남기되, 수정·재실행을 위한 세션 자체는 종료하지 않는다.

## 이전 실패 기록

- `qafull-20261008-004`: Full 실행에서 생성 방의 인원수 선택자 기대값이 실제 `rooms/create` 마크업과 달라 4인 테스트가 실패했다. 상세 triage는 `qa-run-qafull-20261008-004/triage-001.json`에 있다.
- `qafull-20261008-011`: 제한된 실행 환경에서 로컬 DB 읽기 전용 확인과 프로세스 조회가 차단돼 `BLOCKED`. 이후 허용된 실행 컨텍스트에서 사전점검을 통과했다.
- `qafull-20261008-012`: Java와 108개 JavaScript 검사는 통과했지만 PowerShell 5.1 `Tee-Object`의 UTF-16LE TAP 출력 때문에 coverage가 실패했다. TAP UTF-8 출력 변경 후 qafull015에서 coverage가 통과했다.
- `qafull-20261008-013`: 집중 4인 흐름에서 과거 프로필 통계 selector가 실제 화면의 `stats-title` 구조와 달라 실패했다. E2E selector를 현재 화면 구조에 맞춘 뒤 관련 정적 계약 기대값도 갱신했다.
- `qafull-20261008-014`: 갱신된 프로필 XP 구조를 정적 검사에서 이전 `.d-flex > strong` selector로 계속 요구해 JavaScript 검사가 실패했다. 정적 기대값을 갱신했다.
- `qafull-20261008-015`: 수정 #11 집중 검증. JavaScript 108/108, 대상 4인 E2E 및 영상은 통과했다. 단일 사례 실행이라 Full 전체 결과는 `PARTIAL/BLOCKED`; 다음 전체 실행이 qafull016이었다.
- `qafull-20261008-016`: 현재 전체 범위 실패. 상세 판정은 `qa-run-qafull-20261008-016/MAFIAGAME_QA_REPORT_2026-10-08_qafull-20261008-016.md` 참조.

## 추가 사용자 제보 및 기능 요청

아래 항목은 사용자가 다음 QA 범위에 추가해 달라고 요청했다. 이번 qafull016에서는 검증하지 않았고, 원인 분석이나 구현도 시작하지 않았다. 재개할 때 현재 8인 사망 카드 배경 실패를 먼저 진단한 뒤 아래 항목을 개별 기준으로 triage하고 검증한다.

### 버그 제보

1. **투표·밤 행동 대상 변경**: 투표 또는 밤 행동에서 참가자를 한 번 선택한 뒤 다른 참가자로 바꿀 수 없는 문제. 첫 선택 후 다른 유효 참가자를 고르면 화면의 선택 상태와 서버가 처리하는 최종 대상이 새 참가자로 일치하는지 확인한다.
2. **방장 변경 후 방 설정**: 방장이 다른 참가자로 변경된 뒤 새 방장에게 방 설정이 표시되지 않는 문제. 새 방장에게 설정 진입·저장 권한이 생기고 이전 방장에게는 권한이 남지 않는지 확인한다.
3. **낮·밤 전환 시 채팅 색상**: 낮과 밤이 바뀔 때 채팅 창과 메시지 색이 현재 단계에 맞게 바뀌지 않는 문제. 전환 직후와 새로고침 후 모두 채널별 배경·테두리·글자색을 확인한다.

### 기능 요청

4. **닉네임 변경**: 사용자가 닉네임을 변경하고 저장된 닉네임이 프로필과 현재 사용자 표시 등 관련 화면에 일관되게 반영되는 기능을 추가한다. 중복·잘못된 입력 처리 기준도 구현 전에 정한다.
5. **정원 미달 방 시작**: 방의 최대 인원에 도달하지 않아도 참가자 전원이 준비했고 참가자가 4명 이상이면 게임을 시작할 수 있게 한다. 4명 미만이거나 준비하지 않은 참가자가 남아 있으면 시작되지 않는지 함께 확인한다.

각 항목은 현재 실패 결과와 혼합하지 않는다. 수정을 시작하기 전 재현 단계, 기대 동작, 실제 동작, 관련 코드·실행 증거를 새 triage에 기록하고, 테스트 계약을 유지한 집중 검증 후 전체 QA에 포함한다.

## 주요 산출물

- 현재 전체 실패 보고서: `output/test_output/2026-10-08/qa-run-qafull-20261008-016/MAFIAGAME_QA_REPORT_2026-10-08_qafull-20261008-016.md`
- 현재 실패 계약 결과: `output/test_output/2026-10-08/qa-run-qafull-20261008-016/playwright-core-result-gate.json`
- 현재 Playwright 구조화 결과: `output/test_output/2026-10-08/playwright-qafull-20261008-016/core/results.json`
- 8인 실패 trace: `output/test_output/2026-10-08/playwright-qafull-20261008-016/core/mafia-mvp-MVP-8인-핵심-게임-흐름-인증부터-한-사이클까지-동기화-검증/trace.zip`
- 수정 #11 집중 검증 기록: `output/test_output/2026-10-08/qa-self-healing-qafull-20261008-004/repair-11-verification.md`
