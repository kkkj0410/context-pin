# ContextPin

컨텍스트별로 AI에게 바로 물어볼 수 있는 Windows 11 바탕화면 위젯입니다.

![ContextPin 화면: 왼쪽은 컨텍스트 그룹, 오른쪽은 터미널](docs/images/group-a.png)

## 왜 만들었나

간단히 물어보고 싶을 뿐인데, 기존 방법은 둘 다 번거로웠습니다.

- **IDE 터미널** (IntelliJ, VS Code): 프로그램을 켜고 디렉터리를 지정하는 과정이 과합니다.
- **AI 웹사이트**: 컨텍스트를 사이트마다 따로 올려 관리해야 합니다.

ContextPin은 컨텍스트를 폴더로 정리해 두고, 클릭 한 번으로 그 폴더에서 터미널을 엽니다.

## 핵심 기능

### 그룹마다 따로 쓰는 터미널

그룹을 고르면 그 폴더에서 터미널이 열립니다. 다른 그룹에 다녀와도 하던 대화가 그대로 남아 있습니다.

![블로그 그룹으로 옮긴 화면. 여행 계획 그룹의 터미널도 켜져 있다](docs/images/group-b.png)

### 쓰던 AI CLI 그대로

claude, codex, opencode, agy 등 PC에 설치해 둔 AI CLI를 터미널에서 직접 실행합니다.

![터미널에서 claude, opencode, agy를 실행한 화면](docs/images/cli.png)

### 사진 붙여넣기

화면을 캡처하거나 사진을 복사한 뒤 터미널에서 Ctrl+V를 누르면 사진 경로가 입력됩니다. 이어서 질문을 쓰면 AI가 사진을 보고 답합니다.

![복사한 화면을 붙여넣고 claude에게 물어본 화면](docs/images/paste.png)

### 기본 입력

`claude`처럼 자주 쓰는 명령을 설정에 적어 두면, 새 터미널이 열릴 때마다 자동으로 실행됩니다.

![설정의 새 터미널 기본 입력에 claude를 적은 화면](docs/images/startup.png)

### 바탕화면 고정

작업표시줄을 차지하지 않고, Win+D를 눌러도 바탕화면에 남아 있습니다.

![바탕화면 오른쪽 위에 놓인 ContextPin 예시](docs/images/desktop.png)

### AI로 기능 바꾸기

README 그룹에서 AI를 켜고 원하는 기능을 말하면, AI가 앱 소스를 고쳐 줍니다. (설치 버전만)

![README 그룹 화면. 아래에 AI에게 할 수 있는 말이 보인다](docs/images/custom.png)

## 설치

[최신 버전 다운로드](https://github.com/kkkj0410/context-pin/releases/latest): 설치용(`Setup`)과 무설치용(`Portable`)이 있습니다.

SmartScreen 경고가 뜨면 "추가 정보 → 실행"을 누르세요. 코드 서명이 없어서 뜨는 경고입니다.

자세한 사용법은 앱을 처음 실행하면 생기는 **README 그룹**에 있습니다.

## 라이선스

[MIT](LICENSE)
