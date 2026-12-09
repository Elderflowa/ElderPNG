const { contextBridge, ipcRenderer } = require('electron');

// Subscribe to a main-process event and hand back an unsubscribe function.
const on = (channel, callback) => {
  const listener = (_, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('api', {
  // Settings / app
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),

  // Characters
  getCharacters: () => ipcRenderer.invoke('get-characters'),
  getCurrentCharacter: () => ipcRenderer.invoke('get-current-character'),
  selectCharacter: (folder) => ipcRenderer.invoke('select-character', folder),
  importCharacter: (sourcePath, displayName, folderName) =>
    ipcRenderer.invoke('import-character', sourcePath, displayName, folderName),
  deleteCharacter: (folder) => ipcRenderer.invoke('delete-character', folder),
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Microphone (main decides state; renderer captures audio when told to)
  startMicrophone: (settings) => ipcRenderer.invoke('start-microphone', settings),
  stopMicrophone: () => ipcRenderer.invoke('stop-microphone'),
  toggleMicrophone: () => ipcRenderer.invoke('toggle-microphone'),
  getMicStatus: () => ipcRenderer.invoke('get-mic-status'),
  publishLevel: (level) => ipcRenderer.send('audio-level', level),

  // Expressions
  setExpression: (expr) => ipcRenderer.invoke('set-expression', expr),

  // OBS overlay
  openOverlayPreview: () => ipcRenderer.invoke('open-overlay-preview'),
  copyOverlayUrl: () => ipcRenderer.invoke('copy-overlay-url'),

  // Events from main
  onCharacterSelected: (cb) => on('character-selected', cb),
  onMicStatus: (cb) => on('mic-status', cb),
  onAnimationsPaused: (cb) => on('animations-paused', cb),
  onExpressionChanged: (cb) => on('expression-changed', cb),
  onStartAudioCapture: (cb) => on('start-audio-capture', cb),
  onStopAudioCapture: (cb) => on('stop-audio-capture', cb),
  onOverlayStatus: (cb) => on('overlay-status', cb),
});
