// 기본 점검: 시작 화면, 그룹 이동 후 터미널 유지, 파일 보기, 설정, 줄인 막대.
// 실행: ./node_modules/.bin/electron tools/ui-test.js tools/scenarios/smoke.js
module.exports = {
  groups: {
    A: { 'note.md': '# 제목\n\n- 항목 1\n- **굵게**\n', 'data.csv': 'name,value\na,1\nb,2\n' },
    B: {}
  },
  config: { lastGroup: 'A' },
  startWait: 1500,
  async run(t) {
    t.check('A 터미널이 뜬다', await t.waitBuf('A', 'PS C:', 20000));
    t.check('마지막 그룹 A로 시작한다', await t.js('state.active') === 'A');
    t.check('README 그룹을 만든다', require('fs').existsSync(require('path').join(t.groupsDir, 'README')));
    await t.shot('01-start');

    await t.type('A', 'echo MARK_A\r');
    await t.sleep(1500);
    await t.js(`select('B')`);
    await t.sleep(4000);
    await t.js(`select('A')`);
    await t.sleep(800);
    t.check('B에 다녀와도 A의 출력이 남는다', (await t.buf('A') || '').includes('MARK_A'));

    await t.js(`openFile('A', groupByName('A').tree.find(i => i.name === 'note.md'))`);
    await t.shot('02-md-preview');
    await t.js('closeFile()');

    await t.js(`$('settingsBtn').click()`);
    await t.shot('03-settings');
    await t.js(`$('settingsModal').classList.add('hidden')`);

    await t.js(`$('minBtn').click()`);
    await t.sleep(800);
    await t.shot('04-strip');
    await t.js(`$('expandBtn').click()`);
    await t.sleep(800);
  }
};
