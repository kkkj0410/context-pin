// README.md에 넣는 기능별 스크린샷을 다시 찍는다. 결과는 docs/images/*.png 에 바로 덮어쓴다.
// 경로에 사용자 이름이 보이지 않게 작업 폴더를 공용 폴더로 준다 (이 폴더는 매번 비워진다):
//   ./node_modules/.bin/electron tools/ui-test.js tools/scenarios/readme-shots.js C:/Users/Public/ContextPin-demo
// AI CLI는 버전 확인과, 사진 붙여넣기 화면에서 claude -p 한 번만 쓴다. 대화형으로 켜지 않는다.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const OUT = path.join(__dirname, '..', '..', 'docs', 'images');

module.exports = {
  groups: {
    '블로그': { '글감.md': '# 글감\n\n- 위젯 만들기\n', '말투.md': '# 말투\n\n- 존댓말\n', '초안/첫 글.md': '# 첫 글\n' },
    '여행 계획': { '일정.md': '# 일정\n\n- 1일차\n', '예산.csv': '항목,금액\n숙소,200000\n', '준비물.md': '- 여권\n' },
    '영어 공부': { '단어장.csv': '단어,뜻\npin,고정하다\n', '학습 규칙.md': '# 규칙\n\n- 쉬운 예문\n' }
  },
  config: { lastGroup: '여행 계획' },
  startWait: 1500,   // PowerShell은 아래에서 프롬프트가 나올 때까지 따로 기다린다
  async run(t) {
    fs.mkdirSync(OUT, { recursive: true });
    const save = async name => {
      await t.shot(name);
      fs.copyFileSync(path.join(path.dirname(t.userData), 'shots', name + '.png'), path.join(OUT, name + '.png'));
    };
    const ready = key => t.waitBuf(key, 'PS C:', 20000);

    t.check('경로에 사용자 이름 없음', !t.root.toLowerCase().includes(require('os').userInfo().username.toLowerCase()));
    t.check('여행 계획 터미널', await ready('여행 계획'));
    await t.type('여행 계획', 'ls -Name\r');
    t.check('여행 계획 파일 목록', await t.waitBuf('여행 계획', '준비물.md'));
    await t.js(`select('블로그')`);
    t.check('블로그 터미널', await ready('블로그'));
    await t.type('블로그', 'ls -Name\r');
    t.check('블로그 파일 목록', await t.waitBuf('블로그', '글감.md'));
    await save('group-b');
    await t.js(`select('여행 계획')`);
    await t.sleep(800);
    t.check('돌아와도 출력이 남음', (await t.buf('여행 계획')).includes('준비물.md'));
    await save('group-a');

    await t.js(`select('영어 공부')`);
    t.check('영어 공부 터미널', await ready('영어 공부'));
    for (const cli of ['claude', 'opencode', 'agy']) {
      const prompts = async () => ((await t.buf('영어 공부')).match(/PS C:/g) || []).length;
      const n = await prompts();
      await t.type('영어 공부', cli + ' --version\r');
      for (let i = 0; i < 80 && (await prompts()) <= n; i++) await t.sleep(250);
      t.check(cli + ' 실행', (await prompts()) > n);
    }
    t.log(await t.buf('영어 공부'));
    await save('cli');

    // 사진 붙여넣기: 임시 폴더 경로에 사용자 이름이 보이지 않게 바꾸고, 사용자의 클립보드 대신 준비한 사진을 준다
    const { app, clipboard, ClipboardItem } = require('electron');
    const temp = path.join(path.dirname(t.userData), 'temp');
    fs.mkdirSync(temp, { recursive: true });
    app.setPath('temp', temp);
    const item = new ClipboardItem({ 'image/png': new Blob([fs.readFileSync(path.join(OUT, 'group-a.png'))], { type: 'image/png' }) });
    clipboard.read = async () => [item];
    await t.js(`navigator.clipboard.readText = async () => ''; $('resetBtn').click()`);
    await t.sleep(1500);
    t.check('리셋한 터미널', await ready('영어 공부'));
    await t.type('영어 공부', 'claude --allowedTools Read -p "');
    await t.sleep(500);
    await t.js(`pasteInto(terms.get('영어 공부').term, false)`);
    t.check('사진 경로 입력', await t.waitBuf('영어 공부', 'ContextPin-images'));
    await t.type('영어 공부', '이 화면에 있는 그룹 이름만 한 줄로 알려줘"\r');
    let answered = false;
    for (let i = 0; i < 100 && !answered; i++) { await t.sleep(500); answered = (await t.buf('영어 공부')).split('알려줘"').pop().includes('PS C:'); }
    t.check('claude 답변', answered && (await t.buf('영어 공부')).split('알려줘"').pop().includes('블로그'));
    await save('paste');

    await t.js(`select('README')`);
    t.check('README 터미널', await ready('README'));
    await save('custom');

    // 터미널을 다 연 뒤에 넣어서 claude가 실제로 실행되지 않게 한다
    await t.js(`select('여행 계획')`);
    await t.js(`$('settingsBtn').click()`);
    await t.js(`(() => { const e = $('startupCommand'); e.value = 'claude'; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); })()`);
    await t.sleep(1200);
    t.check('기본 입력 저장', t.config().startupCommand === 'claude');
    await save('startup');
    await t.js(`$('settingsModal').classList.add('hidden')`);

    // 바탕화면 예시: 실제 바탕화면에는 개인 정보가 있어서, 그린 배경에 진짜 앱 캡처를 올린다
    const { BrowserWindow } = require('electron');
    const html = path.join(path.dirname(t.userData), 'desktop.html');
    fs.writeFileSync(html, `<meta charset="utf-8"><style>
      body{margin:0;height:100vh;overflow:hidden;background:radial-gradient(circle at 25% 75%,#6fa8dc,#2b5c94 45%,#152a4a)}
      img{position:absolute;right:14px;top:14px;width:600px;border-radius:8px;opacity:.95;box-shadow:0 10px 30px #0007}
      .bar{position:absolute;left:0;right:0;bottom:0;height:34px;background:#1b2536e6;display:flex;gap:10px;align-items:center;justify-content:center}
      .bar i{width:18px;height:18px;border-radius:4px;background:#8fb4dd}
      </style><img src="${pathToFileURL(path.join(OUT, 'group-a.png'))}"><div class="bar"><i></i><i></i><i></i><i></i></div>`);
    const w = new BrowserWindow({ show: false, frame: false, width: 960, height: 540, useContentSize: true });
    await w.loadFile(html);
    await t.sleep(800);
    fs.writeFileSync(path.join(OUT, 'desktop.png'), (await w.webContents.capturePage()).toPNG());
    w.destroy();

    const files = fs.readdirSync(OUT).filter(f => f.endsWith('.png'));
    t.check('스크린샷이 서로 다름', new Set(files.map(f => fs.readFileSync(path.join(OUT, f)).toString('base64'))).size === files.length);
  }
};
