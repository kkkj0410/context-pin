// dist/에서 현재 버전(package.json)이 아닌 ContextPin 빌드 결과를 지운다.
// electron-builder가 빌드에 성공한 뒤 자동으로 부른다 (package.json build.afterAllArtifactBuild).
// 직접 실행: node tools/clean-dist.js
const path = require('path');
const fs = require('fs');

const dist = path.join(__dirname, '..', 'dist');
// 버전이 이름에 든 빌드 결과만 대상이다. 그 밖의 파일은 건드리지 않는다.
const ARTIFACT = /^(?:ContextPin-(?:Setup-)?(\d+\.\d+\.\d+)(?:-Portable)?\.exe(?:\.blockmap)?|context-pin-(\d+\.\d+\.\d+)-x64\.nsis\.7z)$/;

function cleanDist() {
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  if (!fs.existsSync(dist)) return;
  for (const e of fs.readdirSync(dist, { withFileTypes: true })) {
    const m = e.isFile() && e.name.match(ARTIFACT);
    if (!m || (m[1] || m[2]) === version) continue;
    // 실행 중이라 잠긴 파일이 있어도 빌드를 실패로 만들지 않는다
    try { fs.unlinkSync(path.join(dist, e.name)); console.log('  • 이전 버전 삭제  ' + e.name); }
    catch (err) { console.warn('  • 이전 버전을 지우지 못함  ' + e.name + ' (' + err.code + ')'); }
  }
}

module.exports = async () => { cleanDist(); return []; };
if (require.main === module) cleanDist();
