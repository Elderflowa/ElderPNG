const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');

// Initialize settings store (dynamic import for ESM module)
let store;
async function initStore() {
  const Store = (await import('electron-store')).default;
  store = new Store({
    name: 'settings',
    defaults: {
      microphone: {
        deviceId: 'default',
        sensitivity: 1.8,
        threshold: 0.035,
      },
      overlay: {
        port: 17843,
        autoStart: false,
        animationsPaused: false,
      },
      character: {
        selectedFolder: '',
        currentExpression: 'idle',
        expressions: {
          happy: '',
          angry: '',
          sad: '',
          surprised: '',
        },
      },
      window: {
        bounds: { width: 1040, height: 720 },
        minimizedToTray: true,
      },
      hotkeys: {
        toggleMic: 'Ctrl+Shift+M',
        toggleAnimations: 'Ctrl+Shift+A',
        expressionHappy: 'Ctrl+Shift+1',
        expressionAngry: 'Ctrl+Shift+2',
        expressionSad: 'Ctrl+Shift+3',
        expressionSurprised: 'Ctrl+Shift+4',
      },
      theme: 'dark',
    },
  });
  return store;
}

// Character library path
const libraryRoot = path.join(app.getPath('appData'), 'ElderPNG', 'Characters');
const charactersConfigPath = path.join(app.getPath('appData'), 'ElderPNG', 'characters.json');

// Ensure directories exist
if (!fs.existsSync(libraryRoot)) {
  fs.mkdirSync(libraryRoot, { recursive: true });
}

// State
let mainWindow = null;
let overlayServer = null;
let tray = null;
let audioProcessor = null;
let currentCharacter = null;
let isMicActive = false;
let animationsPaused = false;
let currentExpression = 'idle';
let expressionTimeout = null;

// Create main window
function createMainWindow() {
  const bounds = store.get('window.bounds');
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth: 900,
    minHeight: 620,
    x: bounds.x,
    y: bounds.y,
    title: 'ElderPNG',
    backgroundColor: '#101117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    show: false,
    icon: path.join(__dirname, 'assets/icon.png'),
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer/index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting && store.get('window.minimizedToTray')) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('resize', () => {
    if (!mainWindow.isMaximized()) {
      store.set('window.bounds', mainWindow.getBounds());
    }
  });

  mainWindow.on('move', () => {
    if (!mainWindow.isMaximized()) {
      store.set('window.bounds', mainWindow.getBounds());
    }
  });

  return mainWindow;
}

// Create system tray
function createTray() {
  const iconPath = path.join(__dirname, 'assets/icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  icon = icon.resize({ width: 16, height: 16 });

  tray = new Tray(icon);
  tray.setToolTip('ElderPNG');

  const updateTrayMenu = () => {
    const characters = loadCharacters();
    const characterItems = characters.map(c => ({
      label: c.name,
      type: 'radio',
      checked: currentCharacter && c.folder === currentCharacter.folder,
      click: () => selectCharacter(c.folder),
    }));

    const contextMenu = Menu.buildFromTemplate([
      { label: 'Open ElderPNG', click: () => mainWindow?.show() },
      { type: 'separator' },
      { label: 'Switch Character', submenu: characterItems.length > 0 ? characterItems : [{ label: 'No characters', enabled: false }] },
      { type: 'separator' },
      {
        label: isMicActive ? 'Stop Microphone' : 'Start Microphone',
        click: () => toggleMicrophone()
      },
      {
        label: animationsPaused ? 'Resume Animations' : 'Pause Animations',
        click: () => toggleAnimations()
      },
      { type: 'separator' },
      { label: 'Exit', click: () => { app.isQuitting = true; app.quit(); } },
    ]);

    tray.setContextMenu(contextMenu);
  };

  updateTrayMenu();
  tray.on('double-click', () => mainWindow?.show());

  return updateTrayMenu;
}

// Load characters from library
function loadCharacters() {
  try {
    if (!fs.existsSync(charactersConfigPath)) return [];
    const data = fs.readFileSync(charactersConfigPath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

// Save characters to library
function saveCharacters(characters) {
  fs.writeFileSync(charactersConfigPath, JSON.stringify(characters, null, 2));
}

// Select character
function selectCharacter(folder) {
  const characters = loadCharacters();
  const character = characters.find(c => c.folder === folder);
  if (character) {
    currentCharacter = character;
    store.set('character.selectedFolder', folder);
    mainWindow?.webContents.send('character-selected', character);
    createTray(); // Update tray menu
  }
}

// Import character folder
async function importCharacter(sourcePath, displayName, folderName) {
  const characters = loadCharacters();
  const sourceName = path.basename(sourcePath);
  const requested = folderName || sourceName;

  // Sanitize folder name
  const sanitized = requested.replace(/[<>:"/\\|?*]/g, '_');
  const destPath = path.join(libraryRoot, sanitized);

  // Check for conflicts
  if (fs.existsSync(destPath) || characters.some(c => c.folder.toLowerCase() === sanitized.toLowerCase())) {
    throw new Error('That library folder already exists. Choose another folder name.');
  }

  // Copy directory recursively
  fs.mkdirSync(libraryRoot, { recursive: true });
  copyDirectory(sourcePath, destPath);

  const character = {
    name: displayName || sourceName,
    folder: sanitized,
    path: destPath,
  };

  characters.push(character);
  saveCharacters(characters);

  return character;
}

function copyDirectory(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

// Start overlay HTTP + WebSocket server
function startOverlayServer(port = 17843) {
  if (overlayServer) return overlayServer;

  // Create HTTP server
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const pathname = url.pathname;

    try {
      // Character API endpoint
      if (pathname === '/character') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ folder: currentCharacter?.folder || '' }));
        return;
      }

      // Determine file to serve
      let filePath;
      if (pathname.startsWith('/characters/')) {
        // Serve character files from library
        const parts = pathname.split('/').filter(Boolean);
        if (parts.length >= 3) {
          const folder = decodeURIComponent(parts[1]);
          const file = decodeURIComponent(parts[2]);
          // Security: prevent directory traversal
          const safeFolder = path.basename(folder);
          const safeFile = path.basename(file);
          filePath = path.join(libraryRoot, safeFolder, safeFile);
        }
      } else {
        // Serve overlay files from overlay directory
        const file = pathname === '/' ? 'index.html' : pathname.slice(1);
        const safeFile = path.basename(file);
        filePath = path.join(__dirname, 'overlay', safeFile);
      }

      if (!filePath || !fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      // Determine content type
      const ext = path.extname(filePath).toLowerCase();
      const contentTypes = {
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
      const contentType = contentTypes[ext] || 'application/octet-stream';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');

      const data = await fs.promises.readFile(filePath);
      res.end(data);
    } catch (err) {
      console.error('HTTP server error:', err);
      res.statusCode = 500;
      res.end('Internal server error');
    }
  });

  // Attach WebSocket server
  overlayServer = new WebSocketServer({ server });

  overlayServer.on('connection', (ws) => {
    console.log('Overlay client connected');

    // Send initial character data
    if (currentCharacter) {
      ws.send(JSON.stringify({ type: 'character', folder: currentCharacter.folder }));
    }

    ws.on('close', () => {
      console.log('Overlay client disconnected');
    });
  });

  overlayServer.on('error', (err) => {
    console.error('Overlay server error:', err);
  });

  // Start HTTP server
  server.listen(port, '127.0.0.1', () => {
    console.log(`Overlay server running on http://127.0.0.1:${port}`);
    console.log(`WebSocket available at ws://127.0.0.1:${port}`);
  });

  // Store server reference for cleanup
  overlayServer.httpServer = server;

  return overlayServer;
}

// Publish audio level to overlay clients
function publishLevel(level) {
  if (!overlayServer) return;

  const data = JSON.stringify({
    type: 'level',
    level: animationsPaused ? -1 : level,
    expression: currentExpression,
  });

  overlayServer.clients.forEach(client => {
    if (client.readyState === 1) { // OPEN
      client.send(data);
    }
  });
}

// Audio processing using node-ffi or native module would be better,
// but for simplicity we'll spawn a small helper process
function startMicrophone(deviceId, sensitivity, threshold) {
  stopMicrophone();

  // Use a simple approach: spawn a Node script that uses Web Audio API via headless Chrome
  // For now, we'll simulate with a placeholder that the renderer can use
  // In production, you'd use a proper native audio module

  isMicActive = true;
  mainWindow?.webContents.send('mic-status', { active: true });

  // Tell renderer to start audio capture
  mainWindow?.webContents.send('start-audio-capture', { deviceId, sensitivity, threshold });
}

function stopMicrophone() {
  if (!isMicActive) return;

  isMicActive = false;
  mainWindow?.webContents.send('mic-status', { active: false });
  mainWindow?.webContents.send('stop-audio-capture');
  publishLevel(0);
}

function toggleMicrophone() {
  if (isMicActive) {
    stopMicrophone();
  } else {
    const settings = store.get('microphone');
    startMicrophone(settings.deviceId, settings.sensitivity, settings.threshold);
  }
}

function toggleAnimations() {
  animationsPaused = !animationsPaused;
  store.set('overlay.animationsPaused', animationsPaused);
  publishLevel(animationsPaused ? -1 : 0);
  mainWindow?.webContents.send('animations-paused', animationsPaused);
}

function setExpression(expr) {
  currentExpression = expr;
  store.set('character.currentExpression', expr);
  publishLevel(animationsPaused ? -1 : 0); // Trigger re-render with new expression

  // Auto-revert to idle after 2 seconds for momentary expressions
  if (expressionTimeout) clearTimeout(expressionTimeout);
  if (expr !== 'idle') {
    expressionTimeout = setTimeout(() => {
      currentExpression = 'idle';
      store.set('character.currentExpression', 'idle');
      publishLevel(animationsPaused ? -1 : 0);
      mainWindow?.webContents.send('expression-changed', 'idle');
    }, 2000);
  }
  mainWindow?.webContents.send('expression-changed', expr);
}

// Register global hotkeys
function registerHotkeys() {
  const hotkeys = store.get('hotkeys');

  globalShortcut.unregisterAll();

  Object.entries(hotkeys).forEach(([action, accelerator]) => {
    if (!accelerator) return;

    try {
      globalShortcut.register(accelerator, () => {
        switch (action) {
          case 'toggleMic':
            toggleMicrophone();
            break;
          case 'toggleAnimations':
            toggleAnimations();
            break;
          case 'expressionHappy':
            setExpression('happy');
            break;
          case 'expressionAngry':
            setExpression('angry');
            break;
          case 'expressionSad':
            setExpression('sad');
            break;
          case 'expressionSurprised':
            setExpression('surprised');
            break;
        }
      });
    } catch (err) {
      console.error(`Failed to register hotkey ${action}: ${accelerator}`, err);
    }
  });
}

// IPC handlers
ipcMain.handle('get-settings', () => store.store);
ipcMain.handle('set-setting', (_, key, value) => {
  store.set(key, value);
  if (key.startsWith('hotkeys.')) registerHotkeys();
  return true;
});

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Choose a character folder containing PNG state images',
  });
  if (!result.canceled && result.filePaths.length > 0) {
    return result.filePaths[0];
  }
  return null;
});

ipcMain.handle('minimize-window', () => {
  mainWindow?.minimize();
});

ipcMain.handle('hide-window', () => {
  mainWindow?.hide();
});

ipcMain.handle('maximize-window', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.handle('get-characters', () => loadCharacters());
ipcMain.handle('select-character', (_, folder) => selectCharacter(folder));
ipcMain.handle('import-character', async (_, sourcePath, displayName, folderName) => {
  return importCharacter(sourcePath, displayName, folderName);
});
ipcMain.handle('delete-character', async (_, folder) => {
  const characters = loadCharacters();
  const index = characters.findIndex(c => c.folder === folder);
  if (index !== -1) {
    const character = characters[index];
    // Delete folder
    if (fs.existsSync(character.path)) {
      fs.rmSync(character.path, { recursive: true, force: true });
    }
    characters.splice(index, 1);
    saveCharacters(characters);
    if (currentCharacter?.folder === folder) {
      currentCharacter = null;
      store.set('character.selectedFolder', '');
    }
    createTray();
    return true;
  }
  return false;
});

ipcMain.handle('get-audio-devices', async () => {
  // This would need a proper audio device enumeration
  // For now return empty - renderer will use getUserMedia
  return [];
});

ipcMain.handle('start-microphone', (_, settings) => {
  store.set('microphone', settings);
  startMicrophone(settings.deviceId, settings.sensitivity, settings.threshold);
});

ipcMain.handle('stop-microphone', () => {
  stopMicrophone();
});

ipcMain.handle('toggle-microphone', () => {
  toggleMicrophone();
});

ipcMain.handle('get-mic-status', () => ({ active: isMicActive }));

ipcMain.handle('publish-level', (_, level) => {
  publishLevel(level);
});

ipcMain.handle('set-expression', (_, expr) => {
  setExpression(expr);
});

ipcMain.handle('get-current-character', () => currentCharacter);

ipcMain.handle('open-overlay-preview', () => {
  const port = store.get('overlay.port');
  shell.openExternal(`http://127.0.0.1:${port}/overlay.html`);
});

ipcMain.handle('copy-overlay-url', () => {
  const port = store.get('overlay.port');
  const url = `http://127.0.0.1:${port}/overlay.html`;
  require('electron').clipboard.writeText(url);
  return url;
});

// App lifecycle
app.whenReady().then(async () => {
  await initStore();
  createMainWindow();
  const updateTray = createTray();
  startOverlayServer(store.get('overlay.port'));
  registerHotkeys();

  // Load saved character
  const savedFolder = store.get('character.selectedFolder');
  if (savedFolder) {
    selectCharacter(savedFolder);
  }

  // Load animations paused state
  animationsPaused = store.get('overlay.animationsPaused', false);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  globalShortcut.unregisterAll();
  stopMicrophone();
  if (overlayServer) {
    overlayServer.close();
    if (overlayServer.httpServer) {
      overlayServer.httpServer.close();
    }
  }
  if (tray) {
    tray.destroy();
  }
});

// Handle audio level from renderer
ipcMain.on('audio-level', (_, level) => {
  if (!animationsPaused) {
    publishLevel(level);
  }
});

// Handle expression from renderer
ipcMain.on('trigger-expression', (_, expr) => {
  setExpression(expr);
});