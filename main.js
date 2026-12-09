const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, globalShortcut, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');

app.setAppUserModelId('com.elderflowa.elderpng');

// ---------------------------------------------------------------------------
// Settings store
// A tiny JSON store. It replaces `electron-store`, which is ESM-only since v9
// and can't be loaded with require() from this CommonJS main process.
// ---------------------------------------------------------------------------
const DEFAULT_SETTINGS = {
  microphone: { deviceId: 'default', sensitivity: 1.8, threshold: 0.035 },
  overlay: { port: 17843, animationsPaused: false },
  character: { selectedFolder: '', currentExpression: 'idle' },
  window: { bounds: { width: 1120, height: 740 }, minimizedToTray: true },
  hotkeys: {
    toggleMic: 'Ctrl+Shift+M',
    toggleAnimations: 'Ctrl+Shift+A',
    expressionHappy: 'Ctrl+Shift+1',
    expressionAngry: 'Ctrl+Shift+2',
    expressionSad: 'Ctrl+Shift+3',
    expressionSurprised: 'Ctrl+Shift+4',
  },
};

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

function mergeDeep(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? mergeDeep(base[k], v) : v;
  }
  return out;
}

class Store {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), `${name}.json`);
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
    } catch {
      // first run or unreadable file: start from defaults
    }
    this.data = mergeDeep(defaults, isPlainObject(saved) ? saved : {});
    this.timer = null;
  }

  get store() {
    return this.data;
  }

  get(key, fallback) {
    let node = this.data;
    for (const part of key.split('.')) {
      if (node == null || typeof node !== 'object' || !(part in node)) return fallback;
      node = node[part];
    }
    return node;
  }

  set(key, value) {
    const parts = key.split('.');
    let node = this.data;
    for (const part of parts.slice(0, -1)) {
      if (!isPlainObject(node[part])) node[part] = {};
      node = node[part];
    }
    node[parts[parts.length - 1]] = value;
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('Failed to save settings:', err);
    }
  }
}

// ---------------------------------------------------------------------------
// Single instance: closing the window only hides it to the tray, so launching
// the app again would otherwise crash trying to bind the overlay port twice.
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  start();
}

function start() {
  const store = new Store('settings', DEFAULT_SETTINGS);

  const dataRoot = path.join(app.getPath('appData'), 'ElderPNG');
  const libraryRoot = path.join(dataRoot, 'Characters');
  const charactersConfigPath = path.join(dataRoot, 'characters.json');
  fs.mkdirSync(libraryRoot, { recursive: true });

  const STATE_FILES = ['idle', 'talking', 'idle-blink', 'talking-blink', 'happy', 'angry', 'sad', 'surprised'];

  // State
  let mainWindow = null;
  let tray = null;
  let wss = null;
  let httpServer = null;
  let overlayStatus = { ok: false, port: store.get('overlay.port'), error: null };
  let currentCharacter = null;
  let isMicActive = false;
  let animationsPaused = store.get('overlay.animationsPaused', false);
  let currentExpression = 'idle';
  let lastLevel = 0;
  let expressionTimeout = null;

  const sendToRenderer = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };

  // -------------------------------------------------------------------------
  // Window
  // -------------------------------------------------------------------------
  function createMainWindow() {
    const bounds = store.get('window.bounds');
    mainWindow = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      minWidth: 900,
      minHeight: 620,
      title: 'ElderPNG',
      backgroundColor: '#0f1015',
      autoHideMenuBar: true,
      show: false,
      icon: path.join(__dirname, 'assets/icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // The mic is analysed in this window. Keep it running while the window
        // is hidden to the tray, and let AudioContext start without a click
        // (the mic can be toggled by a global hotkey).
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });

    mainWindow.loadFile(path.join(__dirname, 'renderer/index.html'));
    mainWindow.once('ready-to-show', () => mainWindow.show());

    mainWindow.on('close', (e) => {
      if (!app.isQuitting && store.get('window.minimizedToTray')) {
        e.preventDefault();
        mainWindow.hide();
      }
    });

    const saveBounds = () => {
      if (!mainWindow.isMaximized() && !mainWindow.isMinimized()) {
        store.set('window.bounds', mainWindow.getBounds());
      }
    };
    mainWindow.on('resize', saveBounds);
    mainWindow.on('move', saveBounds);
  }

  function showMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return createMainWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  app.on('second-instance', showMainWindow);

  // -------------------------------------------------------------------------
  // Characters
  // -------------------------------------------------------------------------
  function loadCharacters() {
    let list = [];
    try {
      list = JSON.parse(fs.readFileSync(charactersConfigPath, 'utf-8'));
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];
    // Older versions stored entries without a `path`, and the stored path can go stale
    // if the data folder moves. A character always lives at <library>/<folder>, so derive it.
    return list
      .filter((c) => c && typeof c.folder === 'string' && c.folder)
      .map((c) => {
        const charPath = path.join(libraryRoot, c.folder);
        return {
          name: c.name || c.folder,
          folder: c.folder,
          path: charPath,
          // Report which state images each character actually has.
          states: STATE_FILES.filter((s) => fs.existsSync(path.join(charPath, `${s}.png`))),
        };
      });
  }

  function saveCharacters(characters) {
    const plain = characters.map(({ name, folder, path: p }) => ({ name, folder, path: p }));
    fs.mkdirSync(dataRoot, { recursive: true });
    fs.writeFileSync(charactersConfigPath, JSON.stringify(plain, null, 2));
  }

  function selectCharacter(folder) {
    const character = loadCharacters().find((c) => c.folder === folder);
    if (!character) return null;
    currentCharacter = character;
    store.set('character.selectedFolder', folder);
    broadcast({ type: 'character', folder });
    sendToRenderer('character-selected', character);
    updateTrayMenu();
    return character;
  }

  function copyDirectory(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path.join(src, entry.name);
      const to = path.join(dst, entry.name);
      if (entry.isDirectory()) copyDirectory(from, to);
      else if (entry.isFile()) fs.copyFileSync(from, to);
    }
  }

  function importCharacter(sourcePath, displayName, folderName) {
    if (!sourcePath || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
      throw new Error('That folder could not be found.');
    }
    if (!fs.existsSync(path.join(sourcePath, 'idle.png'))) {
      throw new Error('This folder has no idle.png. Every character needs at least idle.png and talking.png.');
    }

    const characters = loadCharacters();
    const sourceName = path.basename(sourcePath);
    const sanitized = (folderName || sourceName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/^\.+/, '');
    if (!sanitized) throw new Error('Choose a valid library folder name.');

    const destPath = path.join(libraryRoot, sanitized);
    if (fs.existsSync(destPath) || characters.some((c) => c.folder.toLowerCase() === sanitized.toLowerCase())) {
      throw new Error('That library folder already exists. Choose another folder name.');
    }

    copyDirectory(sourcePath, destPath);
    const character = { name: (displayName || sourceName).trim(), folder: sanitized, path: destPath };
    saveCharacters([...characters, character]);
    return character;
  }

  function deleteCharacter(folder) {
    const characters = loadCharacters();
    const target = characters.find((c) => c.folder === folder);
    if (!target) return false;

    // Only ever delete inside the library.
    const resolved = path.resolve(target.path);
    if (path.dirname(resolved) === path.resolve(libraryRoot)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
    saveCharacters(characters.filter((c) => c.folder !== folder));

    if (currentCharacter?.folder === folder) {
      currentCharacter = null;
      store.set('character.selectedFolder', '');
      broadcast({ type: 'character', folder: '' });
      sendToRenderer('character-selected', null);
    }
    updateTrayMenu();
    return true;
  }

  // -------------------------------------------------------------------------
  // Overlay server (HTTP + WebSocket) for the OBS browser source
  // -------------------------------------------------------------------------
  const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.webp': 'image/webp',
  };

  function resolveRequestFile(pathname) {
    if (pathname.startsWith('/characters/')) {
      const parts = pathname.split('/').filter(Boolean);
      if (parts.length !== 3) return null;
      return path.join(libraryRoot, path.basename(decodeURIComponent(parts[1])), path.basename(decodeURIComponent(parts[2])));
    }
    // "/" and "/overlay.html" both serve the overlay page.
    if (pathname === '/' || pathname === '/overlay.html') return path.join(__dirname, 'overlay', 'index.html');
    return path.join(__dirname, 'overlay', path.basename(decodeURIComponent(pathname)));
  }

  function startOverlayServer(port) {
    overlayStatus = { ok: false, port, error: null };

    httpServer = http.createServer(async (req, res) => {
      try {
        const { pathname } = new URL(req.url, `http://127.0.0.1:${port}`);
        res.setHeader('Cache-Control', 'no-store');

        if (pathname === '/character') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ folder: currentCharacter?.folder || '' }));
          return;
        }

        const filePath = resolveRequestFile(pathname);
        if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }

        res.setHeader('Content-Type', CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
        res.end(await fs.promises.readFile(filePath));
      } catch (err) {
        console.error('Overlay HTTP error:', err);
        res.statusCode = 500;
        res.end('Internal server error');
      }
    });

    // Without this, a port clash is an uncaught exception that kills the app.
    httpServer.on('error', (err) => {
      console.error('Overlay server error:', err);
      overlayStatus = {
        ok: false,
        port,
        error: err.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program.` : err.message,
      };
      sendToRenderer('overlay-status', overlayStatus);
    });

    httpServer.listen(port, '127.0.0.1', () => {
      overlayStatus = { ok: true, port, error: null };
      sendToRenderer('overlay-status', overlayStatus);
      console.log(`Overlay server running on http://127.0.0.1:${port}`);
    });

    wss = new WebSocketServer({ server: httpServer });
    wss.on('error', () => {});
    wss.on('connection', (ws) => {
      ws.send(JSON.stringify(stateMessage()));
    });
  }

  function stateMessage() {
    return {
      type: 'state',
      folder: currentCharacter?.folder || '',
      level: lastLevel,
      expression: currentExpression,
      paused: animationsPaused,
    };
  }

  function broadcast(message) {
    if (!wss) return;
    const data = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(data);
    }
  }

  function publishLevel(level) {
    lastLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    broadcast({ type: 'level', level: lastLevel });
  }

  // -------------------------------------------------------------------------
  // Microphone / animation / expression state
  // The renderer owns the actual audio capture; main tracks state and tells
  // the renderer when to start or stop (so buttons, tray and hotkeys all work).
  // -------------------------------------------------------------------------
  function startMicrophone() {
    isMicActive = true;
    sendToRenderer('mic-status', { active: true });
    sendToRenderer('start-audio-capture', store.get('microphone'));
    updateTrayMenu();
  }

  function stopMicrophone() {
    if (!isMicActive) return;
    isMicActive = false;
    sendToRenderer('mic-status', { active: false });
    sendToRenderer('stop-audio-capture');
    publishLevel(0);
    updateTrayMenu();
  }

  function toggleMicrophone() {
    if (isMicActive) stopMicrophone();
    else startMicrophone();
  }

  function setAnimationsPaused(paused) {
    animationsPaused = !!paused;
    store.set('overlay.animationsPaused', animationsPaused);
    broadcast({ type: 'paused', paused: animationsPaused });
    sendToRenderer('animations-paused', animationsPaused);
    updateTrayMenu();
  }

  function setExpression(expr) {
    currentExpression = expr || 'idle';
    store.set('character.currentExpression', currentExpression);
    broadcast({ type: 'expression', expression: currentExpression });
    sendToRenderer('expression-changed', currentExpression);

    clearTimeout(expressionTimeout);
    if (currentExpression !== 'idle') {
      expressionTimeout = setTimeout(() => setExpression('idle'), 2000);
    }
  }

  // -------------------------------------------------------------------------
  // Tray + hotkeys
  // -------------------------------------------------------------------------
  function createTray() {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets/icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(icon);
    tray.setToolTip('ElderPNG');
    tray.on('double-click', showMainWindow);
    updateTrayMenu();
  }

  function updateTrayMenu() {
    if (!tray || tray.isDestroyed()) return;
    const characterItems = loadCharacters().map((c) => ({
      label: c.name,
      type: 'radio',
      checked: currentCharacter?.folder === c.folder,
      click: () => selectCharacter(c.folder),
    }));

    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open ElderPNG', click: showMainWindow },
        { type: 'separator' },
        { label: 'Switch Character', submenu: characterItems.length ? characterItems : [{ label: 'No characters', enabled: false }] },
        { type: 'separator' },
        { label: isMicActive ? 'Stop Microphone' : 'Start Microphone', click: toggleMicrophone },
        { label: animationsPaused ? 'Resume Animations' : 'Pause Animations', click: () => setAnimationsPaused(!animationsPaused) },
        { type: 'separator' },
        { label: 'Exit', click: () => { app.isQuitting = true; app.quit(); } },
      ])
    );
  }

  function registerHotkeys() {
    globalShortcut.unregisterAll();
    const actions = {
      toggleMic: toggleMicrophone,
      toggleAnimations: () => setAnimationsPaused(!animationsPaused),
      expressionHappy: () => setExpression('happy'),
      expressionAngry: () => setExpression('angry'),
      expressionSad: () => setExpression('sad'),
      expressionSurprised: () => setExpression('surprised'),
    };
    for (const [action, accelerator] of Object.entries(store.get('hotkeys'))) {
      if (!accelerator || !actions[action]) continue;
      try {
        if (!globalShortcut.register(accelerator, actions[action])) {
          console.warn(`Hotkey ${accelerator} (${action}) is already taken by another program.`);
        }
      } catch (err) {
        console.error(`Failed to register hotkey ${action}: ${accelerator}`, err);
      }
    }
  }

  // -------------------------------------------------------------------------
  // IPC
  // -------------------------------------------------------------------------
  ipcMain.handle('get-settings', () => store.store);
  ipcMain.handle('set-setting', (_, key, value) => {
    if (key === 'overlay.animationsPaused') {
      setAnimationsPaused(value);
      return true;
    }
    store.set(key, value);
    if (key.startsWith('hotkeys')) registerHotkeys();
    return true;
  });
  ipcMain.handle('get-app-info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    overlay: overlayStatus,
    micActive: isMicActive,
    expression: currentExpression,
  }));

  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Choose a character folder containing PNG state images',
    });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  });

  ipcMain.handle('get-characters', () => loadCharacters());
  ipcMain.handle('get-current-character', () => currentCharacter);
  ipcMain.handle('select-character', (_, folder) => selectCharacter(folder));
  ipcMain.handle('import-character', (_, sourcePath, displayName, folderName) => {
    const character = importCharacter(sourcePath, displayName, folderName);
    updateTrayMenu();
    return character;
  });
  ipcMain.handle('delete-character', (_, folder) => deleteCharacter(folder));

  ipcMain.handle('start-microphone', (_, settings) => {
    if (settings) store.set('microphone', settings);
    startMicrophone();
  });
  ipcMain.handle('stop-microphone', () => stopMicrophone());
  ipcMain.handle('toggle-microphone', () => toggleMicrophone());
  ipcMain.handle('get-mic-status', () => ({ active: isMicActive }));

  ipcMain.handle('set-expression', (_, expr) => setExpression(expr));

  ipcMain.handle('open-overlay-preview', () => shell.openExternal(`http://127.0.0.1:${overlayStatus.port}/overlay.html`));
  ipcMain.handle('copy-overlay-url', () => {
    const url = `http://127.0.0.1:${overlayStatus.port}/overlay.html`;
    clipboard.writeText(url);
    return url;
  });

  // High-frequency, fire-and-forget.
  ipcMain.on('audio-level', (_, level) => {
    if (isMicActive) publishLevel(level);
  });

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createMainWindow();
    createTray();
    startOverlayServer(store.get('overlay.port'));
    registerHotkeys();

    const savedFolder = store.get('character.selectedFolder');
    if (savedFolder) selectCharacter(savedFolder);

    app.on('activate', showMainWindow);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    globalShortcut.unregisterAll();
    store.flush();
    wss?.close();
    httpServer?.close();
    tray?.destroy();
  });
}
