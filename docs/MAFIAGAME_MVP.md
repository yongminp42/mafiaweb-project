# MAFIAGAME MVP 문서

> Minimum Viable Product · 현재 구현 범위와 검증 기준

| 항목 | 내용 |
| --- | --- |
| 문서 목적 | 핵심 사용자 가치, 최소 기능 범위, 현재 구현 상태와 검증 기준 정의 |
| 대상 | 기획자, 개발자, 테스트 담당자 |
| 코드 기준일 | 2026-10-05 |
| 현재 프로젝트 버전 | `0.1.2-beta` (`build.gradle` 기준) |
| 문서 상태 | 현재 작업 트리의 애플리케이션 소스·템플릿·CSS·JavaScript·migration과 정적으로 대조 |
| 실행 검증 | 이번 갱신에서 QA·단위 테스트·E2E·브라우저·서버·DB 작업은 모두 `NOT RUN` |
| 관련 문서 | [프로젝트 안내](../README.md), [QA 실행 절차](./QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md) |

이전 프로젝트에서 가져온 문서를 현재 코드에 맞춰 갱신했다. 이 문서의 **구현**은 대응 소스가 있다는 뜻이며, 테스트 통과나 실제 운영 DB 적용을 뜻하지 않는다. 실행 결과는 날짜·실행 ID가 있는 해당 QA 보고서로 확인한다. 이전 프로젝트의 완료 표시와 테스트 결과는 현재 프로젝트의 검증 근거로 재사용하지 않는다.

## 1. 제품 요약

### 1.1 한 문장 정의

별도 클라이언트 설치 없이 4~8명이 웹브라우저에서 같은 방에 모여 역할·토론·투표·밤 행동으로 한 판을 완료하고 다시 플레이하는 실시간 마피아 게임이다.

### 1.2 MVP에서 검증할 사용자 가치

사용자는 다음 흐름을 완료할 수 있어야 한다.

```text
공개 로비 접속 → 가입·로그인 → 방 생성 또는 입장 → 참가자 모집·Ready
→ 방장 게임 시작 → 역할 확인 → 첫 밤
→ 낮 토론 → 지목 투표 → 최종 변론 → 처형 투표 → 밤 반복
→ 승패·전체 역할 확인 → 같은 방 WAITING 복귀 → 다시 Ready·시작
```

지목 후보자가 없으면 변론·처형 투표를 생략하고 밤으로 이동한다. 승리 조건이 충족되면 사이클을 종료한다. 현재 코드에는 인증, 로비, 방 생성·입장, 참가자·Ready·채팅, 서버 타이머, 역할별 행동, 결과·재플레이 및 완료 게임의 계정별 누적 전적 저장이 구현되어 있다. 상세 경기 이력 조회는 후속 기능이다.

### 1.3 마피아 게임 기본 규칙

- 게임 시작 조건은 방장 요청, 현재 참가자 4~8명, 참가자 전원 Ready다. 정원을 모두 채우는 것은 필수 조건이 아니다.
- 역할 확인은 최대 15초이며, 생존 참가자가 전원 확인하면 첫 밤으로 즉시 이동한다. 시간 만료 시에도 첫 밤으로 이동한다.
- 지목 투표는 자신을 제외한 생존자에게 한 번 제출한다. 유효한 단독 최다 득표자가 없으면 처형 없이 밤으로 이동한다.
- 최종 변론의 전체 채널 발언은 지목된 생존 후보자에게만 허용한다.
- 처형 후보자는 처형 투표에 참여할 수 없다. 제출된 유효 표에서 찬성 > 반대일 때만 처형한다. 동률·0:0은 무처형이며, 전체 생존자 과반 참여를 요구하는 규칙은 아니다.
- 밤 행동은 생존·직업·대상·현재 페이즈·마감 시각·중복 제출을 서버에서 검증한다. 시민·군인은 별도의 제출형 밤 행동이 없다.
- 세부 역할 구성, 승리 판정, 채팅 권한 및 재접속 정책은 5장을 기준으로 한다.

근거: [게임 진행 서비스](../src/main/java/kr/or/mafia/mafiagame/service/RoomGameService.java), [게임 규칙](../src/main/java/kr/or/mafia/mafiagame/service/RoomGameRules.java).

---

## 2. 문제와 목표 사용자

### 2.1 해결할 문제

- 친구들과 마피아 게임을 하려면 게임방, 음성 채널, 참가자 조율을 별도로 준비해야 한다.
- 현재 게임 단계와 남은 시간이 명확하지 않으면 참여자가 행동할 타이밍을 놓친다.
- 공개 대화와 직업별 비밀 행동을 같은 공간에서 관리하면 정보가 노출되거나 상태가 엇갈릴 수 있다.
- 새로고침이나 네트워크 끊김 뒤에 참가자·방장·게임 상태가 어긋날 수 있다.

### 2.2 1차 목표 사용자

| 사용자 | 상황 | MVP에서 확인할 행동 |
| --- | --- | --- |
| 플레이어 그룹 | 4~8명이 온라인으로 짧은 게임을 진행하는 그룹 | 방을 만들고 전원이 한 판을 완료함 |
| 소셜 게임 입문자 | 복잡한 설치 없이 웹에서 게임을 경험하려는 사용자 | 방 입장부터 역할 확인까지 혼자 이해함 |
| 방장 | 참가자와 게임 시작을 조율하는 사용자 | 인원·Ready 상태를 확인하고 게임을 시작함 |

관전자, 친구 목록, 랭킹은 후속 기능이다. 첫 MVP에서는 플레이어가 게임을 완료하는 핵심 흐름을 우선한다.

---

## 3. 핵심 검증 가설

각 가설은 기능이 아니라 사용자 행동으로 검증한다.

| ID | 핵심 가설 | 확인할 행동 | 성공 신호 |
| --- | --- | --- | --- |
| H1 | 별도 설치가 필요 없는 브라우저 방식은 진입 장벽을 낮춘다. | 초대 링크 또는 로비에서 접속 후 방 입장 | 방문자 중 회원가입·방 입장 완료 비율이 높음 |
| H2 | 4~8명이 모이는 방과 Ready 흐름은 게임 시작을 충분히 조율한다. | 방 생성, 참가자 모집, 전원 Ready | 방이 정원에 도달하고 시작 조건을 충족함 |
| H3 | 역할·토론·투표·밤 행동의 최소 루프만으로도 한 판의 재미를 전달할 수 있다. | 게임 시작 후 결과 화면까지 진행 | 시작한 게임이 중도 이탈 없이 결과에 도달함 |
| H4 | 서버가 상태와 타이머를 관리하면 여러 참가자에게 일관된 게임 경험을 제공할 수 있다. | 여러 브라우저에서 같은 단계·남은 시간 확인 | 상태 불일치, 중복 행동, 권한 오류가 허용 기준 이하임 |
| H5 | 한 판이 끝난 뒤 결과를 이해하고 같은 게임방에서 다시 시작할 수 있다. | 결과 화면 확인 후 대기방 복귀·다시 시작 | 승패·역할·생존 결과가 표시되고 방 상태가 `PLAYING`에서 `WAITING`으로 전환됨 |
| H6 | 플레이어는 게임을 반복하면서 계정별 승·패 누계를 확인할 수 있다. | 여러 판을 완료하고 프로필 통계 확인 | 완료된 판마다 총 게임 수와 승리 또는 패배가 계정에 한 번씩 반영됨 |

### 3.1 기술 검증 가설

Spring WebSocket/STOMP와 단일 서버의 메모리 상태로 4~8명의 참가자, 채팅, 서버 타이머, 투표 상태를 안정적으로 동기화할 수 있는지 확인한다. 이 가설은 핵심 기능의 동작을 지원하는 기술 가설이며, 단순히 서버가 실행되는 것만으로 완료 처리하지 않는다.

---

H1~H6는 제품 가설이며, 현재 코드가 존재한다는 사실만으로 사용자 전환율·완료율·재플레이 수요가 검증된 것은 아니다. 사용자 행동 지표를 측정하는 별도 검증이 필요하다.

## 4. MVP 최소 기능 범위

### 4.1 Must Have: 없으면 한 판을 검증할 수 없는 기능

| 기능 | 현재 최소 구현 | 구현 상태 |
| --- | --- | --- |
| 인증 | 닉네임·이메일·비밀번호·약관 동의 가입, 이메일 로그인·로그아웃 | 구현 |
| 로비 | 방 목록·검색·상태 필터, 잠금 여부·현재 인원·온라인 인원 표시 | 구현 |
| 방 생성·입장 | 제목·4~8명 정원·선택적 비밀번호, 서버 입장 검증 | 구현 |
| 실시간 참가자 | 세션·참가자·방장·Ready 상태 동기화 | 구현 |
| 채팅 채널 | 전체·마피아·사망자 채널, 서버 권한과 수신자 분리 | 구현 |
| 게임 시작 | 방장·최소 4명·현재 참가자 전원 Ready 검증 | 구현 |
| 역할 배정 | 인원별 고정 구성의 7종 직업, 개인 큐 전달과 규칙상 정보 공개 | 구현 |
| 게임 페이즈 | 역할 확인 15초·낮 60초·지목/변론/처형 각 20초·밤 35초 | 구현 |
| 행동·투표 | 지목·처형·마피아/스파이/의사/경찰/영매사 행동 검증 | 구현 |
| 승패 판정 | 생존 진영과 접선 상태를 반영한 서버 승리 판정 | 구현 |
| 결과 | 전적 저장 후 승리 진영·역할·생존 결과, 같은 방 재대기 | 구현 |

게임 종료 후 같은 방을 `PLAYING`에서 `WAITING`으로 전환하고 Ready를 초기화한다. 구현 상태와 실행 검증 상태는 구분한다. 위 기능의 이번 실행 검증은 모두 `NOT RUN`이다.

### 4.2 Should Have: 검증과 반복 플레이를 돕는 기능

| 항목 | 현재 상태 |
| --- | --- |
| 초대 URL·초대 코드 | 전용 생성·복사·초대 관리 UI는 미구현 |
| 계정별 총 게임 수·승리·패배 누적 및 프로필 (F-24) | 구현 |
| 경험치·레벨 | 승리 +500 XP, 패배 +100 XP, 프로필·참가자 레벨 표시 구현 |
| 참가자 직업 추정 메모 | 이 브라우저의 localStorage에 저장하는 개인 메모 구현 |
| 방 설정·역할 구성 도움말 | 방장 설정 모달과 정원별 도움말 구현 |
| 상세 경기 이력·랭킹 | 미구현 |
| 낮 건너뛰기 투표 | 미구현 |
| 운영 진단 | 기존 서버·QA 로그 기반. 전용 운영자 관리 화면은 미구현 |

### 4.3 Won’t Have: 첫 구현에서 제외하는 기능

- 음성 채팅
- 친구 목록, 신고, 랭킹, 상세 업적
- 관전자 모드
- 방장 강퇴와 복잡한 운영 도구
- 아이템, 재화, 상점, 광고 수익화
- 다중 서버·Redis 기반 분산 게임 상태
- 모바일 전용 앱

이 기능들은 핵심 게임 루프의 수요와 재플레이가 확인된 뒤 우선순위를 다시 정한다.

### 4.4 기능 우선순위 번호

기능을 구현할 때 “좋아 보이는 기능”을 모두 같은 수준으로 다루지 않기 위해 다음 번호를 사용한다.

| 번호 | 명칭 | 의미 | MAFIAGAME 적용 기준 |
| --- | --- | --- | --- |
| 1 | Bare Minimum | 없으면 핵심 가설을 검증할 수 없는 필수 기능 | 방 입장, 게임 시작, 역할, 페이즈, 투표, 승패, 결과 |
| 2 | Advanced | 검증 품질과 사용성을 높이지만 첫 구현에서 없어도 되는 기능 | 초대 코드, 다시 하기, 간단한 전적, 재접속 복귀 |
| 3 | Nightmare | 있으면 좋지만 첫 검증의 범위를 크게 넓히는 추가 기능 | 음성, 랭킹, 아이템, 관전자, 다중 서버 |

번호는 개발 난이도가 아니라 MVP 완성에 미치는 영향을 나타낸다. 구현 중 새로운 기능이 제안되면 다음 세 질문으로 번호를 다시 정한다.

1. 이 기능이 없으면 사용자가 한 판을 시작하거나 끝낼 수 없는가?
2. 이 기능으로 확인하려는 사용자 가설이 명확한가?
3. 이번 구현 검증에서 확인할 동작과 연결되는가?

### 4.5 요구사항 정의서(기능·비기능 명세)

**구현**은 소스상 대응 구현 확인, **부분 구현**은 요구사항의 일부만 존재, **미구현**은 해당 흐름을 현재 소스에서 확인하지 못한 상태다. 모든 항목의 이번 실행 검증은 `NOT RUN`이다. 기존 기능 ID를 유지하며 F-13~F-21에 새 번호를 임의 배정하지 않는다.

| ID | 요구사항 | 우선순위 | 현재 코드 기준 동작·완료 기준 | 구현 상태 |
| --- | --- | --- | --- | --- |
| F-01 | 로비와 방 목록 | 1 | 제목·상태·잠금·인원, 검색·상태 필터와 로비 온라인 인원 표시 | 구현 |
| F-02 | 방 생성·입장 | 1 | 4~8명 정원, 제목·비밀번호·잠금 방 접근 권한을 서버 검증 | 구현 |
| F-03 | 참가자·Ready 동기화 | 1 | 사용자별 참가자·Ready·방장 상태 동기화, 대기 중 준비 완료 카드는 연두색 | 구현 |
| F-04 | 대기방 채팅 | 1 | 같은 방 전체 채팅, 공백·300자 제한 및 참가 권한 검증 | 구현 |
| F-05 | 게임 시작 | 1 | 방장·최소 4명·현재 참가자 전원 Ready, WAITING → PLAYING 전환 | 구현 |
| F-06 | 역할과 개인 정보 | 1 | 개인 역할 전달, 종료 전 공개 상태의 직업 비노출. 마피아 동료·직업 조사·군인 공개는 규칙상 예외 | 구현 |
| F-07 | 페이즈와 서버 타이머 | 1 | 역할 확인 → 첫 밤, 서버 종료 시각 방송과 현재 상태 재동기화 | 구현 |
| F-08 | 투표·밤 행동 | 1 | 생존·역할·페이즈·마감·대상·중복 요청 검증, 후보자 투표 제외·동률 처리 | 구현 |
| F-09 | 결과·재플레이 | 1 | 전적 저장 완료 후 승패·역할·생존 결과, WAITING·Ready 초기화 후 새 게임 | 구현 |
| F-10 | 초대·다시 하기 | 2 | 같은 방 재플레이 구현. 전용 초대 URL·코드 생성 기능은 미구현 | 부분 구현 |
| F-11 | 상세 전적·랭킹 | 3 | 경기별 상세 조회·순위 기능은 후속 검토. 계정 요약 누계는 F-24로 구분 | 미구현 |
| F-12 | 낮 건너뛰기 투표 | 2 | 제안 규칙: 낮 생존자 과반 찬성 시 NOMINATION_VOTE로 전환 | 미구현 |
| F-22 | 게임 중 재입장 유예 | 2 | 마지막 세션 종료 후 30초 유예, 복귀 시 이탈 예약 취소, 만료 시 대기 행동 제거·승리 재판정 | 구현 |
| F-23 | DuckDNS 자동 갱신·운영 진단 | 2 | WebSocket 허용 Origin에 DuckDNS 주소 존재. 자동 갱신·DNS/외부 접속 진단 구현은 저장소에서 확인되지 않음 | 저장소 구현 미확인 |
| F-24 | 계정별 승·패 누적 기록 | 2 | 완료 게임의 전체 참가자 총 게임 수·승패·XP를 한 번만 트랜잭션으로 반영, 프로필 표시 | 구현 |

F-23의 외부 운영 환경 적용 여부는 이번 작업에서 확인하지 않았다. 주소 설정만으로 자동 갱신 기능을 구현 처리하지 않는다.

F-24는 경기별 상세 이력이 아닌 계정 요약 누계다. `GameResultStatsService`는 `game_completion.game_id`의 중복 방지 표식과 참가자 통계 갱신을 같은 트랜잭션에서 처리한다. 사망·이탈 참가자도 해당 게임의 참가자 목록을 기준으로 집계한다. 저장 실패 시 현재 서버 프로세스에서 재시도하며, 저장이 끝나기 전에는 완료 결과 공개·재대기 처리를 지연한다. 서버 재시작 후 미완료 게임·미저장 결과를 복원하는 기능은 없다.

#### 비기능 요구사항

| ID | 요구사항 | 소스상 대응 구현 | 실행 검증 |
| --- | --- | --- | --- |
| NFR-01 | 비밀번호 BCrypt 저장, 비밀값의 로그·보고서 기록 금지 | BCryptPasswordEncoder, 가입·방 비밀번호 해시 처리. 모든 로그의 비밀값 부재를 이번 정적 비교로 보증하지 않음 | NOT RUN |
| NFR-02 | 보호 기능 인증과 방 참가 권한 검사 | 공개 로비·인증·정적 리소스 및 WS handshake 예외. 로비 인원 구독은 공개, 방 메시지·개인 큐는 인증/참가 권한 검사 | NOT RUN |
| NFR-03 | 다중 세션 중복 제거·방 이동 정리·온라인 인원 동기화 | RoomPresenceService와 로비 방송의 사용자·세션 인덱스·버전 관리 | NOT RUN |
| NFR-04 | 4~8명 정원과 동시 입장 초과 방지 | 서버 정원 검사, 참가자 인덱스 락과 설정·시작 예약 흐름 | NOT RUN |
| NFR-05 | 서버 기준 게임 단계·타이머, 오래된 상태 차단 | 서버 phaseEndsAt 및 gameId/gameNumber/phaseSequence/stateVersion 등 식별·버전 정보 | NOT RUN |
| NFR-06 | 역할·투표·행동·채팅 권한 검증 | RoomGameService, RoomGameRules, RoomGameChatPolicy의 서버 검사 | NOT RUN |

근거: [보안 설정](../src/main/java/kr/or/mafia/mafiagame/config/SecurityConfig.java), [STOMP 권한 검사](../src/main/java/kr/or/mafia/mafiagame/config/WebSocketAuthorizationInterceptor.java), [전적 저장](../src/main/java/kr/or/mafia/mafiagame/service/GameResultStatsService.java).

---

## 5. 최소 게임 규칙

### 5.1 역할

서버는 실제 참가자 수에 따른 역할 구성을 만들고 참가자 순서를 섞어 배정한다.

| 게임 인원 | 현재 역할 구성 |
| --- | --- |
| 4명 | 마피아 1, 경찰 1, 의사 1, 시민 1 |
| 5명 | 마피아 1, 경찰 1, 의사 1, 시민 2 |
| 6명 | 마피아 1, 스파이 1, 경찰 1, 의사 1, 군인 1, 시민 1 |
| 7명 | 마피아 2, 경찰 1, 의사 1, 군인 1, 영매사 1, 시민 1 |
| 8명 | 마피아 2, 스파이 1, 경찰 1, 의사 1, 군인 1, 영매사 1, 시민 1 |

| 역할 | 밤 행동·규칙 |
| --- | --- |
| 마피아 | 생존한 비마피아팀 대상 제거 지목. 제출된 공격의 최다 지목 대상을 선택하고, 최다 동률이면 동률 대상 중 무작위 선택. 다른 마피아의 닉네임을 개인 역할 정보로 확인 |
| 스파이 | 자신을 제외한 생존자 직업 조사. 마피아 조사 시 접선하여 마피아 채널 사용 가능. 제거 행동 없음 |
| 의사 | 생존자 1명 보호. 자기 보호·연속 자기 보호 허용. 최종 제거 대상과 같으면 사망 방지 |
| 경찰 | 생존자 1명 진영 조사. 마피아팀/시민팀만 전달하고 구체적 직업은 전달하지 않음 |
| 군인 | 제출형 밤 행동 없음. 의사 보호가 없는 마피아 공격을 한 번 방어하고 군인임이 공지됨 |
| 영매사 | 사망자 직업 조사, 생존 중에도 사망자 채널 사용·수신 가능 |
| 시민 | 밤 행동 없이 대기, 낮 토론·투표 참여 |

밤에는 공격 대상 결정 → 의사 보호 → 군인 방어 또는 사망 확정 → 생존 조사자의 조사 결과 처리 순으로 진행한다. 밤 정산 때 사망한 조사자에게 조사 결과를 보내지 않는다. 밤 행동은 역할별 최대 한 번이며, 페이즈 마감 후 요청은 거부한다.

공개 게임 상태의 직업은 전적 저장까지 완료된 `FINISHED`에서 공개한다. 종료 전 예외 정보는 마피아 동료 목록, 스파이·영매사 개인 조사 결과 및 군인 방어 공지다. 이를 일반 사용자에게 전체 직업을 공개하는 기능과 구분한다.

### 5.2 게임 단계와 시간

| 페이즈 | 표준 시간 | 진행 규칙 |
| --- | --- | --- |
| ROLE_ASSIGNMENT | 15초 | 전원 확인 또는 만료 시 첫 NIGHT |
| NIGHT | 35초 | 역할별 행동을 정산하고 승리 미충족 시 DAY_DISCUSSION |
| DAY_DISCUSSION | 60초 | 종료 시 NOMINATION_VOTE |
| NOMINATION_VOTE | 20초 | 단독 최다 지목자가 있으면 FINAL_DEFENSE, 없으면 NIGHT |
| FINAL_DEFENSE | 20초 | 후보자만 전체 채널 변론, 이후 EXECUTION_VOTE |
| EXECUTION_VOTE | 20초 | 찬성 > 반대일 때 처형 후 승리 판정, 미종료 시 NIGHT |
| FINISHED | 0초 | 전적 저장 완료 결과·전체 역할 공개 후 재대기 |

`MAFIAGAME_PHASE_PROFILE=short`이면 종료 외 페이즈는 3초로 단축된다. 위 표는 `GamePhase.standardDurationSeconds()`가 제공하는 표준 규칙이며, 단축 실행 시간을 제품의 기본 시간으로 쓰지 않는다.

근거: [GamePhase](../src/main/java/kr/or/mafia/mafiagame/dto/GamePhase.java).

### 5.3 추가 기능: 낮 건너뛰기 투표

F-12는 미구현이다. 후속 제안은 낮에 생존자 과반이 찬성하면 지목 투표로 즉시 전환하는 것이다. 역할 확인의 전원 확인 조기 전환과는 별개 기능이다.

### 5.4 승리 조건

- **시민 승리:** 생존한 마피아팀 역할(마피아·스파이)이 0명일 때.
- **마피아 승리:** 시민 승리 조건이 아니면서 `aliveMafiaTeamForParity >= aliveCitizenFaction`일 때.
- 동수 판정의 마피아팀 인원에는 생존 마피아와 접선한 생존 스파이를 포함한다. 미접선 스파이는 이 인원과 시민 진영 인원 모두에서 제외한다.
- 미접선 스파이도 마피아팀 역할이므로 시민 승리의 마피아팀 전멸 검사와 완료 게임의 승패 집계에는 포함한다.
- 의사·경찰·군인·영매사·시민은 시민 진영이다. 사망·이탈 확정 인원은 생존 인원 판정에서 제외한다.

승리 조건은 처형·밤 정산·이탈 등 상태 변경 시 서버에서 다시 판정한다.

### 5.5 게임 중 연결 종료와 재입장

- 게임 중 마지막 세션이 종료되면 기본 30초 재입장 유예를 제공한다.
- 같은 사용자가 유예 안에 복귀하면 이탈 예약을 취소하고 기존 게임 상태와 현재 페이즈에서 유효한 대기 행동을 유지한다.
- 만료 시 이탈을 확정하고 관련 투표·밤 행동을 정리한 뒤 승리 조건을 다시 판정한다.
- 방장 위임의 기본 유예는 별도 10초다. 게임 참가자 재입장 유예와 혼동하지 않는다.
- 현재 설정은 `mafiagame.room.game-departure-grace-period=30s`, `mafiagame.room.host-transfer-grace-period=10s`다.
- 서버 재시작 시 진행 게임의 메모리 상태는 복원하지 않고, DB의 중단된 PLAYING 방을 WAITING으로 돌리는 복구 흐름이 있다.

### 5.6 채팅 권한

| 상황·채널 | 현재 권한 |
| --- | --- |
| 대기방·게임 종료 후 | 전체 채널 사용 |
| 역할 확인 | 채팅 제한 |
| 낮 전체 채널 | 생존자 대화, 최종 변론 때는 후보자만 발언 |
| 밤 전체 채널 | 생존자 발언 제한 |
| 마피아 채널 | 생존 마피아와 접선한 생존 스파이 |
| 사망자 채널 | 사망자 및 생존 영매사 |
| 사망자의 전체 채널 요청 | 일반 생존자에게 방송하지 않고 사망자 채널 수신 권한 범위로 개인 전달 |

채널 선택 UI만으로 권한을 보장하지 않는다. 서버가 참가자·게임 상태를 검증하고 마피아·사망자 메시지를 권한 있는 사용자에게 개인 전송한다. 영매사는 사망자 채널을 수신하는 생존자 예외다.

근거: [재입장·참가자 상태](../src/main/java/kr/or/mafia/mafiagame/service/RoomPresenceService.java), [채팅 권한](../src/main/java/kr/or/mafia/mafiagame/service/RoomGameChatPolicy.java).

---

## 6. 핵심 사용자 흐름과 완료 기준

### 6.1 첫 게임 흐름

| 단계 | 사용자 행동 | 완료 기준 |
| --- | --- | --- |
| 1 | 공개 로비 접속 | 방 목록·상태·인원을 이해함 |
| 2 | 가입·로그인 | 보호 기능을 사용할 인증 상태가 됨 |
| 3 | 방 생성 또는 입장 | 같은 방에 4~8명 참가, 잠금·정원 검증 적용 |
| 4 | Ready | 각 참가자 준비 상태와 연두색 카드가 동기화됨 |
| 5 | 방장 게임 시작 | 최소 인원·전원 Ready를 서버 검증 |
| 6 | 역할 확인 | 개인 역할과 허용된 동료 정보를 확인 |
| 7 | 첫 밤·반복 게임 진행 | 서버 페이즈·마감 시각과 행동 권한이 일치 |
| 8 | 결과 확인 | 전적 저장 후 승리 진영·역할·생존 상태 표시 |
| 9 | 재플레이 | 같은 방에서 Ready 초기화 후 새 게임 시작 |
| 10 | 프로필 확인 | 누적 총 게임 수·승패·경험치·레벨 표시 |

### 6.2 제품 완료 정의

소스상 구현과 별도로 다음 동작을 실제 실행에서 확인해야 한다.

- 실제 참가자 4·5·6·7·8명 구성에서 시작부터 결과·같은 방 재플레이까지 진행한다.
- 정원, 방장, Ready, 페이즈, 역할, 생존, 대상, 마감 및 중복 요청을 서버가 검증한다.
- 일반 공개 상태와 역할·조사·마피아·사망자 개인 메시지의 수신 권한이 구분된다.
- 재접속·중도 이탈·다중 세션·방 이동에서 참가자·방장·타이머가 일관된다.
- 정상 완료 게임의 전적이 전체 참가자에게 한 번 반영되고, 실패·미완료 게임은 완료 통계로 처리되지 않는다.
- 이전 게임·이전 페이즈의 메시지가 새 화면·개인 결과를 덮어쓰지 않는다.
- 현재 프로필의 필수 사례와 브라우저 내부 녹화 증거가 해당 실행의 보고서에 기록된다.

이번 문서 갱신에서는 위 실행 검증을 수행하지 않았다.

### 6.3 정보구조(IA)

```text
MAFIAGAME
├── 공개 로비: 방 목록·검색·상태 필터·온라인 인원·패치노트
├── 인증: 로그인·회원가입·약관 동의·로그아웃
├── 방 생성·잠금 방 접근: 제목·4~8명 정원·선택적 비밀번호
├── 게임방
│   ├── 대기: 참가자·방장·Ready·전체 채팅·방 설정·도움말
│   ├── 진행: 역할 확인·첫 밤·낮·지목·변론·처형·밤
│   ├── 개인 영역: 역할 정보·조사 결과·직업 추정 메모
│   └── 결과: 승리 진영·전체 역할·생존 상태·같은 방 재대기
└── 사용자 프로필: 소개·가입 시기·총 게임 수·승패·경험치·레벨
```

실제 화면의 기준은 `src/main/resources/templates/auth/**`, `rooms/**`, `users/detail.html`과 대응 CSS·JavaScript다. 이전 프로젝트의 스크린샷 6개는 현재 저장소에 없어 참조를 제거했다. 이번 문서 작업에서 새 화면 캡처는 생성하지 않았다.

### 6.4 사용자·시스템 상호작용 흐름

```mermaid
flowchart TD
    Lobby[공개 로비] --> Auth[가입·로그인]
    Auth --> Entry[방 생성·입장]
    Entry --> Ready[현재 참가자 전원 Ready]
    Ready --> Start[방장 시작·4~8명 검증]
    Start --> Role[역할 확인 15초]
    Role --> Night[밤 35초·첫 밤 포함]
    Night --> Win{승리 조건 충족?}
    Win -- 아니오 --> Day[낮 토론 60초]
    Day --> Nom[지목 투표 20초]
    Nom --> Candidate{단독 최다 후보자?}
    Candidate -- 없음 --> Night
    Candidate -- 있음 --> Defense[최종 변론 20초]
    Defense --> Vote[처형 투표 20초]
    Vote --> Execution[찬성 > 반대일 때 처형]
    Execution --> Win
    Win -- 예 --> Stats[완료 전적 저장]
    Stats -- 실패 --> Pending[결과 저장 대기·재시도]
    Pending --> Stats
    Stats -- 완료 --> Result[결과·전체 역할 공개]
    Result --> Waiting[같은 방 WAITING·Ready 초기화]
    Waiting --> Ready
```

잘못된 비밀번호·정원 초과는 입장을 거부하고 오류를 표시한다. 권한 없는 채팅·게임 요청은 서버에서 거부하고 개인 오류로 안내한다. 연결 종료 후 복귀는 현재 상태를 재동기화하며, 게임 중 유예 만료는 이탈 정리와 승리 재판정으로 이어진다.

### 6.5 UI 정의서

현재 템플릿·CSS·JavaScript를 기준으로 작성했다. 실제 서버 렌더링·브라우저 시각 확인은 이번 작업에서 `NOT RUN`이다.

| 화면·요소 | 현재 동작 |
| --- | --- |
| 로그인·회원가입 | 브랜드 레이아웃, 입력·오류·약관 안내, 인증 화면 이동 |
| 로비 | 검색·상태 필터·방 카드·온라인 인원, 현재 버전 패치노트 모달과 상세보기 |
| 패치노트 하루 숨김 | 버전·내용 fingerprint 기반 숨김 동작 |
| 방 생성·입장 | 4~8명 정원과 선택적 비밀번호, 잠금 방 비밀번호 확인 |
| 참가자 카드 | 방장·준비·생존 상태, 대기 중 Ready 카드는 연두색. 게임 진행·사망 카드에는 Ready 색상 적용 제한 |
| 게임 패널 | 페이즈·남은 시간·역할 확인·행동 버튼·지목·처형·개인 결과·승패 표시 |
| 방 설정 | 방장만 대기 상태에서 정원·비밀번호 변경. 현재 참가자보다 작은 정원 거부 |
| 설정 저장 안내 | POST 후 페이지 이동·재렌더링 시 설정 모달을 다시 표시하고 좌측 하단에 성공·오류 안내 |
| 도움말 | 현재 방 정원에 맞는 역할 구성과 게임 규칙 |
| 직업 추정 메모 | 다른 참가자에 대한 추정을 이 브라우저에만 저장·삭제. 게임 전환 시 메모 정리 |
| 데스크톱·모바일 배치 | 데스크톱 구역 너비 조절·키보드 조작, 모바일에서 채팅을 참가자 영역 위로 배치 |
| 사용자 프로필 | 총 게임 수·승리·패배·경험치·레벨 진행 표시 |

#### 채팅·준비 상태·밤 테마

- `PUBLIC` 말풍선은 낮에 밝은 회색 계열이며, 밤에는 어두운 테마 색상을 적용한다.
- `MAFIA` 말풍선은 **낮에 밝은 자주색, 밤에 어두운 자주색**으로 구분한다.
- `DEAD` 말풍선은 낮에 회색 배경과 붉은 계열 강조를 사용하고, 밤에는 어두운 배경·붉은 계열 강조를 적용한다.
- 준비 완료의 연두색은 대기방 상태를 나타낸다. 게임 중 선택·생존·사망 표시는 별도 상태와 색상으로 처리한다.
- 밤에는 페이지 배경뿐 아니라 카드·채팅 패널·입력창·버튼 등에도 어두운 테마를 적용한다. 낮·종료·대기 복귀 시 해당 상태에 맞춰 되돌린다.
- 기본 테마 전환은 `.8s ease-in-out`이며, 움직임 줄이기 설정에서는 전환 효과를 줄인다.
- `게임 목록으로`는 버튼 형태로 제공한다. 현재 화면의 색·배치 기준은 실제 CSS이며, 이전 문서의 회색 배경·회색 마피아 말풍선 설명을 재사용하지 않는다.

근거: [게임방 템플릿](../src/main/resources/templates/rooms/detail.html), [설정·도움말 모달](../src/main/resources/templates/rooms/fragments/room-dialogs.html), [게임방 CSS](../src/main/resources/static/css/room-detail.css), [참가자 UI](../src/main/resources/static/js/room-participants-ui.js).

### 6.6 사용자 스토리보드

| 장면 | 사용자 행동 | 시스템 반응 | 확인할 경계 |
| --- | --- | --- | --- |
| 탐색 | 공개 로비 조회·방 선택 | 방 목록·인원 표시 | 공개 기능과 인증 기능 |
| 인증 | 가입·로그인 | 입력 검증·인증 세션 | 이메일·닉네임 중복, 약관·비밀번호 |
| 입장·대기 | 입장·Ready·채팅 | 참가자·준비·메시지 동기화 | 잠금·정원·사용자별 세션 |
| 시작 | 방장 게임 시작 | PLAYING·역할 확인·첫 밤 | 최소 인원·전원 Ready |
| 진행 | 토론·투표·밤 행동 | 서버 상태 전이·권한 검사 | 생존·페이즈·마감·중복 |
| 결과 | 승패·프로필 확인 | 원자적 전적 저장 후 결과 | 중복 집계·저장 실패 |
| 반복 | 다시 Ready·시작 | 새 게임 식별자·역할·투표 | 이전 게임 메시지·메모 |
| 이탈 | 연결 종료·재접속 | 유예·동기화·만료 정리 | 30초 재입장·10초 방장 위임 |

---

## 7. 현재 구현과 남은 개발 항목

### 소스상 구현 확인 영역

다음 목록은 구현 위치를 확인한 기록이며, 실행 테스트 완료 체크리스트가 아니다.

- 인증, 공개 로비, 방 생성·잠금 방 입장, 프로필 조회.
- 사용자별 다중 세션·참가자·Ready·방장·온라인 인원 동기화.
- 4~8명 시작 조건, 역할 배정·확인 후 첫 밤, 표준 페이즈 시간.
- 지목·변론·처형·7종 직업 규칙과 채팅 수신 권한.
- 30초 게임 재입장 유예, 10초 방장 위임 유예, 이탈·빈 방 정리.
- 완료 결과 저장 대기·재시도, 계정 누적 전적·XP·레벨.
- 동일 방 재플레이, 게임·상태 버전을 사용한 메시지 구분.
- 준비 완료 연두색 카드, 낮·밤 자주색 마피아 말풍선, 전체 게임방 밤 테마.
- 방 설정 모달, 정원별 도움말, 개인 추정 메모, 반응형 구역 배치.
- 밤 결과가 상태 갱신보다 먼저 도착할 때 보관 후 다음 낮·종료 상태에서 표시하는 UI 흐름.

### 남은 개발·운영 확인 항목

| 항목 | 현재 구분 |
| --- | --- |
| F-10 초대 URL·코드 관리 | 재플레이와 분리된 미구현 부분 |
| F-11 상세 경기 이력·랭킹 | 미구현 |
| F-12 낮 건너뛰기 투표 | 미구현 |
| F-23 DuckDNS 자동 갱신·운영 진단 | 저장소 구현 미확인, 외부 운영 상태 별도 확인 |
| 서버 재시작 후 진행 경기·저장 대기 결과 복원 | 미구현, 현재는 중단 방 재대기 처리 |
| 현재 코드의 실행 검증 | 이번 작업 NOT RUN, 별도 요청·실행 보고서 필요 |

F-22와 F-24는 미구현 목록에서 제거한다. `game_completion`은 완료·중복 집계 방지 기록이며, 경기별 참여자·행동·투표 상세 이력 기능을 대체하지 않는다.

### 7.1 주요 클래스 다이어그램

모든 필드·메서드의 전체 명세가 아닌 현재 책임·의존 관계의 요약이다.

```mermaid
classDiagram
    AuthController --> SignupService
    SignupService --> UserMapper
    UserService --> UserMapper
    RoomController --> RoomService
    RoomController --> RoomPresenceService
    RoomService --> RoomMapper
    RoomPresenceController --> RoomPresenceService
    RoomPresenceController --> RoomGameLifecycleService
    RoomGameController --> RoomGameService
    RoomGameLifecycleService --> RoomPresenceService
    RoomGameLifecycleService --> RoomService
    RoomGameLifecycleService --> RoomGameService
    RoomPresenceService --> RoomPresenceLifecycleCoordinator
    RoomPresenceService ..> RoomPresenceLifecyclePolicy
    RoomPresenceLifecycleCoordinator --> RoomPresenceTaskScheduler
    RoomPresenceService --> LobbyPresenceBroadcaster
    RoomGameService --> RoomGameRules
    RoomGameService --> RoomGameChatPolicy
    RoomGameService --> GamePhaseScheduler
    RoomGameService --> RoomGameMessageFactory
    RoomGameService --> RoomGameMessageService
    RoomGameService --> GameResultStatsService
    GameResultStatsService --> UserMapper
    ChatController --> ChatService
    ChatService --> RoomPresenceService
    ChatService --> RoomGameService

    class SignupService {
        +signup(nickname, email, password, passwordConfirm) void
    }
    class RoomGameState {
        +long roomId
        +String phase
        +long phaseEndsAt
        +String gameId
        +long gameNumber
        +long phaseSequence
        +long stateVersion
        +boolean completionPending
    }
    class GameRoleAssignment {
        +String role
        +boolean confirmed
        +boolean mafiaChatUnlocked
        +List mafiaTeammates
        +String gameId
        +long gameNumber
        +long roleVersion
    }
    class GameActionRequest {
        +Long targetUserId
        +Boolean execute
        +String action
    }
    class GamePlayer {
        +long userId
        +String nickname
        +boolean alive
        +GameRole role
    }
    RoomGameService ..> RoomGameState
    RoomGameService ..> GameRoleAssignment
    RoomGameController ..> GameActionRequest
    RoomGameState ..> GamePlayer
```

| 책임 영역 | 현재 담당 |
| --- | --- |
| 약관 동의와 가입 화면 오류 | AuthController |
| 가입 값·비밀번호 확인·중복 검사·해시·사용자/통계 저장 | SignupService |
| 방 DB 조회·생성·설정·상태 변경 | RoomService / RoomMapper |
| 사용자·세션·참가자·Ready·시작 예약 | RoomPresenceService |
| 이탈·방장 위임·빈 방 예약·정리 | RoomPresenceLifecycleCoordinator / RoomPresenceLifecyclePolicy / RoomPresenceTaskScheduler |
| 게임 시작 및 종료 후 재대기 연결 | RoomGameLifecycleService |
| 게임 상태·행동 접수·페이즈 조정 | RoomGameService |
| 역할 구성·승리·표 집계·밤 정산 계산 | RoomGameRules |
| 채팅 권한·개인 채널 수신자 | RoomGameChatPolicy |
| 페이즈 예약·취소·전적 재시도 예약 | GamePhaseScheduler |
| 게임 메시지 생성·STOMP 전달 | RoomGameMessageFactory / RoomGameMessageService |
| 완료 표식·계정 통계의 트랜잭션 | GameResultStatsService |
| 프론트엔드 연결·버전 수용·행동·개인 결과·카드 | room-connection.js / room-state.js / room-game-ui.js / room-participants-ui.js / chat.js |

역할 확인 요청은 `GameActionRequest.action=ROLE_CONFIRM`을 사용한다. `GamePlayer.role`은 존재하되, 일반 진행 공개 상태에서는 null이고 전적 저장까지 완료한 종료 상태에서 채운다. 가입 약관 동의는 `AuthController`가 검사하며 `SignupService.signup`의 인수에는 포함되지 않는다.

### 7.2 주요 기능 시퀀스 다이어그램

#### 회원가입·로그인

```mermaid
sequenceDiagram
    actor User as 사용자
    participant Browser as 브라우저
    participant Auth as AuthController
    participant Signup as SignupService
    participant Mapper as UserMapper
    participant Security as Spring Security
    User->>Browser: 가입 정보·약관 동의 제출
    Browser->>Auth: POST /signup
    Auth->>Auth: 약관 동의 확인
    Auth->>Signup: signup(nickname,email,password,passwordConfirm)
    Signup->>Signup: 형식·비밀번호·중복 검사 및 BCrypt
    Signup->>Mapper: user 및 user_stats 저장(트랜잭션)
    Auth-->>Browser: /login?signup 이동
    User->>Browser: 이메일·비밀번호 제출
    Browser->>Security: POST /login
    Security->>Mapper: 이메일로 사용자 조회
    Security-->>Browser: 인증 후 /rooms 이동
```

사전 중복 조회는 사용자 안내이며, 동시 가입 경합의 최종 방어는 DB 고유 제약이다. 현재 V2는 닉네임 UNIQUE 추가를 정의한다. live DB 적용 여부는 이 문서 갱신에서 검사하지 않았다.

#### 방 생성·입장·Ready

```mermaid
sequenceDiagram
    participant Browser as 브라우저
    participant Room as RoomController/RoomService
    participant Mapper as RoomMapper
    participant Interceptor as STOMP 권한 검사
    participant Presence as RoomPresenceController/Service
    Browser->>Room: POST /rooms
    Room->>Room: 제목·정원·비밀번호 검증·해시
    Room->>Mapper: game_room·방장 room_members 저장
    Room-->>Browser: /rooms/roomId 이동
    opt 잠금 방의 다른 참가자
        Browser->>Room: POST /rooms/roomId/access
        Room->>Room: 비밀번호 확인·세션 접근 권한 기록
        Room-->>Browser: 게임방 이동
    end
    Browser->>Interceptor: STOMP join
    Interceptor->>Presence: 인증된 join 요청
    Presence->>Presence: 잠금·정원·게임 상태·다중 세션 검사
    Presence-->>Browser: 참가자·Ready 상태 방송
    Browser->>Interceptor: STOMP ready
    Interceptor->>Presence: 인증·방 참가 권한 확인
    Presence-->>Browser: 최신 참가자·Ready 방송
```

#### 게임 시작·종료·전적·재플레이

```mermaid
sequenceDiagram
    participant Browser as 브라우저
    participant Presence as RoomPresenceService
    participant Lifecycle as RoomGameLifecycleService
    participant Room as RoomService
    participant Game as RoomGameService
    participant Stats as GameResultStatsService
    participant Mapper as UserMapper
    participant Messaging as RoomGameMessageService
    Browser->>Lifecycle: 인증·방 참가 확인된 start
    Lifecycle->>Presence: withValidatedGameStart
    Presence->>Presence: 방장·4~8명·전원 Ready·시작 예약
    Presence->>Lifecycle: 검증된 시작 context
    Lifecycle->>Room: WAITING → PLAYING
    Lifecycle->>Game: startGame
    Game->>Messaging: 역할 확인 상태·개인 역할
    Messaging-->>Browser: 게임·역할 정보
    Browser->>Game: 역할 확인·투표·밤 행동
    Game->>Game: 첫 밤·페이즈·승리 판정
    Game->>Stats: recordCompletedGame
    Stats->>Mapper: 완료 표식·모든 참가자 통계(동일 트랜잭션)
    alt 전적 저장 실패
        Stats-->>Game: 예외
        Game->>Game: 결과 저장 대기·재시도 예약
    else 전적 저장 완료
        Stats-->>Game: 완료 또는 이미 반영된 게임
        Game->>Messaging: FINISHED·전체 역할·개인 결과
        Messaging-->>Browser: 결과
        Game->>Lifecycle: 게임 완료 이벤트
        Lifecycle->>Presence: resetAfterGame
        Presence->>Room: PLAYING → WAITING
        Presence-->>Browser: Ready 초기화·재대기 상태
    end
```

---

## 8. DB 구조와 ER 다이어그램

아래는 현재 도메인·MyBatis mapper·migration에서 사용하는 데이터의 논리 관계 요약이다. 실제 MariaDB의 전체 DDL·외래키·인덱스·Flyway 적용 상태를 조회한 결과가 아니다. mapper에서 사용하는 필드만 표시한다.

```mermaid
erDiagram
    USER ||--o| USER_STATS : "계정 요약 통계"
    USER ||--o{ GAME_ROOM : "방장"
    USER ||--o{ ROOM_MEMBERS : "DB 멤버 기록"
    GAME_ROOM ||--o{ ROOM_MEMBERS : "DB 멤버 기록"

    USER {
        BIGINT user_id PK
        VARCHAR email
        VARCHAR password
        VARCHAR user_name
        INT user_level
        VARCHAR bio
        DATETIME created_at
    }
    USER_STATS {
        BIGINT user_id
        INT total_games
        INT wins
        INT losses
        INT rating
    }
    GAME_ROOM {
        BIGINT room_id PK
        BIGINT host_user_id
        VARCHAR title
        VARCHAR room_password
        TINYINT max_players
        VARCHAR status
        DATETIME created_time
    }
    ROOM_MEMBERS {
        BIGINT room_id
        BIGINT user_id
        BOOLEAN is_ready
        DATETIME joined_time
    }
    GAME_COMPLETION {
        CHAR game_id PK
        BIGINT room_id
        VARCHAR winner_faction
        TIMESTAMP completed_at
    }
```

| 저장·상태 영역 | 현재 용도 |
| --- | --- |
| user | 인증·닉네임·소개·가입 정보 |
| user_stats | 총 게임 수·승패 누계. 기존 rating 컬럼은 현재 경험치 합계로 사용 |
| game_room | 방 설정·방장·WAITING/PLAYING 상태 |
| room_members | 방 생성 시 방장 기록 및 기존 조회·방 삭제 흐름에서 사용. 실시간 참가자·Ready·게임 상태의 기준 저장소는 아님 |
| game_completion | 정상 완료 game_id의 중복 통계 반영 방지 표식과 방 ID·승리 진영·완료 시각 |
| 서버 메모리 | 사용자·세션·실시간 참가자·Ready, 진행 게임의 역할·생존·투표·행동·타이머 |

`game_completion.room_id`는 V1에서 값 컬럼으로 정의되고 외래키는 선언하지 않는다. 상세 경기 참가자·역할·투표·행동 로그나 프로필의 경기 목록 조회는 구현되어 있지 않다.

현재 versioned migration 파일은 다음 두 개다.

- [V1__create_game_completion.sql](../src/main/resources/db/migration/V1__create_game_completion.sql): 완료 표식 테이블 생성.
- [V2__unique_user_name.sql](../src/main/resources/db/migration/V2__unique_user_name.sql): `user.user_name`에 `uk_user_user_name` UNIQUE 추가.

Flyway는 프로젝트 의존성으로 포함되어 있다. 파일의 존재는 실제 DB 적용 완료를 뜻하지 않는다. 실패 이력·중복 데이터 정리·repair는 별도 승인된 DB 작업이며 이번 문서 갱신에서는 수행하지 않았다.

누적 통계는 총 게임 수 +1, 승리 또는 패배 +1, 승리 XP +500 또는 패배 XP +100을 반영한다. 기본 경험치는 1000이며, 레벨은 `max(1, experience / 1000)`의 정수 계산을 사용한다. `user.user_level`의 초기 저장값과 화면에서 통계 경험치로 계산하는 레벨을 구분한다.

근거: [UserMapper.xml](../src/main/resources/mappers/UserMapper.xml), [RoomMapper.xml](../src/main/resources/mappers/RoomMapper.xml), [UserStats](../src/main/java/kr/or/mafia/mafiagame/domain/UserStats.java).

---

## 9. 기술·운영 제약

- 현재 애플리케이션은 Java 17, Spring Boot, Spring MVC, Thymeleaf, Spring Security, MyBatis, MariaDB, Flyway, WebSocket/STOMP를 사용한다. 프론트엔드는 현재 템플릿·Bootstrap·CSS·JavaScript를 기준으로 한다.
- 단일 서버의 메모리 게임 상태를 전제로 한다. Redis 공유 상태·다중 서버 진행 경기 동기화·재시작 후 경기 복원은 구현되어 있지 않다.
- 인증·방 비밀번호는 BCrypt로 처리하고, 역할·채팅·투표·밤 행동 권한은 서버에서 검증한다. 클라이언트 버튼 비활성화는 사용성 기능이다.
- 공개 로비 조회와 로비 인원 구독은 인증 예외다. 공개 WS handshake 허용을 방의 모든 메시지 권한 허용으로 해석하지 않는다.
- 서버의 phaseEndsAt이 마감 기준이고, 브라우저 카운트다운은 표시용이다.
- 완료 전적은 DB에 저장하지만 진행 게임은 메모리에 남는다. 재시작 시 중단 방의 PLAYING 상태를 WAITING으로 정리하며, 미완료 게임을 완료 전적으로 집계하지 않는다.
- 비밀번호·토큰·채팅 원문 등 민감값은 일반 로그·보고서에 기록하지 않는다. 특정 게임의 개인 역할·조사 정보도 권한을 구분한다.
- Flyway migration의 live 적용 상태, DuckDNS 외부 갱신, 운영 성능·사용자 지표는 소스만으로 검증 완료 처리하지 않는다.
- QA 프로필·실행 절차는 [공통 QA 실행 문서](./QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md)와 [AGENTS.md](../AGENTS.md)를 따른다. 프로필 선택·권한·DB·서버 조건을 이 MVP 문서로 우회하지 않는다.
- Smoke·Regression·Full의 영상은 Playwright 내장 `recordVideo`/`video: on`으로 테스트 브라우저 페이지 내부만 녹화한다. 전체 화면 녹화, 외부 FFmpeg/FFprobe 직접 실행 및 별도 대체 녹화기는 사용하지 않는다.

---

## 10. 실행 계획

이번 갱신은 문서·코드의 정적 대조만 수행했다. 아래 테스트 단계는 향후 실행의 계획이며 현재 실행 결과가 아니다.

| 단계 | 목표 | 현재 구분 |
| --- | --- | --- |
| 0. 문서 정렬 | 현재 버전·규칙·기능 상태·구조·참조 정리 | 이번 문서 작업 범위 |
| 1. 구현 검토 | 핵심 게임 루프·F-22·F-24의 대응 구현 위치 확인 | 소스상 구현 확인 |
| 2. 단위·구조화 결과 확인 | 관련 Java·JavaScript 검사와 해당 실행 산출물 확인 | NOT RUN |
| 3. 게임 시나리오 | 선택한 프로필의 인원·재플레이·이탈·재접속·UI·영상 확인 | NOT RUN |
| 4. 결과 보고 | 실행 날짜·ID·명령·종료 코드·실패·차단·누락을 구분 | 이번 작업의 새 QA 결과 없음 |
| 5. 후속 기능 | 초대·낮 건너뛰기·상세 경기 이력 등 별도 구현 범위 결정 | 미구현·후속 계획 |

최종 판정은 해당 실행의 실제 결과를 기준으로 한다. 기존 보고서의 FAIL/BLOCKED를 문서 수정만으로 PASS로 바꾸지 않는다.

## 11. 한 페이지 검증 체크리스트

### 소스 대조 완료 항목

이 절의 [x]는 **문서와 소스의 대응 확인**만 표시한다.

- [x] 현재 버전 `0.1.2-beta`와 표준 페이즈 시간 15/60/20/20/20/35초를 반영했다.
- [x] 역할 확인 후 첫 밤, 4~8명 역할 구성과 동수 승리·미접선 스파이 예외를 반영했다.
- [x] F-01~F-09의 대응 구현을 확인하고 F-06 정보 공개 예외를 명시했다.
- [x] F-10의 재플레이와 미구현 초대 기능을 구분했다.
- [x] F-22의 30초 재입장과 별도 10초 방장 위임을 반영했다.
- [x] F-24의 원자적 누적 전적·중복 방지·저장 대기와 상세 경기 이력을 구분했다.
- [x] 준비 카드 연두색·낮/밤 마피아 자주색·밤 테마·메모·설정 모달을 반영했다.
- [x] 공개 로비 인증 예외, 클래스 책임과 DTO 식별·버전 필드를 반영했다.
- [x] game_completion, 경험치 컬럼 용도, V1/V2 파일과 live 적용 상태를 구분했다.
- [x] 현재 저장소에 없는 문서·스크린샷 참조와 이전 프로젝트의 현재 상태 주장을 정리했다.

### 실제 실행 시 확인할 항목 — 이번 작업 모두 NOT RUN

- [ ] 가입·로그인·로그아웃과 입력·동의·중복 경합을 검증한다.
- [ ] 방 생성·잠금 입장·정원·Ready·방장 시작 및 다중 세션을 검증한다.
- [ ] 4·5·6·7·8명 구성의 첫 밤·게임 완료·동일 방 재플레이를 검증한다.
- [ ] 역할·개인 큐·채팅 수신자·군인·스파이·영매사 예외를 검증한다.
- [ ] 각 페이즈의 표준 시간·마감·중복 제출·동률·후보자 제한을 검증한다.
- [ ] 30초 이내 재입장·만료 이탈·대기 행동 정리·승리 재판정을 검증한다.
- [ ] 완료 전적의 원자성·중복 방지·저장 실패 재시도·프로필 일치를 검증한다.
- [ ] 새 게임·페이즈 메시지 구분과 먼저 도착한 밤 결과 표시를 검증한다.
- [ ] 실제 서버 페이지의 준비 카드·채팅 색상·밤 테마·설정 모달·반응형 UI를 확인한다.
- [ ] 승인된 QA 실행에서 필수 시나리오·브라우저 내부 영상·검증 JSON을 확인한다.
- [ ] 해당 실행의 로그·종료 코드·FAIL/BLOCKED/NOT RUN과 정리 결과를 보고한다.

## 12. 변경 이력

| 일자 | 변경 내용 |
| --- | --- |
| 2026-10-05 | 현재 0.1.2-beta 작업 트리 기준으로 버전·시간·첫 밤·역할 구성·승리 조건·재접속·F-24·UI·인증 예외·클래스/DB 설명을 갱신하고 깨진 참조를 제거함. 구현 상태와 실행 검증을 분리했으며 QA·테스트·서버·DB는 NOT RUN |

아래는 **이전 프로젝트에서 가져온 당시 기록**으로 보존한다. 날짜별 구현·미구현·시간·검증 주장은 당시 프로젝트의 기록이며, 현재 프로젝트의 기능 상태·검증 완료 근거는 위 본문을 따른다.

### 이전 프로젝트에서 가져온 변경 이력

| 일자 | 변경 내용 |
| --- | --- |
| 2026-09-23 | DuckDNS 공인 IP 변경 시 자동 갱신·DNS/외부 접속 진단 절차(F-23)와 완료 게임의 계정별 승·패 누적 기록(F-24)을 추가함. 두 항목 모두 미구현 예정으로 표시함 |
| 2026-09-23 | 게임 중 마지막 세션 종료 후 재입장 유예를 10초에서 30초로 늘리는 F-22 변경안을 MVP 요구사항과 미구현 항목에 추가함. 현재 서버 구현에는 아직 반영되지 않음 |
| 2026-09-21 | 실제 게임방 UI 기준으로 공개·마피아·사망자 채널 말풍선의 색상 구분을 정리하고, `NIGHT` 회색 페이지 배경의 양방향 전환 애니메이션과 낮·밤 모두에서 보이는 `게임 목록으로` 고정형 버튼을 MVP·QA 기준에 반영함 |
| 2026-09-19 | 생존 마피아가 시민 진영 생존자보다 많을 때만 승리하도록 `>` 조건을 적용하고, 전체·마피아·사망자 채널 분리, 10초 재접속 유예, 게임 종료 후 전체 직업 공개, 같은 방 재플레이 초기화를 반영함 |
| 2026-09-20 | `ROLE_ASSIGNMENT`(역할 확인 10초)와 `FINAL_DEFENSE`(최종 변론 15초)를 실제 서버 페이즈·타이머·WebSocket 상태·화면에 반영함. 전원 역할 확인 시 낮으로 조기 전환하고, 최종 변론 중에는 지목 후보자만 전체 채널에 발언할 수 있도록 서버에서 검증함 |
| 2026-09-18 | `NOMINATION_VOTE`에서 단독 최다 득표자만 처형 후보자로 확정하고, 후보자 본인은 `EXECUTION_VOTE`에 참여하지 않도록 명확히 함. 최다 득표자가 동률이면 처형 후보자와 처형 찬반 투표를 모두 생략하고 아무도 처형하지 않은 채 `NIGHT`로 이동하도록 수정함 |
| 2026-09-18 | `NOMINATION_VOTE` 최다 득표자를 `EXECUTION_VOTE` 투표 대상에서 제외하고, 남은 생존자를 대상으로 처형 투표를 진행하도록 규칙을 수정함. 각 투표 단계에서 동률이면 처형 없이 밤으로 이동하도록 정의함 |
| 2026-09-18 | 낮 채팅 후 `NOMINATION_VOTE`에서 처형 후보를 지목하고, 동률이면 `EXECUTION_VOTE`를 건너뛰어 바로 밤으로 이동하도록 투표 흐름을 명확히 함. 승리 조건 성립 시 결과 창을 표시한 뒤 같은 게임방을 `WAITING`으로 전환하고 모든 참가자의 Ready를 해제하도록 정의함 |
| 2026-09-18 | 마피아 진영은 생존 마피아 수가 생존 시민 수보다 많을 때 승리하고, 시민 진영은 모든 마피아가 사망하면 승리하도록 승리 조건을 명확히 함 |
| 2026-09-18 | 마피아 제거·의사 보호·경찰 조사 밤 행동을 역할·생존·대상·중복 제출 기준으로 서버 검증하고, 밤 종료 시 제거·보호 해소 및 경찰 개인 결과 전달을 구현함 |
| 2026-09-18 | 최소 4명 게임 시작 조건을 서버·클라이언트에 복원하고, 4명 미만 시작 거부 테스트를 추가함 |
| 2026-09-18 | 로비 실시간 온라인 인원을 세션 수가 아닌 중복 제거된 사용자 수로 표시하도록 보정하고, 방 목록에 서버 기준 인원을 반영함 |
| 2026-09-18 | 방장 전용 게임 시작 버튼 추가, 전원 Ready·방장 권한을 서버에서 검증하고 `WAITING` → `PLAYING` 상태를 저장·방송함. 최소 4명 조건은 테스트를 위해 일시 제거했으며 추후 복원 예정 |
| 2026-09-18 | 낮 60초 → 지목 투표 15초 → 처형 투표 15초 → 밤 30초 순환, 서버 타이머와 지목·처형 투표 UI를 구현함 |
| 2026-09-18 | 낮 건너뛰기 투표를 MVP 필수 기능이 아닌 추가 기능으로 분류하고, 구현 시 생존자 과반에 따른 조기 지목 투표 전환으로 정의함 |
| 2026-09-18 | 프로젝트에서 확인된 임시 작업 디렉터리(`.docx_work`, `.gradle-test`, `.npm-cache`, `.codex`, `tmp`) 정리 |
| 2026-09-18 | MVP 계획 문서를 현재 구현 상태를 반영하는 `MAFIAGAME_MVP.md` 문서로 변경 |
| 2026-09-18 | 소스코드 기준으로 MVP 문서 내용 수정: `GamePhase` 실제 4단계·타이머 반영, `ROLE_ASSIGNMENT`·`FINAL_DEFENSE` 미구현 명시, `GamePlayer` role 필드 미존재, `game_history` 테이블 미생성, `UserService` 이력 빈 목록 반환, DB `room_members` role·is_alive 컬럼 활용 계획 추가 |
| 2026-09-18 | 당시 소스 기준으로 문서 최신화: 게임 루프·투표·밤 행동·승패·결과 후 `WAITING` 복귀를 구현 완료로 정리하고, 공개 채팅만 지원하며 마피아 비밀채팅·게임 이력 저장은 후속 기능으로 구분함 |
