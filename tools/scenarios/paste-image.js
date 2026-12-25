// 사진 붙여넣기: Ctrl+V로 임시 폴더에 저장하고 경로를 입력하는지. ui-test.js로만 돌린다.
// 사용자의 클립보드를 덮어쓰지 않으려고 clipboard 읽기를 테스트용 값으로 바꾼다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, clipboard, ClipboardItem, nativeImage } = require('electron');
const { pathToFileURL } = require('url');

// main.js보다 먼저 불리므로 여기서 임시 폴더를 따로 정하고, 정리 대상 파일을 만들어 둔다
const temp = path.join(os.tmpdir(), 'contextpin paste-test');   // 공백이 있는 경로도 같이 본다
const dir = path.join(temp, 'ContextPin-images');
fs.rmSync(temp, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
app.setPath('temp', temp);
const make = (name, days) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const d = new Date(Date.now() - days * 86400000); fs.utimesSync(f, d, d); };
make('paste-1.png', 8);
make('paste-2.png', 6);
make('other.png', 30);

module.exports = {
  groups: { A: { '사진.png': '' } },
  config: { lastGroup: 'A' },
  startWait: 1500,
  async run(t) {
    const left = fs.readdirSync(dir);
    t.check('8일 지난 사진은 지움', !left.includes('paste-1.png'));
    t.check('6일 된 사진과 다른 파일은 남김', left.includes('paste-2.png') && left.includes('other.png'));
    t.check('터미널 준비', await t.waitBuf('A', 'PS C:', 20000));

    const set = async ({ text = '', image = null, file = '' }) => {
      const data = {};
      if (image) data['image/png'] = new Blob([image.toPNG()], { type: 'image/png' });
      if (file) data['text/uri-list'] = pathToFileURL(file).toString() + '\r\n';
      const items = Object.keys(data).length ? [new ClipboardItem(data)] : [];
      clipboard.read = async () => items;
      await t.js(`navigator.clipboard.readText = async () => ${JSON.stringify(text)}; 0`);
    };
    const ctrlV = (repeat = false) => t.js(`terms.get('A').term.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', keyCode: 86, ctrlKey: true, bubbles: true, cancelable: true, repeat: ${repeat} })); 0`);
    const flat = async () => (await t.buf('A')).replace(/\n/g, '');
    const pasted = () => fs.readdirSync(dir).filter(n => /^paste-\d{5,}\.png$/.test(n));
    const clear = async () => { await t.type('A', '\x1b'); await t.sleep(400); };

    // 빨간 사진
    const size = 64, px = Buffer.alloc(size * size * 4);
    for (let i = 0; i < px.length; i += 4) { px[i + 2] = 255; px[i + 3] = 255; }
    const image = nativeImage.createFromBitmap(px, { width: size, height: size });

    await set({ image });
    await ctrlV(true);
    await t.sleep(500);
    t.check('누르고 있을 때는 저장하지 않음', pasted().length === 0);
    await ctrlV();
    await t.sleep(1200);
    const f = pasted();
    t.check('임시 폴더에 PNG 하나 저장', f.length === 1 && nativeImage.createFromPath(path.join(dir, f[0])).getSize().width === size);
    t.check('경로를 따옴표로 묶어 입력', (await flat()).includes(`"${path.join(dir, f[0] || '-')}"`));
    t.check('엔터는 누르지 않음', ((await t.buf('A')).match(/PS C:/g) || []).length === 1);
    await t.shot('paste-image');
    await clear();

    await set({ text: 'echo TEXT_FIRST', image });
    await ctrlV();
    await t.sleep(800);
    t.check('글자가 있으면 글자를 붙임', (await flat()).includes('echo TEXT_FIRST') && pasted().length === 1);
    await clear();

    const file = path.join(t.groupsDir, 'A', '사진.png');
    await set({ image, file });
    await ctrlV();
    await t.sleep(800);
    t.check('복사한 사진 파일은 원래 경로', (await flat()).includes(file) && pasted().length === 1);
    await clear();

    const before = await flat();
    await set({});
    await ctrlV();
    await t.sleep(600);
    t.check('빈 클립보드는 아무 일 없음', (await flat()) === before && pasted().length === 1);
  }
};
