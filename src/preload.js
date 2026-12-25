const { contextBridge, ipcRenderer } = require('electron');

const call = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('cp', {
  state: () => call('state'),
  chooseRoot: () => call('choose-root'),
  select: name => call('select', name),
  restore: () => call('restore'),
  sessionStart: (cols, rows) => call('session-start', cols, rows),
  // key: 그룹 이름, '' = 그룹 없음. 그룹마다 터미널이 따로 있다.
  ptyWrite: (key, data) => ipcRenderer.send('pty-write', key, data),
  ptyResize: (key, cols, rows) => ipcRenderer.send('pty-resize', key, cols, rows),
  pasteImage: () => call('paste-image'),   // 클립보드 사진의 파일 경로, 없으면 null
  onPtyData: fn => ipcRenderer.on('pty-data', (_e, m) => fn(m)),
  onPtyExit: fn => ipcRenderer.on('pty-exit', (_e, m) => fn(m)),

  groupCreate: name => call('group-create', name),
  read: (group, rel) => call('read', group, rel),
  write: (group, rel, content) => call('write', group, rel, content),
  openFile: (group, rel) => call('open-file', group, rel),
  openFolder: group => call('open-folder', group),

  setTheme: t => call('set-theme', t),
  setLocked: v => call('set-locked', v),
  snapRight: () => call('snap-right'),
  setCollapsed: v => call('set-collapsed', v),
  winClose: () => call('win-close'),
  onCollapsed: fn => ipcRenderer.on('collapsed', (_e, v) => fn(v)),
  groupDelete: name => call('group-delete', name),
  onLocked: fn => ipcRenderer.on('locked', (_e, v) => fn(v)),
  setOpacity: v => call('set-opacity', v),
  setSettings: s => call('set-settings', s),
  onGroupsChanged: fn => ipcRenderer.on('groups-changed', () => fn()),
  onAutoSelected: fn => ipcRenderer.on('auto-selected', (_e, m) => fn(m))
});
