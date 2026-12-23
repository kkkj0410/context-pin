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
  ptyWrite: data => ipcRenderer.send('pty-write', data),
  ptyResize: (cols, rows) => ipcRenderer.send('pty-resize', cols, rows),
  onPtyData: fn => ipcRenderer.on('pty-data', (_e, d) => fn(d)),
  onPtyExit: fn => ipcRenderer.on('pty-exit', () => fn()),

  groupCreate: name => call('group-create', name),
  read: (group, rel) => call('read', group, rel),
  write: (group, rel, content) => call('write', group, rel, content),
  openFile: (group, rel) => call('open-file', group, rel),
  openFolder: group => call('open-folder', group),

  setTheme: t => call('set-theme', t),
  setLocked: v => call('set-locked', v),
  snapRight: () => call('snap-right'),
  setCollapsed: v => call('set-collapsed', v),
  winMaximize: () => call('win-maximize'),
  winClose: () => call('win-close'),
  onMaximized: fn => ipcRenderer.on('maximized', (_e, v) => fn(v)),
  setPassthrough: v => call('set-passthrough', v),
  onCollapsed: fn => ipcRenderer.on('collapsed', (_e, v) => fn(v)),
  onPassthrough: fn => ipcRenderer.on('passthrough', (_e, v) => fn(v)),
  groupDelete: name => call('group-delete', name),
  quit: () => call('quit'),
  onLocked: fn => ipcRenderer.on('locked', (_e, v) => fn(v)),
  setOpacity: v => call('set-opacity', v),
  setSettings: s => call('set-settings', s),
  onGroupsChanged: fn => ipcRenderer.on('groups-changed', () => fn()),
  onAutoSelected: fn => ipcRenderer.on('auto-selected', (_e, m) => fn(m))
});
