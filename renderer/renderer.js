// ElderPNG renderer. Owns the UI and the microphone analysis; the main
// process owns state, the OBS overlay server and the tray.
(() => {
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  // Meter scale: a signal of this strength (after sensitivity) fills the bar.
  const METER_MAX = 0.25;
  // Keep "talking" on for a moment after the signal drops so it doesn't flicker between words.
  const HOLD_MS = 150;
  const TOTAL_STATES = 8;

  const el = {
    characterList: $('characterList'),
    activeName: $('activeName'),
    activeMeta: $('activeMeta'),
    versionLabel: $('versionLabel'),
    micPill: $('micPill'),
    micPillText: $('micPillText'),
    micSelect: $('micSelect'),
    micToggleBtn: $('micToggleBtn'),
    meter: $('meter'),
    meterFill: $('meterFill'),
    meterMarker: $('meterMarker'),
    sensitivity: $('sensitivity'),
    sensValue: $('sensValue'),
    threshold: $('threshold'),
    threshValue: $('threshValue'),
    pauseAnimations: $('pauseAnimations'),
    overlayUrl: $('overlayUrl'),
    overlayError: $('overlayError'),
    copyUrlBtn: $('copyUrlBtn'),
    openOverlayBtn: $('openOverlayBtn'),
    previewFrame: $('previewFrame'),
    previewPlaceholder: $('previewPlaceholder'),
    previewMessage: $('previewMessage'),
    exprButtons: [...document.querySelectorAll('.expr-btn')],
    toasts: $('toasts'),
    importBtn: $('importBtn'),
    importModal: $('importModal'),
    importModalClose: $('importModalClose'),
    importCancel: $('importCancel'),
    importConfirm: $('importConfirm'),
    browseBtn: $('browseBtn'),
    sourcePath: $('sourcePath'),
    characterName: $('characterName'),
    folderName: $('folderName'),
    importHint: $('importHint'),
  };

  let characters = [];
  let selected = null;
  let micActive = false;
  let overlay = { ok: false, port: 17843, error: null };

  // ---------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------
  function toast(message, type = 'info') {
    const node = document.createElement('div');
    node.className = `toast ${type === 'error' ? 'error' : ''}`;
    node.textContent = message;
    el.toasts.appendChild(node);
    setTimeout(() => {
      node.classList.add('leaving');
      setTimeout(() => node.remove(), 220);
    }, type === 'error' ? 5000 : 2800);
  }

  function fileUrl(p) {
    let s = p.replace(/\\/g, '/');
    if (!s.startsWith('/')) s = `/${s}`;
    return `file://${encodeURI(s).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
  }

  const overlayHref = () => `http://127.0.0.1:${overlay.port}/overlay.html`;

  // ---------------------------------------------------------------------
  // Character library
  // ---------------------------------------------------------------------
  function trashIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.800L12 4.5M6.500 7v4M9.500 7v4');
    svg.appendChild(path);
    return svg;
  }

  function describe(character) {
    const states = character.states || [];
    if (!states.includes('talking')) return { text: 'Missing talking.png', warn: true };
    return { text: `${states.length} of ${TOTAL_STATES} poses`, warn: false };
  }

  function renderCharacterList() {
    el.characterList.replaceChildren();

    if (characters.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = 'Your library is empty. Import a folder of PNGs to add your first character.';
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary';
      btn.textContent = 'Import character';
      btn.addEventListener('click', openImport);
      empty.append(p, btn);
      el.characterList.appendChild(empty);
      return;
    }

    for (const character of characters) {
      const item = document.createElement('div');
      item.className = 'character-item';
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.dataset.folder = character.folder;
      if (selected?.folder === character.folder) item.classList.add('active');

      const avatar = document.createElement('div');
      avatar.className = 'character-avatar';
      const img = document.createElement('img');
      img.alt = '';
      img.src = fileUrl(`${character.path}/idle.png`);
      img.addEventListener('error', () => {
        img.remove();
        avatar.textContent = (character.name || '?').trim().charAt(0).toUpperCase();
      });
      avatar.appendChild(img);

      const info = document.createElement('div');
      info.className = 'character-info';
      const name = document.createElement('div');
      name.className = 'character-name';
      name.textContent = character.name;
      const sub = document.createElement('div');
      const d = describe(character);
      sub.className = `character-sub${d.warn ? ' warn' : ''}`;
      sub.textContent = d.text;
      info.append(name, sub);

      const del = document.createElement('button');
      del.className = 'character-delete';
      del.title = 'Delete character';
      del.setAttribute('aria-label', `Delete ${character.name}`);
      del.appendChild(trashIcon());
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteCharacter(character);
      });

      item.append(avatar, info, del);
      item.addEventListener('click', () => selectCharacter(character.folder));
      item.addEventListener('keydown', (e) => {
        if (e.target === item && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          selectCharacter(character.folder);
        }
      });
      el.characterList.appendChild(item);
    }
  }

  function showSelected() {
    document.querySelectorAll('.character-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.folder === selected?.folder);
    });

    if (selected) {
      const d = describe(selected);
      el.activeName.textContent = selected.name;
      el.activeMeta.textContent = d.warn ? 'talking.png is missing, so the character will not change while talking.' : `${d.text} · ${selected.folder}`;
    } else {
      el.activeName.textContent = 'No character selected';
      el.activeMeta.textContent = characters.length ? 'Pick a character from your library.' : 'Import a character folder to get started.';
    }
    updatePreview();
  }

  function updatePreview() {
    const canShow = !!selected && overlay.ok;
    el.previewFrame.hidden = !canShow;
    el.previewPlaceholder.hidden = canShow;

    if (overlay.ok && el.previewFrame.dataset.src !== overlayHref()) {
      el.previewFrame.dataset.src = overlayHref();
      el.previewFrame.src = overlayHref();
    }

    if (!overlay.ok && overlay.error) el.previewMessage.textContent = 'Preview unavailable: the overlay server is not running.';
    else if (!selected) el.previewMessage.textContent = 'Select a character to see it here';
    else el.previewMessage.textContent = 'Starting preview…';
  }

  async function loadCharacters() {
    try {
      characters = await api.getCharacters();
      selected = (await api.getCurrentCharacter()) || null;
      if (selected) selected = characters.find((c) => c.folder === selected.folder) || selected;
      renderCharacterList();
      showSelected();
    } catch (err) {
      console.error(err);
      toast('Could not load your characters.', 'error');
    }
  }

  async function selectCharacter(folder) {
    try {
      await api.selectCharacter(folder);
      selected = characters.find((c) => c.folder === folder) || null;
      showSelected();
    } catch (err) {
      console.error(err);
      toast('Could not select that character.', 'error');
    }
  }

  async function deleteCharacter(character) {
    if (!confirm(`Delete "${character.name}" from the library?\nThis removes the copied files and cannot be undone.`)) return;
    try {
      await api.deleteCharacter(character.folder);
      await loadCharacters();
      toast(`Deleted ${character.name}`);
    } catch (err) {
      console.error(err);
      toast('Could not delete that character.', 'error');
    }
  }

  // ---------------------------------------------------------------------
  // Import dialog
  // ---------------------------------------------------------------------
  const DEFAULT_HINT = "Your original folder is left untouched. Files are copied into ElderPNG's library.";

  function setHint(text, kind = '') {
    el.importHint.textContent = text;
    el.importHint.className = `notice ${kind}`.trim();
  }

  function openImport() {
    el.sourcePath.value = '';
    el.characterName.value = '';
    el.folderName.value = '';
    el.importConfirm.disabled = true;
    el.importConfirm.textContent = 'Add to library';
    setHint(DEFAULT_HINT);
    el.importModal.hidden = false;
    el.browseBtn.focus();
  }

  function closeImport() {
    el.importModal.hidden = true;
  }

  el.importBtn.addEventListener('click', openImport);
  el.importModalClose.addEventListener('click', closeImport);
  el.importCancel.addEventListener('click', closeImport);
  el.importModal.addEventListener('mousedown', (e) => { if (e.target === el.importModal) closeImport(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.importModal.hidden) closeImport(); });

  el.browseBtn.addEventListener('click', async () => {
    const dir = await api.selectFolder();
    if (!dir) return;
    const base = dir.split(/[\\/]/).filter(Boolean).pop() || '';
    el.sourcePath.value = dir;
    if (!el.characterName.value) el.characterName.value = base;
    if (!el.folderName.value) el.folderName.value = base;
    el.importConfirm.disabled = false;
    setHint('Ready to import.', 'ok');
  });

  el.importConfirm.addEventListener('click', async () => {
    if (!el.sourcePath.value) return;
    el.importConfirm.disabled = true;
    el.importConfirm.textContent = 'Importing…';
    try {
      const character = await api.importCharacter(el.sourcePath.value, el.characterName.value, el.folderName.value);
      closeImport();
      await loadCharacters();
      await selectCharacter(character.folder);
      toast(`Imported ${character.name}`);
    } catch (err) {
      // Electron prefixes IPC errors; keep just the message.
      setHint(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
      el.importConfirm.disabled = false;
      el.importConfirm.textContent = 'Add to library';
    }
  });

  // ---------------------------------------------------------------------
  // Microphone capture + level meter
  // ---------------------------------------------------------------------
  let stream = null;
  let audioContext = null;
  let analyser = null;
  let samples = null;
  let timer = null;
  let holdUntil = 0;

  const currentSettings = () => ({
    deviceId: el.micSelect.value || 'default',
    sensitivity: Number(el.sensitivity.value),
    threshold: Number(el.threshold.value),
  });

  function placeMarker() {
    const pct = Math.min(100, (Number(el.threshold.value) / METER_MAX) * 100);
    el.meterMarker.style.left = `${pct}%`;
  }

  async function loadDevices(preferred) {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'
      );
      const wanted = preferred ?? el.micSelect.value ?? 'default';

      el.micSelect.replaceChildren();
      const sys = document.createElement('option');
      sys.value = 'default';
      sys.textContent = 'System default';
      el.micSelect.appendChild(sys);
      devices.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Microphone ${i + 1}`;
        el.micSelect.appendChild(opt);
      });
      el.micSelect.value = [...el.micSelect.options].some((o) => o.value === wanted) ? wanted : 'default';
    } catch (err) {
      console.error('Could not list audio devices:', err);
    }
  }

  async function openStream(deviceId) {
    const constraints = (id) => ({
      audio: {
        deviceId: id && id !== 'default' ? { exact: id } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    try {
      return await navigator.mediaDevices.getUserMedia(constraints(deviceId));
    } catch (err) {
      // The saved device may be unplugged: fall back to the system default.
      if (deviceId !== 'default' && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        toast('That microphone is not available. Using the system default.');
        el.micSelect.value = 'default';
        return navigator.mediaDevices.getUserMedia(constraints('default'));
      }
      throw err;
    }
  }

  function tick() {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / samples.length);

    const { sensitivity, threshold } = currentSettings();
    const signal = rms * sensitivity;
    const now = performance.now();
    if (signal >= threshold) holdUntil = now + HOLD_MS;
    const talking = now < holdUntil;

    el.meterFill.style.width = `${Math.min(1, signal / METER_MAX) * 100}%`;
    el.meter.classList.toggle('talking', talking);

    // 0 when silent; otherwise a 0.1..1 loudness for the overlay to animate with.
    const level = talking ? Math.min(1, Math.max(0.1, (signal - threshold) * 10)) : 0;
    api.publishLevel(level);
  }

  async function stopCapture() {
    clearInterval(timer);
    timer = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (audioContext) {
      const ctx = audioContext;
      audioContext = null;
      await ctx.close().catch(() => {});
    }
    analyser = null;
    holdUntil = 0;
    el.meterFill.style.width = '0%';
    el.meter.classList.remove('talking');
  }

  async function startCapture(settings) {
    await stopCapture();
    try {
      stream = await openStream(settings?.deviceId || 'default');
      audioContext = new AudioContext();
      await audioContext.resume();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0;
      samples = new Float32Array(analyser.fftSize);
      audioContext.createMediaStreamSource(stream).connect(analyser);

      // setInterval (not requestAnimationFrame) so it keeps running while the window is hidden in the tray.
      timer = setInterval(tick, 33);
      loadDevices(el.micSelect.value); // device names are only available after permission is granted
    } catch (err) {
      console.error('Microphone error:', err);
      await stopCapture();
      await api.stopMicrophone(); // keep main's idea of the mic state in sync
      toast(
        err.name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow microphone access in your system privacy settings.'
          : `Microphone error: ${err.message}`,
        'error'
      );
    }
  }

  function showMicState(active) {
    micActive = active;
    el.micPill.classList.toggle('live', active);
    el.micPillText.textContent = active ? 'Mic live' : 'Mic off';
    el.micToggleBtn.textContent = active ? 'Stop microphone' : 'Start microphone';
    el.micToggleBtn.classList.toggle('btn-primary', !active);
    el.micToggleBtn.classList.toggle('btn-stop', active);
  }

  el.micToggleBtn.addEventListener('click', () => {
    if (micActive) api.stopMicrophone();
    else api.startMicrophone(currentSettings());
  });

  el.micSelect.addEventListener('change', async () => {
    const settings = currentSettings();
    await api.setSetting('microphone', settings);
    if (micActive) api.startMicrophone(settings); // restart capture on the new device
  });

  el.sensitivity.addEventListener('input', () => { el.sensValue.textContent = Number(el.sensitivity.value).toFixed(2); });
  el.threshold.addEventListener('input', () => {
    el.threshValue.textContent = Number(el.threshold.value).toFixed(3);
    placeMarker();
  });
  [el.sensitivity, el.threshold].forEach((input) =>
    input.addEventListener('change', () => api.setSetting('microphone', currentSettings()))
  );

  navigator.mediaDevices?.addEventListener('devicechange', () => loadDevices());

  // ---------------------------------------------------------------------
  // Expressions, animations, OBS
  // ---------------------------------------------------------------------
  el.exprButtons.forEach((btn) => btn.addEventListener('click', () => api.setExpression(btn.dataset.expr)));

  function showExpression(expr) {
    el.exprButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.expr === expr));
  }

  el.pauseAnimations.addEventListener('change', () => api.setSetting('overlay.animationsPaused', el.pauseAnimations.checked));

  function showOverlay(status) {
    overlay = status;
    el.overlayUrl.value = overlayHref();
    el.overlayError.hidden = !status.error;
    el.overlayError.textContent = status.error ? `${status.error} The OBS URL will not work until this is fixed.` : '';
    updatePreview();
  }

  el.copyUrlBtn.addEventListener('click', async () => {
    await api.copyOverlayUrl();
    toast('Overlay URL copied');
  });
  el.openOverlayBtn.addEventListener('click', () => api.openOverlayPreview());

  // ---------------------------------------------------------------------
  // Events from the main process
  // ---------------------------------------------------------------------
  api.onCharacterSelected((character) => {
    selected = character ? characters.find((c) => c.folder === character.folder) || character : null;
    showSelected();
  });
  api.onMicStatus((status) => showMicState(status.active));
  api.onStartAudioCapture((settings) => startCapture(settings));
  api.onStopAudioCapture(() => stopCapture());
  api.onAnimationsPaused((paused) => { el.pauseAnimations.checked = paused; });
  api.onExpressionChanged(showExpression);
  api.onOverlayStatus(showOverlay);

  // ---------------------------------------------------------------------
  // Startup
  // ---------------------------------------------------------------------
  async function init() {
    const [settings, info] = await Promise.all([api.getSettings(), api.getAppInfo()]);

    const mic = settings.microphone || {};
    el.sensitivity.value = mic.sensitivity ?? 1.8;
    el.threshold.value = mic.threshold ?? 0.035;
    el.sensValue.textContent = Number(el.sensitivity.value).toFixed(2);
    el.threshValue.textContent = Number(el.threshold.value).toFixed(3);
    placeMarker();
    el.pauseAnimations.checked = !!settings.overlay?.animationsPaused;

    el.versionLabel.textContent = `ElderPNG v${info.version}`;
    showOverlay(info.overlay);
    showMicState(info.micActive);
    showExpression(info.expression);

    await loadDevices(mic.deviceId || 'default');
    await loadCharacters();
  }

  init().catch((err) => {
    console.error(err);
    toast('Something went wrong while starting up.', 'error');
  });
})();
