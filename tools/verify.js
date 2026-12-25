// 검증: 설치된 ContextPin.exe를 띄워 시나리오를 돌리고 out/snapshot/<YYYY-MM-DD>/<HH-MM-SS>.png 로 캡처한다.
//
// 사용법 (저장소 루트에서):
//   node tools/verify.js <시나리오.js> --install   설치용 exe 빌드 → 설치 → 검증 (정식 검증)
//   node tools/verify.js <시나리오.js>             이미 설치된 버전으로 검증만
//   node tools/verify.js <시나리오.js> --exe <exe> [앱 폴더]   설치하지 않고 다른 exe로 확인 ("테스트 절차"는 dist/win-unpacked/ContextPin.exe)
//
// - --install은 실행 중인 ContextPin과 그 안의 터미널을 모두 끈다. 켜져 있었으면 끝난 뒤 다시 켠다.
// - 검증용 앱은 임시 설정·임시 그룹으로 따로 뜬다. 실제 설정과 그룹은 건드리지 않는다.
// - 하나라도 실패하면 종료 코드 1.
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { sleep, prepare, makeT } = require('./scenario-lib.js');

const repo = path.join(__dirname, '..');
const args = process.argv.slice(2);
const install = args.includes('--install');
const exeAt = args.indexOf('--exe');
const installDir = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'context-pin');
const exe = exeAt >= 0 ? path.resolve(args[exeAt + 1]) : path.join(installDir, 'ContextPin.exe');
const appDir = exeAt >= 0 && args[exeAt + 2] ? [path.resolve(args[exeAt + 2])] : [];
const version = require('../package.json').version;
const pad = n => String(n).padStart(2, '0');
const stop = m => { console.error(m); process.exit(1); };

if (!args[0] || args[0].startsWith('--') || !fs.existsSync(args[0])) stop('시나리오 파일을 주세요: node tools/verify.js <시나리오.js> [--install]');
if (install && exeAt >= 0) stop('--install과 --exe는 같이 쓸 수 없습니다.');
const scenario = require(path.resolve(args[0]));

// 설치된 앱이 실행 중인지, 이 명령이 그 앱의 터미널 안에서 돌고 있는지 본다
function runningApp() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const all = new Map(JSON.parse(out).map(p => [p.ProcessId, p]));
  const isApp = p => /[\\/]ContextPin\.exe$/i.test(p.ExecutablePath || '');
  let inside = false;
  const seen = new Set();
  for (let p = all.get(process.pid); p && !seen.has(p.ProcessId); p = all.get(p.ParentProcessId)) { seen.add(p.ProcessId); if (isApp(p)) inside = true; }
  return { running: [...all.values()].some(p => (p.ExecutablePath || '').toLowerCase() === exe.toLowerCase()), inside };
}

function sameTree(a, b) {
  const list = d => fs.readdirSync(d).sort();
  if (list(a).join() !== list(b).join()) return false;
  return list(a).every(f => fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));
}

function buildAndInstall() {
  console.log(`설치용 exe 빌드 (${version}) …`);
  if (spawnSync('npm run dist:setup', { cwd: repo, shell: true, stdio: 'inherit' }).status !== 0) stop('빌드 실패');
  const setup = path.join(repo, 'dist', `ContextPin-Setup-${version}.exe`);
  console.log('설치 …');
  const r = spawnSync(setup, ['/S'], { stdio: 'inherit' });
  if (r.status !== 0) stop('설치 실패: ' + (r.error || r.status));
}

async function connect(port) {
  for (let i = 0; i < 100; i++, await sleep(200)) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page' && /index\.html/.test(p.url));
      if (!page) continue;
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
      let id = 0;
      const wait = new Map();
      ws.onmessage = e => { const m = JSON.parse(e.data); const w = wait.get(m.id); if (w) { wait.delete(m.id); w(m); } };
      const call = (method, params = {}) => new Promise((ok, no) => {
        const n = ++id;
        const timer = setTimeout(() => { wait.delete(n); no(new Error(method + ' 응답 없음')); }, 20000);
        wait.set(n, m => { clearTimeout(timer); m.error ? no(new Error(m.error.message)) : ok(m.result); });
        ws.send(JSON.stringify({ id: n, method, params }));
      });
      return { ws, call };
    } catch {}
  }
  throw new Error('앱 화면에 연결하지 못했습니다.');
}
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

(async () => {
  let restart = false;
  if (install) {
    const r = runningApp();
    if (r.inside) stop('이 명령이 ContextPin 터미널 안에서 돌고 있습니다. 설치하면 이 세션도 꺼지므로, 다른 터미널에서 실행하세요.');
    restart = r.running;
    buildAndInstall();
  }
  if (!fs.existsSync(exe)) stop('exe가 없습니다: ' + exe);

  const lines = [];
  const work = path.join(os.tmpdir(), 'contextpin-verify', path.basename(args[0], '.js'));   // 시나리오마다 따로: 여러 개를 동시에 돌릴 수 있다
  const dirs = prepare(work, scenario);
  const port = await freePort();
  const child = spawn(exe, [...appDir, `--remote-debugging-port=${port}`], { env: { ...process.env, CONTEXTPIN_USER_DATA: dirs.userData }, stdio: 'ignore' });
  let t, cdp;
  try {
    cdp = await connect(port);
    const js = async code => {
      const r = await cdp.call('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
      return r.result.value;
    };
    const shot = async name => {
      await sleep(400);
      const png = Buffer.from((await cdp.call('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      const d = new Date();
      const dir = path.join(repo, 'out', 'snapshot', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      fs.mkdirSync(dir, { recursive: true });
      const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join('-');
      let file = path.join(dir, time + '.png');
      for (let i = 2; ; i++) {   // 같은 초에 두 장이면 덮어쓰지 않는다
        try { fs.writeFileSync(file, png, { flag: 'wx' }); break; }
        catch (e) { if (e.code !== 'EEXIST') throw e; file = path.join(dir, `${time}-${i}.png`); }
      }
      t.log('캡처', name, path.relative(repo, file));
    };
    t = makeT({ js, shot, dirs, lines });
    // 실제 키 입력 (예: t.ctrl('v')). 창이 뒤에 있어도 포커스가 있는 것처럼 동작하게 한다
    await cdp.call('Emulation.setFocusEmulationEnabled', { enabled: true });
    t.ctrl = async k => {
      const key = { modifiers: 2, key: k, code: 'Key' + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) };
      await cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
      await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    };
    if (exeAt < 0) {
      const got = JSON.parse(fs.readFileSync(path.join(installDir, 'resources', 'app', 'package.json'), 'utf8')).version;
      t.check(`설치된 버전이 ${version}이다 (${got})`, got === version);
      t.check('설치된 소스가 저장소 src/와 같다', sameTree(path.join(repo, 'src'), path.join(installDir, 'resources', 'app', 'src')));
    }
    // 창 주소가 잡혀도 renderer.js는 아직 안 돌았을 수 있다
    for (let i = 0; !(await js(`typeof terms !== 'undefined' && terms.size > 0`)); i++) { if (i > 75) throw new Error('화면이 준비되지 않았습니다.'); await sleep(200); }
    await sleep(scenario.startWait ?? 5000);
    await scenario.run(t);
  } catch (e) {
    if (t) t.failed++;
    console.error('ERROR', e && e.stack || e);
  } finally {
    // 내가 띄운 프로세스와 그 자식(터미널)만 PID로 끈다
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    if (cdp) cdp.ws.close();
    if (restart) spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  }
  const ok = t && !t.failed;
  console.log(ok ? '\n검증 통과' : '\n검증 실패');
  process.exit(ok ? 0 : 1);
})();
