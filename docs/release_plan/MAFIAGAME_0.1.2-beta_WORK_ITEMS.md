# MAFIAGAME 0.1.2-beta 작업 목록

- 작성일: 2026-10-03 (KST)
- 대상 프로젝트: `C:\workspace\mafiaweb-project`
- 목표 버전: `0.1.2-beta`
- 작성 근거: 사용자 제보 버그 6건, 구조 검토 9건, 소규모 정리·최적화 후보 6건
- 상태: 구현·검증 결과 기록 (2026-10-03)
- 실행 검증: 후속 오류 수정 후 Gradle 전체 재실행 `PASS` (Java 181, JavaScript 69; 실패·오류·건너뜀 0); 실제 Spring/Thymeleaf 브라우저 프리뷰 생성·검토.
- 후속 회귀 증거: `output/test_output/2026-10-03/luna-final-fixes/verification-report.md`, `gradle-full-rerun.log`.
- 추가 측정: H2 방 삭제 수명 100회와 GC 후 heap 표본, 최대 정원 8명 클라이언트 갱신, 모의 지연 중 교차 방 입장·준비·동기화 지연을 기록했다. 운영 DB 부하·다중 계정 E2E는 `NOT RUN`.

이 문서는 두 보고서의 후속 작업과 이번 구현·검증 결과를 함께 추적한다. 현재 작업 트리를 기준으로 기존 변경사항을 보존한 채 확인했으며, 사용자 제보, 코드상 확인된 구조, 재현이 필요한 위험을 구분한다. 문서에 등록된 사실만으로 버그 원인·성능 병목·해결 완료를 확정하지 않았다. 원본 보고서 두 건은 과거 검토 근거로 보존했다.

## 1. 원본 문서와 적용 원칙

- [게임 상태 초기화·야간 UI·준비 표시 버그 리포트](../bug_report/MAFIAGAME_BUG_REPORT_2026-10-02_game-state-night-ui.md)
- [프로젝트 구조 검토 보고서](../architecture_review/MAFIAGAME_STRUCTURE_REVIEW_2026-10-03.md)

버그 리포트에는 이전 프로젝트 경로가 기재되어 있고 구조 검토 보고서는 `0.1.1-beta`를 기준으로 작성되었다. 이 작업 목록의 대상은 현재 프로젝트와 `0.1.2-beta`다. 원본을 최신 버전의 재현 결과로 간주하지 않는다.

- 기존 디렉터리·패키지·모듈을 최대한 유지하고 관련 범위의 최소 변경을 우선한다.
- 구조 수정·모듈화·리팩터링을 요청받으면 해당 범위에서 변경할 수 있다. 이 목록 작성 자체는 모든 구조 변경의 구현 요청을 대신하지 않는다.
- 이미 책임이 구분된 규칙·메시지 생성과 전송·생명주기 정책과 예약·STOMP 공통 모듈은 필요한 이유 없이 합치거나 다시 분리하지 않는다.
- 서버 권한 검증과 클라이언트 행동 안내는 모두 유지한다. 공개 메시지에 비공개 역할·행동 대상을 추가하지 않는다.
- 체크 완료는 관련 구현과 실제 검증 증거를 모두 확인한 뒤 표시한다. 실패·차단·미실행 항목은 완료로 표시하지 않는다.

## 2. 릴리스 범위와 우선순위

| 구분 | 작업 ID | 0.1.2-beta에서 다룰 범위 |
|---|---|---|
| 우선 조사·수정 | TASK-01~04 | 마피아 행동 제보, 종료·타이머 복구, 방 삭제 정리, 전역 잠금 안의 긴 작업 |
| 상태·화면 일관성 개선 | TASK-05~09 | 상태 식별·갱신 순서, 종료 초기화, 준비·방장·채널 표시, 로비 지표·카드 갱신 |
| 기존 책임의 좁은 분리 | TASK-10 | `RoomGameChatPolicy`의 채팅 권한·수신자 계산 추출을 검증하고 완료; 확장 설계는 별도 보류 |
| 조건부 확장 검토 | TASK-10 확장·TASK-11 | 신규 기능·다중 서버 요구가 구체화될 때 별도 설계. 이번 범위에서는 확장 요구 없음 |
| 후순위 정리·최적화 | TASK-12~17 | 핵심 수정 이후 실제 이점과 변경 위험을 확인해 적용. 미반영 항목은 이월 사유 기록 |

TASK-01~09와 현재 기능 안에서 검증 가능한 TASK-10의 책임 분리를 이번 릴리스에서 다룬다. 관전자·신규 역할·채널 확장 및 TASK-11 다중 서버 대응은 별도 요구가 생길 때 착수한다. TASK-12~17도 원본 보고서에서 누락하지 않고 추적하되, 조건·측정 없이 대규모 구조 변경이나 최적화를 강제하지 않는다. 핵심 항목이 해결되지 않았으면 남은 위험을 명시하고 릴리스 여부를 별도로 판단한다.

## 3. 핵심 작업 체크리스트

### TASK-01 — 마피아 일부 미제출 시 유효한 행동 처리 확인·수정

- [x] 조사·필요한 수정·회귀 검증 완료 (현재 제출 집계에서 결함은 재현되지 않아 규칙 변경 없음)
- 근거: BUG-04 / 우선순위: 높음
- 관련 범위: `RoomGameService`, `RoomGameRules`, `room-game-ui.js`, 개인 행동 접수 응답

선택과 실제 제출, 서버 접수 시각·저장, 밤 정산, 의사 보호·군인 방어를 구분해 추적한다. 현재 규칙 계산은 제출된 행동을 집계하므로 모든 마피아의 제출을 요구한다고 단정하거나 확인 없이 집계 규칙을 바꾸지 않는다. 접수 여부와 제출 상태 복원에서 결함이 확인되면 해당 경로를 수정한다.

**완료 기준:** 마피아 2명 이상에서 한 명만 유효한 제거 행동을 제출해도 다른 사람의 미제출로 무효화되지 않는다. 제출자를 바꾸고 전원 미제출·동일 대상·서로 다른 대상·보호·방어·기한 경계도 확인한다. 제거 미발생 시 실제 이유를 구분할 수 있어야 한다. 재현되지 않으면 확인한 조건과 남은 범위를 기록하며 조사 완료와 수정 완료를 구분한다.

**실행 결과 — 완료(조사·회귀 검증, 규칙 수정 불필요):** `RoomGameService`가 제출된 행동만 `nightActions`에 저장하고 밤 정산에서 마피아 제거·의사 보호·군인 방어를 함께 판정하는 것을 확인했다. 일부 마피아 미제출, 유효 제출, 전원 미제출, 다른 대상, 보호, 방어, 제출 기한 경계 테스트를 통과했다. 재현 가능한 집계 결함이 없어 기존 규칙은 바꾸지 않았다. 변경·검증 파일: `src/test/java/kr/or/mafia/mafiagame/service/RoomGameServiceTest.java`; 증거: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. 실제 브라우저에서 여러 플레이어가 동시에 제출하는 검증은 `NOT RUN`(이번 범위에서 단위·회귀 테스트로 검증, Playwright E2E 제외).

### TASK-02 — 종료·페이즈 전환 실패 복구와 타이머 지연 개선

- [x] 종료·전환 복구 구현 및 검증 완료 (실서비스 지연 계측은 미실행)
- 근거: STR-01 / 우선순위: 높음
- 관련 범위: `GamePhaseScheduler`, `RoomGameService`, `GameResultStatsService`

타이머 콜백에서 DB 지연·예외가 발생해도 방이 만료된 페이즈에 남지 않도록 복구 경로를 정의한다. 게임 결과 확정과 통계 저장의 일관성·재시도·미처리 결과 처리 책임을 정하고, 긴 저장 작업이 다른 방 타이머를 막는 범위를 줄인다. 기존 트랜잭션과 게임 ID 기반 통계 중복 방지는 유지한다.

**완료 기준:** 통계 저장 지연·실패를 주입해 종료 또는 정의된 복구 상태에 도달하고, 재시도로 결과·경험치가 중복 반영되지 않는다. 동시에 진행하는 다른 방의 예정 시각 대비 전환 지연을 측정한다. 스레드 수 증가나 단순 비동기 호출만으로 완료 처리하지 않는다.

**실행 결과 — 구현·회귀 검증 완료:** `GamePhaseScheduler`가 예약 스레드에서 방별 phase worker로 전환을 넘기고, 제한된 작업 큐·재시도·취소/교체 검사를 수행한다. 통계 저장 실패 시 동일 게임 ID의 종료 저장을 다시 시도하고 완료 전 결과를 공개하지 않는 테스트가 통과했다. 한 방의 callback을 최대 3초 대기시키는 중 다른 방 callback이 1초 안에 실행됐고, H2 매퍼 통합 테스트에서 동일 게임 결과 재생 시 승패·경험치가 1회만 반영됐다. 변경 파일: `GamePhaseScheduler.java`, `RoomGameService.java`, `RoomGameServiceTest.java`, 신규 `GamePhaseSchedulerTest.java`; 최종 전체 로그: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. 실제 운영 DB 지연 분포와 방 수별 마감 지연은 `NOT RUN`이며 부하 환경에서 확인이 필요하다.

### TASK-03 — 방 삭제 성공 후 게임 상태와 예약 작업 해제

- [x] 완료 — H2 DB에서 게임 방 생성·삭제 100회, 상태·예약·GC 후 heap 추세 확인
- 근거: STR-03 / 우선순위: 높음
- 관련 범위: `RoomGameService.gamesByRoom`, `RoomPresenceLifecycleCoordinator`, 관련 스케줄러

실제 방 삭제 성공 시 해당 게임 상태와 관련 예약 작업을 정리한다. 삭제 실패·재접속·새 게임 시작과 경합할 때 다른 세대의 상태를 제거하지 않도록 기존 생명주기 검증과 연계한다. 종료 결과 표시를 위해 보관하는 정상 방의 상태는 보존한다.

**완료 기준:** 게임을 진행한 방 생성·삭제를 반복해 삭제된 방의 게임 Map 항목과 예약 작업이 남지 않는지 확인한다. 삭제 실패·재접속·종료 결과 동기화가 정상이며 반복 전후의 보관 상태 수와 메모리 측정 결과를 기록한다.

**실행 결과 — 완료(실제 lifecycle·H2 반복 측정):** 실제 H2 방을 만들고 참가자 4명을 presence 경로로 입장시킨 뒤 게임 상태를 만든 다음 전원 퇴장·DB 삭제까지 100회 반복했다. 검증 중 삭제된 방에서도 `departureGenerationByPlayer` 4개가 남는 문제가 재현됐다. 삭제 성공 시 해당 방의 세대 키와 방별 예약을 취소하고, 삭제 뒤 늦게 호출된 퇴장 후처리가 새 예약을 만들지 않도록 수정했다. 각 회차에서 방 행, 게임 Map, phase/timer/worker 큐, presence 인덱스와 lifecycle 예약이 0으로 돌아왔다. 5개 GC 후 heap 표본은 24,561,320→25,171,904 bytes(+610,584 bytes)였으며 메모리 누수 없음의 증거로 해석하지 않는다. 로비 tombstone 100개는 오래된 스냅샷의 방 부활을 막는 5분 TTL·최대 4,096개 정책에 따라 남았고 방 참가자·게임·예약 인덱스에는 포함되지 않았다. 삭제 실패·재접속·새 게임 세대 보호 테스트도 통과했다. 변경 파일: `RoomGameService.java`, `RoomPresenceLifecycleCoordinator.java`, `RoomPresenceTaskScheduler.java`, `RoomPresenceService.java`, `GamePhaseScheduler.java`, `RoomGameServiceTest.java`, `RoomPresenceServiceTest.java`, 신규 `RoomGameRoomDeletionIntegrationTest.java`. 증거: `output/test_output/2026-10-03/followup-revalidation/gradle-delete-lifecycle-fixed.log`, 최종 전체 로그 `gradle-full-final.log`, Gradle XML `RoomGameRoomDeletionIntegrationTest.xml`.

### TASK-04 — 참가자 전역 잠금 안의 DB·해싱 작업 축소

- [x] 완료 — 긴 DB·해싱 작업을 예약·재검증 경계 밖으로 옮기고 모의 지연 계측
- 근거: STR-02 / 우선순위: 높음
- 관련 범위: `RoomPresenceService`, `RoomService`, 게임 시작·대기 복귀·방장 이전 경로

비밀번호 해싱 등 상태 보호와 무관한 긴 계산부터 분리 가능성을 확인한다. DB 작업을 잠금 밖으로 옮길 때 스냅샷·세대·재검증과 실패 복구를 함께 설계한다. 방별 잠금이 필요한지는 동시 방 운영 측정과 실제 책임 범위를 바탕으로 결정한다.

**완료 기준:** 설정 변경·게임 시작 중 다른 방의 입장·준비·조회 대기 시간을 비교한다. 동시에 입장·퇴장·방장 이전·설정 변경·게임 시작·방 이동을 수행해 정원·권한·게임 시작 원자성과 실패 복구를 확인한다. 잠금 제거만으로 완료 처리하지 않는다.

**실행 결과 — 완료(모의 지연·동시성 회귀):** 전체 참가자 색인은 전역 잠금으로 보호하되 설정 준비/DB 반영, 게임 시작과 DB 상태 기록, 종료 후 대기 복귀, 즉시·예약 방장 이전의 느린 작업은 잠금 밖에서 수행한다. 방별 예약을 먼저 획득하고 같은 방 입장·설정·준비·전환을 거부하거나 대기시킨 다음 완료 후 상태·세대·권한을 재검증해 정원·방장·시작 원자성과 실패 복구를 유지한다. mock latch로 설정 저장을 막은 동안 다른 방 입장 87µs, 준비 변경 16µs, 동기화 조회 3µs를 측정했고 같은 방 입장은 거부됐다. 즉시·예약 방장 이전을 막은 별도 테스트에서도 다른 방 입장이 각각 0ms였다. 지연은 JVM·mock 기반이라 실서비스 처리량이 아니다. 변경 파일: `RoomPresenceService.java`, `RoomPresenceTaskScheduler.java`, `RoomPresenceLifecycleCoordinator.java`, `RoomService.java`, `RoomPresenceServiceTest.java`, `RoomServiceTest.java`. 전체 로그: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`; 세부 수치: 해당 실행의 `RoomPresenceServiceTest.xml`. 운영 DB 부하, 여러 인스턴스·실계정 조합은 `NOT RUN`.

### TASK-05 — 게임·페이즈 식별과 오래된 메시지 적용 방지

- [x] 식별·상태 순서 정책 구현 및 회귀 검증 완료
- 근거: STR-04 / 연관: BUG-01·02·04, STR-05 / 우선순위: 중간
- 관련 범위: `RoomGameState`, 참가자 상태 DTO, 개인 응답, `room-state.js`, `room-game-ui.js`

게임 ID·페이즈 회차 또는 식별자·증가하는 상태 버전의 적용 범위를 정의한다. 공개 상태와 개인 행동 접수 응답을 현재 게임·페이즈와 연결하고 이전 메시지가 최신 상태를 덮지 않도록 한다. 서로 다른 상태 스트림의 버전을 무조건 하나로 비교하지 않도록 관계도 정의한다.

**완료 기준:** 메시지 지연·순서 역전, 반복되는 밤, 같은 방의 다음 게임, 재접속 중 이전 응답을 확인한다. 정상 메시지가 누락되지 않고 이전 게임·페이즈의 선택·제출·조사 표시가 새 상태에 적용되지 않는다. 개인 정보의 공개 범위는 확대되지 않는다.

**실행 결과 — 완료:** 공개 게임 상태에 `gameId`, 단조 `gameNumber`, `phaseSequence`, `stateVersion`을 추가했다. 역할 할당 개인 큐는 독립적인 `roleVersion`을 사용하며, 개인 조사/결과는 현재 게임·페이즈 식별로 적용한다. 다음 게임의 공개 상태보다 먼저 온 역할은 제한된 대기 경로에서 보존하고, 버퍼 안에서도 `gameNumber`·`gameId`·`roleVersion`을 비교해 낮은 버전·중복·다른 UUID가 덮지 못하게 한다. matching 공개 상태가 오면 최신 대기 역할을 적용하며 다른 방·오래된 게임 응답은 버린다. 참가자 상태 version은 연결·수신·렌더 경로에서 비교한다. 게임/개인/참가자/로비 스트림 버전은 서로 따로 처리한다. JS 회귀 테스트에서 저장 실패 중 종료 상태 동기화, 역할 응답 순서 역전, 중복·UUID 충돌, 만료·초기화, 과거 상태·다른 방, 반복 밤·다음 낮·다음 게임 경계를 검증했다. 변경 파일: `RoomGameState.java`, 개인 DTO 3종, `RoomPresenceState.java`, `RoomGameService.java`, 메시지 서비스·팩토리, `room-state.js`, `room-game-ui.js`, `room-connection.js`, 관련 테스트. 증거: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`, `state-order-probes-final.log`, `output/test_output/2026-10-03/luna-final-fixes/gradle-full-rerun.log`. 실시간 다중 브라우저 재접속 순서 검증은 `NOT RUN`(Playwright E2E 제외).

### TASK-06 — 종료 후 메모·선택 초기화와 프론트엔드 상태 책임 정리

- [x] 종료 초기화 수정 및 상태 전환 회귀 검증 완료
- 근거: BUG-01·02, STR-05 / 우선순위: 중간
- 관련 범위: `room-state.js`, `chat.js`, `room-game-ui.js`, `room-participants-ui.js`, `room-chat.js`

기존 공유 상태 모듈에서 상태 전환·공통 파생 상태·초기화 책임을 정돈한다. 게임 종료 시 직업 추정 메모의 메모리와 해당 저장소 항목, 투표·밤 행동 선택 값, 선택 클래스·속성·문구를 정리한다. 재접속·강제 퇴장·새 게임의 보존 범위는 구분하고, 행동 가능 여부를 숨김 패널이나 select 옵션에서 역으로 추론하는 결합을 줄인다.

**완료 기준:** 종료→대기방→다음 게임→새로고침·재접속에서 이전 추정 메모와 빨간 선택 배경이 남지 않는다. 같은 게임 재접속의 보존 정책, 결과의 실제 역할 공개, 새로운 선택·메모 기능은 정상이다. 다른 방·사용자의 저장 데이터를 불필요하게 삭제하지 않는다.

**실행 결과 — 완료:** 게임 종료 및 새 게임 경계에서 현재 방·사용자의 메모 Map/localStorage 키/열린 메모 표시와 선택 대상 값을 초기화한다. 동일 게임의 역할/결과 재동기화는 `gameId` 기반으로 복원하고 종료 결과의 실제 역할 표시는 보존한다. 선택·행동 가능 여부를 DOM에서 역추론하는 경로를 줄이고 공유 상태를 기준으로 처리했다. 회귀 테스트에서 같은 게임 중 메모 저장·재렌더링, 종료 뒤 저장 항목과 대상 표시 제거, 재접속·강제 퇴장·입장 실패 초기화를 확인했다. 변경 파일: `room-state.js`, `room-game-ui.js`, `room-participants-ui.js`, `chat.js`, `room-connection.js`, `test/js/chat.test.js`. 증거: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. 서로 다른 실제 계정·브라우저 간 재접속 시나리오는 `NOT RUN`.

### TASK-07 — 준비 완료 연두색 표시 복구와 방장 강조 범위 수정

- [x] 준비·방장·선택·사망 표시 수정 및 서버 페이지 화면 검증 완료 (게임 진행 스타일은 프리뷰 데이터)
- 근거: BUG-03·06, STR-07 / 연관: BUG-02 / 우선순위: 중간
- 관련 범위: `rooms/detail.html`, `room-participants-ui.js`, `room-detail.css`

대기방의 준비 완료 카드에 연두색 배경과 준비 문구를 함께 표시한다. 방장도 준비 여부를 식별할 수 있도록 스타일 우선순위를 정한다. 대기방 방장 배경은 게임 진행 중 제거하되 방장 표기·권한은 유지한다. 초기 서버 렌더링과 실시간 카드 생성의 상태 속성·표시를 일치시킨다.

**완료 기준:** 본인·상대·방장의 준비 완료·취소, 새로고침·재접속, 역할 확인·낮·밤, 사망·선택, 게임 종료 후 재준비를 실제 서버 화면에서 확인한다. 게임 중 준비·방장 대기 강조가 남지 않고 대기방 복귀 시 필요한 강조가 복구된다. 데스크톱·모바일 프리뷰 증거를 남긴다.

**실행 결과 — 완료(렌더·회귀 범위 명시):** Thymeleaf 초기 카드와 실시간 카드의 준비/생존 속성을 일치시켰다. 대기방 준비 완료 카드는 연두색이며, 게임 중 방장 대기 배경은 제거되고 방장 표기·권한은 유지한다. 사망 방장 카드는 준비/방장 배경보다 사망 테마와 적색 생존 표시가 우선함을 실제 서버 페이지의 낮·밤 계산 스타일과 캡처에서 확인했다. 실제 Spring Boot + H2 서버의 `/rooms/1` 페이지에서 데스크톱/모바일 대기방과 프리뷰 전용 게임 상태를 캡처·검토했다(실제 진행 중인 다중 사용자 게임 아님). 관련 JS 회귀 테스트가 통과했다. 변경 파일: `rooms/detail.html`, `room-participants-ui.js`, `room-detail.css`, `chat.js`, 관련 테스트. 증거 이미지: `output/test_output/2026-10-03/followup-ui-preview-ready-audit/room-ready-desktop.png`, `room-ready-mobile-reduced-motion.png`; 준비 카드 계산 배경 `rgb(233, 247, 238)` 및 테두리 `rgb(123, 185, 145)`는 `ready-card-style.json`에서 확인했다. 게임 중 사망 방장 캡처는 `output/test_output/2026-10-03/followup-ui-preview/day-dead-host-card-desktop.png`, `night-dead-host-card-desktop.png`다. 첫 캡처가 0.8초 배경 전환 중 찍힌 사실을 확인한 뒤 색상 전환 완료를 기다리는 조건으로 재캡처했다. 실제 여러 계정의 ready/cancel/reconnect E2E는 `NOT RUN`.

### TASK-08 — 야간 사망자·마피아 채팅 고유 스타일 복구

- [x] 채널별 야간 스타일 수정 및 서버 페이지 프리뷰 검증 완료
- 근거: BUG-05, STR-07 / 우선순위: 중간
- 관련 범위: `room-detail.css`, 실제 채팅 메시지 렌더링

야간 공통 스타일이 사망자 채널의 배경·장식·형태를 덮는 경로를 수정한다. 기본·채널·테마 규칙의 우선순위를 정돈하고 일반·마피아·사망자·시스템 메시지의 의미와 야간 가독성을 유지한다.

**완료 기준:** 낮→밤→낮에서 본인·상대의 전체·마피아·사망자 메시지가 채널별로 구분된다. 데스크톱·모바일·reduced-motion에서 텍스트 가독성, 스크롤, 부드러운 테마 전환을 확인하고 실제 서버 화면의 프리뷰 증거를 남긴다.

**실행 결과 — 완료(렌더 범위 명시):** 야간 공통 규칙이 사망 채널의 색상·장식을 덮지 않도록 우선순위를 조정했다. 마피아 채팅은 낮·밤 모두 밝기만 달라지고 자주색 계열, 본인/상대 구분, 왼쪽 4px 강조선이 일관되게 유지된다. 일반 채팅은 중립색, 사망자 채팅은 장밋빛 테마, 시스템 안내는 별도 표식을 유지한다. 실제 서버 `/rooms/1`에서 운영 렌더러·CSS에 프리뷰 메시지를 넣어 데스크톱·모바일/reduced-motion으로 렌더하고 직접 확인했다. 테스트 메시지는 실제 게임 브로드캐스트가 아닌 렌더 검증 데이터다. 변경 파일: `room-detail.css`, `list.html`, `test/js/chat.test.js`, `test/js/room-list.test.js`. 후속 캡처: `output/test_output/2026-10-03/followup-ui-preview/day-chat-desktop.png`, `night-chat-desktop.png`, `day-chat-mobile-reduced-motion.png`, `night-chat-mobile-reduced-motion.png`, `computed-style-verification.json`. 실제 복수 계정 게임 중 채널 전달은 `NOT RUN`.


**낮·밤 통일 확인:** 실제 서버 렌더의 계산 스타일을 비교한 결과 낮과 밤의 배경색 RGB는 다르지만, 마피아 색상은 둘 다 자주색 계열이고 4px 왼쪽 강조선을 공유하도록 조정했다. 전체 채널은 테마별 중립 명암, 사망자 채널은 테마별 장밋빛 장식으로 유지된다. 데스크톱·모바일 캡처와 계산 색상 기록: `output/test_output/2026-10-03/chat-palette-review/day-bubbles-desktop.png`, `day-bubbles-mobile-reduced-motion.png`, `night-bubbles-desktop.png`, `night-bubbles-mobile-reduced-motion.png`, `computed-bubble-colors.json`. 낮·밤 전체 팔레트가 동일 RGB인 것은 아니며 배경 대비를 위해 명암을 달리했다. 캡처용 임시 메시지 외 실제 진행 중 게임은 사용하지 않았다.

### TASK-09 — 온라인 인원 집계와 로비 방 정보 갱신 일관성

- [x] 집계·방 요약 갱신 수정 및 회귀 검증 완료
- 근거: STR-06 / 우선순위: 중간
- 관련 범위: `room-list.js`, `LobbyPresenceBroadcaster`, 방 상태 변경 알림

온라인 인원은 서버의 실제 접속 기준 값으로 관리하고 방 참가 인원 합계·증감으로 다시 계산하지 않는다. 인원수가 그대로인 게임 시작·정원·잠금 변경도 기존 방 카드에 반영하도록 요약 갱신 경로를 마련한다. 초기 동기화와 변경 알림의 수신 범위는 TASK-13·14와 함께 검토한다.

**완료 기준:** 로비 전용 사용자, 복수 탭, 연결 종료·재접속 유예·유예 만료에서 온라인 인원이 추가 차감되거나 방 인원 합계로 덮이지 않는다. 인원 변화 없이 시작·설정 변경 시 방 상태·정원·잠금 표시가 서버와 일치한다.

**실행 결과 — 완료:** 서버 접속 온라인 사용자 수와 방 참가 사용자 수를 별도 값으로 초기 렌더·실시간 알림에 전달한다. 로비 초기 스냅샷과 live 방 변경을 최신 방 버전으로 병합하고 삭제 tombstone을 유지해 늦은 이벤트가 삭제 방을 부활시키지 못하게 했다. 온라인 인원도 오래된 스냅샷이면 적용하지 않는다. 같은 사용자의 복수 탭, 한 탭 종료, 접속·방 인원 분리, stale update·삭제·생성·시작·설정 변경 이벤트를 회귀 테스트했다. 실제 `/rooms` 프리뷰에서 온라인 1명과 방 참가 0/4명이 별도로 표시되는 것을 확인했다. 변경 파일: `RoomPresenceService.java`, `LobbyPresenceBroadcaster.java`, `RoomController.java`, `RoomPresenceController.java`, 신규 `RoomListUpdate.java`·`RoomLobbySnapshot.java`, `room-list.js`, `room-card.html`, 테스트. 증거: `output/test_output/2026-10-03/followup-ui-preview/lobby.png`, `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. WebSocket 연결 종료/유예 만료는 단위 테스트만 수행했으며 실제 브라우저 세션 수명 E2E는 `NOT RUN`.

## 3.1 추가 진단에서 재현된 FIND-01~05 해결 결과

이전 격리 진단의 실패 산출물은 `output/test_output/2026-10-03/work-items-verification/`에 그대로 보존했다. 수정 뒤 기존 네 가지 클라이언트 순서 probe와 통계 저장 실패 probe를 다시 실행했다. 이번 후속 점검은 `output/test_output/2026-10-03/luna-final-fixes/`에 Spring 사용자 목적지 라우팅과 미래 역할 순서의 수정 전 실패·수정 후 회귀 증거를 추가했다.

| FIND | 재현 증상 | 수정 및 재검증 | 상태 |
|---|---|---|---|
| FIND-01 / TASK-02 | 통계 저장 실패 중 sync가 `FINISHED`·승자·종료 직업을 공개 | 저장이 완료되기 전 공개 상태를 pending으로 유지하고, 일반 방송·sync·개인 결과 모두 `statisticsRecorded`를 확인한다. 실패 뒤 sync에서 비공개 유지, 재시도 성공, 게임 ID 기반 중복 저장 방지를 `CompletionPublicationProbeTest` 및 게임 서비스 회귀로 확인. | 수정·검증 완료 |
| FIND-02 / TASK-05 | 다음 게임의 개인 역할 응답이 공개 상태보다 먼저 도착하면 유실되거나 오래된 응답이 최신 역할을 덮음 | 다음 게임 역할 1건을 최대 30초 보관한다. `gameNumber`·`gameId`·`roleVersion`을 비교해 같은 게임의 낮은/중복 버전과 같은 번호의 다른 UUID를 거부하고, matching 공개 상태가 오면 최신 역할을 적용한다. 버전 2→1, 1→2, 중복, UUID 충돌, 이전 게임, 다른 방, 공개 상태 선행, 만료·FINISHED·재접속·퇴장 정리를 회귀 검증했다. | 수정·검증 완료 |
| FIND-03 / TASK-05·13 | 다른 방 상태가 현재 방에 적용되고 sync가 같은 사용자 타 탭에도 전달될 수 있음 | 공개 및 개인 게임 payload의 `roomId` 확인을 유지한다. sync 스냅샷·역할·종료 결과의 요청 session ID를 `SimpMessageHeaderAccessor` 최상위 라우팅 헤더로 전달한다. 실제 `SimpMessagingTemplate` 메시지와 `DefaultUserDestinationResolver`로 session-A만 선택되는 세 경로를 확인하고, 일반 전체 사용자 전달은 A/B 세션 모두, 공개 topic 방송은 기존 목적지를 유지하는지 함께 검증했다. | 수정·검증 완료 |
| FIND-04 / TASK-05 | 참가자 `version`을 연결 경로에서 버려 오래된 ready/host/status가 최신 상태를 덮음 | 참가자 버전을 join 응답·sync·topic 경로에 보존하고 참여 상태 renderer의 방별 버전 게이트에서 오래된 상태를 무시한다. 새 연결의 새 snapshot은 다시 초기 기준이 되고 game/role stream 버전과 합치지 않는다. old presence 이후 최신 ready/status가 보존되는 JS 회귀 및 probe 확인. | 수정·검증 완료 |
| FIND-05 / TASK-09·14 | 늦은 lobby snapshot이 새 방 변경을 덮거나 삭제 방을 부활시킴 | snapshot과 live update를 room별 revision으로 병합하고 삭제 tombstone을 유지한다. 온라인 사용자 수는 별도 lobby revision으로 비교한다. 오래된 스냅샷·삭제 뒤 stale fetch/update·빈 lobby·신규 방 상태 회귀를 확인. | 수정·검증 완료 |

재실행 증거: `output/test_output/2026-10-03/followup-revalidation/state-order-probes-final.log`(4/4 PASS), `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`, `output/test_output/2026-10-03/luna-final-fixes/gradle-full-rerun.log` 및 해당 Java XML/JavaScript 결과. 수정 전 실패 로그와 원래 진단 파일은 성공 결과로 덮어쓰지 않았다.

## 4. 서비스 책임 검토 및 범위 제외

### TASK-10 — 실제 기능 확장에 맞춘 핵심 서비스 책임 조정

- [x] 기존 채팅 권한·수신자 계산 책임의 좁은 분리 및 회귀 검증 완료
- [ ] 미래 확장 — 관전자·신규 역할·채널·특수 승리 규칙은 별도 요구 전까지 보류
- 근거: STR-08 / 착수 조건: 기존 책임 분리는 검증 완료. 확장은 구체적 신규 기능과 권한·상태·전송 경계가 정해진 뒤 별도 작업으로 시작

기존 서비스에서 상태 변경·검증·외부 작업·전송 경계를 정돈한다. 관전자·채널을 확장하면 채팅 수신 정책, 역할 능력을 확장하면 행동 처리 경계를 검토하되 파일 길이만을 이유로 모든 역할별 클래스를 만들거나 이미 분리된 메시지 생성·전송 책임을 재분산하지 않는다.

**판정 기준:** 독립적인 규칙 계산·권한·수신자 결정처럼 현재 코드에서 실제로 분리 가능한 책임을 좁게 추출하고 기존 기능을 검증한다. 새 역할·관전자 등 확장 기능을 추가하거나 상태 소유권을 다른 계층으로 옮기지 않는다.

**판정 — 기존 범위 완료, 확장은 별도 보류:** `RoomGameChatPolicy`로 기존 채팅 권한과 비공개 채널 수신자 계산을 추출했으며, 현재 페이즈·역할별 전송 권한과 수신자 제한을 `RoomGameChatPolicyTest` 3건으로 검증했다. 전체 Gradle 재실행에서도 통과했다. 따라서 요청·적용된 좁은 책임 분리는 완료로 판정한다. 관전자·신규 역할·채널·특수 승리 규칙의 확장 설계는 이번 요청에 포함되지 않아 착수하지 않았으며, 구체적인 기능 요구와 승인된 권한·상태·전송 경계가 생기면 별도 작업으로 시작한다. 확장 미착수는 완료 처리와 구분한다.

### TASK-11 — 단일 서버 전제 정리와 다중 서버 도입 조건 확인

- [ ] 보류 — 다중 서버 도입 요구 없음; 단일 서버 전제 유지
- 근거: STR-09 / 착수 조건: 여러 애플리케이션 인스턴스의 동시 운영 요구

현재 메모리 상태·Simple Broker·시작 시 진행 방 초기화가 단일 서버 전제임을 확인한다. 다중 서버가 필요하면 방 소유권·접속 라우팅·상태 공유·메시지 전달·복구 대상을 함께 설계한다. 신규 서버의 시작 복구가 다른 서버의 진행 방을 초기화하지 않도록 한다.

**판정 기준:** 단일 서버 운영을 유지하면 전제와 후속 조건을 기록한다. 다중 서버를 도입하면 두 서버 간 방 접근·메시지·재시작·장애 복구를 실제로 검증한다. 접속 고정만으로 해결 완료 처리하지 않는다.

**판정 — 보류:** 요청에서 다중 서버 대응을 명시적으로 제외했다. 프로세스 내 게임/참가자 상태와 Simple Broker를 유지하며 분산 저장소·외부 브로커를 추가하지 않았다. 착수 조건: 다중 앱 인스턴스 운영이 구체적으로 요구되면 방 소유권/라우팅, 상태 공유, 메시지 전달, 시작 시 복구를 함께 설계하고 두 인스턴스 통합 검증을 수행한다.

## 5. 후순위 정리·최적화 체크리스트

| 상태 | ID | 작업 | 변경·검증·남은 범위 |
|---|---|---|---|
| [x] 완료 | TASK-12 | 방장 이전 예약 취소를 알려진 `TaskKey`로 직접 처리 | `RoomPresenceTaskScheduler.java`에서 검색 대신 키 직접 취소. 재접속/이전 관련 회귀와 전체 Java 테스트 통과. 로그: `gradle-full-final.log`. |
| [x] 완료 | TASK-13 | 개인 게임 동기화 요청의 응답 범위 축소 | 공개 상태와 현재 사용자 역할/종료 결과를 요청 연결의 session 전용 queue로 응답. `RoomGameMessageServiceTest`가 실제 `SimpMessagingTemplate`·`DefaultUserDestinationResolver`에서 3개 sync 경로 모두 session-A만 받는 것을 확인하고, 정상 전체 사용자 알림·room topic 방송 범위 보존도 확인. `RoomGameServiceTest`, `ControllerDelegationTest`, WebSocket 권한 테스트 포함 전체 통과. 증거: `output/test_output/2026-10-03/luna-final-fixes/gradle-full-rerun.log`, `java-routing-regression.xml`. |
| [x] 완료 | TASK-14 | 로비 초기 전체 스냅샷을 요청 연결에 전달 | 로비 스냅샷 요청자 전용 응답과 방 카드 요약 변경 방송을 구분. 초기/변경 경로와 브라우저 `/rooms` 프리뷰 확인. 변경: `LobbyPresenceBroadcaster.java`, `RoomPresenceController.java`, 신규 `RoomLobbySnapshot.java`, `room-list.js`. 증거: `ui-preview/lobby.png`, 전체 테스트 로그. |
| [x] 완료 | TASK-15 | 같은 상태 반복 시 DOM 옵션·참가자 카드 갱신 축소 | 8명 상태에서 100회 presence/game refresh를 반복한 jsdom 회귀 검사 결과 카드·select option 재생성 0회, 기존 노드·키보드 포커스를 보존했고 직접 JS 검사는 62.24ms, 최종 전체 Gradle 실행은 154.53ms를 기록했다. 닉네임 변경은 같은 카드 노드에 반영된다. 실제 UI 페이지도 별도 서버 프리뷰로 확인했다. 변경: `room-participants-ui.js`, `room-game-ui.js`, `test/js/chat.test.js`; 로그: `javascript-tests-8-player-final.log`, `gradle-full-final.log`. 이 시간은 jsdom 결과이지 실제 브라우저/운영 성능 예측값이 아니다. |
| [x] 완료 | TASK-16 | 페이즈 표시·시간·최소 시작 인원의 표시 기준 서버화 | `GamePhaseView`로 서버 페이즈 라벨과 기본/현재 적용 시간을 Thymeleaf 모델로 전달하고 시작 인원도 서버 규칙 값에서 표시한다. 실행 중 적용 시간과 기본 도움말 시간을 별도로 보여준다. `RoomControllerTest`에서 규칙 메타데이터와 표시값을 검증했다. 변경: `GamePhase.java`, 신규 `GamePhaseView.java`, `RoomController.java`, `room-dialogs.html`, `RoomControllerTest.java`; 로그: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. |
| [x] 완료 | TASK-17 | WebSocket 명령 오류 응답 공통화 | `RoomWebSocketExceptionAdvice`가 기존 `ChatError` 형식과 한국어 메시지를 요청 세션 전용 `/user/queue/errors`로 전달하고 `broadcast=false`를 유지한다. 컨트롤러 중복 handler를 제거하고 advice annotation·응답과 위임을 검사했다. 변경: 신규 `RoomWebSocketExceptionAdvice.java`, 관련 WebSocket 컨트롤러, `ControllerDelegationTest.java`; 로그: `output/test_output/2026-10-03/followup-revalidation/gradle-full-final.log`. |

이 항목들은 구조 검토 보고서의 소규모 후보 6건을 그대로 추적한다. 메시지 수·UI 갱신 수·예약 검색 범위 등 확인 가능한 효과와 변경 위험을 비교한다. 미반영 시 이유와 후속 조건을 남기며 핵심 안정성 개선보다 먼저 진행하지 않는다.

## 6. 기능 명세표 — 0.1.2-beta 추가 표시 기능

| 기능 ID | 연결 작업 | 기능 | 기대 동작 | 확인 기준 |
|---|---|---|---|---|
| FEAT-01 | TASK-08 | 마피아 채팅 말풍선의 낮·밤 자주색 표시 | 낮에는 밝은 자주색, 밤에는 어두운 자주색으로 표시한다. 본인·상대 말풍선 모두 자주색 계열과 왼쪽 4px 강조선을 유지하고, 낮 복귀 시 밝은 색상으로 돌아온다. | 실제 서버 페이지에서 낮→밤→낮의 계산 색상, 본인·상대 메시지, 데스크톱·모바일 및 reduced-motion 표시를 확인한다. 프리뷰 데이터 검증과 실제 게임 페이즈·채널 전달 검증은 구분한다. |

현재 CSS의 색상 기준은 아래와 같다. 이 표는 새로운 게임 역할이나 권한 추가가 아니라 TASK-08에 포함된 시각적 기능을 명시한다.

| 마피아 채팅 말풍선 | 낮 — 밝은 자주색 | 밤 — 어두운 자주색 |
|---|---|---|
| 상대 메시지 배경 | `#eee7f2` / `rgb(238, 231, 242)` | `#352b3d` / `rgb(53, 43, 61)` |
| 본인 메시지 배경 | `#e3d5e9` / `rgb(227, 213, 233)` | `#4a304b` / `rgb(74, 48, 75)` |

근거: `src/main/resources/static/css/room-detail.css`의 `.channel-mafia` 및 야간 채널 전용 규칙.

**FEAT-01 추가 확인 결과 — PASS(서버 렌더·프리뷰 범위):** 2026-10-03에 현재 소스의 Spring Boot + H2 서버 페이지를 Chrome으로 렌더링했다. 본인·상대 말풍선에서 표의 낮·밤 배경색과 4px 강조선을 계산 스타일로 확인했고, 밤→낮 복귀 시 두 배경색이 원래 낮 색상으로 돌아오는 것도 실제 검사했다. 데스크톱 1440×1000 및 모바일 390×844/reduced-motion 캡처를 생성해 열어 확인했다. 프리뷰 전용 메시지와 테마 상태를 사용했으며 실제 다중 사용자 게임의 페이즈 전환·메시지 전달 검증은 `NOT RUN`이다.

증거: 기존 `output/test_output/2026-10-03/work-items-verification/palette/` 산출물과 후속 최종 `output/test_output/2026-10-03/followup-ui-preview/`의 `computed-style-verification.json`, `day-chat-desktop.png`, `night-chat-desktop.png`, 각 모바일/reduced-motion 캡처. 낮과 밤의 말풍선 RGB는 다르지만 둘 다 자주색, 동일한 본인/상대 구분과 4px 강조선을 써 디자인 계열을 통일했다. 시스템 말풍선은 금색 안내로 투명 배경을 의도적으로 유지한다. 후속 실제 서버 로그 `ui-capture-final.log`; 임시 서버 프로세스 트리 종료 및 18081 포트 해제를 확인했다. 이 결과는 프리뷰 데이터로 채널 표시를 확인한 것이며 실제 다중 사용자 게임 전환은 `NOT RUN`이다.

## 6.1 실행 결과·증거 요약

전체 검증 명령: `.\gradlew.bat test --rerun-tasks --no-daemon --max-workers=1 --console=plain` — `BUILD SUCCESSFUL` (종료 코드 0), Java 181 tests / failures 0 / errors 0 / skipped 0, JavaScript 69 tests / failures 0. Java 결과는 17개 Gradle XML 보고서 합계, JavaScript summary는 Gradle `jsTest` task 출력이다. 최종 로그·보고서: `output/test_output/2026-10-03/luna-final-fixes/gradle-full-rerun.log`, `verification-report.md`; 신규 라우팅 회귀 XML: `java-routing-regression.xml`. 수정 전 재현은 `java-repro-before-fix.log`(최상위 session header 누락, 1 fail/1 pass), `js-repro-before-fix.log`(오래된 버전·UUID 덮어쓰기 2건 재현)이고, 표적 수정 후 로그는 `java-targeted-after-fix-final.log`; 최종 JS 포함 전체 결과는 전체 로그에서 확인한다. 초기 제한 실행의 Mockito attach named-pipe 제약은 승인된 로컬 실행 컨텍스트에서 해결해 전체 테스트를 끝까지 실행했다. 별도 QA 프로필과 Playwright E2E는 요청에서 제외되어 `NOT RUN`이다.

반복·지연 계측: H2 DB 생성/게임 상태 생성/최종 참가자 퇴장·삭제 100회 후 방 행·게임 Map·phase/timer/worker 큐·presence 인덱스·lifecycle 예약은 모두 0이었다. 5개 GC 후 heap 표본은 24,561,320→25,171,904 bytes(+610,584 bytes)였으며 이를 누수 없음의 증명으로 보지 않는다. 로비 tombstone 100개는 5분 TTL·최대 4,096개 제한 정책에 따른 상태다. 같은 게임 상태 갱신을 참가자 8명으로 100회 반복한 JS harness는 카드·select option 재생성 0회, 직접 JS 검사 62.24ms/전체 Gradle 실행 154.53ms, 기존 카드 node·focus 보존을 기록했다. mock latch 설정 DB write 동안 다른 방 join/ready/sync는 87/16/3µs, 즉시·예약 host transfer 지연 중 다른 방 join은 각각 0ms였다. 이 수치는 H2/JVM 및 jsdom/mock 측정으로 운영 처리량이 아니다.

실제 서버 프리뷰: Spring Boot + H2가 `/rooms`, `/rooms/1`을 실제 Thymeleaf 템플릿·CSS·JavaScript로 렌더했다. 캡처 스크립트와 애플리케이션 로그는 `output/test_output/2026-10-03/followup-ui-preview/capture-preview.mjs`, `application-capture.log`, `ui-capture-final.log`다. 데스크톱·모바일/reduced-motion lobby, 준비 카드, 낮/밤 일반·마피아·사망자/system 채팅, 사망 방장 카드를 저장하고 직접 확인했다. 변경 상태 표시용 데이터는 실제 다중 사용자 게임 세션이 아닌 브라우저 프리뷰 데이터다. 사용자용으로 보이는 패치 노트 요약은 이 화면 변경만 반영하며 상세보기와 오늘 하루 숨김 fingerprint 테스트가 통과했다.

실제 변경 파일은 위 작업별 목록 및 현재 Git diff에 있다. 기존 `service`, `dto`, `controller`, room JavaScript/CSS/Thymeleaf 안에서 필요한 정책·버전 DTO·공통 advice 책임만 추가/조정했다. 패키지 구조·프레임워크·의존성은 바꾸지 않았다. 사용자용 게임 내 패치 노트는 사용자에게 보이는 변화만 유지했다. `build.gradle`의 버전 `0.1.2-beta`를 유지했다. 원본 버그·구조 문서와 기존 실패 산출물은 과거 검토 근거로 보존했다.

## 7. 원본 항목과 작업의 대응

| 원본 ID | 작업 ID | 반영 내용 |
|---|---|---|
| BUG-01 | TASK-06, 보조 TASK-05 | 종료 후 직업 추정 메모 정리·게임 식별 |
| BUG-02 | TASK-06·07, 보조 TASK-05 | 선택 상태 정리·카드 스타일·오래된 상태 차단 |
| BUG-03 | TASK-07 | 게임 진행 중 대기방 방장 배경 제거 |
| BUG-04 | TASK-01, 보조 TASK-05 | 일부 미제출 상황의 행동 접수·정산 조사와 응답 식별 |
| BUG-05 | TASK-08 | 야간 사망자 채팅 스타일 유지 |
| BUG-06 | TASK-07 | 준비 완료 연두색 카드 복구 |
| STR-01 | TASK-02 | 타이머·종료·통계 실패 복구 |
| STR-02 | TASK-04 | 전역 잠금 안의 긴 작업 축소 |
| STR-03 | TASK-03 | 삭제된 방의 게임 상태·예약 정리 |
| STR-04 | TASK-05 | 게임·페이즈·상태 버전 식별 |
| STR-05 | TASK-06 | 공유 상태·초기화·파생 상태 책임 정리 |
| STR-06 | TASK-09·14 | 온라인 인원·방 카드·로비 스냅샷 일관성 |
| STR-07 | TASK-07·08 | 카드 생성 경로와 상태·채널·테마 스타일 일치 |
| STR-08 | TASK-10 | 기능 확장에 따른 조건부 책임 분리 |
| STR-09 | TASK-11 | 다중 서버 조건과 상태·복구 설계 |
| 소규모 후보 6건 | TASK-12~17 | 예약 취소·동기화 대상·UI 갱신·표시 규칙·오류 응답 정리 |

## 8. 권장 순서와 릴리스 완료 확인

1. TASK-01 제보 재현과 TASK-02 종료 실패 복구를 먼저 확인한다.
2. TASK-03 삭제 정리와 TASK-04 잠금 경계를 개선한다.
3. TASK-05 식별·순서 정책을 정한 뒤 TASK-06 초기화·상태 책임을 정돈한다. 종료 화면 회귀가 급하면 기존 구조 안의 최소 수정부터 하고 식별 정책과 다시 검증한다.
4. TASK-07·08을 같은 스타일 우선순위 기준으로 검증하고 TASK-09 로비 갱신을 확인한다.
5. TASK-10의 기존 채팅 정책 분리를 완료하고 확장 범위를 별도 보류하며, TASK-11 착수 조건을 기록한 뒤 TASK-12~17의 적용·이월을 결정한다.

- [x] TASK-01~10의 요청 범위, TASK-12~17 및 FIND-01~05의 구현·조사 결과와 증거를 기록했다.
- [x] TASK-03 반복 삭제·heap 표본, TASK-04 mock latch 지연, TASK-15 최대 정원 8명 UI 갱신 측정을 기록했다.
- [x] TASK-10의 기존 채팅 정책 책임 분리·검증을 완료로 표시했고 신규 기능 확장은 별도 보류로 구분했다. TASK-11 다중 서버 작업은 요청 범위에서 제외해 기존 보류 사유를 유지했다.
- [x] 관련 Java·JavaScript 변경을 실제 전체 Gradle 테스트로 검증했다.
- [x] UI 변경은 실제 서버의 Thymeleaf·CSS·JavaScript 페이지로 확인하고 프리뷰를 남겼다.
- [x] H2 반복 삭제·mock latch·jsdom 갱신 측정을 수행했다. 운영 부하 검사는 별도 `NOT RUN`으로 남겼다.
- [x] 미실행 범위를 `NOT RUN`으로 표시했다. 권한에 막혀 실제 테스트를 수행하지 못한 범위는 없다.
- [x] `build.gradle`의 `0.1.2-beta` 버전을 유지했다. 게임 내 패치 노트에는 사용자 영향이 있는 변경만 유지했다.

검증 실행은 `AGENTS.md`를 따른다. 별도 QA 프로필과 Playwright E2E는 실행하지 않았다. 실행 산출물은 `output/test_output/2026-10-03/followup-revalidation/`, `output/test_output/2026-10-03/followup-ui-preview/`, `output/test_output/2026-10-03/luna-final-fixes/`에 보관한다.

TASK-03·04·15는 제한된 로컬/H2/mock/jsdom 측정을 포함해 완료 기준을 검증했다. 운영 DB 부하·실계정 다중 브라우저 게임·Playwright E2E·별도 QA 프로필은 `NOT RUN`이며 이를 릴리스 부하 보증으로 해석하지 않는다. TASK-10의 기존 채팅 권한·수신자 계산 책임 분리는 검증 완료했고, 관전자·신규 역할·채널·특수 승리 규칙 확장은 구체적인 요구가 없어 별도 보류한다. TASK-11 다중 서버 대응은 이번 범위에서 제외되어 기존 보류 상태다. TASK-12~17의 작은 검증 가능 개선은 적용했다.
