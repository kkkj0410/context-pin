// 0.12.0: 새 터미널 기본 입력(자동 입력 + 엔터), 무효화 버튼, 설정 창 한 줄 표시.
// 실제 AI를 켜지 않도록 claude 대신 echo를 쓴다.
module.exports = {
  groups: { A: {}, B: {}, C: {} },
  config: { lastGroup: 'A', startupCommand: 'echo "AUTO_$(1+1)_OK"' },   // 따옴표가 있어도 되는지 함께 본다
  startWait: 1500,
  async run(t) {
    t.check('앱을 켤 때 기본 입력이 실행된다', await t.waitBuf('A', 'AUTO_2_OK'));
    await t.shot('auto-input');

    await t.js(`select('B')`);
    t.check('다른 그룹의 새 터미널에서도 실행된다', await t.waitBuf('B', 'AUTO_2_OK'));

    await t.type('B', 'echo ("HAND_" + "TYPED")\r');
    t.check('실행 뒤 이어서 직접 입력할 수 있다', await t.waitBuf('B', 'HAND_TYPED'));
    await t.js(`select('A')`);
    await t.js(`select('B')`);
    await t.sleep(1000);
    t.check('살아 있는 터미널로 돌아오면 다시 실행하지 않는다', (await t.buf('B')).split('\n').filter(l => l.trim() === 'AUTO_2_OK').length === 1);

    await t.js(`$('settingsBtn').click()`);
    const wrapped = await t.js(`[...document.querySelectorAll('#settingsModal label, #settingsModal button:not(.swatch)')]
      .filter(e => { const r = document.createRange(); r.selectNodeContents(e);
        const tops = [...r.getClientRects()].filter(x => x.width > 0).map(x => x.top + x.height / 2); return Math.max(...tops) - Math.min(...tops) > 8; })
      .map(e => e.textContent.trim())`);
    t.check('설정의 글씨가 모두 한 줄이다 ' + JSON.stringify(wrapped), wrapped.length === 0);
    await t.shot('settings-on');

    await t.js(`$('startupToggle').click()`);
    await t.sleep(300);
    await t.shot('settings-off');
    t.check('무효화하면 내용은 남고 꺼진다', t.config().startupEnabled === false && t.config().startupCommand.includes('AUTO_'));
    await t.js(`$('settingsClose').click()`);
    await t.js(`select('C')`);
    const ready = await t.waitBuf('C', 'PS ');
    await t.sleep(1500);
    t.check('무효화하면 자동 입력을 하지 않는다', ready && !(await t.buf('C')).includes('AUTO_'));
    await t.shot('disabled-terminal');

    await t.js(`$('settingsBtn').click(); $('startupToggle').click();
      $('startupCommand').value = 'ping -t 127.0.0.1'; $('startupCommand').dispatchEvent(new Event('change'))`);
    await t.js(`$('settingsClose').click()`);
    await t.sleep(300);
    await t.js(`$('resetBtn').click()`);
    t.check('다시 켜고 바꾼 명령이 리셋한 터미널에서 실행된다', await t.waitBuf('C', 'TTL='));
    await t.type('C', '\x03');
    await t.sleep(1500);
    await t.type('C', 'echo ("AFTER_" + "BREAK")\r');
    t.check('Ctrl+C로 멈추면 프롬프트로 돌아온다', await t.waitBuf('C', 'AFTER_BREAK'));
  }
};
