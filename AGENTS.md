# MAFIAGAME Codex 작업 지침

## 기본 작업 범위

- 기본 작업 대상은 `src/main/**`의 애플리케이션 소스와 리소스다.
- 기능 구현이나 버그 수정 시 관련된 파일만 확인하고 수정한다.
- Gradle 빌드·실행에 필요한 경우에만 `build.gradle`과 `gradle/wrapper/**`를 확인한다.
- 데이터베이스 작업이 명시된 경우에만 `mafiasql.sql`을 확인한다.

## QA 실행 요청 처리

- 사용자가 `QA 실행`, `qa스크립트 실행`처럼 QA 실행만 요청하고 프로필을 지정하지 않으면, 이전 QA 실행 여부·이전 선택 프로필·직전 실행 결과와 관계없이 임의로 프로필을 선택하지 않는다.
- 테스트·빌드·서버 시작 전에 Smoke, Regression, Full의 범위와 예상 소요 시간을 안내하고, 프로필이 지정되지 않았으면 사용자가 `1/2/3` 중 하나를 명시적으로 선택할 때까지 대기한다.
- 같은 대화에서 직전에 QA를 실행했더라도 다음 QA 요청에 프로필이 없으면 선택을 다시 요구한다. 이전 프로필을 재사용하거나 "계속 실행"으로 간주하지 않는다.
- 선택지의 기본 안내는 Smoke 약 5~10분(빠른 일상 점검), Regression 약 15~25분(일반 변경 병합 전 권장), Full 60분 이상(릴리스·실제 페이즈 시간 검증)으로 하며, 환경에 따라 더 오래 걸릴 수 있음을 함께 알린다.
- 프로필 선택 전에는 MariaDB 사전 점검, Gradle/Node 테스트, 애플리케이션 서버 시작을 수행하지 않는다.
- MariaDB 주소는 `SPRING_DATASOURCE_URL`이 있으면 그 값을, 없으면 `src/main/resources/application.properties`의 `spring.datasource.url`을 기준으로 확인한다. `DB_HOST`/포트를 QA 스크립트에 별도로 고정하지 말고, DB 포트(현재 로컬 기본값 23306)와 게임 웹 서버 포트(기본값 8080/8081)를 혼동하지 않는다. 사전 점검은 열린 TCP 포트만으로 통과 처리하지 않고 같은 주소·포트·스키마로 인증된 읽기 전용 `SELECT 1`을 확인한다.
- 로컬 MariaDB 접속은 `mariadb.exe`/`mysql.exe`에 `--protocol=tcp --skip-ssl`을 사용한다. 이 로컬 DB에서 기본 SSL 초기화 오류(클라이언트 오류 2026)가 확인됐다. `--skip-ssl`은 `localhost`, `127.0.0.1`, `::1`에만 적용하고 원격 DB의 TLS는 끄지 않는다. `DB_PASSWORD`는 명령행 인수·로그·스크린샷·보고서에 쓰지 않고, 필요하면 자식 프로세스용 `MYSQL_PWD`에 임시 전달한 뒤 `finally`에서 이전 값으로 복구한다.
- 네트워크/DB 검사에서 `EPERM`, `Access is denied`, Windows 소켓 오류 10013이 나오면 서비스 중지와 권한 차단을 구분한다. 권한 경계가 의심되면 동일한 읽기 전용 연결 검사를 승인된 실행 컨텍스트에서 재시도한다. 해당 컨텍스트에서 QA 하위 프로세스와 같은 DB endpoint 접근도 가능할 때만 진행하고, 불가능하면 `BLOCKED`/`NOT RUN`으로 기록한다. ACL·방화벽·영구 실행 정책을 자동 변경하거나 기존 DB 서비스를 시작·중지·재시작하지 않는다.
- 상세 실행 절차와 동일한 대화형 선택 구현은 `docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md`를 따른다.
- Smoke, Regression, Full은 테스트 범위와 페이즈 시간만 다르고 서버 기동·정리 절차는 공통으로 사용한다. 서버 시작부터 테스트 계정 정리까지 한 `try/finally`로 감싸고, Spring Boot의 초기 애플리케이션 PID와 `Start-Process`로 만든 Gradle 런처 트리를 모두 추적·종료한 뒤 포트 해제를 확인한다.
- `cmd.exe`/Gradle 런처만 종료하면 `bootRun` Java 프로세스가 남을 수 있으므로 런처 트리 종료와 로그에서 확인한 QA Java PID 종료를 둘 다 수행한다. 이번 실행의 PID임을 검증할 수 없는 프로세스나 기존 서버는 종료하지 않고 정리를 `BLOCKED`로 기록한다.
- PowerShell의 `$ErrorActionPreference = 'Stop'`은 `npm.cmd`·`taskkill.exe` 같은 네이티브 프로그램의 표준 오류 출력을 종료 오류로 바꿀 수 있다. 네이티브 호출마다 `Continue`를 임시 적용하고, `finally`에서 기존 설정을 복구하며, 종료 직후 `$LASTEXITCODE`를 저장한다. 테스트 실패는 Playwright 요약과 종료 코드로 판정하고, `taskkill` 오류 뒤에도 검증된 `Stop-Process` 대체 경로와 최종 PID·포트 확인을 실행한다.
- QA 서버 기동 전 실행별 쓰기 가능한 임시 디렉터리를 `output/test_output/YYYY-MM-DD/<테스트명>/` 아래에 만들고, `Start-Process`로 `bootRun`을 시작하는 동안에만 `TEMP`/`TMP`를 그 경로로 지정한 뒤 기존 값을 복구한다. Spring Boot가 이전 Windows 계정 소유의 공용 임시 디렉터리를 재사용하며 실패할 수 있다. ACL이나 사용자 공용 임시 디렉터리는 변경하지 않는다.
- Windows의 CIM 프로세스 조회나 `Get-NetTCPConnection`이 권한으로 실패하면 `netstat.exe -ano`와 이번 QA의 Spring Boot 시작 로그 PID를 이용한다. 확인되지 않은 listener는 종료하지 않는다. QA 서버는 사용 포트를 명시한 `BASE_URL`로 접근하고, 사용 중인 포트가 기존 앱 서버라면 소스 버전을 확인하지 않고 재사용하지 않는다.
- Full QA는 프로필 확인 직후, DB 사전 점검과 첫 테스트보다 먼저 전용 PowerShell 창의 전체 화면 진행 캡처를 시작한다. `ffmpeg.exe`/`ffprobe.exe`와 화면 캡처가 사전 점검에서 준비되지 않으면 테스트를 시작하지 않고 원인을 `BLOCKED`로 보고한다. 녹화는 사전 점검부터 Java·JavaScript·Playwright, 테스트 계정/서버 정리, 최종 판정을 출력하는 단계까지 유지한다. 종료 후 시작·종료 프레임, FFmpeg 종료 코드, `ffprobe` 길이, 전체 MP4 디코드를 검사하고 측정 길이가 실행 경과 시간(허용 오차 5초)을 덮는지 확인한다. 전용 PowerShell 창을 녹화 중 계속 표시하고, 토큰·비밀번호 등 비밀값이나 무관한 개인정보가 화면에 나오지 않게 한다. 진행 스크린샷·영상·녹화 로그 경로를 최종 보고서에 적으며, Full에서 캡처 누락·조기 종료·손상 시 MVP 41과 전체 QA를 `BLOCKED`로 판정한다. 시작 단계에서 캡처 도구가 없거나 녹화를 시작하지 못해도 한국어 사전 점검 보고서를 남기고 모든 미실행 범위를 `NOT RUN`으로 기록한다. Smoke/Regression은 정책상 진행 데스크톱 영상이 필수 아님을 보고해 영상 누락만으로 차단하지 않는다.
- QA 최종 보고서 파일은 모든 프로필에서 본문 전체를 한국어로 작성한다. 명령어, 파일 경로, 테스트명, 예외 메시지와 로그는 정확한 증거 보존을 위해 원문을 사용할 수 있지만, 결과 요약·판정·원인 분석·재현 절차·권고사항은 한국어로 설명한다.

## 문서 업데이트 원칙

- 코딩 작업이나 버그 수정 시 README 패치노트에는 해당 버전의 모든 변경사항을 기록한다. 그 외 `docs/**`와 변경 이력 문서는 기본적으로 수정하지 않는다.
- 문서 내용의 변경이 필요해 보여도 작업 결과에 문서 변경사항을 계속 반영하지 말고, 사용자가 문서 업데이트를 명시적으로 요청한 경우에만 수정한다.
- 구현·수정 내용은 최종 응답에서 요약한다.

## README 패치노트 원칙

- 변경사항이 발생하면 해당 릴리스의 `README.md` 패치노트에 모든 변경사항을 빠짐없이 기록한다. 게임 기능뿐 아니라 QA·테스트 코드·QA 스크립트·실행 절차와 같은 변경도 포함한다.
- 패치노트의 기준 버전은 `build.gradle`의 Gradle 프로젝트 버전과 일치시킨다.
- README 패치노트에는 변경된 내용과 목적을 이해할 수 있게 구체적으로 적되, 비밀값이나 민감한 실행 데이터를 기록하지 않는다.

## 패치노트 작성 원칙

- 패치노트의 기준 버전은 `build.gradle`의 Gradle 프로젝트 버전과 일치시킨다.
- `README.md`의 패치노트에는 해당 버전의 모든 변경사항을 기록한다. QA·테스트 변경도 README에서는 생략하지 않는다.
- 게임방 목록 화면의 패치노트 모달을 포함한 게임 내 웹페이지 패치노트에는 QA·테스트 코드, QA 스크립트, 실행 절차·결과·리포트를 싣지 않는다.
- 게임 내 웹페이지 패치노트는 사용자가 체감하는 영향만 간결하게 설명한다. 소스 코드의 내부 로직, 구현 방식, 클래스·메서드·파일 변경 같은 개발 세부사항은 적지 않는다.
- 게임방 목록 메인 화면의 기본 패치노트 모달(`src/main/resources/templates/rooms/list.html`)에는 `build.gradle`의 현재 프로젝트 버전에 해당하는 패치노트 요약만 표시하고, 이전 버전 내역은 상세보기 모달에서 제공한다.
- 기본 모달 제목에 현재 버전을 표시하고, 요약 본문에는 버전 제목을 반복하지 말고 패치노트 내용만 적는다.
- 모달에는 사용자가 실제로 체감하는 변경의 영향만 간결하게 표시한다. 신규 역할, 역할별 능력, 게임 진행, 채널 권한 등 사용자 경험에 미치는 핵심 영향을 우선한다.
- 내부 로직·구현 방식이나 사용자에게 직접 보이지 않는 변경은 게임 내 패치노트에 나열하지 않는다.
- README의 현재 버전 패치노트와 기본 모달의 버전 제목·기능 요약은 같은 릴리스 기준으로 갱신하되, 모달의 분량을 README와 동일하게 늘리지 않는다.
- 패치노트 내용이 변경되면 패치노트 모달의 내용 fingerprint가 달라져 기존의 오늘 하루 숨김 설정이 자동으로 무효화되는 현재 동작을 유지한다.

## Git 작업 원칙

- 사용자가 명시적으로 요청하지 않는 한 `commit`, `amend`, `reset`, `revert`, `push` 등 Git 이력이나 원격 저장소를 변경하는 작업을 수행하지 않는다.
- 커밋과 push는 각각 사용자의 명시적인 요청이 있을 때만 수행하며, 작업 중 임의로 커밋하지 않는다.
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

- 프론트엔드 디자인/UI 변경 시 실제 애플리케이션 서버를 실행하고, 변경된 라우트의 실제 웹페이지를 브라우저로 렌더링하여 프리뷰 이미지를 출력한다.
- 프리뷰는 실제 Thymeleaf 템플릿, CSS, JavaScript가 함께 동작하는 서버 페이지를 기준으로 한다. AI 생성 목업이나 CSS/DOM만 분리한 단독 프리뷰로 대체하지 않는다.
- MariaDB 등 필수 외부 환경을 사용할 수 없으면 테스트 H2 또는 동등한 로컬 프리뷰 환경을 사용하되, 서버 렌더링 결과임을 최종 응답에 명시한다.
- 가능하면 실제 로그인/방/라우트 흐름으로 접근하고, 채널·상태 등 시각 확인용 데이터가 필요하면 프리뷰 범위 안에서만 임시 데이터를 사용한다. 비밀번호·토큰 등 비밀값은 기록하지 않는다.
- 프리뷰 이미지는 작업 결과로 출력하고, 저장한 경우 파일 경로를 최종 응답에 남긴다. 브라우저 캡처는 시각 검증이며, Playwright E2E 테스트 실행은 별도 사용자 요청이 있을 때만 한다.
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
