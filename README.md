# YouTube to Watch2Gether (Y2W)

<div align="center">
  <img src="assets/icons/icon128.png" alt="Y2W Logo" width="128" height="128">
  
  **Send YouTube videos to your Watch2Gether room with a single click!**
  
  _Because copy-pasting URLs is so 2020_ 😎
  
  [![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Available-green?style=flat-square&logo=google-chrome)](https://chromewebstore.google.com/detail/y2w-youtube-to-watch2geth/afgajabndpahomibkdlpgejbfmlfckig)
  [![License](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
  [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=flat-square)](CONTRIBUTING.md)
  [![JavaScript](https://img.shields.io/badge/JavaScript-ES6+-yellow?style=flat-square&logo=javascript)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
  [![Manifest](https://img.shields.io/badge/Manifest-V3-green?style=flat-square)](https://developer.chrome.com/docs/extensions/mv3/)
</div>

<div align="center">
  <img src="assets/images/promo-banner.gif" alt="Y2W Promotional Banner" width="100%" style="max-width: 800px; margin: 20px 0;">
</div>

<div align="center">
  <a href="https://chromewebstore.google.com/detail/y2w-youtube-to-watch2geth/afgajabndpahomibkdlpgejbfmlfckig">
    <img src="https://img.shields.io/badge/Chrome%20Web%20Store-Install%20Now-4285F4?style=for-the-badge&logo=google-chrome&logoColor=white" alt="Install from Chrome Web Store" height="60">
  </a>
</div>

## 📖 Why This Exists

You know that moment when you're watching YouTube and find *the perfect* video to share with your friends on Watch2Gether? Yeah, me too. The whole copy URL → switch tabs → paste → hope it works thing got old real fast.

So I built Y2W – a simple Chrome extension that adds a "Y2W" button right in the YouTube player. One click and boom, your video is in the W2G room. No more tab juggling!

## 📋 What is Y2W?

YouTube to Watch2Gether (Y2W) is a Chrome extension that seamlessly integrates with YouTube. It's literally just a button that does one thing really well: sends videos to your Watch2Gether room instantly.

### ✨ Features

- 🎬 **One-Click Magic**: See video → Click button → Video appears in W2G. That's it!
- 🔄 **Feels Native**: The button looks like it belongs there (because it does)
- 🎯 **Works Everywhere**: Theater mode? ✓ Fullscreen? ✓ Mobile view? ✓ We got you
- 🔐 **Your Keys, Your Rules**: Keys and settings are saved in Chrome's extension storage, which Chrome syncs to your Google Account if sync is on
- 🧺 **Queue It Up**: Shift+click videos to queue them, send them all at once
- 🖱️ **Right-Click & Hotkeys**: context menu on any video link, `Alt+Shift+Y` to send, `Alt+Shift+Q` to queue
- ⚡ **Zero Bloat**: So lightweight you'll forget it's there (until you need it)

## 🚀 Installation

### From Chrome Web Store (Recommended)

🎉 **Y2W is now available on the Chrome Web Store!**

1. **[Install Y2W from Chrome Web Store](https://chromewebstore.google.com/detail/y2w-youtube-to-watch2geth/afgajabndpahomibkdlpgejbfmlfckig)**
2. Click **"Add to Chrome"**
3. The extension will be installed automatically
4. Follow the configuration steps below

### Manual Installation (Developer Mode)

1. **Download the Extension**
   ```bash
   git clone https://github.com/fedevgonzalez/youtube-to-w2g.git
   cd youtube-to-w2g
   ```

2. **Load in Chrome**
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable **Developer mode** (toggle in top right)
   - Click **Load unpacked**
   - Select the `youtube-to-w2g` folder

3. **Configure Your Credentials**
   - Click the Y2W extension icon in your toolbar
   - Enter your Watch2Gether API key and click **Save**
   - Your next video opens a new room unless you choose an existing one

## 🔑 Getting Watch2Gether Credentials

### API Key
1. Log in to your W2G account
2. Open [Edit Profile](https://w2g.tv/en/account/edit_user/)
3. At the bottom of the page, click **New**
4. Copy your API key

### Use an existing room
Open a W2G room with **Auto-sync** enabled or enter its stream key under **Settings** and click **Save**. Select a row in **Earlier rooms** to switch back. Settings also lets you change your key, enable **Quick Join** and customize shortcuts.

> **Pro tip**: Keep these keys safer than your Netflix password. Seriously, don't share them!

## 💻 Usage

Once installed and configured:

1. Navigate to any YouTube video
2. Look for the **"Y2W"** button in the video player controls
3. Click the button to instantly send the video to your Watch2Gether room
4. The button will show a checkmark (✓) when successful

Open Y2W to see the room and its first video. **Open room** takes you there. **Copy link** copies its address. Version 1.4.0 removed automatic copying and the scripting permission. Your saved rooms and settings stay in place.

Shift+click a thumbnail to queue it. In the popup, remove individual videos with **×**, use **Clear queue**, or send the queue together. Missing titles are looked up via YouTube oEmbed without cookies. If the lookup fails or takes over three seconds, the title is "YouTube video".

On Shorts, use **W2G** in the action column. Shift+click queues the current Short. A playlist cover sends its first video. To send the whole list, open the playlist and use the button under its header. Y2W loads up to 500 playable videos and sends 25 at a time. **Stop** lets the current request finish. Leaving the playlist also stops delivery.

Use **Send the other…** to resume. Each paused playlist keeps its place while you navigate in the same YouTube tab. If loading stops before the total is known, Y2W reports **Stopped: 0 sent**. If the room changed, resuming starts a new send to the current room.

If a reply is lost, check the room before choosing **They are there** or **Send them again**. Only retry is available when Y2W cannot confirm which room received the first request.

After adding a single video to an existing room, **Play now** asks for confirmation. **Play for everyone** interrupts playback in the room that received the video.

The browser keeps the queue and `roomNotes` locally. The notes record the first video and date for the current and recent rooms. An older room shows the first six characters of its key until you send it a video. See the [privacy policy](privacy-policy.md).

### Button States (aka The Button's Mood Ring)
- **Normal**: Blue "Y2W" – Ready to party
- **Loading**: "..." – Working on it, chief
- **Success**: Green ✓ – Mission accomplished!
- **Error**: Red "ERROR" – Oops, something went sideways

## 🛠️ Development

### Prerequisites
- Chrome browser
- Basic knowledge of Chrome Extension development
- ImageMagick (optional, for icon generation)

### Project Structure
```
youtube-to-w2g/
├── manifest.json         # Extension manifest (V3)
├── popup.html            # Configuration popup
├── css/                  # Styles
│   └── popup.css
├── js/                   # JavaScript files
│   ├── background.js     # Service worker
│   ├── content.js        # Content script
│   ├── selectors.js      # Every YouTube selector, in one place
│   └── popup.js          # Popup logic
└── assets/               # Resource files
    ├── icons/            # Extension icons
    │   └── y2w.svg       # Source icon
    └── images/           # Promotional images
```

### Making Changes

1. Edit the relevant files
2. Reload the extension in `chrome://extensions/`
3. Refresh YouTube to test changes

### Tests

```bash
npm install       # once, installs the test tooling (playwright)
node --test test/*.test.mjs  # offline, including local pages in Playwright Chromium
npm run smoke     # YouTube still gets the Y2W buttons; no click, no W2G call
npm run browser   # loads YouTube for real and uses the extension in Chromium; Watch2Gether is faked, so nothing reaches it and no key is used
npm run api       # background.js against fake answers, no network. With W2G_KEY set, the happy paths use the real W2G API and create temporary rooms on that account
npm run zip       # the store package, built the same way every time
```

The offline UI tests use Playwright's Chromium (`npx playwright install chromium` if missing). Only `npm run smoke` and `npm run browser` load YouTube pages. If YouTube shows a consent page or a bot check, or there are too few video cards, they stop with exit code 2 (not conclusive). The same code is used when the end screen of the embedded player could not be reached. Video cards that get no Y2W button are a failure (exit code 1).

## 🔧 Troubleshooting

### Common Issues (aka "Halp, it's broken!")

**"Where's my button?!"**
- Refresh the YouTube page
- Make sure the extension is enabled in `chrome://extensions/`
- Check if you're on a YouTube video page (not the homepage or search)

**"Configuration Missing" (aka you forgot to set it up):**
- Click the extension icon and enter your credentials
- Save your W2G API key. The room stream key is optional.

**"Failed to send" (the dreaded red button):**
- Verify your credentials are correct
- Check if your W2G room is active
- Ensure you have a stable internet connection

**"It worked yesterday!" syndrome:**
- Reload the extension in `chrome://extensions/`
- Clear browser cache and cookies for YouTube

## 🗺️ Roadmap

- [ ] Firefox support
- [x] Multiple room support (Earlier rooms)
- [ ] Playlist support
- [ ] Custom button positioning
- [x] Keyboard shortcuts
- [ ] Dark/light theme auto-detection
- [ ] Localization (multiple languages)
- [ ] Edge and Opera support

## 🔌 API Reference

The worker creates a room with `POST /rooms/create.json` and the first video's address. Playlist batches use the add endpoint below with up to 25 items. Play now uses `POST /rooms/{roomKey}/sync_update` with `w2g_api_key` and `item_url` for the original room.

**Endpoint**: `POST https://api.w2g.tv/rooms/{roomKey}/playlists/current/playlist_items/sync_update`

**Headers**:
```json
{
  "Accept": "application/json",
  "Content-Type": "application/json"
}
```

**Request Body**:
```json
{
  "w2g_api_key": "{apiKey}",
  "add_items": [{
    "url": "https://www.youtube.com/watch?v={videoId}",
    "title": "{videoTitle}"
  }]
}
```

## 🤝 Contributing

Found a bug? Have an idea? Want to make the button do a backflip? I'd love your help! Check out the [Contributing Guidelines](CONTRIBUTING.md) to get started.

Seriously though, this project is better with your input. Don't be shy!

### Quick Start
1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 🐛 Found a Bug? Got an Idea?

First, check if someone beat you to it in the [issue tracker](https://github.com/fedevgonzalez/youtube-to-w2g/issues). If not, [create a new issue](https://github.com/fedevgonzalez/youtube-to-w2g/issues/new) and let's make Y2W better together!

I actually read these, promise. 👀

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Shoutouts

- [Watch2Gether](https://www.watch2gether.com/) for building an awesome platform and having an API
- The Chrome Extension docs that actually make sense (rare, I know)
- Everyone who's contributed, reported bugs, or even just used this thing
- My friends who kept asking "is it done yet?" – yes, it's done! 😅

## 💬 Need Help?

- **Something broken?** → [Open an issue](https://github.com/fedevgonzalez/youtube-to-w2g/issues)
- **Want to chat?** → [Join the discussion](https://github.com/fedevgonzalez/youtube-to-w2g/discussions)
- **Found it useful?** → Star the repo! (It makes me smile 😊)

## 💖 Support

If Y2W saved you some time and you want to say thanks:

- ☕ **Ko-fi**: [ko-fi.com/fedevgonzalez](https://ko-fi.com/fedevgonzalez)
- ☕ **Cafecito** (Argentina): [cafecito.app/fedevgonzalez](https://cafecito.app/fedevgonzalez)
- 🪙 **Crypto** (BEP20/BSC Network only):
  - **USDT**: `0xf2e7b641b17ce9605562e437d43a50b975c9a0ad`
  - **BTC**: `0xf2e7b641b17ce9605562e437d43a50b975c9a0ad`

---

<div align="center">
  Made with ❤️ (and lots of YouTube videos) by <a href="https://github.com/fedevgonzalez">fedevgonzalez</a>
  <br>
  <sub>If you're reading this, you're awesome! 🎉</sub>
</div>
