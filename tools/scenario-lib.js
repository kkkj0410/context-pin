// ui-test.js(소스로 실행)와 verify.js(설치된 exe로 실행)가 같이 쓰는 부분: 격리된 작업 폴더 만들기, 시나리오 도구 t.
const path = require('path');
const fs = require('fs');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 작업 폴더를 비우고 userData/config.json, root/groups/ 를 만든다. 실제 설정과 그룹은 건드리지 않는다.
function prepare(work, scenario) {
  fs.rmSync(work, { recursive: true, force: true });
  const userData = path.join(work, 'userData');
  const root = path.join(work, 'root');
  const groupsDir = path.join(root, 'groups');
  for (const d of [userData, groupsDir]) fs.mkdirSync(d, { recursive: true });
  for (const [g, files] of Object.entries(scenario.groups || {})) {
    fs.mkdirSync(path.join(groupsDir, g), { recursive: true });
    for (const [f, body] of Object.entries(files || {})) {
      fs.mkdirSync(path.dirname(path.join(groupsDir, g, f)), { recursive: true });
      fs.writeFileSync(path.join(groupsDir, g, f), body);
    }
  }
  // BOM 없는 UTF-8 (BOM이 있으면 JSON 파싱이 실패해서 기본값으로 덮어쓴다)
  const DEFAULTS_VERSION = Number((fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8').match(/DEFAULTS_VERSION = (\d+)/) || [])[1] || 0);
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ rootDir: root, defaultsVersion: DEFAULTS_VERSION, ...(typeof scenario.config === 'function' ? scenario.config(root) : scenario.config || {}) }));
  return { userData, root, groupsDir };
}

// js(code): renderer에서 실행, shot(name): 화면 저장. 실행 방식마다 달라서 밖에서 받는다.
function makeT({ js, shot, dirs, lines }) {
  const t = {
    js, shot, sleep, ...dirs, failed: 0,
    log: (...a) => { lines.push(a); console.log(...a.map(x => typeof x === 'string' ? x : JSON.stringify(x))); },
    check: (name, ok) => { if (!ok) t.failed++; t.log(ok ? '통과' : '실패', name); return !!ok; },
    buf: key => js(`(() => { const t = terms.get(${JSON.stringify(key)}); if (!t) return null; const b = t.term.buffer.active, l = [];
      for (let i = 0; i < b.length; i++) { const s = b.getLine(i).translateToString(true); if (s.trim()) l.push(s); } return l.join('\\n'); })()`),
    waitBuf: async (key, text, ms = 12000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (((await t.buf(key)) || '').includes(text)) return true;
      return false;
    },
    type: (key, text) => js(`window.cp.ptyWrite(${JSON.stringify(key)}, ${JSON.stringify(text)})`),
    config: () => JSON.parse(fs.readFileSync(path.join(dirs.userData, 'config.json'), 'utf8'))
  };
  return t;
}

module.exports = { sleep, prepare, makeT };
