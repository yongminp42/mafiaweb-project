# MAFIAGAME Codex 작업 지침

## 기본 작업 범위

- 기본 작업 대상은 `src/main/**`의 애플리케이션 소스와 리소스다.
- 기능 구현이나 버그 수정 시 관련된 파일만 확인하고 수정한다.
- Gradle 빌드·실행에 필요한 경우에만 `build.gradle`과 `gradle/wrapper/**`를 확인한다.
- 데이터베이스 작업이 명시된 경우에만 `mafiasql.sql`을 확인한다.

## 프로젝트 구조 유지 원칙

- 현재 프로젝트의 디렉터리·패키지 구조, 클래스·모듈 구성과 책임 분리를 최대한 유지한다. 기능 구현과 버그 수정은 기존 파일과 흐름 안에서 필요한 최소 변경으로 처리한다.
- 사용자가 구조 변경이나 리팩터링을 명시적으로 요청하지 않으면 작업과 무관한 파일 이동·이름 변경, 클래스·모듈의 분리·통합, 대규모 리팩터링, 프레임워크·의존성 교체를 수행하지 않는다.
- 사용자가 프로젝트 구조 수정·모듈화·리팩터링을 명시적으로 요청하면, 요청한 범위 안에서 기존 구조를 변경할 수 있다. 이 경우 구조 유지 원칙을 이유로 요청된 변경을 제한하지 않는다.
- 구조 변경을 명시적으로 요청받지 않은 경우에는 요청한 기능이나 버그 해결에 구조 변경이 불가피할 때만 관련 범위로 제한한다. 기존 구조를 유지하며 해결할 수 있으면 그 방법을 우선하며, 구조를 변경한 경우 최종 응답에 변경 이유와 범위를 설명한다.

## QA 실행 요청 처리

- QA 스크립트·프로필·테스트 코드 검사와 실행 전에 `node scripts/qa/inspect-environment.mjs`로 현재 개발환경을 확인한다. 읽기 전용 도구 탐색은 프로필 선택 전에도 가능하나 DB·빌드·테스트·서버 실행을 대신하지 않는다. Windows는 PowerShell 5.1 이상·`npm.cmd`·`gradlew.bat`·CIM, Linux는 PowerShell 7 이상·`npm`·`bash gradlew`·`/proc`를 사용하며 공통 helper로 명령과 프로세스 추적 방식을 동적으로 선택한다. `QA_JAVA_HOME`·`JDK17_HOME`·`JAVA_HOME`은 Gradle 실행 JVM을 선택하는 데 사용한다. preflight는 지원되는 실행 JVM(JDK 17 이상)을 확인하되 정확히 17이어야 한다고 요구하지 않는다. 프로젝트의 Java 17 toolchain은 `build.gradle`과 Gradle 자동 탐색 설정을 따라 Gradle이 resolve한다. 도구가 없거나 실행 JVM을 사용할 수 없으면 해당 단계만 BLOCKED/NOT RUN으로 기록한다.

- 프로필을 지정하지 않은 새 `QA 실행` 요청은 Smoke, Regression, Full 및 각 범위에 자동 소스 수정을 결합한 Self Healing의 범위와 예상 시간을 안내하고 `1/2/3/4/5/6` 중 명시 선택을 기다린다. 이전 실행의 프로필·결과를 재사용하지 않는다. 선택 또는 요청에 프로필이 명시되면 범위와 예상 시간을 출력한 뒤 진행하며 추가 `Y` 확인을 요구하지 않는다. 선택 전 DB 검사, 빌드, 테스트, 서버 시작을 하지 않는다.
- 기본 안내는 Smoke 약 5~10분, Regression 약 15~25분, Full 60분 이상이며 환경에 따라 더 걸릴 수 있음을 알린다. 실패가 나와도 해당 프로필 안의 개별 suite는 첫 실패에서 멈추되, 자체 선행조건을 만족하는 이후 구간은 계속 실행해 끝까지 검사한다. 4/5/6번은 각각 1/2/3번과 동일한 범위를 사용한다. 원인 분석·수정 후에는 실패 구간부터 남은 적격 QA 구간을 끝까지 집중 검증하고, 통과하면 새 실행 ID로 전체 선택 프로필을 처음부터 재실행한다. 4/5/6번의 수정은 각각 10/14/22회의 단일 공용 한도를 사용한다. 전체 프로필이 PASS가 되면 조기 종료하고, 실패가 계속되면 공용 한도를 모두 소진할 때까지 원인 분석과 수정 반복을 멈추지 않는다. 전체 범위와 공통 실행 절차는 `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md`, 자동 수정 절차는 `docs/QA_scripts/MAFIAGAME_QA_SELF_HEALING.md`를 따른다.
- DB 주소는 `SPRING_DATASOURCE_URL`이 있으면 그 값을, 없으면 `src/main/resources/application.properties`의 `spring.datasource.url`을 사용한다. 열린 포트만 확인하지 않고 같은 주소·포트·스키마로 인증된 읽기 전용 `SELECT 1`을 확인한다. DB 서비스는 자동 설치·기동·중지·재시작하지 않는다.
- `--skip-ssl`은 `localhost`, `127.0.0.1`, `::1`에 대한 MariaDB 클라이언트 연결에만 적용한다. 원격 DB의 TLS를 끄지 않는다. 비밀번호는 명령 인수·로그·스크린샷·보고서에 쓰지 않으며, 자식 프로세스 환경변수로 임시 전달했다면 `finally`에서 복구한다.
- `EPERM`, `Access is denied`, Windows 소켓 오류 10013은 서비스 중지로 단정하지 않는다. 같은 읽기 전용 검사를 허용된 실행 컨텍스트에서 재시도하고, ACL·방화벽·영구 실행 정책을 바꾸지 않는다. 권한이 확보되지 않으면 해당 작업과 미실행 범위를 `BLOCKED`/`NOT RUN`으로 기록한다.
- 서버 기동, 테스트 계정 정리, 서버 정리는 공통 `try/finally` 흐름에서 수행한다. 모든 프로필의 테스트 계정 정리는 저장소의 `scripts/qa/Remove-QATestAccounts.ps1`을 사용하고 SQL을 넣은 PowerShell helper를 동적으로 생성하지 않는다. 공통 사전 점검에서 helper의 UTF-8 BOM과 PowerShell 구문을 DB 사전 점검·테스트·서버 시작 전에 확인한다. helper는 SQL 예약어 `user`를 expandable PowerShell 문자열에 raw backtick으로 넣지 않는다. 이번 실행에서 시작한 Spring Boot PID와 Gradle 런처 트리를 식별해 종료하고 포트 해제를 확인한다. 식별할 수 없는 프로세스나 기존 서버는 종료하지 않는다. PowerShell 네이티브 명령은 호출 직전 오류 정책을 임시 조정하고 `$LASTEXITCODE`를 즉시 저장한 뒤 `finally`에서 복구한다. 로그는 단일 작성자를 유지한다. `Start-Transcript`가 소유한 콘솔 로그에 `Add-Content`로 기록하지 말고, 구조화 이벤트는 별도의 실행별 `qa-runner-events.jsonl`에 `Write-QAJsonLine`으로 기록한다. 보조 로그 기록 실패가 원래 단계 오류나 정리·보고 절차를 가리지 않게 한다.
- QA 서버 임시 디렉터리와 모든 로그·리포트·영상·검증 JSON은 `output/test_output/YYYY-MM-DD/<test-name>/` 아래에 둔다. 실행 시작 때 고정한 `E2E_OUTPUT_DATE`와 실행별 고유 ID를 끝까지 사용하고 기존 산출물을 덮어쓰지 않는다.
- Smoke, Regression, Full은 Playwright 내장 `recordVideo`/`video: on`으로 E2E 브라우저 페이지 내부만 녹화한다. 전체 화면·모니터·데스크톱·PowerShell 창 녹화와 화면 공유 캡처는 금지한다. 외부 FFmpeg/FFprobe 직접 실행, 별도 화면 캡처 녹화기 및 대체 녹화 경로를 추가하거나 사용하지 않는다. Playwright 내장 녹화가 관리하는 전용 번들 인코더는 허용하되 직접 호출하지 않는다. 필요한 번들이 없으면 프로젝트에 설치된 Playwright CLI로 해당 녹화 번들 및 필수 동반 구성요소만 자동 설치할 수 있다. 캐시는 사용자 지정 `PLAYWRIGHT_BROWSERS_PATH`가 있으면 우선 사용하고, 없으면 현재 실행 환경의 사용자·플랫폼 캐시 후보를 동적으로 검사해 설치된 Chromium과 녹화 번들이 함께 있는 경로를 선택한다. 선택된 경로를 번들 설치·검사와 이후 Playwright/브라우저 프로세스에 동일하게 전달하고, QA 종료 시 원래 환경값을 복구한다. 사용자명이나 머신별 절대 경로를 코드·문서에 고정하지 않는다. 설치된 Chromium이 없는 캐시에 브라우저를 자동 설치하지 않는다. 전역 도구·브라우저·npm 패키지의 자동 설치나 업데이트로 범위를 넓히지 않으며, 번들 설치 실패 또는 설치 후 누락은 `BLOCKED`로 중단한다. 수동 생성한 모든 테스트 컨텍스트에도 `recordVideo`를 지정하고, 컨텍스트 종료 후 영상을 저장한다. WebM 파일·EBML·브라우저 메타데이터·프레임 디코드·시나리오 경과 시간과 검증 JSON을 확인한다. 녹화는 테스트 시간 측정보다 먼저 시작되고 컨텍스트 종료는 측정 뒤에 수행될 수 있으므로 영상 길이가 측정 구간보다 긴 pre-roll/post-roll은 허용한다. 총 길이를 양방향 절대차로 비교하지 말고, 영상 길이가 측정 구간보다 500ms를 초과해 짧은 경우만 coverage 실패로 판정한다. E2E 전 사전 점검·단위 테스트와 정리는 콘솔 로그로 남기며 녹화하지 않는다. DB 차단으로 브라우저 시나리오가 미시작이면 영상은 `NOT RUN`; 실행한 필수 시나리오의 녹화·검증 실패는 MVP 41과 프로필을 `BLOCKED`로 기록한다.
- `--list` 등록이나 suite 종료 코드 0만으로 필수 E2E를 통과 처리하지 않는다. 프로필별 필수 사례의 정확한 식별자와 구조화 실행 결과를 확인한다. 각 실행은 첫 실패의 상세 로그·구조화 결과를 보존하면서 시작한 suite의 나머지 테스트 사례도 끝까지 실행하고, 이후 구간은 자체 선행조건을 만족하면 진행한다. Java는 Gradle `failFast = false`, Playwright는 `--retries=0 --max-failures=0`을 사용한다. JavaScript는 Java 실패 뒤에도 실행한다. Release coverage는 Java PASS와 완전한 현재 실행 JavaScript TAP이 있을 때만 실행하며, 이 선행조건 실패는 coverage만 `BLOCKED`/`NOT RUN` 처리한다. 발견·core 실패나 core 영상 오류가 있어도 프로세스 추적·서버·worker가 준비되면 UI suite를 실행한다. 테스트 코드나 QA 스크립트 결함이면 실패 구간부터 남은 적격 구간을 끝까지 집중 검증한 뒤, 그 검증이 통과하면 새 실행 ID·산출물 경로로 선택 프로필 전체를 처음부터 재실행한다. 최초 실패와 재실행 결과를 모두 보존한다. 메인 애플리케이션 소스 결함이면 1/2/3번은 모든 적격 구간을 끝까지 검사한 뒤 소스를 수정하지 않고 원인·영향·권장 조치를 보고한다. 4/5/6번은 실패 시도의 정리·한국어 보고서를 완료한 뒤 확인된 원인에 대한 최소 수정을 자동 수행하고 실패 구간부터 남은 적격 구간을 검증한 다음 같은 전체 범위를 처음부터 새 실행 ID로 재검증한다. 전체 프로필이 PASS가 되거나 전역 수정 한도(4번 10회, 5번 14회, 6번 22회)를 모두 쓸 때까지 실패 후 진단·수정·재검증을 계속하며, 같은 실패 서명·집중 검증 실패·원인 미확정·수정 진전 부족만으로 self-healing 세션을 종료하지 않는다. 원인 미확정·증거 부족·수정 후보가 계약을 약화하는 경우 `INVESTIGATE`로 진단을 계속하고, 원인이 확인된 최소 수정만 repairCount를 1 증가시킨다. 각 수정의 집중 검증 실패도 한도를 1회 소모한다. 프로필 선택 자체가 이 수정에 대한 승인이다. 환경·권한·DB·녹화 증거 차단과 미완료 정리는 앱 소스 수정으로 해소하지 않으며 `BLOCKED`/`NOT RUN`으로 기록한다. 차단을 해소한 뒤에는 기존 repairCount와 같은 session을 이어서 진행한다. 테스트 기대값·범위·타이밍·영상 gate를 약화시키지 않는다. 기존 사용자 변경과 최초 실패를 보존한다. Release coverage는 현재 실행의 Java PASS와 완료된 JavaScript TAP에 종속시킨다. Java/coverage 선행 조건이 환경 차단이면 테스트 실패와 구분해 coverage를 `BLOCKED` 또는 `NOT RUN`으로 기록하고, 환경 차단에 영향받지 않는 단계는 각자의 기존 선행 조건을 따른다. 재실행 산출물은 기존 보고서의 FAIL/BLOCKED 상태를 덮어쓰지 않는다. DB·서버·권한 등 필수 조건이 없는 의존 단계는 원인을 기록해 `BLOCKED`/`NOT RUN`으로 남긴다. suite 중단 여부와 관계없이 정리와 보고는 수행한다.
- Java QA runner는 Gradle을 시작하기 전에 읽기 전용 프로세스 ID 조회(Windows CIM, Linux `/proc`)로 현재 실행기의 추적 가능성을 확인한다. 조회가 거부되거나 실패하면 테스트 프로세스를 시작하지 않고 `BLOCKED`로 기록한다. 같은 조회를 승인된 실행 컨텍스트에서 재시도할 수 있으면 그 컨텍스트에서 미실행 Java 단계를 진행하며, ACL·영구 정책은 변경하지 않는다. 종료 시 이번 실행의 launcher/worker만 정리하고 종료를 확인한다.
- QA 브라우저 흐름은 게임 패치노트의 문구·버전·숨김 설정을 검사하거나 전용 스크린샷을 만들지 않는다. 자동 표시 대화상자가 일반 시나리오를 막으면 대화상자별 콘텐츠를 읽지 않는 공통 닫기 처리로 격리한다.
- QA 스크립트와 실행 절차 문서의 자연어(절차 설명, 주석, 콘솔 진단·오류 메시지)는 영어로 작성한다. QA 스크립트가 생성하는 보고서 템플릿과 보고서 본문은 한국어로 작성한다. 실제 게임 UI 검증용 한국어 문자열과 필수 E2E 사례 식별자는 계약값이므로 번역하거나 변경하지 않는다.
- QA 최종 보고서 본문은 한국어로 작성한다. 검사하지 않은 범위는 `NOT RUN`, 환경·권한 차단은 `BLOCKED`로 기록한다. 정적 분석이나 테스트 등록만으로 PASS 또는 수정 완료를 선언하지 않는다. 차단·불완전 산출물에 선택 필드가 없을 수 있으므로 요약은 null-safe 선택 필드 접근자를 사용하고, 필드 부재나 보고서 조립 오류가 정리와 최종 보고서 생성을 중단시키지 않게 한다. 차단 원인과 확보한 부분 증거는 그대로 기록한다. 상세 실행 절차는 위 QA 실행 문서를 따른다.

## 원인 분석 및 보고

- 원인 분석과 보고에서는 “증거는 없다”, “확실하지 않다”, “근거가 없다”처럼 판단을 유보하는 표현만으로 결론을 끝내지 않는다. 로그, 종료 코드, 구조화 결과, 실행 순서, 프로세스 상태와 관련 코드를 서로 대조해 가장 가능성 높은 원인과 인과 과정을 제시하고, 판단 신뢰도를 높음·중간·낮음으로 명시한다.
- 직접 관측한 사실과 정황으로부터의 추론은 구분한다. 자료가 불완전하면 확보된 정황에 가장 잘 부합하는 가설을 우선 결론으로 보고하고, 그 가설을 확인하거나 반증할 다음 점검을 구체적으로 적는다. 가능성이 높은 추론을 확인된 사실처럼 단정하거나, 분석을 중단하고 막연한 불확실성만 나열하지 않는다.

## 문서와 패치노트

- 사용자가 문서 변경을 요청했거나 구현 지침에서 요구한 경우에만 관련 문서를 갱신한다. 코딩·버그 수정 시 `README.md` 패치노트는 `build.gradle`의 현재 버전을 기준으로 변경된 애플리케이션 내용을 기록한다. 비밀값과 민감 실행 정보는 기록하지 않는다.
- 게임 내 패치노트는 사용자에게 보이는 변경만 간결하게 요약한다. QA·테스트·실행 결과와 내부 클래스·파일·구현 방식은 싣지 않는다. 기본 모달에는 현재 버전 요약만 두고 상세보기에는 이전 내역을 유지한다. 기존 하루 숨김 fingerprint 동작을 유지한다.

## Git 작업 원칙

- 사용자가 명시적으로 요청하지 않는 한 `commit`, `amend`, `reset`, `revert`, `push` 등 Git 이력이나 원격 저장소를 변경하는 작업을 수행하지 않는다.
- 커밋과 push는 각각 사용자의 명시적인 요청이 있을 때만 수행하며, 작업 중 임의로 커밋하지 않는다.
- **빌드 JAR 포함 의무:** 사용자가 커밋·푸시 또는 PR을 요청하면 `build.gradle`의 현재 `version`과 `build/libs/`의 산출물을 대조한다. 현재 버전의 실행용 JAR과 `-plain.jar`가 없거나 애플리케이션 소스·버전 변경보다 오래됐으면 `gradlew assemble` 또는 `gradlew.bat assemble`을 실행해 다시 만든다. 생성된 두 JAR을 관련 변경과 함께 반드시 stage·commit·push하고 PR 전체 diff에도 포함한다. `build/**` 임시 산출물 제외 규칙, 미추적 상태 또는 생성 파일이라는 이유로 현재 버전 JAR을 빼지 않는다.
- **PR에는 base 브랜치에 아직 포함되지 않은 head 브랜치의 모든 커밋과 변경사항을 커밋 수 제한 없이 포함한다.** PR을 만들기 전에 base/head를 명시하고 `base..head` 비교로 전체 커밋과 diff를 확인한다. 최신 커밋만 골라 올리거나 일부 커밋을 임의로 제외하지 않으며, PR 본문도 포함된 전체 변경 범위를 요약한다.
- `git push`가 성공하면 직후 현재 브랜치의 upstream을 대상으로 `git pull --ff-only`를 반드시 1회 실행한다. pull이 실패하거나 fast-forward할 수 없으면 자동으로 merge·rebase·reset하지 말고 현재 상태와 원인을 사용자에게 보고한다.
- 이미 생성한 커밋에 변경분을 합쳐 달라는 명시적 요청은 해당 커밋을 amend하는 것으로 처리한다. amend 대상이 이미 push된 경우 원격 브랜치가 예상한 이전 커밋을 가리키는지 확인한 뒤 `--force-with-lease`로만 갱신하고, 원격이 달라졌으면 덮어쓰지 말고 사용자에게 알린다.
- 로컬 커밋 취소를 요청받으면 작업 파일의 내용을 수정·삭제·복원하지 않고, 요청된 로컬 커밋의 Git 이력만 되돌린다.
- 로컬 커밋 취소 시 `git reset --hard`, `git checkout`, `git restore` 등 작업 파일을 덮어쓸 수 있는 명령은 사용하지 않는다.

## 기본적으로 무시할 파일과 폴더

다음 항목은 사용자가 명시적으로 요청하지 않는 한 검색·분석·수정 대상에서 제외한다.

### Gradle 캐시와 빌드 산출물

- `HELP.md`
- `.gradle/**`
- `.gradle-test/**`
- `build/**` (빌드 임시 산출물은 기본 검색에서 제외하되, `build/libs/*.jar`는 버전별 이력 관리 대상으로 확인한다)
- `src/test/**`

### STS 및 IDE 설정

- `.apt_generated/**`
- `.classpath`
- `.factorypath`
- `.project`
- `.settings/**`
- `.springBeans`
- `.sts4-cache/**`
- `bin/**`
- `.vscode/**`
- `.idea/**`
- `*.iws`
- `*.iml`
- `*.ipr`
- `out/**`
- `nbproject/private/**`
- `nbbuild/**`
- `dist/**`
- `nbdist/**`
- `.nb-gradle/**`

### 로컬 환경·로그·문서 생성 작업 파일

- `.docx_work/**`
- `.env`
- `.env.*`
- `*.env`
- `application-local.properties`
- `application-local.yml`
- `application-local.yaml`
- `*.log`
- `.DS_Store`
- `Thumbs.db`

### 저장소 관리 파일

- `.gitignore`
- `.gitattributes`
- `settings.gradle`

## 예외

- `gradle/wrapper/gradle-wrapper.jar`는 Gradle 실행에 필요한 파일이므로 무시하지 않는다.
- `src/test/**`는 테스트 작업을 명시적으로 요청받은 경우에만 확인한다.
- `settings.gradle`은 Gradle 설정 문제를 해결하는 작업에서만 확인한다.
- `.env.example`는 환경 변수 사용법을 확인할 때 읽을 수 있지만 비밀값을 추가하지 않는다.
- 사용자가 특정 무시 대상의 분석이나 수정을 직접 요청하면 해당 요청을 우선한다.

## 프론트엔드 디자인 검증

- 방 화면은 `design/page-08.png`와 `design/page-09.png`의 고정 참가자·채팅 비율을 기준으로 한다. 제거된 채팅 영역 드래그·키보드 크기 조절과 너비 저장 기능은 다시 추가하거나 QA 검사 대상으로 삼지 않는다.
- 채널 선택 메뉴는 공개 채널만 사용할 수 있는 경우에도 항상 표시한다. 선택 가능한 채널은 기존 역할·생존·게임 단계 권한을 따른다.

- 앞으로 모든 UI 수정은 저장소 루트 `design/` 폴더 안의 이미지와 PDF 파일을 디자인 기준으로 삼는다. 수정 전에 해당 화면·상태·화면 크기에 대응하는 자료를 확인하고, 레이아웃·색상·타이포그래피·간격·컴포넌트 표현을 맞춘다. 자료에 없는 동작은 기존 기능 계약을 유지한다.
- 이 기준은 QA 1~6번 모든 프로필과 Self Healing의 UI 수정에도 동일하게 적용한다. 기존 UI 테스트 기대값과 디자인 자료가 충돌하면 자료와 실제 서버 렌더링을 대조해 앱 결함과 오래된 테스트 기대값을 구분한다. 테스트 통과만을 위해 디자인을 바꾸거나, 디자인을 이유로 기능·범위·시간·영상 검증을 약화하지 않는다. 보고서에는 참조한 이미지 파일과 PDF 파일·페이지를 기록하며, 대응 자료가 없거나 서로 충돌하면 임의로 디자인을 정하지 말고 사용자에게 확인한다.
- 프론트엔드 디자인/UI 변경 시 실제 애플리케이션 서버를 실행하고, 변경된 라우트의 실제 웹페이지를 브라우저로 렌더링하여 프리뷰 이미지를 출력한다.
- 프리뷰는 실제 Thymeleaf 템플릿, CSS, JavaScript가 함께 동작하는 서버 페이지를 기준으로 한다. AI 생성 목업이나 CSS/DOM만 분리한 단독 프리뷰로 대체하지 않는다.
- MariaDB 등 필수 외부 환경을 사용할 수 없으면 테스트 H2 또는 동등한 로컬 프리뷰 환경을 사용하되, 서버 렌더링 결과임을 최종 응답에 명시한다.
- 가능하면 실제 로그인/방/라우트 흐름으로 접근하고, 채널·상태 등 시각 확인용 데이터가 필요하면 프리뷰 범위 안에서만 임시 데이터를 사용한다. 비밀번호·토큰 등 비밀값은 기록하지 않는다.
- 프리뷰 이미지는 작업 결과로 출력하고, 저장한 경우 파일 경로를 최종 응답에 남긴다. 브라우저 캡처는 시각 검증이다.
- 테스트·브라우저 검증·프리뷰에서 생성한 산출물은 저장소 루트의 `output/test_output/YYYY-MM-DD/<테스트명>/` 아래에 저장한다. 날짜는 현재 날짜를 `YYYY-MM-DD` 형식으로 사용하고, `<테스트명>`은 산출물의 목적을 식별할 수 있는 짧은 kebab-case 폴더명으로 정한다. 산출물을 저장소 루트나 `output/test_output`의 바로 아래에 두지 않는다.

### 브라우저 UI 연결이 없을 때 캡처

- CUA 등 브라우저 UI 연결을 사용할 수 없으면, 프로젝트에 설치된 `playwright` 패키지와 설치된 Chrome을 이용해 캡처 전용 스크립트를 실행한다. 이 절차는 브라우저를 띄워 실제 서버 페이지를 렌더링하고 이미지로 저장하는 용도이며 `playwright test`나 E2E 테스트를 실행하지 않는다.
- 서버를 실행하고 캡처할 실제 라우트를 `PREVIEW_URL`에 지정한다. 아래 PowerShell 예제의 테스트명과 URL은 작업에 맞게 바꾸고, 로그인 보호 라우트는 로컬 테스트 계정 또는 저장소 밖에 둔 인증 상태를 사용한다. 계정 비밀번호·토큰·인증 상태 파일을 명령 기록이나 저장소에 남기지 않는다.

  ```powershell
  $testName = 'room-detail-preview'
  $outputDir = Join-Path (Get-Location) "output/test_output/$(Get-Date -Format 'yyyy-MM-dd')/$testName"
  New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
  $env:PREVIEW_URL = 'http://localhost:8080/rooms'
  $env:SCREENSHOT_PATH = Join-Path $outputDir 'preview.png'
  @'
  import { chromium } from 'playwright';
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(process.env.PREVIEW_URL, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.screenshot({ path: process.env.SCREENSHOT_PATH, fullPage: true });
    console.log(`Screenshot saved: ${process.env.SCREENSHOT_PATH}`);
  } finally {
    await browser.close();
  }
  '@ | node --input-type=module
  if ($LASTEXITCODE -ne 0) { throw 'Browser screenshot capture failed.' }
  ```

- 캡처 후 생성된 PNG를 열어 실제 페이지가 렌더링됐는지 확인하고, 최종 응답에 파일 경로를 남긴다. Chrome 실행이 불가능하면 설치된 Edge를 확인하고 `channel: 'chrome'`을 `channel: 'msedge'`로 바꿔 다시 캡처한다.

## 검증

- Java 또는 JavaScript를 수정한 경우 관련 Gradle 테스트나 빌드 명령을 실행한다.
- **문서(마크다운) 내용만 참고하여 정적 추측으로 테스트를 생략하거나 통과 처리하고 넘어가지 않는다.**
- 검증 단계에서는 반드시 실제 명령(단위 테스트, 빌드, E2E 테스트 등)을 실행하고 콘솔 출력과 로그를 확인한다.
- 테스트를 직접 실행하지 못했거나 환경 문제로 실행되지 않은 항목은 절대 임의로 성공(PASS) 처리하지 말고, 반드시 `BLOCKED` 또는 `NOT RUN`으로 표시하고 원인을 명시한다.
- Playwright E2E 테스트는 사용자가 명시적으로 요청한 경우에만 실행한다.
- `build/libs/*.jar`는 버전별 배포 산출물로 Git 이력에 포함한다. 테스트 산출물과 IDE 설정 파일은 기본적으로 커밋하지 않으며, 그 밖의 `build/**` 임시 산출물도 커밋 대상에서 제외한다.
- 테스트 산출물(스크린샷·로그·리포트 등)은 `output/test_output/YYYY-MM-DD/<테스트명>/` 규칙에 맞춰 보관하고, 최종 응답에는 실제 저장 경로를 명시한다.
- 데이터베이스 접속 정보, 비밀번호, 토큰 등 비밀값을 소스나 문서에 기록하지 않는다.
