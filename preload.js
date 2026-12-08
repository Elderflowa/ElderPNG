const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),

  // Characters
  getCharacters: () => ipcRenderer.invoke('get-characters'),
  selectCharacter: (folder) => ipcRenderer.invoke('select-character', folder),
  importCharacter: (sourcePath, displayName, folderName) => ipcRenderer.invoke('import-character', sourcePath, displayName, folderName),
  deleteCharacter: (folder) => ipcRenderer.invoke('delete-character', folder),

  // Microphone
  startMicrophone: (settings) => ipcRenderer.invoke('start-microphone', settings),
  stopMicrophone: () => ipcRenderer.invoke('stop-microphone'),
  toggleMicrophone: () => ipcRenderer.invoke('toggle-microphone'),
  getMicStatus: () => ipcRenderer.invoke('get-mic-status'),

  // Audio level (renderer -> main)
  publishLevel: (level) => ipcRenderer.invoke('publish-level', level),

  // Expressions
  setExpression: (expr) => ipcRenderer.invoke('set-expression', expr),

  // Current character
  getCurrentCharacter: () => ipcRenderer.invoke('get-current-character'),

  // Overlay
  openOverlayPreview: () => ipcRenderer.invoke('open-overlay-preview'),
  copyOverlayUrl: () => ipcRenderer.invoke('copy-overlay-url'),

  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  hideWindow: () => ipcRenderer.invoke('hide-window'),
  maximizeWindow: () => ipcRenderer.invoke('maximize-window'),

  // Dialogs
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Events from main
  onCharacterSelected: (callback) => ipcRenderer.on('character-selected', (_, character) => callback(character)),
  onMicStatus: (callback) => ipcRenderer.on('mic-status', (_, status) => callback(status)),
  onAnimationsPaused: (callback) => ipcRenderer.on('animations-paused', (_, paused) => callback(paused)),
  onExpressionChanged: (callback) => ipcRenderer.on('expression-changed', (_, expr) => callback(expr)),
  onStartAudioCapture: (callback) => ipcRenderer.on('start-audio-capture', (_, settings) => callback(settings)),
  onStopAudioCapture: (callback) => ipcRenderer.on('stop-audio-capture', () => callback()),

  // Remove listeners
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
});