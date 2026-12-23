const $ = id => document.getElementById(id);

// 색깔 테마: 이름, 표시 색, 터미널 배경
const THEMES = [
  { id: 'red', label: '빨', swatch: '#e5484d', bg: '#fff8f8', sel: '#fbdcdd' },
  { id: 'orange', label: '주', swatch: '#f2711c', bg: '#fffaf5', sel: '#fde3cf' },
  { id: 'yellow', label: '노', swatch: '#f5c518', bg: '#fffdf3', sel: '#f8ebb8' },
  { id: 'green', label: '초', swatch: '#2f9e44', bg: '#f6fcf7', sel: '#d3f0da' },
  { id: 'blue', label: '파', swatch: '#2f6feb', bg: '#f7f9ff', sel: '#dbe6fd' },
  { id: 'indigo', label: '남', swatch: '#3e3fb5', bg: '#f7f7fe', sel: '#dcdcf6' },
  { id: 'violet', label: '보', swatch: '#8e4ec6', bg: '#fbf7fe', sel: '#ecdcf8' },
  { id: 'black', label: '검', swatch: '#1b1c1f', bg: '#1b1c1f', sel: '#3a3d43', dark: true }
];
const LIGHT_ANSI = {
  foreground: '#24292f', cursor: '#24292f',
  black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#9a6700',
  blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
  brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01',
  brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f'
};
const DARK_ANSI = {
  foreground: '#e6e6e6', cursor: '#e6e6e6',
  black: '#3a3d43', red: '#ff7b72', green: '#7ee787', yellow: '#e3b341',
  blue: '#79c0ff', magenta: '#d2a8ff', cyan: '#76e3ea', white: '#c9d1d9',
  brightBlack: '#8b949e', brightRed: '#ffa198', brightGreen: '#aff5b4', brightYellow: '#f8e3a1',
  brightBlue: '#a5d6ff', brightMagenta: '#e2c5ff', brightCyan: '#b3f0ff', brightWhite: '#ffffff'
};
function termTheme(id) {
  const t = THEMES.find(x => x.id === id) || THEMES[4];
  return { ...(t.dark ? DARK_ANSI : LIGHT_ANSI), background: t.bg, cursorAccent: t.bg, selectionBackground: t.sel };
}
function applyTheme(id) {
  document.body.dataset.theme = id;
  term.options.theme = termTheme(id);
}

let state = { groups: [], active: null };
let knownGroups = null;
const fresh = new Set();
const openDirs = new Set();  // 펼친 하위 폴더
let editing = null;
let saveTimer = null;

// ---------- utils ----------
const fmt = n => n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
function toast(msg, isErr = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), isErr ? 4000 : 2200);
}
async function safe(fn) { try { return await fn(); } catch (e) { toast(e.message, true); } }
const groupByName = n => state.groups.find(g => g.name === n);

// ---------- terminal (보기 전용) ----------
const term = new Terminal({
  fontFamily: '"D2Coding", "Cascadia Mono", Consolas, "Malgun Gothic", monospace',
  fontSize: 13,
  lineHeight: 1.25,
  theme: termTheme('black'),
  cursorBlink: true,
  scrollback: 5000
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open($('term'));
const write = d => window.cp.ptyWrite(d);
term.onData(write);   // 터미널에 바로 입력
// Ctrl+C: 고른 글자가 있으면 복사, 없으면 그대로 터미널로 (실행 중단) / Ctrl+V: 붙여넣기
term.attachCustomKeyEventHandler(e => {
  if (e.type !== 'keydown') return true;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && !e.shiftKey && k === 'c' && term.hasSelection()) {
    navigator.clipboard.writeText(term.getSelection());
    term.clearSelection();
    return false;
  }
  if (e.ctrlKey && k === 'v') {
    e.preventDefault();
    navigator.clipboard.readText().then(t => t && term.paste(t));
    return false;
  }
  return true;
});
function doFit() {
  try { fit.fit(); window.cp.ptyResize(term.cols, term.rows); } catch {}
}
new ResizeObserver(doFit).observe($('term'));
window.cp.onPtyData(d => term.write(d));
window.cp.onPtyExit(() => $('exited').classList.remove('hidden'));

async function newSession() {
  term.reset();
  $('exited').classList.add('hidden');
  const g = state.active;
  term.write(`\x1b[90m● ${g ? `컨텍스트 그룹: ${g}` : '컨텍스트 그룹 없음'} · 새 세션\r\n` +
    `  claude, agy, opencode 등을 입력해 AI를 시작하세요.\x1b[0m\r\n\r\n`);
  doFit();
  await safe(() => window.cp.sessionStart(term.cols, term.rows));
  term.focus();
}

$('reopenBtn').addEventListener('click', newSession);
// 리셋: 지금 그룹 그대로 터미널만 새로
$('resetBtn').addEventListener('click', async () => { if (state.rootDir) { await newSession(); toast('터미널을 초기화했어요.'); } });

// ---------- state & sidebar ----------
async function refresh() {
  const s = await safe(() => window.cp.state());
  if (!s) return;
  state = s;
  const names = state.groups.map(g => g.name);
  if (knownGroups) for (const n of names) if (!knownGroups.has(n)) { fresh.add(n); setTimeout(() => fresh.delete(n), 2600); }
  knownGroups = new Set(names);
  render();
}

function render() {
  $('rootBtn').textContent = state.rootDir ? '📁 ' + state.rootDir : '폴더 선택…';
  if (term.options.theme.background !== termTheme(state.theme || 'black').background) applyTheme(state.theme || 'black');
  document.body.classList.toggle('locked', !!state.locked);
  applyCollapsed(!!state.collapsed);
  applyPass(!!state.passthrough);
  $('lockMark').classList.toggle('hidden', !state.locked);
  $('empty').classList.toggle('hidden', !!state.rootDir);
  $('noneItem').classList.toggle('active', state.active === null);

  const list = $('groupList');
  list.innerHTML = '';
  for (const g of state.groups) {
    const item = document.createElement('div');
    item.className = 'item' + (g.name === state.active ? ' active' : '') + (fresh.has(g.name) ? ' new' : '');
    const dot = document.createElement('span'); dot.className = 'dot';
    const label = document.createElement('span'); label.className = 'label'; label.textContent = g.name;
    const tok = document.createElement('span'); tok.className = 'tok';
    tok.textContent = g.tree.length ? `~${fmt(g.tokens)}` : '비어 있음';
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '🗑';
    del.title = '그룹 삭제 (휴지통으로)';
    del.addEventListener('click', e => { e.stopPropagation(); deleteGroup(g.name); });
    item.append(dot, label, tok, del);
    item.addEventListener('click', () => select(g.name));
    item.addEventListener('contextmenu', e => { e.preventDefault(); deleteGroup(g.name); });
    list.appendChild(item);
    if (g.name === state.active) {
      const tree = document.createElement('div');
      tree.className = 'tree';
      if (!g.tree.length) tree.innerHTML = '<div class="none">비어 있어요 · AI에게 컨텍스트를 만들어 달라고 하세요</div>';
      else renderTree(tree, g, g.tree, Math.max(1, ...flatTokens(g.tree)));
      list.appendChild(tree);
    }
  }

  const g = groupByName(state.active);
  $('title').textContent = g ? g.name : '그룹 없음';
  $('subtitle').textContent = g
    ? `컨텍스트 약 ${fmt(g.tokens)} 토큰 · 다른 그룹을 누르면 새 세션이 시작돼요`
    : '그룹을 고르면 그 그룹의 context 폴더에서 터미널이 열려요';
}

function flatTokens(items) {
  return items.flatMap(i => i.type === 'dir' ? flatTokens(i.children) : [i.tokens || 0]);
}

function renderTree(box, g, items, max) {
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'node ' + it.type;
    const ico = document.createElement('span'); ico.className = 'ico';
    const name = document.createElement('span'); name.className = 'fname';
    const tok = document.createElement('span'); tok.className = 'ftok';
    if (it.type === 'dir') {
      const open = openDirs.has(g.name + '/' + it.rel);
      ico.textContent = open ? '▾' : '▸';
      name.textContent = it.name;
      tok.textContent = it.tokens ? fmt(it.tokens) : '';
      row.append(ico, name, tok);
      row.addEventListener('click', () => {
        const key = g.name + '/' + it.rel;
        openDirs.has(key) ? openDirs.delete(key) : openDirs.add(key);
        render();
      });
      box.appendChild(row);
      if (open) {
        const sub = document.createElement('div');
        sub.className = 'tree';
        if (!it.children.length) sub.innerHTML = '<div class="none">비어 있음</div>';
        else renderTree(sub, g, it.children, max);
        box.appendChild(sub);
      }
    } else {
      ico.textContent = it.text ? '·' : '◦';
      name.textContent = it.name.replace(/\.md$/i, '');
      name.title = it.rel;
      row.append(ico, name);
      if (it.tokens != null) {
        const bar = document.createElement('span'); bar.className = 'bar';
        const fill = document.createElement('i'); fill.style.width = (it.tokens / max * 100) + '%';
        bar.appendChild(fill);
        tok.textContent = fmt(it.tokens);
        row.append(bar, tok);
      }
      row.title = it.text ? '클릭해서 보기 / 고치기' : '기본 프로그램으로 열기';
      row.addEventListener('click', () => it.text ? openFile(g.name, it.rel) : safe(() => window.cp.openFile(g.name, it.rel)));
      box.appendChild(row);
    }
  }
}

// 그룹 선택: 같은 그룹이면 아무 일 없음, 다른 그룹이면 확인 없이 새 세션
async function select(name) {
  if (!state.rootDir) return;
  const r = await safe(() => window.cp.select(name));
  if (!r || !r.changed) { term.focus(); return; }
  state.active = name;
  render();
  await newSession();
  await refresh();
}

$('noneItem').addEventListener('click', () => select(null));

async function deleteGroup(name) {
  const r = await safe(() => window.cp.groupDelete(name));
  if (!r || !r.deleted) return;
  toast(`"${name}" 그룹을 휴지통으로 보냈어요.`);
  if (r.wasActive) {
    state.active = null;
    render();
    await newSession();
  }
  await refresh();
}

window.cp.onAutoSelected(({ group }) => {
  state.active = group;
  toast(`새 그룹 "${group}"을(를) 만들었어요. 지금 세션에서 그대로 이어집니다.`);
  refresh();
});
window.cp.onGroupsChanged(() => refresh());

// ---------- sidebar actions ----------
async function chooseRoot() {
  const d = await safe(() => window.cp.chooseRoot());
  if (!d) return;
  knownGroups = null;
  await refresh();
  await newSession();
}
$('rootBtn').addEventListener('click', chooseRoot);
$('emptyRootBtn').addEventListener('click', chooseRoot);

$('newGroup').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('newGroupName').value.trim();
  if (!name) return;
  safe(async () => {
    const n = await window.cp.groupCreate(name);
    $('newGroupName').value = '';
    term.focus();
    toast(`"${n}" 그룹을 만들었어요. 누르면 그 그룹으로 새 세션이 시작돼요.`);
    await refresh();
  });
});

$('folderBtn').addEventListener('click', () => safe(() => window.cp.openFolder(state.active)));
window.cp.onLocked(v => { state.locked = v; render(); });

// ---------- 접기 / 통과 모드 ----------
function applyCollapsed(v) {
  const was = document.body.classList.contains('collapsed');
  document.body.classList.toggle('collapsed', v);
  $('strip').classList.toggle('hidden', !v);
  const g = state.active;
  $('stripGroup').innerHTML = '';
  const b = document.createElement('b');
  b.textContent = g || '그룹 없음';
  $('stripGroup').appendChild(b);
  if (was && !v) setTimeout(() => { doFit(); term.focus(); }, 80);
}
function applyPass(v) {
  $('passBanner').classList.toggle('hidden', !v);
  $('passBtn').classList.toggle('on', v);
  $('stripPassBtn').classList.toggle('on', v);
}
window.cp.onCollapsed(v => { state.collapsed = v; applyCollapsed(v); });
window.cp.onPassthrough(v => { state.passthrough = v; applyPass(v); });
$('collapseBtn').addEventListener('click', () => safe(() => window.cp.setCollapsed(true)));
$('expandBtn').addEventListener('click', () => safe(() => window.cp.setCollapsed(false)));
const enterPass = () => safe(() => window.cp.setPassthrough(true));
$('passBtn').addEventListener('click', enterPass);
$('stripPassBtn').addEventListener('click', enterPass);

// ---------- file modal ----------
async function openFile(group, rel) {
  const content = await safe(() => window.cp.read(group, rel));
  if (content === undefined) return;
  editing = { group, rel };
  $('fileTitle').textContent = rel;
  $('fileSub').textContent = group;
  $('fileState').textContent = '';
  $('fileEditor').value = content;
  $('fileModal').classList.remove('hidden');
  $('fileEditor').focus();
}
async function saveFile() {
  clearTimeout(saveTimer);
  if (!editing) return;
  const ok = await safe(() => window.cp.write(editing.group, editing.rel, $('fileEditor').value));
  if (ok) $('fileState').textContent = '저장됨';
}
$('fileEditor').addEventListener('input', () => {
  $('fileState').textContent = '수정 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveFile, 700);
});
$('fileEditor').addEventListener('keydown', e => {
  if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); }
  if (e.key === 'Escape') closeFile();
});
async function closeFile() {
  await saveFile();
  editing = null;
  $('fileModal').classList.add('hidden');
  term.focus();
}
$('fileClose').addEventListener('click', closeFile);
$('fileModal').addEventListener('mousedown', e => { if (e.target === $('fileModal')) closeFile(); });

// ---------- settings ----------
function renderSwatches() {
  const box = $('swatches');
  box.innerHTML = '';
  for (const t of THEMES) {
    const b = document.createElement('button');
    b.className = 'swatch' + (state.theme === t.id ? ' on' : '');
    b.style.background = t.swatch;
    b.title = t.label;
    const l = document.createElement('span'); l.textContent = t.label;
    b.appendChild(l);
    b.addEventListener('click', () => safe(async () => {
      state.theme = await window.cp.setTheme(t.id);
      applyTheme(state.theme);
      renderSwatches();
    }));
    box.appendChild(b);
  }
}
$('locked').addEventListener('change', e => safe(async () => {
  state.locked = await window.cp.setLocked(e.target.checked);
  render();
}));
$('quitBtn').addEventListener('click', () => window.cp.quit());
$('snapBtn').addEventListener('click', () => safe(() => window.cp.snapRight()));

$('settingsBtn').addEventListener('click', () => {
  renderSwatches();
  $('locked').checked = !!state.locked;
  $('fontSize').value = state.fontSize || 13;
  $('opacity').value = state.opacity || 1;
  $('autoStart').checked = state.autoStart !== false;
  $('settingsModal').classList.remove('hidden');
});
$('opacity').addEventListener('input', e => window.cp.setOpacity(e.target.value));
$('settingsClose').addEventListener('click', () => safe(async () => {
  const fontSize = Number($('fontSize').value) || 13;
  await window.cp.setSettings({ fontSize, autoStart: $('autoStart').checked });
  term.options.fontSize = fontSize;
  doFit();
  $('settingsModal').classList.add('hidden');
  await refresh();
}));

// ---------- start: 마지막 그룹으로 새 세션 ----------
(async () => {
  await refresh();
  term.options.fontSize = state.fontSize || 13;
  if (!state.rootDir) return;
  state.active = await safe(() => window.cp.restore());
  if (state.active === undefined) state.active = null;
  render();
  await newSession();
  await refresh();
})();
