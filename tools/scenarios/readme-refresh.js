// 0.12.1: 앱의 설명이 바뀌면 이미 있는 README 그룹에도 반영하고, 사용자가 고친 파일은 남겨 둔다.
const fs = require('fs');
const path = require('path');
const hash = t => require('crypto').createHash('sha256').update(t).digest('hex');
const main = fs.readFileSync(path.join(__dirname, '../../src/main.js'), 'utf8').replace(/\r\n/g, '\n');
const title = main.match(/const POINTER_TITLE = '(.*?)';/)[1];
const pointerText = new Function('POINTER_TITLE', main.match(/function pointerText[\s\S]*?\n}\n/)[0] + 'return pointerText;')(title);

const OLD = '# ContextPin 사용법\n\n옛 설명\n';
const EDITED = OLD + '\n내가 적은 메모\n';
module.exports = {
  groups: { README: { 'README.md': OLD, 'AGENTS.md': EDITED, 'CLAUDE.md': EDITED, 'GEMINI.md': EDITED, 'GROK.md': pointerText('GROK.md') } },   // QWEN.md는 지운 상태
  config: root => ({
    lastGroup: 'README', readmeSeeded: [root],
    readmeHashes: { [root]: { 'README.md': hash(OLD), 'AGENTS.md': hash(OLD), 'CLAUDE.md': hash(pointerText('CLAUDE.md')) } }
  }),
  startWait: 2500,
  async run(t) {
    const dir = path.join(t.groupsDir, 'README');
    const has = f => fs.existsSync(path.join(dir, f));
    const read = f => has(f) ? fs.readFileSync(path.join(dir, f), 'utf8') : null;
    t.check('앱이 쓴 그대로인 README.md는 새 내용으로 바뀌고 백업은 없다', read('README.md').includes('새 터미널 기본 입력') && !has('README.이전.md'));
    t.check('고친 파일은 이전 내용을 남기고 바뀐다', read('AGENTS.md') === pointerText('AGENTS.md') && read('AGENTS.이전.md') === EDITED);
    t.check('해시 기록이 없는 옛 파일도 이전 내용을 남긴다', read('GEMINI.md') === pointerText('GEMINI.md') && read('GEMINI.이전.md') === EDITED);
    t.check('설명이 그대로면 고친 파일을 건드리지 않는다', read('CLAUDE.md') === EDITED && !has('CLAUDE.이전.md'));
    t.check('이미 최신이면 백업하지 않는다', !has('GROK.이전.md'));
    t.check('지운 파일은 다시 만들지 않는다', !has('QWEN.md'));
    t.check('쓴 내용의 해시를 기록한다', t.config().readmeHashes[t.root]['README.md'] === hash(read('README.md')));
    await t.js(`openFile('README', groupByName('README').tree.find(i => i.name === 'README.md'))`);
    await t.shot('readme');
  }
};
