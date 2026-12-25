// 화면 확인용 드라이버. 실제 설정·실행 중인 ContextPin을 건드리지 않고 앱을 띄워 시나리오를 돌린다.
//
// 사용법 (저장소 루트에서):
//   ./node_modules/.bin/electron tools/ui-test.js <시나리오.js> [작업 폴더]
//
// - 작업 폴더(기본: %TEMP%\contextpin-ui-test)를 매번 비우고 userData/ 와 root/groups/ 를 만든다.
// - 시나리오 파일은 module.exports = { groups, config, run } 형태다.
//     groups: { '그룹 이름': { '파일 이름': '내용', ... }, ... }   (미리 만들 그룹과 파일)
//     config: config.json에 더할 값 (예: { lastGroup: 'A', theme: 'orange' }). rootDir가 필요하면 함수 (root) => ({...})
//     run: async (t) => { ... }   t의 도구는 아래 참고
// - 결과는 작업 폴더의 result.json, 스크린샷은 shots/*.png 에 남는다. 끝나면 경로를 출력한다.
//
// 시나리오에서 쓸 수 있는 것 (t):
//   t.js(code)        renderer에서 코드 실행. renderer.js의 최상위 함수·변수(select, openFile, state, terms …)를 그대로 쓸 수 있다
//   t.shot(name)      스크린샷 저장
//   t.buf(key)        그 그룹 터미널의 화면 글자 (key: 그룹 이름, '' = 그룹 없음)
//   t.type(key, text) 그 그룹 터미널에 입력 (엔터는 '\r')
//   t.waitBuf(key, text) 그 터미널에 글자가 나올 때까지 기다림 (최대 12초, true/false)
//   t.check(name, ok) 통과/실패를 남긴다. 하나라도 실패하면 종료 코드 1
//   t.sleep(ms)
//   t.log(...)        result.json에 한 줄 남기기
//   t.root, t.userData, t.groupsDir, t.config()   경로와 현재 config.json 내용
//
// 주의: PowerShell이 뜨는 데 3~5초 걸린다. 입력 전에 충분히 기다리지 않으면 글자가 사라진다.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { sleep, prepare, makeT } = require('./scenario-lib.js');

const scenarioPath = path.resolve(process.argv.find(a => /\.js$/i.test(a) && path.resolve(a) !== __filename) || '');
if (!fs.existsSync(scenarioPath)) {
  console.error('시나리오 파일을 주세요: electron tools/ui-test.js <시나리오.js> [작업 폴더]');
  process.exit(1);
}
const scenario = require(scenarioPath);
const workArg = process.argv[process.argv.indexOf(process.argv.find(a => path.resolve(a) === scenarioPath)) + 1];
const work = path.resolve(workArg || path.join(os.tmpdir(), 'contextpin-ui-test'));

const dirs = prepare(work, scenario);
const shots = path.join(work, 'shots');
fs.mkdirSync(shots, { recursive: true });

process.env.CONTEXTPIN_USER_DATA = dirs.userData;   // 실제 설정과 분리 + 자동 실행 등록 안 함 + 단일 인스턴스 잠금 분리
require('../src/main.js');
const { app, BrowserWindow } = require('electron');
// 창이 다른 창에 가려지면 Chromium이 그리기를 멈춰서 스크린샷이 이전 화면으로 남는다
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const lines = [];
app.whenReady().then(async () => {
  let w;
  for (let i = 0; i < 50 && !w; i++) { await sleep(200); w = BrowserWindow.getAllWindows()[0]; }
  const js = code => w.webContents.executeJavaScript(code);
  const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name + '.png'), (await w.capturePage()).toPNG()); };
  const t = makeT({ js, shot, dirs, lines });
  try {
    await sleep(scenario.startWait ?? 5000);   // 첫 PowerShell이 뜰 때까지
    await scenario.run(t);
  } catch (e) {
    t.failed++;
    t.log('ERROR', String(e && e.stack || e));
  }
  fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(lines, null, 1));
  console.log('\n결과: ' + path.join(work, 'result.json') + '\n스크린샷: ' + shots);
  app.exit(t.failed ? 1 : 0);
});
