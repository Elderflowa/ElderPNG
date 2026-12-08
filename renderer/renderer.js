// ElderPNG Renderer Process
import { api } from './api.js';

// State
let characters = [];
let selectedCharacter = null;
let audioContext = null;
let analyser = null;
let mediaStream = null;
let animationFrameId = null;
let micSettings = { sensitivity: 1.8, threshold: 0.035 };
let isCapturing = false;

// DOM Elements
const characterList = document.getElementById('characterList');
const importModal = document.getElementById('importModal');
const importBtn = document.getElementById('importBtn');
const importModalClose = document.getElementById('importModalClose');
const importCancel = document.getElementById('importCancel');
const importConfirm = document.getElementById('importConfirm');
const browseBtn = document.getElementById('browseBtn');
const sourcePath = document.getElementById('sourcePath');
const characterName = document.getElementById('characterName');
const folderName = document.getElementById('folderName');
const importHint = document.getElementById('importHint');

const micSelect = document.getElementById('micSelect');
const startMicBtn = document.getElementById('startMicBtn');
const stopMicBtn = document.getElementById('stopMicBtn');
const sensitivity = document.getElementById('sensitivity');
const sensValue = document.getElementById('sensValue');
const threshold = document.getElementById('threshold');
const threshValue = document.getElementById('threshValue');
const pauseAnimations = document.getElementById('pauseAnimations');

const overlayUrl = document.getElementById('overlayUrl');
const copyUrlBtn = document.getElementById('copyUrlBtn');
const openOverlayBtn = document.getElementById('openOverlayBtn');

const previewContainer = document.getElementById('previewContainer');
const previewFrame = document.getElementById('previewFrame');
const previewPlaceholder = document.getElementById('previewPlaceholder');

const statusIndicator = document.getElementById('statusIndicator');
const statusText = statusIndicator.querySelector('.text');
const statusDot = statusIndicator.querySelector('.dot');
const statusBar = document.getElementById('statusBar');

const minimizeBtn = document.getElementById('minimizeBtn');
const closeBtn = document.getElementById('closeBtn');

const titleBar = document.getElementById('titleBar');

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  await loadCharacters();
  setupEventListeners();
  setupWindowControls();
  updateOverlayUrl();
});

// Load settings from main
async function loadSettings() {
  const settings = await api.getSettings();
  micSettings.sensitivity = settings.microphone?.sensitivity ?? 1.8;
  micSettings.threshold = settings.microphone?.threshold ?? 0.035;

  sensitivity.value = micSettings.sensitivity;
  sensValue.textContent = micSettings.sensitivity.toFixed(2);
  threshold.value = micSettings.threshold;
  threshValue.textContent = micSettings.threshold.toFixed(3);

  const paused = settings.overlay?.animationsPaused ?? false;
  pauseAnimations.checked = paused;
}

// Load character library
async function loadCharacters() {
  try {
    characters = await api.getCharacters();
    renderCharacterList();

    // Load saved selection
    const saved = await api.getCurrentCharacter();
    if (saved) {
      selectedCharacter = saved;
      updateCharacterSelection(saved.folder);
      loadPreview(saved.folder);
    }
  } catch (err) {
    console.error('Failed to load characters:', err);
    setStatus('Failed to load characters', 'error');
  }
}

// Render character list
function renderCharacterList() {
  characterList.innerHTML = '';

  if (characters.length === 0) {
    characterList.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="6" width="52" height="52" rx="8" fill="none" stroke="currentColor" stroke-width="2"/>
          <path d="M18 22 L28 32 L46 14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <p>No characters imported yet. Click "Import Character" to add your first PNGtuber character.</p>
        <button class="btn btn-primary" onclick="document.getElementById('importBtn').click()">Import Character</button>
      </div>
    `;
    return;
  }

  characters.forEach(char => {
    const item = document.createElement('div');
    item.className = 'character-item' + (selectedCharacter?.folder === char.folder ? ' active' : '');
    item.dataset.folder = char.folder;

    // Try to load idle.png as thumbnail
    const thumbnailUrl = `/characters/${encodeURIComponent(char.folder)}/idle.png`;

    item.innerHTML = `
      <div class="character-avatar">
        <img src="${thumbnailUrl}" alt="${char.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
        <div class="placeholder" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;">🎭</div>
      </div>
      <div class="character-info">
        <div class="character-name">${escapeHtml(char.name)}</div>
        <div class="character-folder">${escapeHtml(char.folder)}</div>
      </div>
      <div class="character-actions">
        <button class="btn-icon delete" title="Delete character" data-folder="${char.folder}">🗑</button>
      </div>
    `;

    item.addEventListener('click', (e) => {
      if (!e.target.closest('.character-actions')) {
        selectCharacter(char.folder);
      }
    });

    item.querySelector('.delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteCharacter(char.folder);
    });

    characterList.appendChild(item);
  });
}

// Select character
async function selectCharacter(folder) {
  try {
    await api.selectCharacter(folder);
    const char = characters.find(c => c.folder === folder);
    if (char) {
      selectedCharacter = char;
      updateCharacterSelection(folder);
      loadPreview(folder);
      setStatus(`Active character: ${char.name}`, 'success');
    }
  } catch (err) {
    console.error('Failed to select character:', err);
    setStatus('Failed to select character', 'error');
  }
}

function updateCharacterSelection(folder) {
  document.querySelectorAll('.character-item').forEach(item => {
    item.classList.toggle('active', item.dataset.folder === folder);
  });
}

// Load preview in iframe
function loadPreview(folder) {
  const port = 17843; // Default port, could be from settings
  const url = `http://127.0.0.1:${port}/overlay.html?folder=${encodeURIComponent(folder)}`;

  previewFrame.src = url;
  previewFrame.style.display = 'block';
  previewPlaceholder.style.display = 'none';
}

// Import character
importBtn.addEventListener('click', () => {
  sourcePath.value = '';
  characterName.value = '';
  folderName.value = '';
  importHint.textContent = 'Your original folder is left untouched. Files are copied into ElderPNG\'s library.';
  importHint.style.color = '';
  importConfirm.disabled = true;
  importModal.classList.add('open');
});

function closeImportModal() {
  importModal.classList.remove('open');
}

importModalClose.addEventListener('click', closeImportModal);
importCancel.addEventListener('click', closeImportModal);

importModal.addEventListener('click', (e) => {
  if (e.target === importModal) closeImportModal();
});

// Browse for folder
browseBtn.addEventListener('click', async () => {
  // We need to use the main process to open folder dialog
  const result = await api.setSetting('__browse_folder__', true);
  // The actual folder selection will come via a custom event
});

// We'll handle folder selection via a custom IPC
// For now, let's add a listener for the folder selection
window.addEventListener('message', async (event) => {
  if (event.data.type === 'folder-selected') {
    sourcePath.value = event.data.path;
    if (!characterName.value) {
      characterName.value = event.data.path.split('\\').pop().split('/').pop();
    }
    if (!folderName.value) {
      folderName.value = event.data.path.split('\\').pop().split('/').pop();
    }
    importHint.textContent = 'Ready to import. Review settings and click "Copy into Library".';
    importHint.style.color = 'var(--success)';
    importConfirm.disabled = false;
  }
});

// Actually, we need to use the main process dialog
// Let's use the preload API to request folder selection
browseBtn.addEventListener('click', async () => {
  // We'll send a message to main to open dialog
  // For now, use a workaround - we'll implement this in the main process IPC
  // The preload doesn't expose dialog, so we need to add it
  try {
    // This will be handled by a custom IPC we'll add
    const result = await window.electronAPI?.selectFolder?.();
    if (result) {
      sourcePath.value = result;
      if (!characterName.value) {
        characterName.value = result.split('\\').pop().split('/').pop();
      }
      if (!folderName.value) {
        folderName.value = result.split('\\').pop().split('/').pop();
      }
      importHint.textContent = 'Ready to import. Review settings and click "Copy into Library".';
      importHint.style.color = 'var(--success)';
      importConfirm.disabled = false;
    }
  } catch (err) {
    console.error('Folder select error:', err);
  }
});

// We need to add the selectFolder to preload. Let me do that by updating the preload.
// For now, let's add a simple IPC call
importConfirm.addEventListener('click', async () => {
  if (!sourcePath.value) return;

  importConfirm.disabled = true;
  importConfirm.textContent = 'Importing...';

  try {
    const character = await api.importCharacter(
      sourcePath.value,
      characterName.value,
      folderName.value
    );

    closeImportModal();
    await loadCharacters();
    selectCharacter(character.folder);
    setStatus(`Imported ${character.name} successfully!`, 'success');
  } catch (err) {
    console.error('Import failed:', err);
    importHint.textContent = `Error: ${err.message}`;
    importHint.style.color = 'var(--danger)';
    importConfirm.disabled = false;
    importConfirm.textContent = 'Copy into Library';
  }
});

// Delete character
async function deleteCharacter(folder) {
  if (!confirm('Delete this character from the library? This cannot be undone.')) return;

  try {
    await api.deleteCharacter(folder);
    await loadCharacters();
    setStatus('Character deleted', 'success');
  } catch (err) {
    console.error('Delete failed:', err);
    setStatus('Failed to delete character', 'error');
  }
}

// Microphone handling
async function loadAudioDevices() {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;

    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter(d => d.kind === 'audioinput');

    micSelect.innerHTML = audioInputs.map(d =>
      `<option value="${d.deviceId}">${d.label || `Microphone ${audioInputs.indexOf(d) + 1}`}</option>`
    ).join('');

    // Restore saved device
    const settings = await api.getSettings();
    if (settings.microphone?.deviceId && micSelect.querySelector(`option[value="${settings.microphone.deviceId}"]`)) {
      micSelect.value = settings.microphone.deviceId;
    }
  } catch (err) {
    console.error('Failed to enumerate audio devices:', err);
  }
}

startMicBtn.addEventListener('click', async () => {
  await startMicrophone();
});

stopMicBtn.addEventListener('click', async () => {
  await stopMicrophone();
});

async function startMicrophone() {
  try {
    startMicBtn.disabled = true;
    startMicBtn.textContent = 'Starting...';

    const settings = {
      deviceId: micSelect.value || 'default',
      sensitivity: parseFloat(sensitivity.value),
      threshold: parseFloat(threshold.value),
    };

    micSettings = settings;
    await api.setSetting('microphone', settings);

    // Request microphone access
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: settings.deviceId !== 'default' ? { exact: settings.deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    // Set up audio analysis
    audioContext = new AudioContext();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.3;

    const source = audioContext.createMediaStreamSource(mediaStream);
    source.connect(analyser);

    isCapturing = true;
    startMicBtn.disabled = true;
    stopMicBtn.disabled = false;
    startMicBtn.textContent = 'Start Microphone';

    statusIndicator.classList.add('recording');
    statusIndicator.classList.remove('connected');
    statusText.textContent = 'Recording';
    setStatus('Microphone active. OBS overlay is receiving audio levels.', 'success');

    // Start audio level detection loop
    detectAudioLevel();
  } catch (err) {
    console.error('Microphone error:', err);
    startMicBtn.disabled = false;
    startMicBtn.textContent = 'Start Microphone';
    setStatus(`Microphone error: ${err.message}`, 'error');
  }
}

async function stopMicrophone() {
  isCapturing = false;

  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }

  if (audioContext) {
    await audioContext.close();
    audioContext = null;
    analyser = null;
  }

  startMicBtn.disabled = false;
  stopMicBtn.disabled = true;

  statusIndicator.classList.remove('recording', 'connected');
  statusText.textContent = 'Ready';
  setStatus('Microphone stopped.', 'success');

  await api.stopMicrophone();
  api.publishLevel(0);
}

function detectAudioLevel() {
  if (!isCapturing || !analyser) return;

  const buffer = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(buffer);

  // Calculate RMS
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    const x = (buffer[i] - 128) / 128;
    sum += x * x;
  }
  const rms = Math.sqrt(sum / buffer.length);

  // Apply sensitivity and threshold
  let level = Math.max(0, (rms * micSettings.sensitivity - micSettings.threshold) * 10);
  level = Math.min(1, level);

  // Smooth the level
  if (!detectAudioLevel.lastLevel) detectAudioLevel.lastLevel = 0;
  if (level > detectAudioLevel.lastLevel) {
    detectAudioLevel.lastLevel = detectAudioLevel.lastLevel + (level - detectAudioLevel.lastLevel) * 0.6;
  } else {
    detectAudioLevel.lastLevel = detectAudioLevel.lastLevel + (level - detectAudioLevel.lastLevel) * 0.15;
  }

  // Send to main process for overlay
  api.publishLevel(detectAudioLevel.lastLevel);

  animationFrameId = requestAnimationFrame(detectAudioLevel);
}

// Sensitivity / Threshold sliders
sensitivity.addEventListener('input', (e) => {
  sensValue.textContent = parseFloat(e.target.value).toFixed(2);
});

threshold.addEventListener('input', (e) => {
  threshValue.textContent = parseFloat(e.target.value).toFixed(3);
});

// Update settings when sliders change
[sensitivity, threshold].forEach(input => {
  input.addEventListener('change', async () => {
    const settings = {
      deviceId: micSelect.value || 'default',
      sensitivity: parseFloat(sensitivity.value),
      threshold: parseFloat(threshold.value),
    };
    await api.setSetting('microphone', settings);
    micSettings = settings;
  });
});

// Pause animations
pauseAnimations.addEventListener('change', async (e) => {
  await api.setSetting('overlay.animationsPaused', e.target.checked);
});

// Overlay URL
function updateOverlayUrl() {
  const port = 17843; // Could be from settings
  overlayUrl.value = `http://127.0.0.1:${port}/overlay.html`;
}

copyUrlBtn.addEventListener('click', async () => {
  const url = await api.copyOverlayUrl();
  setStatus('Overlay URL copied to clipboard', 'success');
});

openOverlayBtn.addEventListener('click', async () => {
  await api.openOverlayPreview();
});

// Window controls
function setupWindowControls() {
  minimizeBtn.addEventListener('click', () => {
    api.setSetting('window.minimizedToTray', true);
    window.electronAPI?.minimizeWindow?.();
  });

  closeBtn.addEventListener('click', () => {
    window.electronAPI?.hideWindow?.();
  });
}

// Double-click title bar to maximize
titleBar.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.window-controls') && !e.target.closest('.status-indicator')) {
    window.electronAPI?.maximizeWindow?.();
  }
});

// Status helpers
function setStatus(message, type = 'info') {
  statusBar.textContent = message;
  statusBar.style.color = type === 'error' ? 'var(--danger)' : type === 'success' ? 'var(--success)' : 'var(--green)';

  // Clear after 5 seconds for non-error messages
  if (type !== 'error') {
    clearTimeout(setStatus.timeout);
    setStatus.timeout = setTimeout(() => {
      statusBar.textContent = 'Ready. Import a character folder to get started.';
      statusBar.style.color = 'var(--green)';
    }, 5000);
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Listen for events from main process
api.onCharacterSelected((character) => {
  selectedCharacter = character;
  updateCharacterSelection(character.folder);
  loadPreview(character.folder);
});

api.onMicStatus((status) => {
  if (status.active) {
    statusIndicator.classList.add('recording');
    statusText.textContent = 'Recording';
  } else {
    statusIndicator.classList.remove('recording', 'connected');
    statusText.textContent = 'Ready';
  }
});

api.onAnimationsPaused((paused) => {
  pauseAnimations.checked = paused;
});

api.onExpressionChanged((expr) => {
  console.log('Expression changed:', expr);
});

// Handle window minimize/hide from main
window.electronAPI = {
  minimizeWindow: () => api.setSetting('__minimize__', true),
  hideWindow: () => api.setSetting('__hide__', true),
  maximizeWindow: () => api.setSetting('__maximize__', true),
};

// Expose folder selection to main
window.addEventListener('folder-selected', (e) => {
  if (e.detail) {
    sourcePath.value = e.detail;
    if (!characterName.value) {
      characterName.value = e.detail.split('\\').pop().split('/').pop();
    }
    if (!folderName.value) {
      folderName.value = e.detail.split('\\').pop().split('/').pop();
    }
    importHint.textContent = 'Ready to import. Review settings and click "Copy into Library".';
    importHint.style.color = 'var(--success)';
    importConfirm.disabled = false;
  }
});

// Load audio devices on startup
loadAudioDevices();