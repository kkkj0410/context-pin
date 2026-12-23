const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, shell, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const pty = require('@lydell/node-pty');

const IS_WIN = process.platform === 'win32';
// 이전 버전이 만들던 안내 파일들 (이제 만들지 않고, 남아 있으면 정리한다)
const LEGACY_GUIDES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'];
const LEGACY_HOME = '_home';
const TEXT_EXT = new Set(['md', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'xml', 'html', 'css', 'js', 'ts', 'jsx', 'tsx',
  'java', 'kt', 'py', 'sql', 'sh', 'ps1', 'toml', 'ini', 'properties', 'gradle', 'go', 'rs', 'c', 'cpp', 'h', 'log']);
const MAX_TEXT = 1024 * 1024;

let win = null;
let tray = null;
let watcher = null;
let quitting = false;

// 세션 = 터미널 하나. 한 번에 하나만 있다.
const session = {
  pty: null,
  group: null,          // 지금 선택된 그룹 (null = 그룹 없음)
  startedAsHome: false, // "그룹 없음"에서 시작한 세션인지 (그 세션에서 만든 그룹은 자동 선택)
  createdGroup: false   // 그 세션에서 대화로 그룹을 이미 만들었는지
};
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
  opacity: 0.75,       // 약간 투명
  collapsed: false,    // 접힌 상태
  expandedBounds: null,
  fontSize: 13,
  autoStart: true      // Windows 시작 시 자동 실행
};
let config = { ...defaults };
const DEFAULTS_VERSION = 4;
function loadConfig() {
  try { config = { ...defaults, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; }
  catch { config = { ...defaults }; }
  // v0.7 기본값(검은색, 약간 투명, 오른쪽 끝)을 기존 설정에도 한 번 적용
  const v = config.defaultsVersion || 0;
  if (v < DEFAULTS_VERSION) {
    if (v < 2) { config.theme = defaults.theme; config.bounds = null; }
    if (v < 3) config.opacity = defaults.opacity;
    if (v < 4) { config.bounds = null; config.expandedBounds = null; config.collapsed = false; }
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
// context 폴더 안의 경로만 허용
function contextPath(group, rel) {
  const base = path.join(groupDir(group), 'context');
  const full = path.resolve(base, String(rel || ''));
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('잘못된 경로입니다.');
  return full;
}

function scaffoldGroup(name) {
  fs.mkdirSync(path.join(groupsDir(), name, 'context'), { recursive: true });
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
    for (const d of fs.readdirSync(groupsDir(), { withFileTypes: true })) if (d.isDirectory()) cleanLegacy(path.join(groupsDir(), d.name));
    const home = path.join(config.rootDir, LEGACY_HOME);
    if (fs.existsSync(home)) { cleanLegacy(home); try { fs.rmdirSync(home); } catch {} }
  } catch {}
}

function isText(name) {
  return TEXT_EXT.has(path.extname(name).slice(1).toLowerCase());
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
      const st = fs.statSync(full);
      let t = null;
      if (isText(d.name) && st.size <= MAX_TEXT) {
        try { t = estimateTokens(fs.readFileSync(full, 'utf8')); tokens += t; } catch {}
      }
      items.push({ type: 'file', name: d.name, rel: r, size: st.size, text: isText(d.name), tokens: t });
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
      const tree = readTree(path.join(groupsDir(), d.name, 'context'));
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
    if (!byButton && session.pty && session.startedAsHome && session.group === null && !session.createdGroup) {
      session.createdGroup = true;
      session.group = n;            // 세션은 그대로, 선택만 바뀜
      config.lastGroup = n;
      saveConfig();
      send('auto-selected', { group: n });
    }
  }
  for (const n of [...knownGroups]) if (!names.includes(n)) knownGroups.delete(n);
  if (session.group && !names.includes(session.group)) session.group = null;
  send('groups-changed');
}

function watchRoot() {
  if (watcher) { watcher.close(); watcher = null; }
  if (!config.rootDir || !fs.existsSync(config.rootDir)) return;
  fs.mkdirSync(groupsDir(), { recursive: true });
  knownGroups.clear();
  for (const g of listGroups()) knownGroups.add(g.name);
  cleanAllLegacy();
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
function killSession() {
  const p = session.pty;
  session.pty = null;
  if (p) { try { p.kill(); } catch {} }
}
function startSession(cols, rows) {
  killSession();
  // 그룹 세션은 그 그룹의 context 폴더에서, "그룹 없음"은 최상위 폴더에서 시작
  if (session.group) scaffoldGroup(session.group); else fs.mkdirSync(groupsDir(), { recursive: true });
  const cwd = session.group ? path.join(groupsDir(), session.group, 'context') : config.rootDir;
  session.startedAsHome = session.group === null;
  session.createdGroup = false;
  const shellFile = IS_WIN ? 'powershell.exe' : (process.env.SHELL || 'bash');
  const p = pty.spawn(shellFile, IS_WIN ? ['-NoLogo'] : [], {
    name: 'xterm-256color',
    cols: Math.max(20, cols | 0) || 100,
    rows: Math.max(5, rows | 0) || 30,
    cwd,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
  });
  session.pty = p;
  p.onData(data => { if (session.pty === p) send('pty-data', data); });
  p.onExit(() => { if (session.pty === p) { session.pty = null; send('pty-exit'); } });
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

// ---------- 접기 ----------
const STRIP_W = 52;
function applyCollapse() {
  if (!win) return;
  if (config.collapsed) {
    const b = config.expandedBounds || win.getBounds();
    win.setMinimumSize(STRIP_W, 200);
    win.setBounds({ x: b.x + b.width - STRIP_W, y: b.y, width: STRIP_W, height: b.height });
  } else {
    win.setMinimumSize(620, 420);
    if (config.expandedBounds) win.setBounds(config.expandedBounds);
  }
  applyLock();
  send('collapsed', config.collapsed);
}
function setCollapsed(v) {
  v = !!v;
  if (v === config.collapsed) return;
  if (v) config.expandedBounds = win.getBounds();
  config.collapsed = v;
  if (!v && config.expandedBounds) config.bounds = config.expandedBounds;
  saveConfig();
  applyCollapse();
  rebuildTray();
}

// ---------- 통과 모드 ----------
// 클릭이 창을 지나가 뒤의 바탕화면 아이콘·폴더가 잡히게 한다. 창은 더 흐려진다.
let passthrough = false;
function setPassthrough(v) {
  passthrough = !!v;
  if (!win) return;
  win.setIgnoreMouseEvents(passthrough);
  win.setOpacity(passthrough ? Math.min(config.opacity || 1, 0.3) : (config.opacity || 1));
  if (passthrough) win.blur();
  send('passthrough', passthrough);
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
    minWidth: 620, minHeight: 420,
    frame: false,          // 제목 표시줄 없음
    skipTaskbar: true,     // 작업표시줄에 안 나옴
    alwaysOnTop: false,
    show: false,
    title: 'ContextPin',
    icon: path.join(__dirname, 'app-icon.png'),
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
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
    if (win.isMinimized()) return;
    if (config.collapsed) {
      // 접힌 막대를 옮기면 펼칠 위치도 같이 옮긴다 (오른쪽 끝 기준)
      const s2 = win.getBounds();
      if (config.expandedBounds) {
        const e = config.expandedBounds;
        config.expandedBounds = { ...e, x: s2.x + s2.width - e.width, y: s2.y };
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
    { label: '통과 모드 (Ctrl+Alt+Space)', type: 'checkbox', checked: passthrough, click: m => setPassthrough(m.checked) },
    { label: '접기', type: 'checkbox', checked: !!config.collapsed, click: m => setCollapsed(m.checked) },
    { label: '위치 잠금', type: 'checkbox', checked: !!config.locked, click: m => setLocked(m.checked) },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } }
  ]));
  rebuildTray = rebuild;
  rebuild();
  tray.on('click', () => { if (passthrough) setPassthrough(false); bringUp(); });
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
  active: session.group,
  alive: !!session.pty,
  theme: config.theme,
  locked: config.locked,
  collapsed: config.collapsed,
  passthrough,
  isWin: IS_WIN,
  opacity: config.opacity,
  fontSize: config.fontSize,
  autoStart: config.autoStart
}));

handle('choose-root', async () => {
  const r = await dialog.showOpenDialog(win, { title: '컨텍스트 그룹을 저장할 폴더', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  killSession();
  config.rootDir = r.filePaths[0];
  config.lastGroup = null;
  session.group = null;
  saveConfig();
  watchRoot();
  return config.rootDir;
});

// 그룹 선택: 같은 그룹이면 아무것도 안 함, 다르면 새 세션
handle('select', name => {
  if (!config.rootDir) throw new Error('먼저 폴더를 선택하세요.');
  const next = name === null ? null : cleanGroupName(name);
  if (next !== null) groupDir(next);
  if (next === session.group && session.pty) return { changed: false };
  killSession();
  session.group = next;
  config.lastGroup = next;
  saveConfig();
  return { changed: true };
});

// 앱 시작 시: 마지막 그룹으로 새 세션
handle('restore', () => {
  if (!config.rootDir) return null;
  const names = listGroups().map(g => g.name);
  session.group = config.lastGroup && names.includes(config.lastGroup) ? config.lastGroup : null;
  return session.group;
});

handle('session-start', (cols, rows) => {
  if (!config.rootDir) throw new Error('먼저 폴더를 선택하세요.');
  startSession(cols, rows);
  return session.group;
});
ipcMain.on('pty-write', (_e, data) => { if (session.pty) session.pty.write(data); });
ipcMain.on('pty-resize', (_e, cols, rows) => {
  if (session.pty && cols > 0 && rows > 0) { try { session.pty.resize(cols, rows); } catch {} }
});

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
  const wasActive = session.group === n;
  // 터미널이 그 폴더 안에서 돌고 있으면 Windows가 폴더를 잠그므로 먼저 끈다
  if (wasActive) { killSession(); session.group = null; config.lastGroup = null; saveConfig(); await new Promise(r2 => setTimeout(r2, 400)); }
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
handle('open-folder', group => shell.openPath(group ? path.join(groupDir(group), 'context') : config.rootDir));

const THEMES = ['red', 'orange', 'yellow', 'green', 'blue', 'indigo', 'violet', 'black'];
handle('set-theme', t => { if (THEMES.includes(t)) { config.theme = t; saveConfig(); } return config.theme; });
handle('set-locked', v => { setLocked(v); return config.locked; });
handle('set-collapsed', v => { setCollapsed(v); return config.collapsed; });
handle('set-passthrough', v => { setPassthrough(v); return passthrough; });
handle('snap-right', () => {
  if (config.collapsed) setCollapsed(false);
  const cur = win.getBounds();
  const b = rightEdgeBounds(cur.width, cur.height);
  win.setBounds(b);
  config.bounds = b;
  saveConfig();
  return true;
});
handle('quit', () => { quitting = true; app.quit(); return true; });
handle('set-opacity', v => { config.opacity = Math.min(1, Math.max(0.3, Number(v) || 1)); if (!passthrough) win.setOpacity(config.opacity); saveConfig(); return config.opacity; });
function applyAutoStart() {
  // 설치된 앱에서만 등록 (npm start로 띄운 개발 실행은 등록하지 않음)
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!config.autoStart });
}

handle('set-settings', s => {
  if ('autoStart' in s) { config.autoStart = !!s.autoStart; applyAutoStart(); }
  if ('fontSize' in s) config.fontSize = Math.min(24, Math.max(9, Number(s.fontSize) || 13));
  saveConfig();
  return true;
});

// ---------- app ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', bringUp);
  app.whenReady().then(() => {
    loadConfig();
    if (config.rootDir && !fs.existsSync(config.rootDir)) config.rootDir = null;
    applyAutoStart();
    initWin32();
    createWindow();
    createTray();
    watchRoot();
    watchExplorer();
    globalShortcut.register('Control+Alt+Space', () => setPassthrough(!passthrough));
  });
  app.on('before-quit', () => { quitting = true; killSession(); });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {});
}
