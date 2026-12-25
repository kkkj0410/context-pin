# ContextPin

Windows 11용 개인 데스크톱 앱. Electron 기반이다.
바탕화면에 박혀 있는 위젯처럼 동작한다. 왼쪽은 **컨텍스트 그룹** 목록, 오른쪽은 **터미널**이다.
사용자는 터미널에서 claude, agy, opencode, codex 같은 AI CLI를 직접 실행한다. 앱은 AI를 직접 부르지 않는다.
그룹을 고르면 그 그룹 폴더(`groups/<이름>/`)에서 터미널이 새로 열리고, AI는 그 폴더 안에서 시작한다.

- 현재 버전: 0.13.1
- 사용자 문서: `README.md` (GitHub 소개: 핵심 기능·스크린샷·설치). 자세한 사용법은 README 그룹(`readmeText()`). 이 파일은 개발용 설명이다.

## 핵심 설계 원칙

1. **앱은 AI를 실행하지 않는다.** 터미널(PowerShell)만 띄운다. CLI 실행과 로그인은 사용자가 직접 한다.
   예외: 사용자가 설정에 적어 둔 **기본 입력**(0.12.0, 사용자 요청)은 새 터미널에서 자동으로 실행한다. 기본값은 비어 있다. 앱이 CLI의 출력을 읽거나 대화를 대신하지는 않는다.
   이전 버전에서는 앱이 `claude -p`를 대신 실행하는 채팅 UI도 만들었다. 구독 계정 정책상 회색 지대라서 폐기했다.
2. **AI가 자동으로 읽는 안내 파일을 만들지 않는다.** CLAUDE.md, AGENTS.md, GEMINI.md를 만들면 AI가 답할 때 그 내용까지 신경 써서 문제가 됐다.
   그래서 컨텍스트 범위는 "작업 폴더 = 그룹 폴더"로만 정한다.
   이전 버전이 만든 안내 파일은 실행할 때 자동으로 지운다 (`cleanAllLegacy`).
   예외: 사용자 요청(0.10.0)으로 rootDir마다 한 번 `groups/README/`를 만든다. 사용법과 커스텀(소스 위치·규칙) 안내다.
   여기에는 AI가 자동으로 읽는 안내 파일도 일부러 둔다. 이 그룹의 목적이 "AI가 README를 읽고 ContextPin을 고치게 하는 것"이기 때문이다.
   CLI는 작업 폴더와 그 위 폴더의 안내 파일만 읽으므로 다른 그룹에는 영향이 없다.
3. **그룹 = 폴더.** 앱의 상태는 파일 시스템이 기준이다. 탐색기에서 폴더를 바꿔도 `fs.watch`로 감지해서 목록에 반영한다.

## 그룹·세션 규칙 (사용자와 합의한 사양, 바꾸지 말 것)

| 상황 | 동작 |
|---|---|
| 다른 그룹 클릭 | 이전 그룹의 터미널은 끄지 않고 뒤에 둔다 (0.11.0, 사용자 요청). 고른 그룹에 살아 있는 터미널이 있으면 그걸 보여주고, 없으면 그 그룹 폴더에서 새 세션(빈 PowerShell)을 연다 |
| 같은 그룹 다시 클릭 | 아무 일도 없다 |
| 앱 재시작 | 마지막 그룹(`config.lastGroup`)으로 새 세션을 연다 (터미널은 모두 새로) |
| ↻ 리셋 버튼 | 그룹은 그대로 두고 지금 그룹의 터미널만 새로 연다 |
| "그룹 없음" | `rootDir`에서 터미널을 연다. 이 세션에서 `groups/<이름>/`이 처음 생기면 그 그룹을 자동 선택한다. 세션은 유지하고(그 터미널이 새 그룹의 터미널이 된다), 한 세션에서 한 번만 한다. 그 그룹에 이미 터미널이 있으면 하지 않는다 |
| 그룹 선택 중 새 그룹 폴더가 생김 | 자동 선택하지 않는다. 목록에만 추가한다 |
| + 새 그룹 버튼 | 이름 입력 창(`#newGroupModal`)을 띄우고, 확인하면 만든다. 목록에만 추가한다. 세션은 유지한다 (`appCreated`로 자동 선택 대상에서 뺌) |
| 그룹 삭제 (휴지통 아이콘 / 우클릭) | 확인한 뒤 `shell.trashItem`으로 휴지통에 보낸다. 그 그룹의 pty가 있으면 먼저 끈다(폴더 잠금 해제). 지금 쓰는 그룹이었으면 "그룹 없음"으로 간다 (그 터미널이 살아 있으면 그대로 보여준다) |
| 새 세션 시작 화면 | 빈 터미널과 "claude, agy, opencode 등을 입력해 AI를 시작하세요" 안내만 보여준다. 설정에 기본 입력이 없으면 CLI를 자동으로 실행하지 않는다 |
| 새 터미널 기본 입력 (0.12.0) | 설정에 적은 명령(예: `claude`)을 터미널이 **새로 뜰 때마다** 실행한다 (앱 시작, 터미널 없는 그룹 선택, 리셋, 다시 열기. "그룹 없음"과 README 그룹도 같다). 살아 있는 터미널로 돌아올 때는 실행하지 않는다. "무효화" 버튼은 내용은 남기고 끄기만 한다. 명령이 끝나면 프롬프트가 남는다 |
| 터미널에서 Ctrl+V (0.13.0) | 글자가 있으면 글자를 붙인다. 글자가 없고 사진이 있으면 `%TEMP%\ContextPin-images\`에 PNG로 저장하고 **경로**를 입력한다 (엔터는 누르지 않음). 탐색기에서 복사한 사진 파일은 저장하지 않고 원래 경로를 쓴다. 7일 지난 사진은 앱을 켤 때 지운다 |
| 오른쪽 위 − (줄이기) | 창을 높이 40px 가로 막대로 줄인다. 왼쪽 위 위치와 폭은 그대로. 막대의 ⌄로 원래 크기 |
| 오른쪽 위 × (닫기) | 앱 종료 (트레이의 종료와 같다). 0.11.0부터 키우기(□) 버튼과 설정의 "ContextPin 종료" 버튼은 없다 (사용자 요청) |
| 파일 클릭 | 종류별로 모달에서 연다 (아래 renderer.js 참고) |

## 빠르게 작업하기

처음 작업을 받으면 이 절부터 본다. 파일 전체를 읽지 말고 아래 지도로 필요한 절만 읽는다.

### 파일 지도 (절 이름은 소스의 `// ---------- 이름 ----------` 주석)

| 파일 (줄 수) | 절 → 안에 있는 것 |
|---|---|
| `src/main.js` (~910) | 상단 상수(`TEXT_EXT`, `HOME_KEY`, `sessions`) · **config**(`defaults`, `DEFAULTS_VERSION`, `loadConfig`) · **folders**(`groupDir`, `contextPath`, `flattenContextDirs`) · **README 그룹**(`readmeText`: 사용자에게 보이는 긴 설명 문서, `pointerText`, `seedReadme`, `refreshReadme`, `removeFeedbackGuide`, `cleanAllLegacy`) · 파일 트리(`textLike`, `readTree`, `listGroups`, `onGroupsChanged`, `watchRoot`) · **terminal session**(`startSession`, `killSession`, `sessionBanner`) · **바탕화면에 박아두기**(koffi) · **줄이기** · **window**(`createWindow`, `createTray`) · **IPC**(`handle(...)` 전부, `state` 응답 모양) · **app**(userData 고정, 단일 인스턴스, `whenReady`) |
| `src/renderer.js` (~690) | 테마(`THEMES`, `applyTheme`) · utils(`toast`, `safe`, `groupByName`) · 파일 종류(`fileKind`) · **터미널: 그룹마다 하나**(`terms`, `getTerm`, `showTerm`, `newSession`, `openGroupTerm`) · **state & sidebar**(`refresh`, `render`, `renderTree`, `select`, `deleteGroup`, `onAutoSelected`) · sidebar actions(`chooseRoot`, 새 그룹 창) · 줄이기·창 버튼 · **파일 보기**(`openFile`, `renderPreview`, `saveFile`) · `mdToHtml` · `csvToHtml` · settings(`renderStartup`: 기본 입력) · start |
| `src/index.html` (~130) | 사이드바(`brand`, `groupList`, `newGroupBtn`) · 헤더(`resetBtn`, `folderBtn`, `.winctl`의 `minBtn`/`closeBtn`) · `#term` · `#readmeBar` · 모달들(`fileModal`, `newGroupModal`, `settingsModal`) · 줄인 막대(`#strip`) |
| `src/style.css` (~190) | 테마 변수(`body[data-theme=…]`) · 사이드바 · `.term`/`.term-pane` · 모달 · `.file-view`/`.md` · `.strip` · `.readme-bar` |
| `tools/` | `ui-test.js`(소스로 화면 확인) · `verify.js`(exe로 테스트·검증, 캡처) · `clean-dist.js`(빌드 뒤 이전 버전 exe 삭제) · `scenario-lib.js`(둘이 같이 쓰는 격리 폴더·시나리오 도구 `t`) · `scenarios/` |
| `src/preload.js` (~40) | `window.cp` API 목록. IPC 채널과 1:1 |

### 무엇을 바꿀 때 어디를 고치나

- **버튼·기능 추가/제거**: `index.html`(요소) → `renderer.js`(이벤트, `render`) → `style.css` → (main이 필요하면) `preload.js` API + `main.js` `handle` + `state` 응답 필드 → 트레이 메뉴(`createTray`)에도 있는지 확인.
  - 지울 때는 `grep -n "<id>\|<함수명>" src/*`로 남은 참조를 찾는다. 이벤트 등록 하나만 남아도 renderer가 시작하다 멈춘다 (`$('x')`가 null).
- **사용자에게 보이는 설명**은 `main.js`의 `readmeText()`(README 그룹 문서)와 이 파일의 규칙 표가 같아야 한다. `README.md`는 핵심 기능만 짧게 적으므로 그 내용이 바뀔 때만 고친다. 그 밖에 renderer의 `toast`·`subtitle` 문구, `index.html`의 `title` 속성.
  - `readmeText()`·`pointerText()`를 고치면 이미 만들어진 README 그룹에도 다음 실행 때 자동으로 반영된다 (`refreshReadme`, 0.12.1). `<rootDir>\groups\README\` 파일을 직접 고치지 않는다.
- **기본값 변경**: `defaults` + `DEFAULTS_VERSION`을 올리고 `loadConfig`에 `if (v < N)` 이전 코드 추가 → 이 파일의 config 목록.
- **IPC 추가/삭제**: `main.js` `handle`/`ipcMain.on` · `preload.js` · `renderer.js` 호출부 · 이 파일의 IPC 목록.
- **그룹·세션 동작**: `main.js` `select`/`session-start`/`onGroupsChanged`/`group-delete`와 `renderer.js` `select`/`openGroupTerm`/`deleteGroup`/`onAutoSelected`가 짝이다. 규칙 표를 먼저 사용자와 맞춘다.
- **버전**: 수정 내용을 보고 AI가 스스로 올린다. 기준과 고칠 곳은 아래 "버전 올리기".

### 작업 순서

1. 이 파일과 필요한 절만 읽는다.
2. 고친다. 여러 곳을 같은 식으로 바꿀 때는 Python 스크립트로 `assert s.count(old) == 1` 후 바꾸면 빠르고 안전하다.
3. `node --check src/main.js src/renderer.js src/preload.js`
4. `./node_modules/.bin/electron tools/ui-test.js tools/scenarios/smoke.js`. 기능별 시나리오는 `tools/scenarios/`에 새로 만든다 (아래 테스트 방법).
5. 스크린샷을 눈으로 확인한다 (`%TEMP%\contextpin-ui-test\shots`).
6. 버전을 올린다 (아래 "버전 올리기"). **exe는 만들지 않는다.** `npm run dist`는 사용자가 직접 하거나, 만들어 달라고 말했을 때나 검증을 요청했을 때만 실행한다. 테스트를 요청받으면 `npm run dist:dir`로 만든다 (약 4분, 디스크 여유 2GB 이상 필요, 결과는 `dist/`).
7. **문서를 최신으로 맞춘다 (고칠 때마다, 묻지 않고).** 끝내기 전에 아래를 하나씩 보고, 이번 변경과 다른 내용이 남아 있으면 고친다.
   - 이 파일(CLAUDE.md): 규칙 표, 파일 지도, config·IPC 목록, 폴더 구조, 알려진 한계
   - README 그룹의 README.md: `src/main.js`의 `readmeText()` (사용법, 버튼 표, 커스텀 규칙). AI용 안내 파일은 `pointerText()`
   - `README.md`: GitHub 소개. 단순하게 유지한다(사용자 결정). 핵심 기능이나 화면이 바뀌었을 때만 고치고, 스크린샷은 `tools/scenarios/readme-shots.js`로 다시 찍는다
   - 작업일지: `docs/diff/<날짜>.md`
   - **새 기능을 만들거나 동작을 바꾸면 `readmeText()`를 같은 작업에서 반드시 고친다** (사용자 요청, 2026-12-25). 사용자가 README 그룹에서 AI에게 물었을 때 답이 나와야 기능이 끝난 것이다.
     - 넣을 곳: 사용 흐름은 "기본 사용", 버튼은 "버튼", 설정은 "설정 (⚙)", 헷갈리기 쉬운 것은 "자주 묻는 것". 지운 기능은 설명도 지운다.
     - `tools/scenarios/readme-qa.js`의 질문 목록에 그 기능을 묻는 질문과 답에 있어야 할 말을 더하고, 테스트할 때 같이 돌린다.
8. 설치는 사용자에게 먼저 묻는다 (아래 설치 주의).

### 테스트 절차 (사용자가 "테스트해줘"라고 할 때)

사용자가 말하는 테스트는 **수정본 exe를 만들어 새로 실행하고, 기능을 실제로 써 보고, 캡처를 남기는 것**이다 (2026-12-25 사용자 확인).
`ui-test.js`로 소스를 돌려 본 것만으로 "테스트했다"고 하지 않는다. 테스트 요청에는 exe 빌드가 포함된다. 설치는 포함되지 않는다.

1. `npm run dist:dir`로 `dist/win-unpacked/ContextPin.exe`를 만든다. 안의 소스가 저장소 `src/`와 같은지 `diff -r`로 본다.
2. `node tools/verify.js tools/scenarios/<기능>.js --exe dist/win-unpacked/ContextPin.exe`로 새 exe를 띄운다. 임시 설정으로 따로 떠서 사용 중인 ContextPin은 꺼지지 않는다.
3. 고친 기능을 실제로 쓴다. 가짜 값으로 바꾸지 말고 진짜 입력(키, 클립보드, 파일)을 쓴다. 클립보드처럼 사용자 것을 건드리면 백업했다가 되돌린다.
   AI가 결과를 읽어야 확인되는 기능이면 `claude -p`로 한 번만 물어본다. 대화형으로 켜지 않는다.
4. 기능이 보이는 화면마다 캡처한다: `out/snapshot/<YYYY-MM-DD>/<HH-MM-SS>.png`. 눈으로 확인하고 **지우지 않는다**.
5. 통과/실패 항목과 캡처 경로를 사용자에게 알리고 작업일지에 적는다. 못 한 단계가 있으면 숨기지 않고 적는다.

### 검증 절차 (사용자가 "검증해줘"라고 할 때만)

방금 고친 기능을 **설치된 exe**에서 확인하고 캡처를 남긴다. 검증 요청에는 설치용 exe 빌드와 설치가 포함된다.

1. 대상을 정한다: 마지막 검증 뒤에 고친 기능. 작업일지의 최근 항목과 `git diff`로 본다.
2. 그 기능의 시나리오가 `tools/scenarios/`에 없으면 만든다. 확인할 동작마다 `t.check(이름, 결과)`, 기능이 보이는 화면마다 `t.shot(이름)`을 넣는다.
   실제 AI CLI는 켜지 않는다 (`echo` 등으로 대신한다).
3. 설치 전에 확인한다. 아래 "설치할 때 주의"를 따른다.
   - ContextPin이 켜져 있으면 터미널·AI 세션이 모두 꺼진다고 알리고 확인을 받는다.
   - 설치본 소스를 커스텀한 곳이 있으면(`src.original`과 다르면) 덮어써도 되는지 묻는다.
   - AI가 ContextPin 터미널 안에서 돌고 있으면 설치가 자기 세션을 끈다. `verify.js`가 막으므로, 사용자에게 다른 터미널에서 실행하라고 안내한다.
4. `node tools/verify.js tools/scenarios/<기능>.js --install` (약 3~5분. 빌드 때문에 길어서 백그라운드로 돌린다)
   - 설치용 exe 빌드 → 설치(`/S`) → 설치된 버전과 소스가 저장소와 같은지 확인 → 임시 설정으로 설치된 exe를 띄워 시나리오 실행 → 캡처.
   - 앱이 켜져 있었으면 끝난 뒤 다시 켠다.
   - 설치까지 됐는데 시나리오만 고쳐서 다시 돌릴 때는 `--install`을 뺀다.
5. 캡처를 눈으로 확인한다: `out/snapshot/<YYYY-MM-DD>/<HH-MM-SS>.png` (git 제외).
6. 실패하면 고치고 4번부터 다시 한다. 통과/실패 항목과 캡처 경로를 사용자에게 알리고 작업일지에 적는다.

### 설치할 때 주의 (실제로 겪은 것)

- 설치하면 실행 중인 ContextPin과 그 안의 터미널·AI 세션이 모두 꺼진다. 반드시 먼저 묻는다.
- 사용자는 README 그룹으로 **설치본 소스를 직접 커스텀**한다. 설치는 그걸 덮어쓴다. 설치 전에 비교한다:
  `diff -r "$LOCALAPPDATA/Programs/context-pin/resources/app/src.original" "$LOCALAPPDATA/Programs/context-pin/resources/app/src"`
  - 다른 곳이 있으면 저장소 `src/`에 넣을지 사용자에게 묻는다. 커스텀 기록은 `<rootDir>\groups\README\커스텀-기록.md`에 있다.
- 사용자의 rootDir은 `%APPDATA%\context-pin\config.json`의 `rootDir`에서 본다. 그 폴더의 그룹을 지우거나 옮기기 전에 백업한다.
- 프로세스는 내가 띄운 것만 PID로 끈다. 이름으로 한꺼번에 끄지 않는다 (사용자 인스턴스를 껐던 적이 있다).
- 옛 0.9.0이 관리자 권한으로 떠 있으면 일반 권한으로는 못 끈다. 사용자에게 알리고 UAC로 그 PID만 끈다.

### 시간을 잡아먹었던 함정

| 증상 | 원인 / 해결 |
|---|---|
| 터미널 시작 안내가 2초 뒤 사라짐 | ConPTY가 시작하며 화면을 지움. 안내는 PowerShell `Write-Host`로 출력 (`sessionBanner`) |
| 테스트에서 입력한 글자가 안 보임 | PowerShell이 뜨기 전(3~5초)에 입력함. 충분히 기다린다 |
| 테스트 설정이 무시되고 기본값이 됨 | config.json에 BOM. `[IO.File]::WriteAllText` 또는 Node로 쓴다 |
| 테스트 앱이 바로 꺼짐 | 실제 앱의 단일 인스턴스 잠금. `CONTEXTPIN_USER_DATA`로 분리 |
| 접기/펼치기 반복하면 창이 커짐 | 125% DPI에서 frameless `setBounds`가 2/1px씩 어긋남. `setBoundsExact` |
| 설정이 이어지지 않음 / 두 버전이 동시에 뜸 | `productName` 때문에 userData가 `%APPDATA%\ContextPin`으로 바뀜. main.js 끝에서 `context-pin`으로 고정 |
| 설치 경로 문서가 틀림 | 설치 폴더 이름은 productName이 아니라 `name`(context-pin) |
| 자동 실행 경로가 테스트 빌드로 바뀜 | 테스트 실행이 `setLoginItemSettings` 호출. `CONTEXTPIN_USER_DATA`가 있으면 등록 안 함 |
| 스크린샷이 계속 같은 화면 | 창이 다른 창에 가려지면 그리기를 멈춤. `ui-test.js`에서 `CalculateNativeWinOcclusion`을 끔 |
| `npm run dist`가 ENOSPC | 디스크 부족. `dist/`를 지우고 다시 |

## 폴더 구조

### 소스

```
context-pin/
├─ CLAUDE.md               ← 이 파일
├─ README.md               ← GitHub 소개 (핵심 기능, 설치)
├─ LICENSE                 ← MIT (설치본의 resources/app/에도 들어간다)
├─ package.json            ← 의존성 버전 고정, electron-builder 설정 (설치·포터블 둘 다)
├─ build-icon.png          ← 설치 파일·exe 아이콘 (256×256, electron-builder가 ico로 변환)
├─ docs/diff/              ← 작업일지 (YYYY-MM-DD.md)
├─ docs/images/            ← README.md 스크린샷 (tools/scenarios/readme-shots.js가 만든다)
├─ tools/ui-test.js        ← 화면 확인용 드라이버 (테스트 방법 참고), tools/scenarios/ 에 시나리오
├─ tools/verify.js         ← exe 테스트·검증 + 캡처 ("테스트 절차", "검증 절차" 참고)
├─ tools/clean-dist.js     ← 빌드 뒤 dist/의 이전 버전 exe 자동 삭제
├─ out/snapshot/<날짜>/    ← 테스트·검증 캡처 (git 제외)
├─ dist/                   ← 빌드 결과 (git 제외)
└─ src/
   ├─ main.js              ← 메인 프로세스: 창, 바탕화면 고정, 트레이, pty, 그룹/파일, IPC
   ├─ preload.js           ← contextBridge로 window.cp API 노출
   ├─ renderer.js          ← UI: 사이드바 트리, xterm 터미널, 설정, 파일 보기 모달(마크다운·CSV 렌더러 포함)
   ├─ index.html           ← 레이아웃 (CSP: self + 미리보기용 cpfile:)
   ├─ style.css            ← CSS 변수 기반 8색 테마
   ├─ icon.png             ← 트레이 아이콘
   └─ app-icon.png         ← 창 아이콘
```

### 사용자 데이터 (런타임)

```
<rootDir>\                 ← 사용자가 처음에 고른 폴더. "그룹 없음" 세션의 작업 폴더
└─ groups\
   ├─ README\               ← rootDir마다 한 번 만드는 커스텀 안내 그룹 (지우면 다시 안 만듦)
   │  ├─ README.md          ← 실제 내용: 할 수 있는 것 2가지, 소스 코드 링크, 사용법, 커스텀 규칙
   │  ├─ AGENTS.md, CLAUDE.md, GEMINI.md, QWEN.md, GROK.md ← README.md를 가리키기만 하는 안내 (CLAUDE.md는 @README.md로 불러옴)
   │  ├─ *.이전.md           ← 설명을 새로 바꿀 때 남긴 사용자 수정본 (있을 때만)
   │  └─ 커스텀-기록.md      ← AI가 고친 내용을 적는 곳 (AI가 만듦, 업데이트 후 다시 적용용)
   └─ <그룹 이름>\         ← 그룹 세션의 작업 폴더. 사이드바 트리의 루트
      ├─ *.md, *.json, 이미지, PDF 등 (형식 제한 없음)
      └─ 하위 폴더 허용
%APPDATA%\context-pin\config.json   ← 설정. main.js 끝에서 userData를 이 폴더로 고정한다 (productName 때문에 %APPDATA%\ContextPin 으로 바뀌는 것 방지)
%LOCALAPPDATA%\Programs\context-pin\resources\app\src\            ← 설치된 앱의 소스 (asar 아님, 고치면 재시작 후 반영)
%LOCALAPPDATA%\Programs\context-pin\resources\app\src.original\   ← 첫 실행 때 만드는 원본 백업 (망가지면 src에 덮어쓰기)
```

`groups/` 안에서 `.`이나 `_`로 시작하는 폴더는 무시한다.
0.9.0까지는 `groups/<이름>/context/`가 작업 폴더였다. `flattenContextDirs`가 rootDir마다 한 번 안의 항목을 그룹 폴더로 올린다.
이름이 겹치는 항목은 옮기지 않고 `context/`에 남긴다 (`config.flattenedRoots`).

## 아키텍처

### main.js 주요 부분

- **config**: `loadConfig`/`saveConfig`. `defaultsVersion`으로 기본값이 바뀌었을 때 기존 사용자 설정에 한 번만 적용한다 (현재 5).
    - v2: 테마 black, 위치 초기화
    - v3: 투명도 0.75
    - v4: 960×640, 접기 해제
    - v5: 테마 black, 투명도 0.9 (0.11.0)
- **그룹/파일**
    - `listGroups`, `readTree`: 트리를 만들고 텍스트 파일 토큰 수를 대략 계산한다. 영문은 4글자당 1, 그 외 문자는 1글자당 1.
    - `contextPath`: 그룹 폴더 밖으로 나가는 경로를 막는다.
    - `textLike`: 확장자(`TEXT_EXT`)로 글 파일을 정하고, 모르는 확장자는 앞 4KB에 NUL이 없으면 글 파일로 본다 (LICENSE, Makefile 등).
    - `readTree`는 `stat`에 실패한 파일(잠김 등)을 건너뛴다. 하나 때문에 목록 전체가 깨지지 않게.
- **README 그룹**: `seedReadme`/`refreshReadme`/`readmeText`/`pointerText`. `watchRoot`에서 knownGroups를 채우기 전에 만든다 (자동 선택 대상이 되지 않게).
    - `refreshReadme`: 앱의 설명이 바뀌었으면 기존 파일을 새 내용으로 바꾼다. 앱이 마지막으로 쓴 해시(`config.readmeHashes`)와 다르면 사용자가 고친 것으로 보고 `<이름>.이전.md`로 남긴다. 지운 파일은 다시 만들지 않는다.
    - `POINTER_FILES`와 CLI 대응 (2026-12 각 도구 문서 기준)
        - AGENTS.md: Codex(ChatGPT), opencode, agy, Grok Build(xAI 공식), Crush
        - CLAUDE.md: Claude Code
        - GEMINI.md: Gemini CLI, agy
        - QWEN.md: Qwen Code
        - GROK.md: 커뮤니티 grok-cli
      새 CLI를 지원하려면 이 배열에 파일 이름을 더한다.
    - 안내 파일 첫 줄은 `POINTER_TITLE`("# ContextPin 커스텀 안내")이다. `isOurGuide`의 옛 표시(`# ContextPin 홈` 등)와 겹치면 `cleanAllLegacy`가 지우므로 바꿀 때 주의한다. `cleanAllLegacy`는 README 그룹을 건너뛴다.
    - README.md가 안내하는 사용자 요청은 두 가지다: "프로그램 사용법 알려줘", "프로그램 커스터마이징 해줘".
      안내 파일(`pointerText`)도 이 두 가지를 README.md의 어느 절로 처리할지 가리킨다.
    - 소스 코드 링크 `SOURCE_URL`(https://github.com/kkkj0410/context-pin).
    - 개발자에게 피드백 보내기는 뺐다 (2026-12-24, 사용자 결정: 로컬 프로그램이 외부와 연결돼 보이면 쓰는 사람이 보안을 걱정하게 된다).
      `removeFeedbackGuide`가 시작할 때 이미 만들어진 README 그룹에서 그 부분만 지운다.
    - `ensureSourceBackup`: 패키지된 설치본에서 `src.original`이 없으면 `src`를 복사한다. 재설치하면 설치 폴더가 바뀌어 새 원본으로 다시 만들어진다.
    - 커스텀 안내는 `programInfo()`로 갈린다: 설치본(asar 아님)은 `app.getAppPath()/src` 경로를 적는다.
      포터블(`PORTABLE_EXECUTABLE_DIR`)은 매번 임시 폴더에 풀려서 커스텀이 안 된다고 적고 설치본 경로를 안내한다.
- **cpfile 프로토콜**: `cpfile://local/<그룹>/<상대 경로>` → 그룹 폴더의 파일. 이미지·PDF·소리·영상 미리보기용.
  `protocol.handle`에서 `contextPath`로 경로를 검사하고 `net.fetch(file://)`로 돌려준다.
    - `cleanGroupName`: Windows에서 쓸 수 없는 문자를 거른다.
- **세션**: 그룹마다 pty 하나. `sessions` Map(키 = 그룹 이름, "그룹 없음" = `HOME_KEY` '')과 지금 그룹 `activeGroup`.
    - `startSession(group)`이 `@lydell/node-pty`로 `powershell.exe -NoLogo`를 띄운다. 같은 키의 이전 pty만 끈다 (리셋). `killSession(key)`, `killAllSessions()`(폴더 바꾸기·종료).
    - `select`는 선택만 바꾸고 `{changed, alive}`를 돌려준다. renderer가 alive가 아니면 `session-start`로 연다.
    - `pty-write`/`pty-resize`는 키를 받고, `pty-data`/`pty-exit`는 `{key, ...}`를 보낸다. 세션 객체의 `key`는 "그룹 없음" 자동 선택 때 새 그룹 이름으로 바뀐다 (`auto-selected`의 `from`).
    - 폴더가 사라진 그룹의 pty는 `onGroupsChanged`가 끈다. `state.live`는 터미널이 살아 있는 키 목록 (사이드바 점 표시).
    - `createdGroup`은 "그룹 없음" 자동 선택 규칙에 쓴다.
    - 시작 안내 문구는 `sessionBanner()`를 `powershell -NoExit -Command "Write-Host ..."`로 출력한다.
      xterm에 미리 쓰면 ConPTY가 시작하면서 화면을 지워 사라진다 (0.9.0까지의 버그, 2.5초 뒤 사라지는 것을 버퍼로 확인함).
    - 기본 입력(`config.startupCommand`, `startupEnabled`)도 같은 `-Command`에서 `Invoke-Expression`으로 실행한다. 명령은 환경변수 `CONTEXTPIN_STARTUP`으로 넘기고 바로 지운다.
      키 입력으로 보내면 PowerShell이 뜨기 전에 사라지고, `-Command`에 그대로 붙이면 따옴표·문법 오류가 안내 문구까지 깨뜨린다.
    - README 그룹 전용 안내는 터미널 출력이 아니라 터미널 아래 고정 막대(`#readmeBar`)다. `state.readmeGroup`과 지금 그룹이 같을 때만 보인다.
      막대의 두 문구는 누르면 클립보드로 복사된다.
- **바탕화면 고정 (Windows 전용)**: `koffi`로 user32.dll을 호출한다.
    - `SetWindowLongPtrW(GWLP_HWNDPARENT, Progman)`으로 창의 소유자를 바탕화면 창으로 바꾸고, `SetWindowPos(HWND_BOTTOM)`으로 맨 아래에 놓는다.
      효과: 작업표시줄에 안 나오고, Win+D에도 남고, 다른 창 뒤에 깔린다.
    - `minimize` 이벤트가 오면 restore로 되돌린다.
    - `watchExplorer`가 4초마다 Progman이 바뀌었는지 보고 다시 붙인다 (탐색기 재시작 대응).
    - WorkerW(배경화면 층)로 보내지 않는 이유: 그 층에서는 키보드·마우스 입력을 받을 수 없다.
- **창**: `frame:false`, `skipTaskbar:true`. 기본 위치는 작업 영역 오른쪽 위다 (`rightEdgeBounds`).
    - 위치 잠금: `setMovable`/`setResizable`
    - 줄이기: 높이 `STRIP_H`(40px) 가로 막대. 왼쪽 위 기준. `expandedBounds`에 펼칠 크기를 저장하고, 막대를 옮기면 x,y를 따라 옮긴다.
    - 키우기 버튼은 0.11.0에서 뺐다. 창 가장자리를 끌어 크기를 바꾸면 된다. (최대화 관련 방어 코드 `remember`/`setCollapsed`는 남아 있다)
    - `webPreferences.plugins: true`: PDF 미리보기에 Chromium 내장 PDF 뷰어를 쓴다.
    - 통과 모드(Ctrl+Alt+Space, 클릭 통과)는 0.11.0에서 뺐다 (사용자 요청). `globalShortcut`도 더 이상 쓰지 않는다.
- **트레이**: 앞으로 가져오기, 줄이기, 위치 잠금, 종료. 창의 close 이벤트는 막아두었다. 종료는 오른쪽 위 ×와 트레이에서 한다 (모두 `quitting=true` 후 `app.quit`).
- **자동 실행**: `app.setLoginItemSettings`. 패키지된 앱(`app.isPackaged`)에서만 등록한다.
- **userData 고정**: `app.setPath('userData', %APPDATA%\context-pin)`. package.json에 `productName`이 있으면 Electron이 `%APPDATA%\ContextPin`을 써서 0.9.0 설정과 갈라진다.
- **폴더 선택**: 이름이 `groups`인 폴더를 고르면 그 위 폴더를 rootDir로 쓴다.
- **`CONTEXTPIN_USER_DATA`** 환경변수: userData(설정 폴더)를 바꾼다. 테스트할 때 실제 설정을 건드리지 않고, 실행 중인 ContextPin과 단일 인스턴스 잠금이 겹치지 않게 쓴다.
    - 이 변수가 있으면 자동 실행(`setLoginItemSettings`)을 등록하지 않는다. 항목 이름 `electron.app.ContextPin`이 설치본과 같아서, 테스트 실행이 설치본의 자동 실행 경로를 덮어쓰기 때문이다.

### IPC (preload.js의 `window.cp`)

- **invoke (응답 있음)**
    - 상태·폴더: `state`, `choose-root`, `restore`
    - 세션: `select`, `session-start`, `paste-image`
    - 그룹·파일: `group-create`, `group-delete`, `read`, `write`, `open-file`, `open-folder`
    - 설정·창: `set-theme`, `set-locked`, `set-opacity`, `set-settings`, `set-collapsed`, `snap-right`, `win-close`
- **renderer → main (send)**: `pty-write`, `pty-resize`
- **main → renderer**: `pty-data`, `pty-exit`, `groups-changed`, `auto-selected`, `locked`, `collapsed`

모든 `handle`은 `{ok, data|error}` 형태로 응답한다. preload의 `call()`이 오류를 throw로 바꾼다.

### renderer.js

- xterm.js 6과 addon-fit을 쓴다. 그룹마다 xterm 하나(`terms` Map, `getTerm`/`showTerm`/`disposeTerm`). `#term` 안에 `.term-pane`을 겹쳐 두고 지금 그룹 것만 `visibility: visible`.
    - `display:none`이 아니라 visibility로 숨긴다. 숨긴 동안에도 크기가 유지돼 돌아왔을 때 fit이 어긋나지 않게.
    - 리셋(`newSession`)은 지금 그룹 xterm만 `reset()` 후 `session-start`. 테마·글자 크기는 모든 xterm에 적용한다.
- 키 처리: Ctrl+C는 선택한 글자가 있으면 복사하고, 없으면 터미널로 보낸다. Ctrl+V는 `pasteInto`: 글자는 `term.paste`, 글자가 없으면 `paste-image`가 돌려준 사진 경로(공백이 있으면 따옴표).
- 테마: `THEMES` 배열에 8색(빨주노초파남보검)이 있다. `applyTheme`이 `body[data-theme]`과 xterm 색을 함께 바꾼다.
    - CSS 색은 `style.css`의 변수(`--accent`, `--bg`, `--side` 등)로 정한다. black만 어두운 테마다.
- 사이드바 트리: 선택한 그룹만 펼친다. 하위 폴더를 펼친 상태는 `openDirs`에 둔다.
- 파일 보기 모달 (`openFile`): `fileKind`가 확장자와 `it.text`로 종류를 정한다.
    - md, csv/tsv: 미리보기가 기본이고 "편집"으로 편집기 전환. `mdToHtml`, `csvToHtml`은 외부 라이브러리 없이 직접 구현했다.
      모든 글자는 `esc()`를 거친 뒤에만 태그로 감싼다. 링크는 http(s)만 걸린다 (`target=_blank` → `setWindowOpenHandler`가 브라우저로 연다).
    - 그 밖의 글 파일(1MB 이하): 편집기. 0.7초 뒤 자동 저장. 바뀐 게 있을 때만(`viewing.dirty`) 저장한다.
    - 이미지·PDF·소리·영상: `cpfile:` 주소로 `<img>`·`<iframe>`·`<audio>`·`<video>`. 재생 실패하면 안내 카드로 바꾼다.
    - Office·한글·압축·기타: 정보 카드와 "기본 프로그램으로 열기"(`shell.openPath`). 헤더의 "외부에서 열기"는 모든 종류에 있다.
- 그룹 삭제 버튼과 창 버튼은 SVG 아이콘이다. 이모지(🗑)는 글꼴에 따라 네모로 깨져서 바꿨다.
- 드래그로 창 옮기기: `.brand`, `header`, `.strip`에 `-webkit-app-region: drag`. 그 안의 버튼과 `.winctl`은 `no-drag`. 잠금 상태(`body.locked`)에서는 끈다.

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

아이콘·버전 정보는 electron-builder가 exe에 직접 넣는다.
빌드가 성공하면 `tools/clean-dist.js`(`build.afterAllArtifactBuild`)가 `dist/`에서 현재 버전이 아닌 exe·blockmap을 지운다. 빌드가 실패하면 이전 exe는 남는다.
`build.asar: false`다. 설치 폴더 `resources/app/src/`에 소스가 그대로 들어가서, 사용자가 고치고 재시작하면 반영된다 (README 그룹의 커스텀 안내가 이걸 전제로 한다).
asar로 되돌리면 커스텀이 안 되므로 README 안내(`readmeText`)도 함께 바꿔야 한다.

설치 파일(`package.json`의 `build.nsis`)이 하는 일:
- 원클릭. 관리자 권한 없이 `%LOCALAPPDATA%\Programs\context-pin`에 설치한다. 폴더 이름은 productName이 아니라 package.json의 `name`에서 온다.
- 실행 중인 앱을 끄고, 같은 appId(`com.contextpin.app`)로 설치된 이전 버전이 있으면 덮어쓴다.
- 바탕화면과 시작 메뉴에 바로가기를 만들고, 설치가 끝나면 앱을 바로 실행한다.
- 지울 때는 그룹 폴더와 `%APPDATA%` 설정을 남긴다 (`deleteAppDataOnUninstall: false`).

참고: 0.9.0까지는 Linux에서 `installer/installer.nsi`(직접 쓴 NSIS 스크립트)와 `seticon.mjs`로 만들었다.
그 원본 소스는 남아 있지 않아서, 옛 설치 파일 안의 `app.asar`에서 `src/`를 복구하고 electron-builder 방식으로 바꿨다.
옛 설치 파일로 설치한 것은 appId가 달라 자동으로 지워지지 않을 수 있다. 그럴 때는 수동으로 제거한다.

### 버전 올리기

`src/`나 빌드 설정을 고쳤으면 AI가 수정 내용을 보고 `x.y.z` 중 어디를 올릴지 스스로 정해서 올린다. 사용자에게 묻지 않고, 올린 버전과 이유를 결과에 한 줄로 알린다.

| 올릴 자리 | 기준 | 예 |
|---|---|---|
| z (0.11.0 → 0.11.1) | 버그 수정, 문구·모양 수정, 작은 기능 정리 | 피드백 안내 제거 |
| y (0.11.1 → 0.12.0) | 새 기능, 동작 규칙 표가 바뀌는 변경, 기본값 변경 | 그룹마다 터미널 유지 |
| x (0.12.0 → 1.0.0) | 기존 설정·그룹 폴더와 호환되지 않는 변경. 1.0.0(정식 버전)은 사용자가 정한다 | |

- 여러 가지를 고쳤으면 가장 큰 변경을 기준으로 한 번만 올린다. y를 올리면 z는 0, x를 올리면 y와 z는 0으로 한다.
- 문서, 작업일지, `tools/`만 고쳤거나 exe 내용이 달라지지 않는 빌드 설정만 고쳤으면 올리지 않는다.
- 사용자가 버전을 직접 말하면 그 버전을 쓴다.

고칠 곳:
- `npm version <버전> --no-git-tag-version` (`package.json`과 `package-lock.json`을 함께 바꾼다. exe 버전 정보와 출력 파일 이름이 여기서 정해진다)
- 이 파일 맨 위의 "현재 버전"

### GitHub Release 올리기 (사용자가 요청할 때만)

1. `npm run dist`로 설치용·포터블을 만든다. `node tools/verify.js <시나리오> --exe dist/win-unpacked/ContextPin.exe`로 확인한다 (설치하지 않으므로 사용자 앱이 꺼지지 않는다).
2. 커밋하고 push한다. 태그는 exe를 만든 소스와 같은 커밋에 붙인다.
3. `gh release create v<버전> <설치용 exe> <포터블 exe> --target main --title "ContextPin <버전>" --notes-file <파일>`
   - 설명에 바뀐 점, 어느 파일을 받을지, SmartScreen 안내, SHA-256을 적는다.
4. 올라간 파일의 크기와 해시가 로컬과 같은지 본다.

이미 공개한 버전의 exe는 바꿔 올리지 않는다. 고칠 것이 있으면 버전을 올린다.

## 테스트 방법 (Windows)

- **실제 설정과 분리해서 띄운다.** `CONTEXTPIN_USER_DATA=<임시 폴더>`를 주고 실행한다.
    - 같은 userData로 띄우면 이미 실행 중인 ContextPin의 단일 인스턴스 잠금에 걸려 바로 꺼진다.
    - 그 폴더에 `config.json`을 미리 써 둔다 (`rootDir`, `lastGroup`, `defaultsVersion: 5`). **BOM 없는 UTF-8**로 써야 한다.
      PowerShell 5.1의 `Set-Content -Encoding utf8`은 BOM을 붙여서 JSON 파싱이 실패하고 기본값으로 덮어쓴다.
- **화면 확인용 드라이버**: `tools/ui-test.js` (빌드에 들어가지 않음).
    - `./node_modules/.bin/electron tools/ui-test.js <시나리오.js> [작업 폴더]`
    - 작업 폴더(기본 `%TEMP%\contextpin-ui-test`)를 비우고 위 설정 분리와 BOM 없는 config.json을 알아서 만든다.
    - 시나리오는 `module.exports = { groups, config, run(t) }`. 예: `tools/scenarios/smoke.js`.
    - `t.js(code)`로 renderer의 최상위 함수(`select`, `openFile`, `groupByName`, `state`, `terms` 등)를 그대로 부른다. `t.shot`, `t.buf(key)`, `t.type(key, text)`, `t.log`도 있다 (자세한 건 파일 머리 주석).
    - 결과는 `result.json`, 스크린샷은 `shots/`.
- **패키징 확인**: `npm run dist:dir` 뒤 `dist/win-unpacked/ContextPin.exe`를 같은 env로 실행한다.
    - 끌 때는 실행 전 PID 목록과 비교해서 새로 생긴 ContextPin 프로세스만 끈다. 사용자가 쓰는 인스턴스를 죽이지 않게.
- 바탕화면 고정, Win+D, 설치 과정은 자동으로 확인하기 어렵다. 직접 써 보고 확인한다.

## 알려진 한계 / 남은 확인 사항

- 바탕화면 고정과 Win+D는 자동으로 확인하지 못한다. 설치와 터미널 동작은 `tools/verify.js`로 확인한다.
- 코드 서명이 없다. 그래서 SmartScreen 경고가 뜬다.
- 컨텍스트 격리는 작업 폴더를 정하는 것까지만 한다.
    - AI가 다른 폴더를 읽는 것을 막지 않는다.
    - 전역 `~/.claude/CLAUDE.md` 등은 CLI가 평소처럼 읽는다.
- "그룹 없음"에서 대화로 그룹을 만드는 것은 안내 파일이 없어서 AI가 경로를 모른다.
    - 사용자가 `groups\<이름>\`라고 직접 말해야 한다. 보통은 "+ 새 그룹" 버튼을 쓴다.
- 투명도는 창 전체에 적용되어 글자도 함께 흐려진다.

## 작업 규칙

- UI 문구, 주석, 문서는 한국어로 쓴다.
- 디자인 원칙: 단순하게 한다. 기본은 검은색 테마, 투명도 90%다.
- 동작 규칙(위 표)을 바꾸기 전에는 사용자에게 먼저 확인한다. 하나하나 합의해서 정한 사양이다.
- 앱이 사용자 폴더에 안내 파일이나 설정 파일을 새로 만드는 기능은 추가하지 않는다. (README 그룹은 사용자가 요청한 예외)
- 작업하면서 기억해야 할 것은 Claude 메모리에 적지 않는다. 이 파일이나 `docs/` 아래의 알맞은 md 파일에 적는다.

## 작업일지

- 위치: `docs/diff/YYYY-MM-DD.md`. 날짜마다 파일 하나를 쓰고, 같은 날 작업은 그 파일에 항목을 추가한다.
- 독자는 개발자 본인이다. 파일 경로, 명령어, 설정 키, 버전처럼 나중에 다시 따라가거나 판단하는 데 필요한 기술 정보를 중심으로 쓴다.
- 작업마다 **무엇을 했나**(기본 3줄)와 **왜 했나**(기본 1줄)를 쓴다.
    - 사용자가 설명을 요구했거나 설명이 부족해 보이면 줄을 늘린다.
    - 사용자가 밝힌 이유가 있으면 1줄을 넘더라도 "왜 했나"에 넣는다.
    - 확인하지 못한 것이나 남은 일은 **남은 것**에 따로 적는다.
