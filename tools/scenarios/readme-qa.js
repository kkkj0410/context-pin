// README 그룹에서 AI가 기능과 사용법을 답할 수 있는지 확인한다. 새 기능을 만들면 QA에 질문을 더한다.
//   node tools/verify.js tools/scenarios/readme-qa.js --exe dist/win-unpacked/ContextPin.exe
// 앱이 만든 README 그룹의 터미널에서 claude -p로 한 번에 묻는다.
const fs = require('fs');
const path = require('path');
// [질문, 답에 있어야 할 말]
const QA = [
  ['사진을 붙여넣으려면', /Ctrl\+V/i],
  ['캡처해서 붙여넣은 사진이 저장되는 폴더', /ContextPin-images/],
  ['claude를 자동으로 켜려면', /기본 입력/],
  ['창 위치를 고정하려면', /위치 잠금/],
  ['창을 오른쪽 끝에 붙이려면', /오른쪽 끝에 붙이기/],
  ['Win+D를 누르면 창이 남는지', /남/],
  ['트레이 메뉴 항목', /앞으로 가져오기/],
  ['그룹 없음이 뭔지', /저장 폴더|고르지 않/],
  ['그룹 옆 숫자의 뜻', /토큰/],
  ['그룹 옆 밝은 점의 뜻', /켜져|실행/],
  ['터미널 글자 복사 방법', /Ctrl\+C/i],
  ['그룹 저장 폴더를 바꾸는 방법', /폴더 경로|왼쪽 위/],
  ['삭제한 그룹 복구 방법', /휴지통/],
  ['프로그램을 제거하면 그룹이 지워지는지', /지워지지|남/]
];

module.exports = {
  config: root => ({ lastGroup: 'README' }),
  startWait: 500,
  async run(t) {
    const G = 'README';
    t.check('README 그룹 터미널이 뜬다', await t.waitBuf(G, 'PS C:', 20000));
    const q = '번호마다 한 줄로 짧게 답해. 이 폴더의 문서만 근거로 하고 없으면 문서에 없음이라고 써. ' + QA.map(([s], i) => `${i + 1}) ${s}`).join(' ');
    const out = path.join(t.groupsDir, G, '답변.txt');   // 화면은 줄이 나뉘어서 파일로도 받아 비교한다
    await t.type(G, `[Console]::OutputEncoding=[Text.Encoding]::UTF8; claude -p "${q}" | Tee-Object 답변.txt\r`);
    let done = false;
    for (let i = 0; i < 140 && !done; i++) { await t.sleep(500); done = ((await t.buf(G)).match(/PS C:/g) || []).length > 1; }
    t.check('claude가 답한다', done && fs.existsSync(out));
    const raw = fs.readFileSync(out), text = raw[0] === 0xFF && raw[1] === 0xFE ? raw.toString('utf16le') : raw.toString('utf8');
    QA.forEach(([s, re], i) => {
      const line = text.split(/\r?\n/).find(l => new RegExp(`^\\W*${i + 1}[).]`).test(l)) || '';
      t.check(`${s} → ${line.slice(0, 90) || '(답 없음)'}`, re.test(line) && !line.includes('문서에 없음'));
    });
    await t.shot('README 그룹 답변');
    await t.js(`openFile('README', groupByName('README').tree.find(i => i.name === 'README.md'))`);
    await t.sleep(500);
    await t.js(`[...document.querySelectorAll('#fileView h2')].find(h => h.textContent.includes('버튼')).scrollIntoView()`);
    await t.shot('README 문서');
  }
};
