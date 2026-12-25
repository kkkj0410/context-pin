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
  curTheme = id;
  for (const t of terms.values()) t.term.options.theme = termTheme(id);
}

let state = { groups: [], active: null };
let knownGroups = null;
const fresh = new Set();
const openDirs = new Set();  // 펼친 하위 폴더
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
const fmtSize = b => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TRASH_SVG = '<svg viewBox="0 0 14 14"><path d="M2.5 4h9M5.5 4V2.5h3V4M3.8 4l.6 7.6c0 .5.4.9.9.9h3.4c.5 0 .9-.4.9-.9L10.2 4M5.8 6.2v4M8.2 6.2v4"/></svg>';

// ---------- 파일 종류 ----------
const EXT_KIND = {};
for (const [kind, exts] of Object.entries({
  image: 'png jpg jpeg gif webp bmp ico avif svg',
  pdf: 'pdf',
  audio: 'mp3 wav ogg oga m4a flac aac opus',
  video: 'mp4 webm ogv m4v mov',
  md: 'md markdown',
  table: 'csv tsv',
  office: 'doc docx xls xlsx ppt pptx hwp hwpx odt ods odp rtf',
  archive: 'zip 7z rar gz tar'
})) for (const e of exts.split(' ')) EXT_KIND[e] = kind;
const extOf = name => (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
function fileKind(it) {
  const k = EXT_KIND[extOf(it.name)];
  if (k) return k;
  return it.text ? 'text' : 'other';
}
const KIND_ICON = { image: '▣', pdf: '▤', audio: '♪', video: '▶', md: '·', table: '▦', text: '·', office: '▤', archive: '▧', other: '◦' };
const fileUrl = (group, rel) => `cpfile://local/${encodeURIComponent(group)}/${rel.split('/').map(encodeURIComponent).join('/')}`;

// ---------- 터미널: 그룹마다 하나 ----------
// 다른 그룹으로 옮겨도 이전 그룹의 터미널(xterm + main 쪽 pty)은 그대로 둔다. 지금 그룹 것만 보인다.
// 키는 그룹 이름, '' = 그룹 없음.
const keyOf = g => (g === null || g === undefined) ? '' : g;
const terms = new Map();   // key -> { key, term, fit, el, exited }
let shownKey = null;
let curTheme = 'black';
const TERM_OPTS = {
  fontFamily: '"D2Coding", "Cascadia Mono", Consolas, "Malgun Gothic", monospace',
  lineHeight: 1.25,
  cursorBlink: true,
  scrollback: 5000
};
function getTerm(key) {
  let t = terms.get(key);
  if (t) return t;
  const el = document.createElement('div');
  el.className = 'term-pane';
  el.style.visibility = 'hidden';
  $('term').appendChild(el);
  const term = new Terminal({ ...TERM_OPTS, fontSize: state.fontSize || 13, theme: termTheme(curTheme) });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(el);
  // t.key는 "그룹 없음" 세션이 새 그룹으로 옮겨질 때 바뀔 수 있다
  t = { key, term, fit, el, exited: false };
  term.onData(d => window.cp.ptyWrite(t.key, d));   // 터미널에 바로 입력
  // Ctrl+C: 고른 글자가 있으면 복사, 없으면 그대로 터미널로 (실행 중단) / Ctrl+V: 붙여넣기 (글자가 없고 사진이 있으면 파일 경로)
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
      pasteInto(term, e.repeat);
      return false;
    }
    return true;
  });
  terms.set(key, t);
  return t;
}
async function pasteInto(term, repeat) {
  const text = await navigator.clipboard.readText().catch(() => '');
  if (text) return term.paste(text);
  if (repeat) return;   // 누르고 있어도 사진은 한 번만
  const file = await safe(() => window.cp.pasteImage());
  if (file) term.paste((/\s/.test(file) ? `"${file}"` : file) + ' ');   // 엔터는 누르지 않는다. 뒤에 질문을 이어 쓴다
}
const shownTerm = () => terms.get(shownKey);
function focusTerm() { const t = shownTerm(); if (t) t.term.focus(); }
function doFit() {
  const t = shownTerm();
  if (!t) return;
  try { t.fit.fit(); window.cp.ptyResize(t.key, t.term.cols, t.term.rows); } catch {}
}
function showTerm(key) {
  const t = getTerm(key);
  for (const x of terms.values()) x.el.style.visibility = x === t ? 'visible' : 'hidden';
  shownKey = key;
  $('exited').classList.toggle('hidden', !t.exited);
  doFit();
  t.term.focus();
  return t;
}
function disposeTerm(key) {
  const t = terms.get(key);
  if (!t) return;
  t.term.dispose();
  t.el.remove();
  terms.delete(key);
  if (shownKey === key) shownKey = null;
}
new ResizeObserver(doFit).observe($('term'));
window.cp.onPtyData(({ key, data }) => { const t = terms.get(key); if (t) t.term.write(data); });
window.cp.onPtyExit(({ key }) => {
  const t = terms.get(key);
  if (!t) return;
  t.exited = true;
  if (key === shownKey) $('exited').classList.remove('hidden');
});

// 지금 그룹의 터미널만 새로 시작한다 (다른 그룹 터미널은 그대로)
async function newSession() {
  const t = showTerm(keyOf(state.active));
  t.term.reset();
  t.exited = false;
  $('exited').classList.add('hidden');
  // 안내 문구와 기본 입력은 main.js(startSession)에서 PowerShell이 출력한다
  doFit();
  await safe(() => window.cp.sessionStart(t.term.cols, t.term.rows));
  t.term.focus();
}
// 고른 그룹의 터미널을 보여준다. 살아 있는(또는 종료 화면이 남은) 터미널이 있으면 그대로, 없으면 새로 연다.
async function openGroupTerm(alive) {
  const key = keyOf(state.active);
  const t = terms.get(key);
  if (t && (alive || t.exited)) showTerm(key);
  else await newSession();
}

$('reopenBtn').addEventListener('click', newSession);
// 리셋: 지금 그룹 그대로 터미널만 새로
$('resetBtn').addEventListener('click', async () => { if (state.rootDir) { await newSession(); toast('이 그룹의 터미널을 새로 시작했어요.'); } });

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
  if (curTheme !== (state.theme || 'black') || document.body.dataset.theme !== curTheme) applyTheme(state.theme || 'black');
  document.body.classList.toggle('locked', !!state.locked);
  applyCollapsed(!!state.collapsed);
  $('lockMark').classList.toggle('hidden', !state.locked);
  $('empty').classList.toggle('hidden', !!state.rootDir);
  $('noneItem').classList.toggle('active', state.active === null);
  const live = new Set(state.live || []);
  $('noneItem').classList.toggle('live', live.has(''));
  $('readmeBar').classList.toggle('hidden', !state.active || state.active !== state.readmeGroup);

  const list = $('groupList');
  list.innerHTML = '';
  for (const g of state.groups) {
    const item = document.createElement('div');
    item.className = 'item' + (g.name === state.active ? ' active' : '') + (live.has(g.name) ? ' live' : '') + (fresh.has(g.name) ? ' new' : '');
    if (live.has(g.name) && g.name !== state.active) item.title = '터미널이 실행 중이에요';
    const dot = document.createElement('span'); dot.className = 'dot';
    const label = document.createElement('span'); label.className = 'label'; label.textContent = g.name;
    const tok = document.createElement('span'); tok.className = 'tok';
    tok.textContent = g.tree.length ? `~${fmt(g.tokens)}` : '비어 있음';
    // 이모지(🗑)는 글꼴에 따라 네모로 깨져 보여서 SVG 아이콘을 쓴다
    const del = document.createElement('button');
    del.className = 'del';
    del.innerHTML = TRASH_SVG;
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
    ? `컨텍스트 약 ${fmt(g.tokens)} 토큰 · 다른 그룹으로 옮겨도 이 터미널은 그대로 남아요`
    : '그룹을 고르면 그 그룹 폴더에서 터미널이 열려요';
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
      ico.textContent = KIND_ICON[fileKind(it)] || '·';
      name.textContent = it.name.replace(/\.md$/i, '');
      name.title = `${it.rel} · ${fmtSize(it.size)}`;
      row.append(ico, name);
      if (it.tokens != null) {
        const bar = document.createElement('span'); bar.className = 'bar';
        const fill = document.createElement('i'); fill.style.width = (it.tokens / max * 100) + '%';
        bar.appendChild(fill);
        tok.textContent = fmt(it.tokens);
        row.append(bar, tok);
      }
      row.title = '클릭해서 보기';
      row.addEventListener('click', () => openFile(g.name, it));
      box.appendChild(row);
    }
  }
}

// 그룹 선택: 같은 그룹이면 아무 일 없음. 다른 그룹이면 그 그룹의 터미널로 바꾼다 (이전 그룹 터미널은 그대로)
async function select(name) {
  if (!state.rootDir) return;
  const r = await safe(() => window.cp.select(name));
  if (!r) return;
  if (!r.changed) { focusTerm(); return; }
  state.active = name;
  render();
  await openGroupTerm(r.alive);
  await refresh();
}

$('noneItem').addEventListener('click', () => select(null));

// README 그룹 하단 안내: 문구를 누르면 복사 (AI 입력창에 붙여 넣기용)
for (const chip of document.querySelectorAll('#readmeBar .rb-chip')) {
  chip.addEventListener('click', async () => {
    await navigator.clipboard.writeText(chip.textContent);
    toast(`"${chip.textContent}" 복사했어요. AI에게 붙여 넣으세요 (Ctrl+V).`);
    focusTerm();
  });
}

async function deleteGroup(name) {
  const r = await safe(() => window.cp.groupDelete(name));
  if (!r || !r.deleted) return;
  toast(`"${name}" 그룹을 휴지통으로 보냈어요.`);
  disposeTerm(name);
  if (r.wasActive) {
    state.active = null;
    render();
    const s = await safe(() => window.cp.state());
    await openGroupTerm(!!(s && s.alive));   // "그룹 없음" 터미널이 있으면 그걸 보여준다
  }
  await refresh();
}

window.cp.onAutoSelected(({ group, from }) => {
  // "그룹 없음" 터미널이 그대로 새 그룹의 터미널이 된다
  const t = terms.get(from);
  if (t) { terms.delete(from); t.key = group; terms.set(group, t); if (shownKey === from) shownKey = group; }
  state.active = group;
  toast(`새 그룹 "${group}"을(를) 만들었어요. 지금 세션에서 그대로 이어집니다.`);
  refresh();
});
window.cp.onGroupsChanged(async () => {
  await refresh();
  // 폴더가 사라진 그룹의 터미널 정리 (main이 pty는 이미 껐다)
  const names = new Set(state.groups.map(g => g.name));
  for (const k of [...terms.keys()]) if (k !== '' && !names.has(k)) disposeTerm(k);
  if (shownKey === null && state.rootDir) await openGroupTerm(state.alive);
});

// ---------- sidebar actions ----------
async function chooseRoot() {
  const d = await safe(() => window.cp.chooseRoot());
  if (!d) return;
  knownGroups = null;
  for (const k of [...terms.keys()]) disposeTerm(k);   // main이 모든 터미널을 껐다
  await refresh();
  await newSession();
}
$('rootBtn').addEventListener('click', chooseRoot);
$('emptyRootBtn').addEventListener('click', chooseRoot);

// 새 그룹: + 버튼 → 이름을 넣는 창
function openNewGroup() {
  $('newGroupName').value = '';
  $('newGroupModal').classList.remove('hidden');
  $('newGroupName').focus();
}
function closeNewGroup() {
  $('newGroupModal').classList.add('hidden');
  focusTerm();
}
$('newGroupBtn').addEventListener('click', openNewGroup);
$('newGroupCancel').addEventListener('click', closeNewGroup);
$('newGroupModal').addEventListener('mousedown', e => { if (e.target === $('newGroupModal')) closeNewGroup(); });
$('newGroupModal').addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing) closeNewGroup(); });

$('newGroup').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('newGroupName').value.trim();
  if (!name) return;
  safe(async () => {
    const n = await window.cp.groupCreate(name); // 실패하면 창은 열린 채로 오류만 보인다
    closeNewGroup();
    toast(`"${n}" 그룹을 만들었어요. 누르면 그 그룹으로 새 세션이 시작돼요.`);
    await refresh();
  });
});

$('folderBtn').addEventListener('click', () => safe(() => window.cp.openFolder(state.active)));
window.cp.onLocked(v => { state.locked = v; render(); });

// ---------- 줄이기 ----------
function applyCollapsed(v) {
  const was = document.body.classList.contains('collapsed');
  document.body.classList.toggle('collapsed', v);
  $('strip').classList.toggle('hidden', !v);
  const g = state.active;
  $('stripGroup').innerHTML = '';
  const b = document.createElement('b');
  b.textContent = g || '그룹 없음';
  $('stripGroup').appendChild(b);
  if (was && !v) setTimeout(() => { doFit(); focusTerm(); }, 80);
}
window.cp.onCollapsed(v => { state.collapsed = v; applyCollapsed(v); });

// 오른쪽 위 창 버튼: 줄이기 / 닫기
$('minBtn').addEventListener('click', () => safe(() => window.cp.setCollapsed(true)));
$('closeBtn').addEventListener('click', () => window.cp.winClose());
$('stripCloseBtn').addEventListener('click', () => window.cp.winClose());
$('expandBtn').addEventListener('click', () => safe(() => window.cp.setCollapsed(false)));

// ---------- 파일 보기 ----------
// 종류별로 연다: 글 파일은 편집기, md·csv는 미리보기(편집 전환 가능), 이미지·PDF·소리·영상은 미리보기,
// 나머지(Word, Excel, 한글, 압축 파일 등)는 정보와 "외부에서 열기"만 보여준다.
let viewing = null;   // { group, rel, it, kind, mode: 'view' | 'edit', dirty }

function showEditor(content) {
  $('fileEditor').value = content;
  $('fileEditor').classList.remove('hidden');
  $('fileView').classList.add('hidden');
  $('fileEditor').focus();
}
function showView(html, cls = '') {
  const v = $('fileView');
  v.className = 'file-view' + (cls ? ' ' + cls : '');
  v.innerHTML = html;
  $('fileEditor').classList.add('hidden');
}
function infoCard(it, msg) {
  return `<div class="big">${esc(KIND_ICON[fileKind(it)] || '◦')}</div><div><b>${esc(it.name)}</b> · ${fmtSize(it.size)}</div>` +
    `<div class="muted small">${esc(msg)}</div><button class="primary" data-ext>기본 프로그램으로 열기</button>`;
}

async function openFile(group, it) {
  await closeFile(true);
  const kind = fileKind(it);
  const url = fileUrl(group, it.rel);
  viewing = { group, rel: it.rel, it, kind, mode: 'view', dirty: false };
  $('fileTitle').textContent = it.rel;
  $('fileSub').textContent = `${group} · ${fmtSize(it.size)}`;
  $('fileState').textContent = '';
  $('fileModeBtn').classList.add('hidden');
  $('fileModal').classList.remove('hidden');

  const editable = it.text && it.size <= 1024 * 1024;
  if (kind === 'image') showView(`<img src="${esc(url)}" alt="">`, 'center' + (extOf(it.name) === 'png' || extOf(it.name) === 'svg' ? ' checker' : ''));
  else if (kind === 'pdf') showView(`<iframe src="${esc(url)}"></iframe>`, 'fill');
  else if (kind === 'audio') showView(`<div class="big">♪</div><audio controls src="${esc(url)}"></audio>`, 'center');
  else if (kind === 'video') showView(`<video controls src="${esc(url)}"></video>`, 'center');
  else if ((kind === 'md' || kind === 'table') && editable) {
    $('fileModeBtn').classList.remove('hidden');
    await renderPreview();
  } else if (editable) {
    viewing.mode = 'edit';
    const content = await safe(() => window.cp.read(group, it.rel));
    if (content === undefined) return closeFile(true);
    showEditor(content);
  } else if (it.text) showView(infoCard(it, '파일이 1MB보다 커서 앱 안에서는 열지 않아요.'), 'center');
  else if (kind === 'office') showView(infoCard(it, '문서·표·발표 파일은 앱 안에서 미리 볼 수 없어요.'), 'center');
  else showView(infoCard(it, '앱 안에서 미리 볼 수 없는 파일이에요.'), 'center');
  // 영상·소리를 못 읽으면(지원하지 않는 코덱 등) 안내로 바꾼다
  const media = $('fileView').querySelector('video, audio');
  if (media) media.addEventListener('error', () => showView(infoCard(it, '이 형식은 앱 안에서 재생할 수 없어요.'), 'center'));
  const img = $('fileView').querySelector('img');
  if (img && kind === 'image') img.addEventListener('error', () => showView(infoCard(it, '이미지를 읽지 못했어요.'), 'center'));
}

async function renderPreview() {
  const v = viewing;
  const content = v.dirty ? $('fileEditor').value : await safe(() => window.cp.read(v.group, v.rel));
  if (content === undefined || viewing !== v) return;
  v.mode = 'view';
  $('fileModeBtn').textContent = '편집';
  if (v.kind === 'md') showView(`<div class="md">${mdToHtml(content, fileUrl(v.group, v.rel))}</div>`);
  else showView(csvToHtml(content, extOf(v.it.name) === 'tsv' ? '\t' : ','));
  $('fileEditor').value = content;
}
$('fileModeBtn').addEventListener('click', async () => {
  if (!viewing) return;
  if (viewing.mode === 'view') {
    viewing.mode = 'edit';
    $('fileModeBtn').textContent = '미리보기';
    showEditor($('fileEditor').value);
  } else {
    await saveFile();
    await renderPreview();
  }
});
$('fileExtBtn').addEventListener('click', () => viewing && safe(() => window.cp.openFile(viewing.group, viewing.rel)));
$('fileView').addEventListener('click', e => {
  if (e.target.closest('[data-ext]') && viewing) safe(() => window.cp.openFile(viewing.group, viewing.rel));
});

async function saveFile() {
  clearTimeout(saveTimer);
  if (!viewing || !viewing.dirty) return;
  const ok = await safe(() => window.cp.write(viewing.group, viewing.rel, $('fileEditor').value));
  if (ok) { viewing.dirty = false; $('fileState').textContent = '저장됨'; }
}
$('fileEditor').addEventListener('input', () => {
  if (!viewing) return;
  viewing.dirty = true;
  $('fileState').textContent = '수정 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveFile, 700);
});
$('fileEditor').addEventListener('keydown', e => {
  if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); }
  if (e.key === 'Escape') closeFile();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && viewing && $('fileEditor').classList.contains('hidden')) closeFile(); });
async function closeFile(keepFocus) {
  if (!viewing) return;
  await saveFile();
  viewing = null;
  $('fileView').innerHTML = '';   // 영상·소리 재생을 멈춘다
  $('fileModal').classList.add('hidden');
  if (!keepFocus) focusTerm();
}
$('fileClose').addEventListener('click', () => closeFile());
$('fileModal').addEventListener('mousedown', e => { if (e.target === $('fileModal')) closeFile(); });

// ---------- 마크다운 → HTML (외부 라이브러리 없이 자주 쓰는 문법만) ----------
// 모든 글자는 esc()를 거친 뒤에만 태그로 감싼다. 링크는 http(s)만 걸고, 그림은 파일 기준 상대 경로를 cpfile:로 바꾼다.
function mdToHtml(src, baseUrl) {
  const resolve = u => { try { return /^(https?:|data:)/i.test(u) ? u : new URL(u, baseUrl).href; } catch { return ''; } };
  const link = (u, inner) => /^https?:\/\//i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noreferrer">${inner}</a>` : `<span>${inner}</span>`;
  function inline(raw) {
    const re = /(`+)([^`]*?)\1|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s][^*]*?)\*|~~(.+?)~~|(https?:\/\/[^\s<>()]+)/g;
    let out = '', i = 0, m;
    while ((m = re.exec(raw))) {
      out += esc(raw.slice(i, m.index));
      if (m[1]) out += `<code>${esc(m[2])}</code>`;
      else if (m[4] !== undefined) out += `<img alt="${esc(m[3])}" src="${esc(resolve(m[4]))}">`;
      else if (m[6] !== undefined) out += link(m[6], inline(m[5]));
      else if (m[7] || m[8]) out += `<strong>${inline(m[7] || m[8])}</strong>`;
      else if (m[9]) out += `<em>${inline(m[9])}</em>`;
      else if (m[10]) out += `<del>${inline(m[10])}</del>`;
      else if (m[11]) out += link(m[11], esc(m[11]));
      i = re.lastIndex;
    }
    return out + esc(raw.slice(i));
  }
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const isBlockStart = l => /^\s*(```|~~~|#{1,6}\s|>)/.test(l) || LIST.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  let html = '', i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if ((m = l.match(/^\s*(```|~~~)/))) {
      const fence = m[1], buf = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) buf.push(lines[i]);
      i++;
      html += `<pre><code>${esc(buf.join('\n'))}</code></pre>`;
    } else if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) {
      html += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      html += '<hr>'; i++;
    } else if (l.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      html += '<table><thead><tr>' + cells(l).map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++)
        html += '<tr>' + cells(lines[i]).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>';
      html += '</tbody></table>';
    } else if (/^\s*>/.test(l)) {
      const buf = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) buf.push(lines[i].replace(/^\s*>\s?/, ''));
      html += `<blockquote>${mdToHtml(buf.join('\n'), baseUrl)}</blockquote>`;
    } else if (LIST.test(l)) {
      const stack = [];
      for (; i < lines.length; i++) {
        const lm = lines[i].match(LIST);
        if (!lm) {
          if (lines[i].trim() && /^\s+/.test(lines[i]) && stack.length) { html += ' ' + inline(lines[i].trim()); continue; }
          break;
        }
        const indent = lm[1].replace(/\t/g, '    ').length, type = /\d/.test(lm[2]) ? 'ol' : 'ul';
        while (stack.length && indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().type}>`;
        if (!stack.length || indent > stack[stack.length - 1].indent) { html += `<${type}>`; stack.push({ indent, type }); }
        else html += '</li>';
        const text = lm[3].replace(/^\[ \]\s/, '☐ ').replace(/^\[[xX]\]\s/, '☑ ');
        html += `<li>${inline(text)}`;
      }
      while (stack.length) html += `</li></${stack.pop().type}>`;
    } else if (!l.trim()) {
      i++;
    } else {
      const buf = [];
      for (; i < lines.length && lines[i].trim() && !isBlockStart(lines[i]); i++) buf.push(lines[i].trim());
      if (!buf.length) { buf.push(l.trim()); i++; }
      html += `<p>${buf.map(inline).join('<br>')}</p>`;
    }
  }
  return html;
}

// ---------- CSV/TSV → 표 (앞 1000줄만) ----------
function csvToHtml(src, sep) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < src.length && rows.length < 1000; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return '<div class="md muted">비어 있어요</div>';
  const [head, ...body] = rows;
  return '<table class="csv"><thead><tr>' + head.map(c => `<th>${esc(c)}</th>`).join('') + '</tr></thead><tbody>' +
    body.map(r => '<tr>' + r.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
}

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
$('snapBtn').addEventListener('click', () => safe(() => window.cp.snapRight()));

// 새 터미널 기본 입력. 바꾸는 즉시 저장하고, 다음에 새로 뜨는 터미널부터 적용한다.
function renderStartup() {
  const on = state.startupEnabled !== false;
  $('startupCommand').value = state.startupCommand || '';
  $('startupCommand').disabled = !on;
  $('startupToggle').textContent = on ? '무효화' : '다시 사용';
  $('startupToggle').title = on ? '입력한 내용은 남겨 두고 자동 입력만 끕니다' : '자동 입력을 다시 켭니다';
}
$('startupCommand').addEventListener('change', e => safe(async () => {
  state.startupCommand = e.target.value.trim();
  await window.cp.setSettings({ startupCommand: state.startupCommand });
}));
$('startupToggle').addEventListener('click', () => safe(async () => {
  state.startupCommand = $('startupCommand').value.trim();
  state.startupEnabled = state.startupEnabled === false;
  renderStartup();
  await window.cp.setSettings({ startupCommand: state.startupCommand, startupEnabled: state.startupEnabled });
}));

$('settingsBtn').addEventListener('click', () => {
  renderStartup();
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
  for (const t of terms.values()) t.term.options.fontSize = fontSize;
  doFit();
  $('settingsModal').classList.add('hidden');
  await refresh();
}));

// ---------- start: 마지막 그룹으로 새 세션 ----------
(async () => {
  await refresh();
  if (!state.rootDir) return;
  state.active = await safe(() => window.cp.restore());
  if (state.active === undefined) state.active = null;
  render();
  await newSession();
  await refresh();
})();
