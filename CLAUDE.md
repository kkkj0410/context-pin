# ContextPin

Windows 11용 개인 데스크톱 앱. Electron 기반이다.
바탕화면에 박혀 있는 위젯처럼 동작한다. 왼쪽은 **컨텍스트 그룹** 목록, 오른쪽은 **터미널**이다.
사용자는 터미널에서 claude, agy, opencode, codex 같은 AI CLI를 직접 실행한다. 앱은 AI를 직접 부르지 않는다.
그룹을 고르면 그 그룹의 `context` 폴더에서 터미널이 새로 열리고, AI는 그 폴더 안에서 시작한다.

- 현재 버전: 0.9.0
- 사용자 문서: `README.md` (설치·사용법). 이 파일은 개발용 설명이다.

## 핵심 설계 원칙

1. **앱은 AI를 실행하지 않는다.** 터미널(PowerShell)만 띄운다. CLI 실행과 로그인은 사용자가 직접 한다.
   이전 버전에서는 앱이 `claude -p`를 대신 실행하는 채팅 UI도 만들었다. 구독 계정 정책상 회색 지대라서 폐기했다.
2. **안내 파일을 만들지 않는다.** CLAUDE.md, AGENTS.md, GEMINI.md를 만들면 AI가 답할 때 그 내용까지 신경 써서 문제가 됐다.
   그래서 컨텍스트 범위는 "작업 폴더 = 그룹의 context 폴더"로만 정한다.
   이전 버전이 만든 안내 파일은 실행할 때 자동으로 지운다 (`cleanAllLegacy`).
3. **그룹 = 폴더.** 앱의 상태는 파일 시스템이 기준이다. 탐색기에서 폴더를 바꿔도 `fs.watch`로 감지해서 목록에 반영한다.

## 그룹·세션 규칙 (사용자와 합의한 사양, 바꾸지 말 것)

| 상황 | 동작 |
|---|---|
| 다른 그룹 클릭 | 확인 없이 터미널을 끄고, 그 그룹의 context 폴더에서 새 세션(빈 PowerShell)을 연다. AI가 응답 중이어도 같다 |
| 같은 그룹 다시 클릭 | 아무 일도 없다 |
| 앱 재시작 | 마지막 그룹(`config.lastGroup`)으로 새 세션을 연다 |
| ↻ 리셋 버튼 | 그룹은 그대로 두고 터미널만 새로 연다 |
| "그룹 없음" | `rootDir`에서 터미널을 연다. 이 세션에서 `groups/<이름>/`이 처음 생기면 그 그룹을 자동 선택한다. 세션은 유지하고, 한 세션에서 한 번만 한다 |
| 그룹 선택 중 새 그룹 폴더가 생김 | 자동 선택하지 않는다. 목록에만 추가한다 |
| + 새 그룹 버튼 | 목록에만 추가한다. 세션은 유지한다 (`appCreated`로 자동 선택 대상에서 뺌) |
| 그룹 삭제 (🗑 / 우클릭) | 확인한 뒤 `shell.trashItem`으로 휴지통에 보낸다. 지금 쓰는 그룹이면 먼저 pty를 끄고(폴더 잠금 해제) "그룹 없음" 새 세션으로 간다 |
| 새 세션 시작 화면 | 빈 터미널과 "claude, agy, opencode 등을 입력해 AI를 시작하세요" 안내만 보여준다. CLI를 자동으로 실행하지 않는다 |

## 폴더 구조

### 소스

```
context-pin/
├─ CLAUDE.md               ← 이 파일
├─ README.md               ← 사용자용 설명서
├─ package.json            ← 의존성 버전 고정, electron-builder 설정 (설치·포터블 둘 다)
├─ build-icon.png          ← 설치 파일·exe 아이콘 (256×256, electron-builder가 ico로 변환)
├─ ContextPin-Setup-0.9.0.exe ← 소스 복구에 쓴 옛 설치 파일 (git 제외, 보관용)
├─ dist/                   ← 빌드 결과 (git 제외)
└─ src/
   ├─ main.js              ← 메인 프로세스: 창, 바탕화면 고정, 트레이, pty, 그룹/파일, IPC
   ├─ preload.js           ← contextBridge로 window.cp API 노출
   ├─ renderer.js          ← UI: 사이드바 트리, xterm 터미널, 설정, 파일 편집 모달
   ├─ index.html           ← 레이아웃 (CSP: self만 허용)
   ├─ style.css            ← CSS 변수 기반 8색 테마
   ├─ icon.png             ← 트레이 아이콘
   └─ app-icon.png         ← 창 아이콘
```

### 사용자 데이터 (런타임)

```
<rootDir>\                 ← 사용자가 처음에 고른 폴더. "그룹 없음" 세션의 작업 폴더
└─ groups\
   └─ <그룹 이름>\
      └─ context\          ← 그룹 세션의 작업 폴더. 사이드바에서는 이게 루트로 보인다
         ├─ *.md, *.json, 이미지 등 (형식 제한 없음)
         └─ 하위 폴더 허용
%APPDATA%\context-pin\config.json   ← 설정
```

`groups/` 안에서 `.`이나 `_`로 시작하는 폴더는 무시한다.

## 아키텍처

### main.js 주요 부분

- **config**: `loadConfig`/`saveConfig`. `defaultsVersion`으로 기본값이 바뀌었을 때 기존 사용자 설정에 한 번만 적용한다 (현재 4).
    - v2: 테마 black, 위치 초기화
    - v3: 투명도 0.75
    - v4: 960×640, 접기 해제
- **그룹/파일**
    - `listGroups`, `readTree`: 트리를 만들고 텍스트 파일 토큰 수를 대략 계산한다. 영문은 4글자당 1, 그 외 문자는 1글자당 1.
    - `contextPath`: context 폴더 밖으로 나가는 경로를 막는다.
    - `cleanGroupName`: Windows에서 쓸 수 없는 문자를 거른다.
- **세션**: pty는 하나(`session.pty`)만 있다. `startSession`에서 `@lydell/node-pty`로 `powershell.exe -NoLogo`를 띄운다. `killSession`으로 끈다.
    - `session.startedAsHome`, `session.createdGroup`은 "그룹 없음" 자동 선택 규칙에 쓴다.
- **바탕화면 고정 (Windows 전용)**: `koffi`로 user32.dll을 호출한다.
    - `SetWindowLongPtrW(GWLP_HWNDPARENT, Progman)`으로 창의 소유자를 바탕화면 창으로 바꾸고, `SetWindowPos(HWND_BOTTOM)`으로 맨 아래에 놓는다.
      효과: 작업표시줄에 안 나오고, Win+D에도 남고, 다른 창 뒤에 깔린다.
    - `minimize` 이벤트가 오면 restore로 되돌린다.
    - `watchExplorer`가 4초마다 Progman이 바뀌었는지 보고 다시 붙인다 (탐색기 재시작 대응).
    - WorkerW(배경화면 층)로 보내지 않는 이유: 그 층에서는 키보드·마우스 입력을 받을 수 없다.
- **창**: `frame:false`, `skipTaskbar:true`. 기본 위치는 작업 영역 오른쪽 위다 (`rightEdgeBounds`).
    - 위치 잠금: `setMovable`/`setResizable`
    - 접기: 폭 52px 막대. `expandedBounds`에 펼칠 크기를 저장한다.
    - 통과 모드: `setIgnoreMouseEvents(true)`와 투명도 0.3. 전역 단축키 Ctrl+Alt+Space로 켜고 끈다.
- **트레이**: 앞으로 가져오기, 통과 모드, 접기, 위치 잠금, 종료. 창의 close는 막아두었다. 종료는 트레이나 설정 화면에서만 한다.
- **자동 실행**: `app.setLoginItemSettings`. 패키지된 앱(`app.isPackaged`)에서만 등록한다.

### IPC (preload.js의 `window.cp`)

- **invoke (응답 있음)**
    - 상태·폴더: `state`, `choose-root`, `restore`
    - 세션: `select`, `session-start`
    - 그룹·파일: `group-create`, `group-delete`, `read`, `write`, `open-file`, `open-folder`
    - 설정·창: `set-theme`, `set-locked`, `set-opacity`, `set-settings`, `set-collapsed`, `set-passthrough`, `snap-right`, `quit`
- **renderer → main (send)**: `pty-write`, `pty-resize`
- **main → renderer**: `pty-data`, `pty-exit`, `groups-changed`, `auto-selected`, `locked`, `collapsed`, `passthrough`

모든 `handle`은 `{ok, data|error}` 형태로 응답한다. preload의 `call()`이 오류를 throw로 바꾼다.

### renderer.js

- xterm.js 6과 addon-fit을 쓴다. 터미널은 하나이고, 세션을 바꿀 때 `term.reset()`을 한다.
- 키 처리: Ctrl+C는 선택한 글자가 있으면 복사하고, 없으면 터미널로 보낸다. Ctrl+V는 `term.paste`.
- 테마: `THEMES` 배열에 8색(빨주노초파남보검)이 있다. `applyTheme`이 `body[data-theme]`과 xterm 색을 함께 바꾼다.
    - CSS 색은 `style.css`의 변수(`--accent`, `--bg`, `--side` 등)로 정한다. black만 어두운 테마다.
- 사이드바 트리: 선택한 그룹만 펼친다. 하위 폴더를 펼친 상태는 `openDirs`에 둔다.
    - 텍스트 파일은 모달 편집기에서 고친다 (0.7초 뒤 자동 저장). 그 밖의 파일은 `shell.openPath`로 연다.
- 드래그로 창 옮기기: `.brand`, `header`, `.strip`에 `-webkit-app-region: drag`. 그 안의 버튼은 `no-drag`. 잠금 상태(`body.locked`)에서는 끈다.

## 의존성 (버전 고정)

| 패키지 | 용도 | 비고 |
|---|---|---|
| electron 45.8.2 | 앱 | devDependency |
| @lydell/node-pty 1.2.0-beta.19 | 터미널 프로세스 | 미리 빌드된 바이너리. 컴파일 필요 없음 |
| @xterm/xterm 6.0.0, @xterm/addon-fit 0.11.0 | 터미널 화면 | `index.html`에서 `../node_modules/...`로 불러옴 |
| koffi 3.5.1 | Win32 API 호출 | 바탕화면 고정 |
| electron-builder ^26 | 패키징 | devDependency |

## 빌드 (Windows)

```
npm install       # 최초 1회. Windows용 네이티브 바이너리(node-pty, koffi)가 자동으로 설치된다
npm start         # 개발 실행
npm run dist      # 설치용 + 포터블 exe 둘 다
```

| 명령 | 결과 |
|---|---|
| `npm run dist:setup` | `dist/ContextPin-Setup-<버전>.exe` (설치용) |
| `npm run dist:portable` | `dist/ContextPin-<버전>-Portable.exe` (설치 없이 실행) |
| `npm run dist:dir` | `dist/win-unpacked/` (압축 안 한 앱 폴더, 빠른 확인용) |

아이콘·버전 정보는 electron-builder가 exe에 직접 넣는다. 네이티브 모듈은 `app.asar.unpacked`로 자동으로 빠진다.

설치 파일(`package.json`의 `build.nsis`)이 하는 일:
- 원클릭. 관리자 권한 없이 `%LOCALAPPDATA%\Programs\ContextPin`에 설치한다.
- 실행 중인 앱을 끄고, 같은 appId(`com.contextpin.app`)로 설치된 이전 버전이 있으면 덮어쓴다.
- 바탕화면과 시작 메뉴에 바로가기를 만들고, 설치가 끝나면 앱을 바로 실행한다.
- 지울 때는 그룹 폴더와 `%APPDATA%` 설정을 남긴다 (`deleteAppDataOnUninstall: false`).

참고: 0.9.0까지는 Linux에서 `installer/installer.nsi`(직접 쓴 NSIS 스크립트)와 `seticon.mjs`로 만들었다.
그 원본 소스는 남아 있지 않아서, 옛 설치 파일 안의 `app.asar`에서 `src/`를 복구하고 electron-builder 방식으로 바꿨다.
옛 설치 파일로 설치한 것은 appId가 달라 자동으로 지워지지 않을 수 있다. 그럴 때는 수동으로 제거한다.

### 버전 올릴 때 고칠 곳

- `package.json`의 `version` (exe 버전 정보와 출력 파일 이름이 여기서 정해진다)
- `README.md`의 설치 파일 이름

## 테스트 방법 (Linux 개발 환경)

- `xvfb-run -a -s "-screen 0 1600x900x24" electron --no-sandbox run.js` 형식으로 띄운다.
    - `run.js`가 `src/main.js`를 require한다.
    - `did-finish-load` 다음에 `executeJavaScript`로 UI를 조작하고 `capturePage`로 화면을 찍는다.
- AI CLI 대신 가짜 `claude` 스크립트를 PATH에 넣고 확인한다.
    - 그룹 폴더를 만드는 동작으로 자동 선택 규칙을 시험한다.
- 설정 파일은 `~/.config/Electron/config.json`에 미리 써두고 시작한다. `defaultsVersion`으로 마이그레이션도 시험할 수 있다.
- **Linux에서 시험할 수 없는 것**
    - 바탕화면 고정 (koffi/Win32)
    - Win+D 동작
    - 통과 모드에서 클릭이 실제로 뒤로 넘어가는지
    - 전역 단축키
    - 설치 파일 동작
    - PowerShell에서의 한글 입력

## 알려진 한계 / 남은 확인 사항

- Windows 실기기 테스트를 하지 못했다.
    - 바탕화면 고정, 키 입력, 설치 파일은 사용자 피드백을 받아서 고쳐야 한다.
- 코드 서명이 없다. 그래서 SmartScreen 경고가 뜬다.
- 컨텍스트 격리는 작업 폴더를 정하는 것까지만 한다.
    - AI가 다른 폴더를 읽는 것을 막지 않는다.
    - 전역 `~/.claude/CLAUDE.md` 등은 CLI가 평소처럼 읽는다.
- "그룹 없음"에서 대화로 그룹을 만드는 것은 안내 파일이 없어서 AI가 경로를 모른다.
    - 사용자가 `groups\<이름>\context\`라고 직접 말해야 한다. 보통은 "+ 새 그룹" 버튼을 쓴다.
- Ctrl+Alt+Space가 다른 프로그램과 겹치면 통과 모드 단축키가 동작하지 않는다. 그때는 트레이로 해제한다.
- 투명도는 창 전체에 적용되어 글자도 함께 흐려진다.

## 작업 규칙

- UI 문구, 주석, 문서는 한국어로 쓴다.
- 디자인 원칙: 단순하게 한다. 기본은 검은색 테마, 투명도 75%다.
- 동작 규칙(위 표)을 바꾸기 전에는 사용자에게 먼저 확인한다. 하나하나 합의해서 정한 사양이다.
- 앱이 사용자 폴더에 안내 파일이나 설정 파일을 새로 만드는 기능은 추가하지 않는다.
- 작업하면서 기억해야 할 것은 Claude 메모리에 적지 않는다. 이 파일이나 `docs/` 아래의 알맞은 md 파일에 적는다.

## 작업일지

- 위치: `docs/diff/YYYY-MM-DD.md`. 날짜마다 파일 하나를 쓰고, 같은 날 작업은 그 파일에 항목을 추가한다.
- 독자는 개발자 본인이다. 파일 경로, 명령어, 설정 키, 버전처럼 나중에 다시 따라가거나 판단하는 데 필요한 기술 정보를 중심으로 쓴다.
- 작업마다 **무엇을 했나**(기본 3줄)와 **왜 했나**(기본 1줄)를 쓴다.
    - 사용자가 설명을 요구했거나 설명이 부족해 보이면 줄을 늘린다.
    - 사용자가 밝힌 이유가 있으면 1줄을 넘더라도 "왜 했나"에 넣는다.
    - 확인하지 못한 것이나 남은 일은 **남은 것**에 따로 적는다.
