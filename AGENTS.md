# AGENTS.md

This file provides guidance to code agents (Claude Code, Codex, opencode, Cursor, Antigravity) when working with code in this repository.

## Project Overview

YouTube to Watch2Gether (Y2W) Chrome Extension - A browser extension that adds a "Y2W" button to YouTube videos, allowing users to quickly send videos to their Watch2Gether room with a single click.

## Project Structure

```
youtube-to-w2g/
├── css/
│   ├── popup.css      # Styles for the extension popup
│   └── style.css      # Styles for the Y2W button injected into YouTube
├── assets/
│   ├── icons/
│   │   ├── y2w.svg        # Main SVG icon
│   │   ├── icon16.png     # 16x16 icon
│   │   ├── icon32.png     # 32x32 icon
│   │   ├── icon48.png     # 48x48 icon
│   │   └── icon128.png    # 128x128 icon
│   └── images/
│       ├── promo-banner.gif
│       ├── promo-banner.png
│       ├── promo-small.gif
│       └── promo-small.png
├── js/
│   ├── background.js  # Service worker for API communication
│   ├── content.js     # Content script for YouTube integration
│   ├── selectors.js   # Every YouTube selector, grouped by place (read before content.js)
│   └── popup.js       # Popup interface logic
├── test/
│   ├── smoke.mjs      # Loads the real extension on YouTube; fails if thumbnail buttons stop appearing
│   ├── browser.mjs    # Uses the real extension (popup with the keyboard, Y2W buttons) against fake W2G answers
│   └── api-e2e.mjs    # background.js e2e (offline fake fetch; W2G_KEY=... for the real API)
├── package.json       # Only for the test tooling (playwright devDependency)
├── manifest.json      # Chrome extension manifest (V3)
└── popup.html         # Extension popup UI
```

## Development Commands

This is a pure Chrome extension project without a build system. Key development tasks:

```bash
# Generate icon files from SVG (requires ImageMagick)
cd assets/icons
convert -density 300 y2w.svg -resize 16x16 icon16.png
convert -density 300 y2w.svg -resize 32x32 icon32.png
convert -density 300 y2w.svg -resize 48x48 icon48.png
convert -density 300 y2w.svg -resize 128x128 icon128.png
```

To load the extension in Chrome:
1. Navigate to `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the project root directory

```bash
npm install            # once, installs playwright for the tests
node --test test/*.test.mjs  # offline, including the popup and service worker
npm run smoke          # needs network + a free Chromium (~1 GB RAM); never clicks, never calls the W2G API
npm run browser        # needs network + ~4 GB free RAM, ~4 min; uses the extension for real, W2G is faked
npm run api            # offline; W2G_KEY=<key> npm run api creates real temporary rooms
npm run zip            # y2w-extension.zip from the committed files only (same bytes on every run)
```

`npm run browser` answers `api.w2g.tv` and `w2g.tv` itself and, as a second lock, resolves both to `127.0.0.1:9`, so nothing reaches Watch2G and no key is used. Exit codes: 0 all passed, 1 something broke, 2 not conclusive (YouTube consent or bot wall, or the player's end screen could not be reached). To prove it still catches a regression, point `Y2W_EXT_DIR` at a broken copy of the extension: the run must exit 1.

YouTube markup changes often. Thumbnail discovery in `js/content.js` is structural (links to /watch?v= or /shorts/ that wrap a thumbnail) rather than class-based; every YouTube selector lives in `js/selectors.js` (`YT_SELECTORS`), so that is the only file to touch when one changes. When buttons vanish, run the smoke test before touching selectors.

## Architecture

The extension follows Chrome Extension Manifest V3 architecture with three main components:

### 1. Background Service Worker (`js/background.js`)
- Serialize sends, queue delivery, playlist batches and playback on `sendLine`. Use `serial` for queue and room history updates.
- `sendToW2G {videoUrl, videoTitle}` returns `title`, `hasRoom`, `canPlayNow` and a random `sendId` for eligible sends. Keep API keys, room identifiers and addresses out of page messages and logs.
- `sendBatch {batch, items, checked?}` takes up to 25 videos. Advance by `sent`, including on partial failures. Stop on `roomChanged` and resume with a new batch ID. A missing reply or an `uncertain` result requires the user to check the room. Set `checked` only after “They are there”.
- `playNow {videoUrl, sendId}` posts to the original room's `/sync_update` after confirmation. `storage.session` holds batch destinations and the last 20 eligible sends by ID, tab and video.
- Look up missing titles with YouTube oEmbed without cookies, falling back to "YouTube video" after at most three seconds.

### 2. Content Script (`js/content.js`)
- Injected into YouTube pages
- Creates and manages the "Y2W" button in the YouTube player
- Sends messages to background script when button is clicked
- Handles button state (loading, success, error)
- Uses the y2w.svg icon for the button

### 3. Popup Interface (`popup.html` + `js/popup.js`)
- Shows setup for a missing or rejected API key, otherwise the current room, queue and earlier rooms. Only **Copy link** writes to the clipboard.
- Settings writes the room only after the user edits it. Real requests determine key validity.
- Styled with `css/popup.css`

## Key Technical Details

- **Extension Name**: Y2W - YouTube to Watch2Gether
- **Storage**: `chrome.storage.sync` keeps credentials, settings and recent rooms. Ignore the old `autoCopy` value. `chrome.storage.local` keeps the queue and `roomNotes` (first title, timestamp and creation flag for current and recent rooms).
- **Permissions**: Requires `storage`, `tabs`, `contextMenus` and host permissions for `*://*.youtube.com/*`, `https://w2g.tv/*` and `https://api.w2g.tv/*`. The scripting permission was removed in 1.4.0.
- **Content Script Matching**: Runs on all YouTube URLs (`*://*.youtube.com/*`)
- **Content Script CSS**: Injects `css/style.css` for button styling
- **API Integration**: Requires a W2G API key. A room stream key is optional.
- **Web Accessible Resources**: Makes `assets/icons/y2w.svg` available to content scripts

## Testing Considerations

When testing changes:
1. Reload the extension in Chrome after code changes
2. Refresh YouTube pages to reload content scripts
3. Check browser console for errors in content script
4. Check extension background page console for API errors
5. Test button appearance on different YouTube layouts (desktop, theater mode, fullscreen)
6. Verify popup styling and functionality
7. Test icon visibility across different Chrome UI states

<!-- BEGIN odd-w -->
## Flujo por defecto: ODD-W

ODD-W (*Organic Driven Development* por wallets, 20-oct-2026) es el flujo por defecto de quien lidera la sesión con Federico: preguntas, revisiones y propuestas en solo lectura; clasificar tamaño y ruta (inline solo si el contrato costaría más que el cambio, ≈ ≤100 líneas, y nunca con riesgo de datos o seguridad; si no, despacho por nivel a la primera wallet con aire, leyendo la cuota antes y rotando en vez de reintentar); para lo grande, documento de feature `odd/tasks/<feature>.md` con la spec textual; test-first y línea `Risk:` en cada cambio; crítico de otra familia solo con riesgo alto. **Antes de tu primer cambio leé el texto completo: `G:/GitHub/ai-stack-models/policy/odd-rule.md`.** No aplica a un worker o revisor que ejecuta un contrato acotado.
<!-- END odd-w -->
