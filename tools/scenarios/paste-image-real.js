// 사진 붙여넣기를 exe에서 실제로 써 본다: 진짜 클립보드 + 진짜 Ctrl+V + claude가 사진을 읽는지.
//   node tools/verify.js tools/scenarios/paste-image-real.js --exe dist/win-unpacked/ContextPin.exe
// 사용자의 클립보드는 백업했다가 되돌린다. 글자가 아닌 것이 들어 있으면 되돌릴 수 없으므로 시작하지 않는다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HEAD = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();';
$C=[System.Windows.Forms.Clipboard];`;
function ps(code, env = {}) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-Command', HEAD + code], { encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error('클립보드 오류: ' + r.stderr);
  return r.stdout.trim();
}
const SEQ = ' [W.U]::GetClipboardSequenceNumber()';
const dir = path.join(os.tmpdir(), 'ContextPin-images');
const list = () => fs.existsSync(dir) ? fs.readdirSync(dir) : [];

module.exports = {
  groups: { '사진 테스트': { '메모.md': '# 메모\n' } },
  config: { lastGroup: '사진 테스트' },
  startWait: 500,
  async run(t) {
    const G = '사진 테스트';
    const flat = async () => (await t.buf(G)).replace(/\n/g, '');
    const clear = async () => { await t.type(G, '\x1b'); await t.sleep(400); };
    t.check('터미널이 뜬다', await t.waitBuf(G, 'PS C:', 20000));

    const [kind, saved = ''] = ps(`$d=$C::GetDataObject(); $f=if($d){@($d.GetFormats($false))}else{@()};
      if($f.Count -eq 0){'empty'} elseif($C::ContainsText() -and -not $C::ContainsImage() -and -not $C::ContainsFileDropList()){'text|'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($C::GetText()))} else {'other'}`).split('|');
    if (kind === 'other') throw new Error('클립보드에 글자가 아닌 것이 있어 시작하지 않습니다.');
    const before = new Set(list());
    let seq = null;
    try {
      // 1. 복사한 사진 (캡처 도구처럼 비트맵으로 들어간다)
      seq = ps(`$b=New-Object Drawing.Bitmap 320,200; $g=[Drawing.Graphics]::FromImage($b); $g.Clear([Drawing.Color]::Red); $C::SetImage($b);` + SEQ);
      await t.type(G, 'claude --allowedTools Read -p "');
      await t.sleep(500);
      await t.ctrl('v');
      await t.sleep(1500);
      const made = list().filter(n => !before.has(n));
      t.check('복사한 사진이 임시 폴더에 저장된다', made.length === 1);
      const file = path.join(dir, made[0] || '-');
      t.check('PNG 파일이고 크기가 320x200이다', fs.existsSync(file) && fs.readFileSync(file).readUInt32BE(16) === 320 && fs.readFileSync(file).readUInt32BE(20) === 200);
      t.check('터미널에 경로가 입력된다', (await flat()).includes(file));
      await t.shot('사진 붙여넣기');

      // 2. 이어서 질문하고 AI가 사진을 읽는지
      await t.type(G, '이 사진은 무슨 색이야? 한 단어로 답해"\r');
      let ok = false;
      for (let i = 0; i < 120 && !ok; i++) { await t.sleep(500); ok = /빨강|빨간|적색|red/i.test((await flat()).split('한 단어로 답해"').pop()); }
      t.check('claude가 사진을 읽고 색을 맞힌다', ok);
      await t.sleep(1500);
      await t.shot('claude 답변');

      // 3. 탐색기에서 복사한 사진 파일
      const src = path.join(t.root, '복사한 사진.png');
      fs.copyFileSync(file, src);
      seq = ps(`$l=New-Object Collections.Specialized.StringCollection; [void]$l.Add($env:CP_FILE); $C::SetFileDropList($l);` + SEQ, { CP_FILE: src });
      await t.ctrl('v');
      await t.sleep(1200);
      t.check('복사한 파일은 원래 경로가 따옴표와 함께 입력된다', (await flat()).includes(`"${src}"`));
      t.check('복사한 파일은 따로 저장하지 않는다', list().filter(n => !before.has(n)).length === 1);
      await t.shot('사진 파일 붙여넣기');
      await clear();

      // 4. 글자
      seq = ps(`$C::SetText('echo TEXT_PASTE_OK');` + SEQ);
      await t.ctrl('v');
      await t.sleep(1000);
      t.check('글자는 그대로 붙는다', (await flat()).includes('echo TEXT_PASTE_OK'));
      await t.shot('글자 붙여넣기');
      await clear();
    } finally {
      // 그사이 사용자가 새로 복사했으면 건드리지 않는다
      if (seq && ps(SEQ) === seq) ps(kind === 'text' ? `$C::SetText([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:CP_OLD)))` : '$C::Clear()', { CP_OLD: saved });
      for (const n of list()) if (!before.has(n) && /^paste-\d+\.png$/.test(n)) fs.unlinkSync(path.join(dir, n));
    }
  }
};
