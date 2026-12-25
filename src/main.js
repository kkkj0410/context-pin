const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, shell, screen, protocol, net, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL, fileURLToPath } = require('url');
const pty = require('@lydell/node-pty');

const IS_WIN = process.platform === 'win32';
// 이전 버전이 만들던 안내 파일들 (이제 만들지 않고, 남아 있으면 정리한다)
const LEGACY_GUIDES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'];
const LEGACY_HOME = '_home';
const TEXT_EXT = new Set(['md', 'markdown', 'txt', 'json', 'jsonc', 'yaml', 'yml', 'csv', 'tsv', 'xml', 'html', 'htm', 'css', 'scss', 'less',
  'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'svelte', 'java', 'kt', 'kts', 'py', 'rb', 'php', 'cs', 'swift', 'dart', 'lua', 'r',
  'sql', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'gradle', 'go', 'rs',
  'c', 'cc', 'cpp', 'h', 'hpp', 'log', 'srt', 'tex', 'rst', 'adoc', 'gitignore', 'dockerfile']);
const MAX_TEXT = 1024 * 1024;

// 그룹 안의 파일을 화면(이미지·PDF·영상 미리보기)에서 열 때 쓰는 주소: cpfile://local/<그룹>/<상대 경로>
protocol.registerSchemesAsPrivileged([
  { scheme: 'cpfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

let win = null;
let tray = null;
let watcher = null;
let quitting = false;

// 세션 = 그룹마다 터미널 하나. 다른 그룹으로 옮겨도 이전 그룹의 터미널(AI 세션)은 살아 있다.
// 키는 그룹 이름, "그룹 없음"은 HOME_KEY('').
const HOME_KEY = '';
const keyOf = g => (g === null || g === undefined) ? HOME_KEY : g;
const sessions = new Map();   // key -> { key, pty, startedAsHome, createdGroup }
let activeGroup = null;       // 지금 선택된 그룹 (null = 그룹 없음)
const knownGroups = new Set();
const appCreated = new Set(); // "+ 새 그룹" 버튼으로 만든 그룹 (자동 선택하지 않음)

// ---------- config ----------
const configPath = () => path.join(app.getPath('userData'), 'config.json');
const defaults = {
  rootDir: null,
  lastGroup: null,
  bounds: null,        // null = 화면 오른쪽 위에 기본 크기로 연다
  theme: 'black',      // red orange yellow green blue indigo violet black
  locked: false,       // 위치 잠금
  opacity: 0.9,        // 약간 투명
  collapsed: false,    // 접힌 상태
  expandedBounds: null,
  fontSize: 13,
  autoStart: true,     // Windows 시작 시 자동 실행
  startupCommand: '',  // 새 터미널이 뜰 때 자동으로 입력할 명령 (예: claude). 비어 있으면 아무것도 안 한다
  startupEnabled: true, // 기본 입력 사용 여부 (무효화해도 startupCommand는 남겨 둔다)
  readmeSeeded: [],    // README 그룹을 이미 만들어 준 rootDir 목록 (지워도 다시 만들지 않음)
  readmeHashes: {},    // { rootDir: { 파일 이름: 앱이 마지막으로 쓴 내용의 해시 } }. 사용자가 고쳤는지 구분한다
  flattenedRoots: []   // 옛 groups/<이름>/context/ 구조를 groups/<이름>/ 으로 옮긴 rootDir 목록
};
let config = { ...defaults };
const DEFAULTS_VERSION = 5;
function loadConfig() {
  try { config = { ...defaults, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; }
  catch { config = { ...defaults }; }
  // v0.7 기본값(검은색, 약간 투명, 오른쪽 끝)을 기존 설정에도 한 번 적용
  const v = config.defaultsVersion || 0;
  if (v < DEFAULTS_VERSION) {
    if (v < 2) { config.theme = defaults.theme; config.bounds = null; }
    if (v < 3) config.opacity = defaults.opacity;
    if (v < 4) { config.bounds = null; config.expandedBounds = null; config.collapsed = false; }
    if (v < 5) { config.theme = 'black'; config.opacity = defaults.opacity; }   // 0.11: 기본 검은색·투명도 90%
    config.defaultsVersion = DEFAULTS_VERSION;
    saveConfig();
  }
}

// 작업 영역(작업표시줄 제외)의 오른쪽 위 모서리에 붙인 위치. 크기는 터미널 쓰기 적당한 정도.
const DEFAULT_W = 960, DEFAULT_H = 640;
function rightEdgeBounds(width, height) {
  const wa = screen.getPrimaryDisplay().workArea;
  const w = Math.min(width || DEFAULT_W, wa.width);
  const h = Math.min(height || DEFAULT_H, wa.height);
  return { x: wa.x + wa.width - w, y: wa.y, width: w, height: h };
}
function startBounds() {
  const b = config.bounds;
  if (!b) return rightEdgeBounds();
  // 저장된 위치가 지금 화면 밖이면 오른쪽 끝으로
  const visible = screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y;
  });
  return visible ? b : rightEdgeBounds(b.width, b.height);
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), 'utf8');
}

// ---------- folders ----------
const groupsDir = () => path.join(config.rootDir, 'groups');

function cleanGroupName(name) {
  const n = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!n || /^[._]/.test(n)) throw new Error('쓸 수 없는 그룹 이름입니다.');
  return n;
}
function groupDir(name) {
  const n = cleanGroupName(name);
  if (n !== String(name).trim()) throw new Error('잘못된 그룹 이름입니다.');
  return path.join(groupsDir(), n);
}
// 그룹 폴더 안의 경로만 허용
function contextPath(group, rel) {
  const base = groupDir(group);
  const full = path.resolve(base, String(rel || ''));
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('잘못된 경로입니다.');
  return full;
}

function scaffoldGroup(name) {
  fs.mkdirSync(path.join(groupsDir(), name), { recursive: true });
}

// 0.9.0까지는 groups/<이름>/context/ 가 작업 폴더였다. rootDir마다 한 번, 안의 파일을 그룹 폴더로 올린다.
// 같은 이름이 이미 있으면 그 항목은 옮기지 않고 context/ 에 남긴다 (덮어쓰지 않음).
function flattenContextDirs() {
  if (!config.rootDir || config.flattenedRoots.includes(config.rootDir)) return;
  try {
    for (const d of fs.readdirSync(groupsDir(), { withFileTypes: true })) {
      if (!d.isDirectory() || /^[._]/.test(d.name)) continue;
      const g = path.join(groupsDir(), d.name);
      const ctx = path.join(g, 'context');
      if (!fs.existsSync(ctx) || !fs.statSync(ctx).isDirectory()) continue;
      for (const e of fs.readdirSync(ctx)) {
        const dest = path.join(g, e);
        if (!fs.existsSync(dest)) { try { fs.renameSync(path.join(ctx, e), dest); } catch {} }
      }
      try { fs.rmdirSync(ctx); } catch {}   // 비었을 때만 지워진다
    }
  } catch {}
  config.flattenedRoots = [...config.flattenedRoots, config.rootDir];
  saveConfig();
}

// ---------- README 그룹 ----------
// 처음 rootDir를 정했을 때 사용법과 커스텀 방법을 담은 README 그룹을 한 번 만들어 준다.
// 실제 내용은 README.md에만 쓰고, AI CLI마다 자동으로 읽는 파일(AGENTS.md 등)은 README.md를 가리키기만 한다.
const README_GROUP = 'README';
// AI CLI별 자동 로드 파일 (2026-12 기준)
//  AGENTS.md: Codex(ChatGPT), opencode, agy(Antigravity), Grok Build(xAI 공식), Crush 등
//  CLAUDE.md: Claude Code (Grok Build·Crush도 읽음)   GEMINI.md: Gemini CLI, agy, Crush
//  QWEN.md: Qwen Code   GROK.md: 커뮤니티판 grok-cli
const POINTER_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'QWEN.md', 'GROK.md'];
const POINTER_TITLE = '# ContextPin 커스텀 안내';   // isOurGuide의 옛 표시와 겹치면 안 된다 (겹치면 cleanAllLegacy가 지움)
const CUSTOM_LOG = '커스텀-기록.md';
const SOURCE_URL = 'https://github.com/kkkj0410/context-pin';

function programInfo() {
  const appPath = app.getAppPath();
  const portable = !!process.env.PORTABLE_EXECUTABLE_DIR;
  const asar = appPath.endsWith('.asar');
  return {
    appPath, portable,
    src: path.join(appPath, 'src'),
    backup: path.join(appPath, 'src.original'),
    installedSrc: path.join(process.env.LOCALAPPDATA || '%LOCALAPPDATA%', 'Programs', 'context-pin', 'resources', 'app', 'src'),   // electron-builder는 package.json의 name으로 설치 폴더를 만든다
    editable: app.isPackaged ? !portable && !asar : true
  };
}
// 설치본이 처음 실행될 때 원본 소스를 src.original로 한 번 복사해 둔다. 커스텀하다 망가지면 이걸로 되돌린다.
// 다시 설치하면 설치 폴더가 통째로 바뀌므로 새 버전의 원본으로 다시 만들어진다.
function ensureSourceBackup() {
  const p = programInfo();
  if (!app.isPackaged || !p.editable || fs.existsSync(p.backup)) return;
  try { fs.cpSync(p.src, p.backup, { recursive: true }); }
  catch (e) { console.error('원본 소스 백업 실패:', e); }
}

function pointerText(name) {
  const lines = [
    POINTER_TITLE,
    '',
    '이 폴더는 ContextPin 앱의 README 그룹이다. 무엇을 하든 먼저 **같은 폴더의 README.md를 끝까지 읽어라.**',
    'README.md에 앱 사용법, ContextPin 프로그램 소스의 위치, 소스를 고칠 때 지킬 규칙이 있다.',
    '사용자가 할 수 있는 요청은 두 가지다. 각각 README.md의 해당 절을 따른다.',
    '- "프로그램 사용법 알려줘" → README.md의 사용법을 설명한다',
    '- "프로그램 커스터마이징 해줘" → "AI가 고칠 때 지킬 것"을 따라 소스를 고친다',
    '',
    `이 파일(${name})은 README.md를 가리키기만 한다. 내용은 README.md에만 있다.`
  ];
  if (name === 'CLAUDE.md') lines.push('', '@README.md');   // Claude Code는 @경로로 파일 내용을 바로 불러온다
  return lines.join('\n') + '\n';
}

function readmeText() {
  const p = programInfo();
  const files = `| 파일 | 내용 |
|---|---|
| \`main.js\` | 창, 바탕화면 고정, 트레이, 터미널(pty), 그룹·파일 관리, 이 README 그룹 만들기 |
| \`renderer.js\` | 화면 동작: 사이드바, 터미널, 파일 미리보기, 설정 |
| \`index.html\` | 화면 배치 |
| \`style.css\` | 색과 모양 (테마 8가지) |
| \`preload.js\` | 화면(renderer)과 main.js를 잇는 통로 |`;

  const rules = (src, backup) => `## AI가 고칠 때 지킬 것

이 절은 이 폴더에서 실행된 AI(claude, codex, gemini, agy, opencode, grok, qwen 등)를 위한 규칙이다.

1. 고칠 곳은 **\`${src}\`** 이다. 이 폴더(README 그룹)가 아니다.
   작업 폴더 밖이라 파일을 고칠 때 권한을 물을 수 있다. 사용자에게 왜 그 폴더를 고치는지 말하고 허락을 받는다.
2. 고치기 전에 어떤 파일의 무엇을 왜 바꾸는지 사용자에게 짧게 설명한다.
3. **\`${backup}\`** 은 처음 설치된 원본 백업이다. 절대 고치거나 지우지 않는다.
4. ContextPin은 Electron 앱이다.
   - \`main.js\`는 메인 프로세스(Node.js), \`renderer.js\`는 화면이다.
   - 둘은 \`preload.js\`의 \`window.cp\`와 IPC로만 이어진다.
   - 화면 쪽에는 Node API가 없다 (contextIsolation, sandbox).
5. 고친 내용은 **ContextPin을 다시 시작해야** 반영된다.
   - 다시 시작하면 지금 이 터미널(AI 세션)도 끝난다. 고친 뒤 사용자에게 다시 시작하라고 안내한다.
   - 다시 시작하는 방법: 오른쪽 위 × → 바탕화면이나 시작 메뉴의 ContextPin.
6. 문법 오류가 있으면 앱이 아예 안 켜진다. 고친 뒤 가능하면 \`node --check <파일>\`로 확인한다.
7. 무엇을 고쳤는지 이 폴더의 \`${CUSTOM_LOG}\`에 날짜와 함께 적는다 (파일이 없으면 만든다).
   ContextPin을 업데이트하면 소스가 새로 바뀌어 고친 내용이 사라진다. 이 기록을 보고 다시 적용한다.`;

  const custom = p.editable
    ? `ContextPin은 아래 폴더의 파일로 돌아갑니다. 이 파일들을 고치고 ContextPin을 다시 시작하면 바뀐 대로 동작합니다.

- 소스 폴더: \`${p.src}\`
- 원본 백업: \`${p.backup}\` (처음 실행할 때 자동으로 만들어짐)

${files}

**AI에게 맡기기**: 이 README 그룹을 고른 뒤 터미널에서 AI(claude, codex 등)를 켜고, 바꾸고 싶은 것을 말하면 됩니다.
AI는 이 폴더의 AGENTS.md, CLAUDE.md 같은 안내 파일을 통해 이 README를 읽고 위 소스 폴더를 고칩니다.
처음에 "README.md 읽었어?"라고 확인해 보면 확실합니다.

**망가졌을 때**: 고친 뒤 앱이 안 켜지면 탐색기에서 \`src.original\` 폴더의 파일을 \`src\` 폴더에 덮어쓰면 처음 상태로 돌아옵니다.
설치 파일로 다시 설치해도 됩니다. 어느 쪽이든 그룹 폴더와 설정은 지워지지 않습니다.

**업데이트 주의**: ContextPin을 다시 설치하거나 업데이트하면 소스가 새로 바뀌어 고친 내용이 사라집니다.
AI가 \`${CUSTOM_LOG}\`에 남긴 기록을 보여주면 다시 적용할 수 있습니다.

${rules(p.src, p.backup)}`
    : p.portable
      ? `지금 실행 중인 것은 **포터블 버전**이라 커스텀할 수 없습니다.
포터블 exe는 실행할 때마다 프로그램을 임시 폴더(\`${p.appPath}\`)에 새로 풀기 때문에, 거기서 고친 내용은 다음 실행 때 사라집니다.
기능을 바꾸고 싶으면 설치 버전(ContextPin-Setup-*.exe)을 설치하세요. 설치 버전의 소스 폴더는 \`${p.installedSrc}\` 입니다.

${files}

AI도 포터블 버전에서는 고칠 수 없다. 사용자가 커스텀을 부탁하면 위 이유를 설명하고 설치 버전을 안내한다.
설치 버전이 이미 있으면 \`${p.installedSrc}\`를 고친다. 그때 규칙은 아래와 같다.

${rules(p.installedSrc, path.join(path.dirname(p.installedSrc), 'src.original'))}`
      : `이 설치본은 프로그램이 하나의 묶음 파일(\`${p.appPath}\`)로 되어 있어서 바로 고칠 수 없습니다.
최신 설치 파일로 다시 설치하면 소스 파일이 풀린 채로 설치되어 커스텀할 수 있습니다.
AI도 이 상태에서는 고칠 수 없다. 사용자가 커스텀을 부탁하면 이 이유를 설명하고 다시 설치하라고 안내한다.`;

  return `# ContextPin 사용법

바탕화면에 박아두는 컨텍스트 그룹 + 터미널 앱입니다.
왼쪽은 컨텍스트 그룹 목록, 오른쪽은 터미널입니다. 앱이 AI를 대신 실행하지는 않습니다.

## 이 그룹에서 할 수 있는 것

이 README 그룹을 고르고 터미널에서 AI(claude, codex, gemini, agy, opencode 등)를 켠 뒤 이렇게 말해 보세요.

| 이렇게 말하면 | AI가 하는 일 |
|---|---|
| 프로그램 사용법 알려줘 | 이 문서의 "기본 사용"부터 "자주 묻는 것"까지를 바탕으로 설명합니다 |
| 프로그램 커스터마이징 해줘 | 바꾸고 싶은 점을 듣고, 아래 "기능 바꾸기"의 규칙대로 ContextPin 소스를 고칩니다 |

## 소스 코드

ContextPin 소스 코드: ${SOURCE_URL}

## 기본 사용

1. 왼쪽 아래 **+ 새 그룹** 버튼을 누르고, 뜨는 창에 이름을 넣어 그룹을 만듭니다.
2. 그룹을 클릭하면 그 그룹 폴더(\`${path.join(config.rootDir || '<폴더>', 'groups', '<그룹 이름>')}\`)에서 새 터미널이 열립니다.
3. 터미널에 \`claude\`, \`agy\`, \`opencode\`, \`codex\` 등을 입력해 AI를 시작합니다. AI는 그 그룹 폴더 안에서 일합니다.
   매번 입력하기 번거로우면 ⚙ 설정의 **새 터미널 기본 입력**에 \`claude\`처럼 적어 두세요. 터미널이 새로 뜰 때마다 자동으로 실행됩니다. **무효화** 버튼으로 끌 수 있습니다.
   다른 그룹으로 옮겨도 이전 그룹의 터미널(AI 대화)은 그대로 남아 있습니다. 돌아오면 이어서 쓸 수 있습니다.
4. 그룹 폴더에 넣은 파일은 왼쪽 목록에 보입니다. 클릭하면 종류별로 바로 볼 수 있습니다.
   - md, csv: 미리보기 (편집 버튼으로 고치기)
   - 글 파일(txt, json, 코드 등): 보기·고치기 (자동 저장)
   - 이미지, PDF, 소리, 영상: 미리보기
   - 그 밖의 파일(Word, Excel, 한글 등): 기본 프로그램으로 열기 (모든 파일은 **외부에서 열기** 버튼으로도 기본 프로그램에서 열 수 있습니다)
5. 사진을 보여주고 싶으면 캡처(Win+Shift+S)하거나 사진을 복사한 뒤 터미널에서 **Ctrl+V**를 누릅니다.
   사진 파일의 경로가 입력되니, 이어서 질문을 쓰면 됩니다. 이미지를 읽을 수 있는 AI여야 합니다.
   탐색기에서 복사한 사진 파일은 원래 경로가 입력됩니다. 캡처한 사진은 임시 폴더(\`%TEMP%\\ContextPin-images\`)에 저장되고, 7일이 지나면 앱을 켤 때 지워집니다.

## 버튼

| 버튼 | 동작 |
|---|---|
| 오른쪽 위 − | 줄이기: 창을 가로 막대 하나로 줄입니다 (막대의 ⌄로 다시 펼치기) |
| 오른쪽 위 × | ContextPin 종료 |
| ↻ 리셋 | 같은 그룹에서 터미널만 새로 엽니다 |
| 폴더 열기 | 지금 그룹의 폴더를 탐색기로 엽니다 |
| 왼쪽 위 폴더 경로 | 그룹을 저장하는 폴더를 바꿉니다. 바꾸면 켜져 있던 터미널은 모두 꺼집니다 |
| 그룹의 휴지통 아이콘 / 우클릭 | 그룹을 휴지통으로 보냅니다. Windows 휴지통에서 되살릴 수 있습니다 |
| ⚙ | 설정 (아래 표) |
| 트레이 아이콘 (작업표시줄 오른쪽) | 누르면 앞으로 가져옵니다. 우클릭 메뉴: 앞으로 가져오기, 줄이기, 위치 잠금, 종료 |

## 설정 (⚙)

| 설정 | 내용 |
|---|---|
| 색깔 | 테마 8가지 |
| 위치 잠금 | 창을 옮기거나 크기를 바꿀 수 없게 고정합니다 |
| 오른쪽 끝에 붙이기 | 창을 화면 오른쪽 위로 옮깁니다 |
| 터미널 글자 크기 | 9~24 |
| 새 터미널 기본 입력 | 예: \`claude\`를 넣으면 터미널이 새로 뜰 때마다 claude가 바로 켜집니다 |
| Windows를 켤 때 자동으로 실행 | 켜고 끌 수 있습니다 |
| 창 투명도 | 글자도 함께 흐려집니다 |

## 자주 묻는 것

- **바탕화면 고정**: 창은 바탕화면에 붙어 있습니다. 작업표시줄에 나오지 않고, 다른 창 뒤에 깔리며, Win+D를 눌러도 남아 있습니다.
- **창 옮기기·크기**: 맨 위 바를 끌면 옮겨지고, 가장자리를 끌면 크기가 바뀝니다. 안 되면 위치 잠금이 켜져 있는지 봅니다.
- **터미널 복사·붙여넣기**: 글자를 고르고 Ctrl+C로 복사, Ctrl+V로 붙여넣습니다. 고른 글자가 없을 때 Ctrl+C는 실행 중단입니다.
- **그룹 없음**: 그룹을 고르지 않고 저장 폴더에서 바로 여는 터미널입니다. 여기서 \`groups\` 안에 새 폴더가 처음 생기면 그 그룹으로 자동으로 바뀝니다.
- **그룹 옆 점**: 밝으면 그 그룹의 터미널이 켜져 있다는 표시입니다.
- **그룹 옆 숫자 (~18 등)**: 그룹 안 글 파일의 대략적인 토큰 수입니다. AI가 모두 읽는다면 그만큼 쓴다는 참고용 숫자입니다.
- **앱을 껐다 켜면**: 터미널과 AI 대화는 모두 끝나고, 마지막에 쓴 그룹으로 새 터미널이 열립니다.
- **AI가 읽는 범위**: AI는 그룹 폴더에서 시작하지만, 다른 폴더를 읽는 것까지 막지는 않습니다.
- **제거**: Windows 설정 → 앱 → ContextPin → 제거. 그룹 폴더와 설정(\`%APPDATA%\\context-pin\\config.json\`)은 지워지지 않습니다.

## 기능 바꾸기 (커스텀)

${custom}

---
이 그룹은 처음에 한 번만 만들어집니다. 필요 없으면 지워도 되고, 다시 생기지 않습니다.
업데이트로 이 설명이 바뀌면 앱이 README.md를 새 내용으로 바꿉니다. 직접 고친 내용이 있었으면 README.이전.md로 남겨 둡니다.
AGENTS.md, CLAUDE.md, GEMINI.md, QWEN.md, GROK.md는 여러 AI 도구가 이 README를 자동으로 읽게 하는 안내 파일입니다. 이 그룹에만 있습니다.
`;
}
function seedReadme() {
  if (!config.rootDir || config.readmeSeeded.includes(config.rootDir)) return;
  try {
    const dir = path.join(groupsDir(), README_GROUP);
    fs.mkdirSync(dir, { recursive: true });
    const write = (name, text) => { const f = path.join(dir, name); if (!fs.existsSync(f)) fs.writeFileSync(f, text, 'utf8'); };
    write('README.md', readmeText());
    for (const name of POINTER_FILES) write(name, pointerText(name));
  } catch (e) { console.error('README 그룹을 만들지 못했습니다:', e); return; }
  config.readmeSeeded = [...config.readmeSeeded, config.rootDir];
  saveConfig();
}

// 앱의 설명(readmeText, pointerText)이 바뀌었으면 이미 있는 README 그룹에도 반영한다.
// - 앱이 쓴 그대로면 새 내용으로 바꾼다. 사용자가 고쳤거나 알 수 없으면 <이름>.이전.md로 남기고 바꾼다.
// - 설명이 그대로면 사용자가 고친 파일도 건드리지 않는다. 지운 파일은 다시 만들지 않는다.
const hashText = t => require('crypto').createHash('sha256').update(t).digest('hex');
function refreshReadme() {
  if (!config.rootDir) return;
  const dir = path.join(groupsDir(), README_GROUP);
  const known = { ...((config.readmeHashes || {})[config.rootDir] || {}) };
  let changed = false;
  for (const name of ['README.md', ...POINTER_FILES]) {
    const f = path.join(dir, name);
    try {
      if (!fs.existsSync(f)) continue;
      const text = name === 'README.md' ? readmeText() : pointerText(name);
      const hash = hashText(text);
      if (known[name] === hash) continue;
      const old = fs.readFileSync(f, 'utf8');
      if (old !== text) {
        if (hashText(old) !== known[name]) {
          const base = path.join(dir, path.basename(name, '.md') + '.이전');
          let backup = base + '.md';
          for (let i = 2; fs.existsSync(backup); i++) backup = `${base}-${i}.md`;
          fs.writeFileSync(backup, old, 'utf8');
        }
        fs.writeFileSync(f, text, 'utf8');
      }
      known[name] = hash;
      changed = true;
    } catch (e) { console.error('README 그룹을 새 내용으로 바꾸지 못했습니다:', name, e); }
  }
  if (changed) { config.readmeHashes = { ...config.readmeHashes, [config.rootDir]: known }; saveConfig(); }
}

// 0.10.0~0.11.0이 README 그룹에 적어 둔 "개발자에게 피드백 보내기"(외부 서버로 보내는 명령)를 지운다.
// 앱이 쓴 부분만 빼고 나머지 내용은 그대로 둔다.
function removeFeedbackGuide() {
  if (!config.rootDir) return;
  const dir = path.join(groupsDir(), README_GROUP);
  for (const name of ['README.md', ...POINTER_FILES]) {
    const f = path.join(dir, name);
    try {
      const old = fs.readFileSync(f, 'utf8');
      const text = old
        .replace(/^## 개발자에게 피드백 보내기\r?\n(?:(?!\n## )[\s\S])*?\n```powershell\r?\n(?:(?!\n## )[\s\S])*?\n```\r?\n(?:\r?\n)?/m, '')
        .replace(/^\| 개발자에게 피드백을 보내줘 \|.*\r?\n/m, '')
        .replace(/^- "개발자에게 피드백을 보내줘" →.*\r?\n/m, '')
        .replace('사용자가 할 수 있는 요청은 세 가지다.', '사용자가 할 수 있는 요청은 두 가지다.');
      if (text !== old) fs.writeFileSync(f, text, 'utf8');
    } catch {}   // 파일이 없거나 잠겨 있으면 건너뛴다
  }
}

// 이전 버전이 만든 안내 파일과 권한 설정을 지운다 (사용자가 직접 쓴 파일은 건드리지 않음)
function isOurGuide(file) {
  try {
    const t = fs.readFileSync(file, 'utf8');
    return t.includes('context-pin:start') || t.startsWith('# 컨텍스트 그룹') || t.startsWith('# ContextPin 홈');
  } catch { return false; }
}
function isOurSettings(file) {
  try {
    const p = JSON.parse(fs.readFileSync(file, 'utf8')).permissions || {};
    const allow = JSON.stringify(p.allow || []);
    return allow === '["Edit(./context/**)"]' || allow === '["Edit(./groups/**)"]' || (p.additionalDirectories && !p.allow);
  } catch { return false; }
}
function cleanLegacy(dir) {
  for (const f of LEGACY_GUIDES) { const full = path.join(dir, f); if (isOurGuide(full)) fs.rmSync(full, { force: true }); }
  const st = path.join(dir, '.claude', 'settings.json');
  if (isOurSettings(st)) {
    fs.rmSync(st, { force: true });
    try { fs.rmdirSync(path.join(dir, '.claude')); } catch {}
  }
}
function cleanAllLegacy() {
  if (!config.rootDir) return;
  try {
    cleanLegacy(config.rootDir);
    // README 그룹의 안내 파일은 일부러 만든 것이라 정리 대상에서 뺀다
    for (const d of fs.readdirSync(groupsDir(), { withFileTypes: true }))
      if (d.isDirectory() && d.name !== README_GROUP) cleanLegacy(path.join(groupsDir(), d.name));
    const home = path.join(config.rootDir, LEGACY_HOME);
    if (fs.existsSync(home)) { cleanLegacy(home); try { fs.rmdirSync(home); } catch {} }
  } catch {}
}

function isText(name) {
  const ext = path.extname(name).slice(1).toLowerCase() || name.toLowerCase();
  return TEXT_EXT.has(ext);
}
// 확장자로 모르는 파일은 앞부분에 NUL 바이트가 없으면 글 파일로 본다 (README, LICENSE, Makefile 같은 것)
const KNOWN_BINARY = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svg|pdf|mp3|wav|ogg|m4a|flac|aac|mp4|webm|ogv|m4v|mov|mkv|avi|zip|7z|rar|gz|tar|exe|dll|docx?|xlsx?|pptx?|hwpx?|odt|ods|odp)$/i;
function sniffText(full, size) {
  if (size === 0) return true;
  if (size > MAX_TEXT) return false;
  try {
    const fd = fs.openSync(full, 'r');
    const buf = Buffer.alloc(Math.min(4096, size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return !buf.includes(0);
  } catch { return false; }
}
function textLike(name, full, size) {
  if (isText(name)) return true;
  if (KNOWN_BINARY.test(name)) return false;
  return sniffText(full, size);
}
function estimateTokens(text) {
  let ascii = 0, other = 0;
  for (const ch of text) (ch.charCodeAt(0) < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4 + other);
}
function readTree(dir, rel = '') {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { items: [], tokens: 0 }; }
  const items = [];
  let tokens = 0;
  for (const d of entries) {
    if (d.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${d.name}` : d.name;
    const full = path.join(dir, d.name);
    if (d.isDirectory()) {
      const sub = readTree(full, r);
      items.push({ type: 'dir', name: d.name, rel: r, children: sub.items, tokens: sub.tokens });
      tokens += sub.tokens;
    } else if (d.isFile()) {
      let st;
      try { st = fs.statSync(full); } catch { continue; }   // 잠긴 파일 하나 때문에 목록 전체가 깨지지 않게
      const text = textLike(d.name, full, st.size);
      let t = null;
      if (text && st.size <= MAX_TEXT) {
        try { t = estimateTokens(fs.readFileSync(full, 'utf8')); tokens += t; } catch {}
      }
      items.push({ type: 'file', name: d.name, rel: r, size: st.size, text, tokens: t });
    }
  }
  items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'ko') : a.type === 'dir' ? -1 : 1));
  return { items, tokens };
}

function listGroups() {
  if (!config.rootDir) return [];
  fs.mkdirSync(groupsDir(), { recursive: true });
  return fs.readdirSync(groupsDir(), { withFileTypes: true })
    .filter(d => d.isDirectory() && !/^[._]/.test(d.name))
    .map(d => {
      const tree = readTree(path.join(groupsDir(), d.name));
      return { name: d.name, tree: tree.items, tokens: tree.tokens };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

// 그룹 목록이 바뀌었을 때: 새 그룹 준비 + "그룹 없음" 세션에서 대화로 만든 그룹이면 자동 선택
function onGroupsChanged() {
  if (!config.rootDir) return;
  const names = listGroups().map(g => g.name);
  for (const n of names) {
    try { scaffoldGroup(n); } catch {}
    if (knownGroups.has(n)) continue;
    knownGroups.add(n);
    const byButton = appCreated.delete(n);
    const home = sessions.get(HOME_KEY);
    if (!byButton && home && activeGroup === null && !home.createdGroup && !sessions.has(n)) {
      // "그룹 없음" 세션에서 대화로 만든 그룹: 그 세션을 그대로 새 그룹의 세션으로 옮긴다
      home.createdGroup = true;
      sessions.delete(HOME_KEY);
      home.key = n;
      sessions.set(n, home);
      activeGroup = n;
      config.lastGroup = n;
      saveConfig();
      send('auto-selected', { group: n, from: HOME_KEY });
    }
  }
  for (const n of [...knownGroups]) if (!names.includes(n)) knownGroups.delete(n);
  // 폴더가 사라진 그룹의 터미널은 끈다
  for (const k of [...sessions.keys()]) if (k !== HOME_KEY && !names.includes(k)) killSession(k);
  if (activeGroup && !names.includes(activeGroup)) activeGroup = null;
  send('groups-changed');
}

function watchRoot() {
  if (watcher) { watcher.close(); watcher = null; }
  if (!config.rootDir || !fs.existsSync(config.rootDir)) return;
  fs.mkdirSync(groupsDir(), { recursive: true });
  cleanAllLegacy();
  removeFeedbackGuide();
  flattenContextDirs();
  seedReadme();          // knownGroups를 채우기 전에 만들어야 자동 선택 대상이 되지 않는다
  refreshReadme();
  knownGroups.clear();
  for (const g of listGroups()) knownGroups.add(g.name);
  let t = null;
  watcher = fs.watch(groupsDir(), { recursive: true }, () => {
    clearTimeout(t);
    t = setTimeout(onGroupsChanged, 250);
  });
}

// ---------- terminal session ----------
function send(ch, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
}
function killSession(key) {
  const s = sessions.get(key);
  if (!s) return;
  sessions.delete(key);
  try { s.pty.kill(); } catch {}
}
function killAllSessions() {
  for (const k of [...sessions.keys()]) killSession(k);
}
const startupCommand = () => config.startupEnabled ? String(config.startupCommand || '').trim() : '';
function sessionBanner(g, startup) {
  const lines = [g ? `● 컨텍스트 그룹: ${g} · 새 세션` : '● 컨텍스트 그룹 없음 · 새 세션',
    startup ? `  기본 입력: ${startup}` : '  claude, agy, opencode 등을 입력해 AI를 시작하세요.'];
  return [...lines, ''];
}
function startSession(group, cols, rows) {
  const key = keyOf(group);
  killSession(key);   // 같은 그룹의 이전 터미널만 끈다 (리셋)
  // 그룹 세션은 그 그룹 폴더에서, "그룹 없음"은 최상위 폴더에서 시작
  if (group) scaffoldGroup(group); else fs.mkdirSync(groupsDir(), { recursive: true });
  const cwd = group ? path.join(groupsDir(), group) : config.rootDir;
  const shellFile = IS_WIN ? 'powershell.exe' : (process.env.SHELL || 'bash');
  // 안내 문구는 PowerShell이 직접 출력한다. 화면(xterm)에 미리 써 두면 ConPTY가 시작하면서 화면을 지워 사라진다.
  const startup = startupCommand();
  // PowerShell은 둥근 작은따옴표(‘ ’ ‚ ‛)도 문자열 끝으로 보므로 같이 두 번 써 준다
  const script = sessionBanner(group, startup).map(l => `Write-Host '${l.replace(/['\u2018-\u201b]/g, '$&$&')}' -ForegroundColor DarkGray`);
  // 기본 입력은 키 입력으로 보내지 않고 PowerShell이 실행한다. PowerShell이 뜨기 전에 보낸 글자는 사라지기 때문이다.
  // 환경변수로 넘겨서 따옴표나 문법 오류가 있어도 안내 문구와 프롬프트는 그대로 나온다.
  if (startup) script.push('$__cp = $env:CONTEXTPIN_STARTUP; Remove-Item Env:CONTEXTPIN_STARTUP; Invoke-Expression $__cp');
  const psArgs = ['-NoLogo', '-NoExit', '-Command', script.join('; ')];
  const p = pty.spawn(shellFile, IS_WIN ? psArgs : [], {
    name: 'xterm-256color',
    cols: Math.max(20, cols | 0) || 100,
    rows: Math.max(5, rows | 0) || 30,
    cwd,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', ...(startup ? { CONTEXTPIN_STARTUP: startup } : {}) }
  });
  // key는 "그룹 없음" 세션이 새 그룹으로 옮겨질 때 바뀔 수 있어서 객체에 둔다
  const s = { key, pty: p, startedAsHome: group === null, createdGroup: false };
  sessions.set(key, s);
  p.onData(data => { if (sessions.get(s.key) === s) send('pty-data', { key: s.key, data }); });
  p.onExit(() => { if (sessions.get(s.key) === s) { sessions.delete(s.key); send('pty-exit', { key: s.key }); } });
}

// ---------- 바탕화면에 박아두기 (Windows) ----------
// 창의 소유자를 바탕화면 창(Progman)으로 바꾼다. 그러면
//  - 작업표시줄에 안 나오고, Win+D(바탕화면 보기)를 눌러도 사라지지 않으며
//  - 다른 창에 가려지지만 바탕화면을 보면 늘 그 자리에 있다.
// 일반 최상위 창으로 남아 있어서 키보드 입력은 평소처럼 된다.
let user32 = null;
let progman = 0n;
const HWND_BOTTOM = 1n, SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, GWLP_HWNDPARENT = -8;

function initWin32() {
  if (!IS_WIN || user32) return;
  try {
    const koffi = require('koffi');
    const lib = koffi.load('user32.dll');
    user32 = {
      FindWindowW: lib.func('intptr_t __stdcall FindWindowW(str16 cls, str16 name)'),
      SetWindowLongPtrW: lib.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int idx, intptr_t val)'),
      SetWindowPos: lib.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)')
    };
  } catch (e) {
    console.error('바탕화면 고정 기능을 불러오지 못했습니다:', e);
  }
}
const hwndOf = w => BigInt.asIntN(64, w.getNativeWindowHandle().readBigUInt64LE(0));

function pinToDesktop() {
  if (!user32 || !win || win.isDestroyed()) return;
  try {
    const pm = BigInt(user32.FindWindowW('Progman', null));
    if (!pm) return;
    const h = hwndOf(win);
    user32.SetWindowLongPtrW(h, GWLP_HWNDPARENT, pm);
    user32.SetWindowPos(h, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
    progman = pm;
  } catch (e) {
    console.error('바탕화면 고정 실패:', e);
  }
}
// 탐색기가 다시 시작되면 바탕화면 창이 새로 만들어지므로 다시 붙인다
function watchExplorer() {
  if (!user32) return;
  setInterval(() => {
    try {
      const pm = BigInt(user32.FindWindowW('Progman', null));
      if (pm && pm !== progman) pinToDesktop();
    } catch {}
  }, 4000);
}

function applyLock() {
  if (!win) return;
  win.setMovable(!config.locked);
  win.setResizable(!config.locked && !config.collapsed);
}

// ---------- 줄이기 (가로 막대) ----------
// 창의 위쪽 가장자리를 그대로 두고 높이만 막대 높이로 줄인다. 폭은 펼쳤을 때와 같다.
const STRIP_H = 40;
const MIN_W = 620, MIN_H = 420;
// 배율 125% 등에서 프레임 없는 창에 setBounds를 하면 1~2px 크게 잡힌다.
// 그대로 두면 줄이기/펼치기를 반복할 때마다 창이 조금씩 커지므로, 차이만큼 한 번 보정한다.
function setBoundsExact(t) {
  win.setBounds(t);
  const g = win.getBounds();
  if (g.width !== t.width || g.height !== t.height)
    win.setBounds({ ...t, width: t.width - (g.width - t.width), height: t.height - (g.height - t.height) });
}
function applyCollapse() {
  if (!win) return;
  if (config.collapsed) {
    const b = config.expandedBounds || win.getBounds();
    win.setMinimumSize(240, STRIP_H);
    setBoundsExact({ x: b.x, y: b.y, width: b.width, height: STRIP_H });
  } else {
    win.setMinimumSize(MIN_W, MIN_H);
    if (config.expandedBounds) setBoundsExact(config.expandedBounds);
  }
  applyLock();
  send('collapsed', config.collapsed);
}
function setCollapsed(v) {
  v = !!v;
  if (v === config.collapsed) return;
  if (v && win.isMaximized()) win.unmaximize();   // 키운 상태에서 줄이면 원래 크기를 기준으로 줄인다
  if (v) config.expandedBounds = win.getBounds();
  config.collapsed = v;
  if (!v && config.expandedBounds) config.bounds = config.expandedBounds;
  saveConfig();
  applyCollapse();
  rebuildTray();
}

// ---------- window ----------
function bringUp() {
  if (!win) return;
  win.show();
  win.focus();
}
function createWindow() {
  win = new BrowserWindow({
    ...startBounds(),
    minWidth: MIN_W, minHeight: MIN_H,
    frame: false,          // 제목 표시줄 없음
    skipTaskbar: true,     // 작업표시줄에 안 나옴
    alwaysOnTop: false,
    show: false,
    title: 'ContextPin',
    icon: path.join(__dirname, 'app-icon.png'),
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    // plugins: PDF 미리보기에 Chromium 내장 PDF 뷰어를 쓴다
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true }
  });
  win.setOpacity(config.opacity || 1);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => {
    if (config.collapsed) applyCollapse();
    win.showInactive();
    pinToDesktop();
    applyLock();
  });
  // 바탕화면 보기 등으로 최소화되면 바로 되돌린다
  win.on('minimize', () => setTimeout(() => { if (win && !win.isDestroyed()) { win.restore(); pinToDesktop(); } }, 50));
  const remember = () => {
    if (win.isMinimized() || win.isMaximized()) return;   // 키운 크기는 저장하지 않는다
    if (config.collapsed) {
      // 줄인 막대를 옮기면 펼칠 위치도 같이 옮긴다 (왼쪽 위 기준)
      const s2 = win.getBounds();
      if (config.expandedBounds) {
        const e = config.expandedBounds;
        config.expandedBounds = { ...e, x: s2.x, y: s2.y };
      }
    } else {
      config.bounds = win.getBounds();
    }
    saveConfig();
  };
  win.on('moved', remember);
  win.on('resized', remember);
  win.on('close', e => { if (!quitting) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
}
let rebuildTray = () => {};
function setLocked(v) {
  config.locked = !!v;
  saveConfig();
  applyLock();
  rebuildTray();
  send('locked', config.locked);
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')));
  tray.setToolTip('ContextPin');
  const rebuild = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: '앞으로 가져오기', click: bringUp },
    { label: '줄이기', type: 'checkbox', checked: !!config.collapsed, click: m => setCollapsed(m.checked) },
    { label: '위치 잠금', type: 'checkbox', checked: !!config.locked, click: m => setLocked(m.checked) },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } }
  ]));
  rebuildTray = rebuild;
  rebuild();
  tray.on('click', bringUp);
}

// ---------- IPC ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
}

handle('state', () => ({
  rootDir: config.rootDir,
  groups: listGroups(),
  active: activeGroup,
  alive: sessions.has(keyOf(activeGroup)),
  live: [...sessions.keys()],   // 터미널이 살아 있는 그룹 ('' = 그룹 없음)
  theme: config.theme,
  locked: config.locked,
  collapsed: config.collapsed,
  isWin: IS_WIN,
  opacity: config.opacity,
  fontSize: config.fontSize,
  autoStart: config.autoStart,
  startupCommand: config.startupCommand,
  startupEnabled: config.startupEnabled,
  readmeGroup: README_GROUP
}));

handle('choose-root', async () => {
  const r = await dialog.showOpenDialog(win, { title: '컨텍스트 그룹을 저장할 폴더', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  killAllSessions();
  // groups 폴더 자체를 고르면 그 위 폴더를 쓴다 (그대로 쓰면 groups\groups\가 생긴다. 실제로 겪음)
  let dir = r.filePaths[0];
  if (path.basename(dir).toLowerCase() === 'groups') dir = path.dirname(dir);
  config.rootDir = dir;
  config.lastGroup = null;
  activeGroup = null;
  saveConfig();
  watchRoot();
  return config.rootDir;
});

// 그룹 선택: 선택만 바꾼다. 이전 그룹의 터미널은 끄지 않는다.
// alive: 고른 그룹에 살아 있는 터미널이 있는지 (없으면 화면 쪽이 session-start로 새로 연다)
handle('select', name => {
  if (!config.rootDir) throw new Error('먼저 폴더를 선택하세요.');
  const next = name === null ? null : cleanGroupName(name);
  if (next !== null) groupDir(next);
  const alive = sessions.has(keyOf(next));
  if (next === activeGroup) return { changed: false, alive };
  activeGroup = next;
  config.lastGroup = next;
  saveConfig();
  return { changed: true, alive };
});

// 앱 시작 시: 마지막 그룹으로 새 세션
handle('restore', () => {
  if (!config.rootDir) return null;
  const names = listGroups().map(g => g.name);
  activeGroup = config.lastGroup && names.includes(config.lastGroup) ? config.lastGroup : null;
  return activeGroup;
});

handle('session-start', (cols, rows) => {
  if (!config.rootDir) throw new Error('먼저 폴더를 선택하세요.');
  startSession(activeGroup, cols, rows);
  return activeGroup;
});
ipcMain.on('pty-write', (_e, key, data) => { const s = sessions.get(key); if (s) s.pty.write(data); });
ipcMain.on('pty-resize', (_e, key, cols, rows) => {
  const s = sessions.get(key);
  if (s && cols > 0 && rows > 0) { try { s.pty.resize(cols, rows); } catch {} }
});

// 사진 붙여넣기: 터미널에는 그림을 넣을 수 없어서 파일 경로를 돌려준다. 클립보드에 사진이 없으면 null.
// 캡처한 사진은 임시 폴더에 저장하고, 탐색기에서 복사한 사진 파일은 원래 경로를 그대로 쓴다.
const PASTE_DAYS = 7;
const PASTE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const pasteDir = () => path.join(app.getPath('temp'), 'ContextPin-images');
handle('paste-image', async () => {
  const items = await clipboard.read();   // Electron 45: W3C 방식 (readImage, readBuffer는 없어졌다)
  const blob = async type => { const it = items.find(i => i.types.includes(type)); return it ? it.getType(type) : null; };
  const uris = await blob('text/uri-list');   // 탐색기에서 복사한 파일. file:// 주소가 한 줄에 하나
  if (uris) {
    const first = (await uris.text()).split(/\r?\n/).find(u => u.startsWith('file:'));
    const file = first && fileURLToPath(first);
    if (file && PASTE_EXT.test(file) && fs.existsSync(file)) return file;
  }
  const img = await blob('image/png');
  if (!img) return null;
  fs.mkdirSync(pasteDir(), { recursive: true });
  const f = path.join(pasteDir(), `paste-${Date.now()}.png`);
  fs.writeFileSync(f, Buffer.from(await img.arrayBuffer()));
  return f;
});
// 시작할 때 오래된 붙여넣기 사진을 지운다 (앱이 만든 이름만)
function cleanPastedImages() {
  let names = [];
  try { names = fs.readdirSync(pasteDir()); } catch { return; }
  for (const n of names) {
    if (!/^paste-\d+\.png$/.test(n)) continue;
    const f = path.join(pasteDir(), n);
    try { if (Date.now() - fs.statSync(f).mtimeMs > PASTE_DAYS * 86400000) fs.unlinkSync(f); } catch {}
  }
}

handle('group-create', name => {
  if (!config.rootDir) throw new Error('먼저 폴더를 선택하세요.');
  const n = cleanGroupName(name);
  const dir = path.join(groupsDir(), n);
  if (fs.existsSync(dir)) throw new Error('이미 있는 그룹입니다.');
  appCreated.add(n);
  scaffoldGroup(n);
  return n;
});

handle('group-delete', async name => {
  const n = cleanGroupName(name);
  const dir = groupDir(n);
  if (!fs.existsSync(dir)) throw new Error('그룹이 없습니다.');
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['휴지통으로 보내기', '취소'],
    defaultId: 1, cancelId: 1,
    title: '그룹 삭제',
    message: `"${n}" 그룹을 삭제할까요?`,
    detail: '그룹 폴더와 안의 컨텍스트 파일이 모두 휴지통으로 이동합니다. 휴지통에서 되살릴 수 있어요.'
  });
  if (r.response !== 0) return { deleted: false };
  const wasActive = activeGroup === n;
  // 터미널이 그 폴더 안에서 돌고 있으면 Windows가 폴더를 잠그므로 먼저 끈다 (선택 여부와 상관없이)
  if (sessions.has(n)) { killSession(n); await new Promise(r2 => setTimeout(r2, 400)); }
  if (wasActive) { activeGroup = null; config.lastGroup = null; saveConfig(); }
  await shell.trashItem(dir);
  knownGroups.delete(n);
  return { deleted: true, wasActive };
});

handle('read', (group, rel) => {
  const f = contextPath(group, rel);
  if (fs.statSync(f).size > MAX_TEXT) throw new Error('파일이 너무 커서 앱에서 열 수 없습니다.');
  return fs.readFileSync(f, 'utf8');
});
handle('write', (group, rel, content) => { fs.writeFileSync(contextPath(group, rel), content, 'utf8'); return true; });
handle('open-file', (group, rel) => shell.openPath(contextPath(group, rel)));
handle('open-folder', group => shell.openPath(group ? groupDir(group) : config.rootDir));

// 오른쪽 위 창 버튼: 줄이기(가로 막대) / 키우기 / 닫기(종료)
handle('win-close', () => { quitting = true; app.quit(); return true; });

const THEMES = ['red', 'orange', 'yellow', 'green', 'blue', 'indigo', 'violet', 'black'];
handle('set-theme', t => { if (THEMES.includes(t)) { config.theme = t; saveConfig(); } return config.theme; });
handle('set-locked', v => { setLocked(v); return config.locked; });
handle('set-collapsed', v => { setCollapsed(v); return config.collapsed; });
handle('snap-right', () => {
  if (config.collapsed) setCollapsed(false);
  const cur = win.getBounds();
  const b = rightEdgeBounds(cur.width, cur.height);
  win.setBounds(b);
  config.bounds = b;
  saveConfig();
  return true;
});
handle('set-opacity', v => { config.opacity = Math.min(1, Math.max(0.3, Number(v) || 1)); win.setOpacity(config.opacity); saveConfig(); return config.opacity; });
function applyAutoStart() {
  // 설치된 앱에서만 등록 (npm start로 띄운 개발 실행은 등록하지 않음)
  // CONTEXTPIN_USER_DATA로 띄운 테스트 실행도 등록하지 않는다. 자동 실행 항목 이름이 설치본과 같아서
  // dist/win-unpacked 같은 테스트 경로로 설치본의 항목을 덮어쓰게 된다 (실제로 겪음).
  if (app.isPackaged && !process.env.CONTEXTPIN_USER_DATA) app.setLoginItemSettings({ openAtLogin: !!config.autoStart });
}

handle('set-settings', s => {
  if ('autoStart' in s) { config.autoStart = !!s.autoStart; applyAutoStart(); }
  if ('fontSize' in s) config.fontSize = Math.min(24, Math.max(9, Number(s.fontSize) || 13));
  if ('startupCommand' in s) config.startupCommand = String(s.startupCommand || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 500);
  if ('startupEnabled' in s) config.startupEnabled = !!s.startupEnabled;
  saveConfig();
  return true;
});

// ---------- app ----------
// 설정 폴더는 %APPDATA%\context-pin 으로 고정한다. 0.9.0은 productName이 없어서 이 이름을 썼다.
// 0.10.0에서 productName("ContextPin")을 넣자 Electron이 %APPDATA%\ContextPin 을 쓰게 되어
// 기존 설정(rootDir 등)을 못 찾고, 단일 인스턴스 잠금도 갈라져 옛 버전과 동시에 떴다 (실제로 겪음).
// CONTEXTPIN_USER_DATA: 개발·테스트용. 실제 설정을 건드리지 않고 따로 띄울 때.
app.setPath('userData', process.env.CONTEXTPIN_USER_DATA || path.join(app.getPath('appData'), 'context-pin'));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', bringUp);
  app.whenReady().then(() => {
    // cpfile://local/<그룹>/<상대 경로> → 그 그룹 폴더 안의 파일 (밖으로 나가는 경로는 contextPath가 막는다)
    protocol.handle('cpfile', req => {
      try {
        const parts = new URL(req.url).pathname.split('/').filter(Boolean).map(decodeURIComponent);
        const full = contextPath(parts[0], parts.slice(1).join('/'));
        return net.fetch(pathToFileURL(full).toString(), { headers: req.headers });
      } catch {
        return new Response('not found', { status: 404 });
      }
    });
    loadConfig();
    if (config.rootDir && !fs.existsSync(config.rootDir)) config.rootDir = null;
    applyAutoStart();
    ensureSourceBackup();
    cleanPastedImages();
    initWin32();
    createWindow();
    createTray();
    watchRoot();
    watchExplorer();
  });
  app.on('before-quit', () => { quitting = true; killAllSessions(); });
  app.on('window-all-closed', () => {});
}
