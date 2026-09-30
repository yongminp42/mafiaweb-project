# MAFIAGAME

현재 프로젝트 버전은 **0.1.0-beta**입니다. MAFIAGAME은 4~8명의 사용자가 방에 모여 마피아와 시민 진영으로 나뉘어 플레이하는 실시간 웹 기반 추리 게임입니다.

## 프로젝트 소개

사용자는 게임방을 만들거나 참여하고, 준비 상태와 접속 인원을 확인할 수 있습니다. 게임이 시작되면 역할이 비공개로 배정되고, 밤 행동과 낮 토론 및 투표를 거쳐 승리 진영을 결정합니다. 게임 진행에 맞춰 전체 공개 채팅, 마피아 진영 채팅, 사망자 채팅을 제공합니다.

게임 역할은 마피아, 스파이, 경찰, 의사, 군인, 영매, 시민입니다. 방 인원에 따라 역할 구성이 달라지며, 게임 결과와 플레이 경험치는 사용자 기록에 반영됩니다.

## 기술 구성

- Java 17, Spring Boot 3.5.16, Gradle 8.14.5
- Spring MVC, Spring Security, Thymeleaf
- WebSocket과 STOMP 기반 실시간 게임방 동기화
- MyBatis, MariaDB, Flyway
- Bootstrap 5.3.8 및 브라우저 JavaScript

## 로컬 실행

MariaDB에서 `mafiaweb` 데이터베이스를 준비하고 `DB_USERNAME`, `DB_PASSWORD` 환경 변수를 설정합니다. 기본 연결 주소는 `jdbc:mariadb://localhost:23306/mafiaweb`이며, 스키마 변경은 애플리케이션 시작 시 Flyway가 적용합니다.

Windows:

```powershell
.\gradlew.bat bootRun
```

macOS/Linux:

```sh
./gradlew bootRun
```

웹 애플리케이션은 기본적으로 `http://localhost:8080`에서 실행됩니다. JavaScript 단위 테스트는 Node.js가 설치된 환경에서 `npm run test:js`로 실행합니다.
