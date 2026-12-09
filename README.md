# ElderPNG

A modern, cross-platform PNGtuber application with live microphone audio reactivity, OBS browser source overlay, and character library management.

![ElderPNG Screenshot](docs/screenshot.png)

## Features

- 🎭 **Character Library** - Import and manage multiple PNGtuber characters
- 🎤 **Live Audio Reactivity** - Real-time microphone audio level detection with configurable sensitivity/threshold
- 📺 **OBS Browser Source** - Transparent overlay at `http://127.0.0.1:17843/overlay.html` (1024×1024 recommended)
- ✨ **Expressions & Animations** - Bounce/squash talking animation, blink, and hotkey-triggered expressions (happy, angry, sad, surprised)
- ⌨️ **Global Hotkeys** - Toggle mic, pause animations, trigger expressions from anywhere
- 💾 **Persistent Settings** - All settings saved automatically
- 🪟 **System Tray** - Minimize to tray, quick character switching
- 🌙 **Dark UI** - Library, live preview and controls side by side, with a mic level meter and threshold marker

## Quick Start

### Installation

Download the latest release for your platform:
- **Windows**: `ElderPNG-Setup-<version>.exe` (installer) or `ElderPNG-<version>-portable.exe` (portable)
- **macOS**: `ElderPNG-<version>-universal.dmg`
- **Linux**: `ElderPNG-<version>.AppImage`

### Character Setup

1. Prepare a folder with PNG images for each state:
   - `idle.png` - Default idle state (required)
   - `talking.png` - Talking state (required)
   - `idle-blink.png` - Optional blink variant for idle
   - `talking-blink.png` - Optional blink variant for talking
   - `happy.png` - Happy expression
   - `angry.png` - Angry expression
   - `sad.png` - Sad expression
   - `surprised.png` - Surprised expression

2. In ElderPNG, click **"+ Import Character"**
3. Browse to your character folder
4. Enter a display name
5. Click **"Copy into Library"**

### OBS Setup

1. In OBS, add a **Browser Source**
2. URL: `http://127.0.0.1:17843/overlay.html`
3. Width: `1024`, Height: `1024`
4. Check "Control audio via OBS" (uncheck - ElderPNG handles microphone)
5. The overlay has a transparent background

### Hotkeys (Default)

| Action | Hotkey |
|--------|--------|
| Toggle Microphone | `Ctrl+Shift+M` |
| Pause/Resume Animations | `Ctrl+Shift+A` |
| Happy Expression | `Ctrl+Shift+1` |
| Angry Expression | `Ctrl+Shift+2` |
| Sad Expression | `Ctrl+Shift+3` |
| Surprised Expression | `Ctrl+Shift+4` |

## Development

### Prerequisites

- Node.js 20+
- npm

### Install

```bash
npm install
```

### Run Development

```bash
npm run dev
```

### Build

```bash
# Windows
npm run build

# All platforms (requires respective OS)
npm run dist
```

## Project Structure

```
ElderPNG/
├── main.js              # Electron main process
├── preload.js           # Preload script (secure IPC)
├── package.json
├── renderer/
│   ├── index.html       # Main UI
│   ├── styles.css       # Dark theme
│   └── renderer.js      # Renderer logic
├── overlay/
│   └── index.html       # OBS browser source overlay
├── assets/
│   ├── icon.png         # App icon
│   └── icon.svg         # Source icon
├── build/
│   ├── license.txt      # MIT license
│   └── installer.nsh    # NSIS customizations
└── .github/workflows/
    └── build.yml        # GitHub Actions CI/CD
```

## Character PNG Requirements

- **Format**: PNG with transparency
- **Resolution**: 512×512 or 1024×1024 recommended
- **Aspect Ratio**: Square (1:1) works best
- **Naming**: Exact filenames as listed above (case-sensitive)

The overlay automatically handles missing states by falling back to `idle.png`.

## Architecture

- **Main Process**: Window management, system tray, settings persistence (small built-in JSON store), HTTP/WebSocket server for overlay. Only one instance runs at a time.
- **Renderer Process**: React-free vanilla JS UI, Web Audio API for microphone analysis (keeps running while the window is hidden in the tray)
- **Overlay**: Lightweight HTML/JS served locally, connects via WebSocket for real-time audio levels
- **Communication**: Secure `contextBridge` IPC, WebSocket for overlay sync

## License

MIT License - see [LICENSE](build/license.txt) for details.

---

Made with ❤️ by [Elderflowa](https://github.com/Elderflowa)