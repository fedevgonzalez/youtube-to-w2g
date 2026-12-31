# Changelog

All notable changes to YouTube to Watch2Gether (Y2W) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.4.0] - 2026-12-31

### Added
- Send a playlist in groups of 25, stop and resume, and check unconfirmed deliveries. Y2W reports unavailable videos and the 500-video limit.
- Send or queue the current Short from its action column. Use **Play now** and confirm to switch playback for everyone after adding a single video.

### Fixed
- Playlist covers use the first video's title. An expired saved room can be replaced until the first delivery is confirmed.
- Long playlists load past 100 videos and skip suggestions. Each paused list keeps its place in the tab. A lost reply prompts a check before retrying.
- Each **Play now** notice targets its own send, even if the same video was added to another room.

### Changed
- The popup opens on your room, queue and earlier rooms. First setup and rejected keys open the key form. Settings keeps the manual room field, Auto-sync, Quick Join and shortcuts.
- **Copy link** copies the room address only when clicked. Removed automatic copying and the scripting permission. Existing settings and rooms are preserved.
- Local `roomNotes` remember the first video and date for current and recent rooms. Missing titles use YouTube oEmbed without cookies, with a three-second limit.
- The service worker tracks playlist batches and Play now destinations across worker restarts. YouTube receives the result of a send without the room address or key.

## [1.3.3] - 2026-12-31

### Fixed
- **Videos clicked one right after another are all sent, in order.** While one was on its way, clicks on other videos were ignored without a word. Now each one waits its turn, also from the menu, the shortcuts and other tabs
- With no room saved, the videos behind the first one wait for its room instead of creating more
- When several videos are on their way, each notice says which one it is about, in the order of the clicks, and an error is not pushed out by the notices that follow
- If Watch2Gether does not answer in 25 seconds, a notice says so and the next video goes on

## [1.3.2] - 2026-12-30

### Fixed
- **The Y2W button stays visible while YouTube plays the animated preview.** In search results the preview covered the button within a fraction of a second, and the click opened the video instead of sending it
- When Watch2Gether fails, or there is no connection, the notice says what to do instead of showing a technical message
- Suggested videos beside the player are sent with their title only, without the duration at the end
- In full screen and theater mode, the notice no longer covers the button and goes away by itself
- The buttons on the videos YouTube suggests at the end are back in embedded players, after YouTube changed that screen
- Live streams opened from a `youtube.com/live/` link get the button, the menu and the shortcuts
- A double click no longer sends the video twice, and a short title is sent as it is
- If Y2W does not answer, a notice says so instead of nothing happening
- The saved room is kept when Watch2Gether refuses it and a new one cannot be created
- Stricter handling of the API key
- The first video of a playlist is sent with its title when clicked on the playlist's cover

### Added
- The popup links to the page where the W2G API key is created

## [1.3.1] - 2026-12-28

### Fixed
- The auto-copy notice no longer appears twice for the same tab
- When the popup cannot be opened, a notice explains how to reach the settings
- The "Go to Room" button opens the saved room, and shows only after sending a video
- The API key field in the popup hides the key, with a button to show it
- The privacy policy matches what the extension stores and sends

### Added
- `npm run zip` builds the store package (`y2w-extension.zip`, ~41 KB) from the committed files only, with the same bytes on every run; promotional images stay out

### Changed
- All YouTube selectors now live in one module (`js/selectors.js`), grouped by place and in fallback order, so a YouTube markup change is a one-line fix. No behavior change

## [1.3.0] - 2026-10-01

### Fixed
- **Thumbnail buttons disappeared** after YouTube renamed its classes to camelCase (`yt-lockup-view-model__content-image` -> `ytLockupViewModelContentImage`). Thumbnail discovery is now structural (any link to a video/short that wraps a thumbnail), so class renames no longer break it
- Player-bar button is inserted after the new `.ytp-volume-area`
- The video is resolved at click time, so recycled YouTube renderers no longer send a stale video
- Video titles no longer include the duration appended by YouTube's aria-label

### Added
- **Shorts** thumbnails get the Y2W button
- **Queue**: Shift+click a button (or use the context menu / shortcut) to queue videos, then send them all in one go from the popup. The toolbar badge shows the queue size
- **Context menu**: right-click a YouTube video/short link or page -> Send to Watch2Gether / Add to Y2W queue
- **Keyboard shortcuts**: `Alt+Shift+Y` sends the current video, `Alt+Shift+Q` queues it (rebind in `chrome://extensions/shortcuts`)
- **Recent rooms**: popup selector to switch between the last 6 rooms
- Smoke test (`npm run smoke`) that loads the real extension on YouTube and fails if buttons stop appearing, and an opt-in API e2e (`npm run api`)

### Changed
- Collapsed three copy-pasted click handlers into one (`js/content.js` is ~400 lines shorter)
- New permission: `contextMenus`

## [1.2.0] - 2026-01-14

### Quick Join!
Skip the intro modal and get straight to watching! The new **Quick Join** feature automatically clicks "Join the Room" when you enter W2G rooms.

### Added
- **Quick Join Feature** - Auto-dismiss W2G intro modal when entering rooms
  - New toggle in extension settings (disabled by default)
  - Uses MutationObserver to detect when the modal appears
  - Multiple retry attempts for reliable detection
- **Endscreen Buttons** - Y2W buttons now appear on YouTube endscreen video thumbnails
  - Works in W2G's embedded YouTube player
  - Inline SVG injection for cross-origin compatibility
  - Positioned inside each video thumbnail for accurate targeting

### Enhanced
- **Clipboard Operations** - Now tries W2G tabs when no YouTube tabs available
  - Falls back through multiple tab search strategies
  - More reliable clipboard copy across different contexts
- **Room URL Format** - Always uses short format `https://w2g.tv/?r={streamkey}`
  - Consistent, shareable URLs across all operations
  - Easier to copy and share with friends

### Fixed
- Button positioning in YouTube endscreen - each button now appears inside its own video thumbnail
- `roomInfo is not defined` error when copying room URLs
- CSS styling conflicts with YouTube's endscreen layout

### Technical Details
- Endscreen buttons use inline SVG to avoid chrome-extension:// URL restrictions in iframes
- Event propagation properly stopped to prevent clicks from navigating away
- Quick Join observer auto-disconnects after 10 seconds to prevent memory leaks

## [1.1.0] - 2025-09-30

### 🔄 Auto-Sync Magic!
The feature everyone's been waiting for - **automatic streamkey detection**! Now you can sync with third-party rooms (rooms you didn't create) just by visiting them with an access_key URL.

### Added
- **Auto-Sync Feature** - Intelligently detects streamkeys when you join W2G rooms via access_key URLs
  - 9 different detection methods (URL parsing, Next.js data, API interception, clipboard monitoring, and more)
  - Works seamlessly in the background
  - New dedicated content script (`w2g-content.js`) for W2G page integration
- **Auto-Copy to Clipboard** - Optional feature to automatically copy detected streamkeys
- **User Preference Toggles** - Customize auto-sync and auto-copy behavior in the popup
- **Enhanced Notifications** - Better feedback when streamkeys are detected

### Enhanced
- **YouTube Compatibility** - Updated selectors for YouTube's latest layout changes
  - Improved button placement on different video renderer types
  - Better hover states for thumbnail buttons
  - Works across desktop, theater, and fullscreen modes
- **Code Quality** - Major refactoring for better performance and maintainability
  - Cleaner message handling in content scripts
  - Removed unnecessary console logs
  - Improved error handling throughout

### Changed
- Added new permissions for `w2g.tv/*` pages (required for auto-sync feature)
- Notification handling streamlined for better user experience
- Commented out auto-focus feature based on user preference feedback

### Technical Details
- New content script runs on W2G pages to extract room data
- Intercepts fetch/XHR API calls to find streamkeys in responses
- Monitors DOM, localStorage, and clipboard for streamkey patterns
- Associates manually saved roomKeys with accessKeys for better room tracking
- Improved handling of unknown accessKeys

### Privacy Note
The extension now accesses W2G pages to enable auto-sync. All data stays local - we only send videos to YOUR room's API endpoint. No tracking, no analytics, no nonsense.

### What This Means For You
You can now use the extension with **ANY** W2G room you can access, not just rooms you created! Perfect for:
- Syncing with friends' rooms
- Contributing to community watch parties
- Managing multiple rooms across different accounts

## [1.0.1] - 2025-01-11

### 🎯 Enhanced User Experience
- **Improved notifications** - Now clearly distinguish between creating a new room vs. adding to existing playlist
- **"Go to Room" button** - Click to instantly navigate to your W2G room after adding a video
- **Smart tab navigation** - Automatically focuses existing W2G tabs instead of opening duplicates
- **Hover persistence** - Notifications stay visible while you hover over them (no more disappearing messages!)
- **Better room data handling** - Stores both room_key and access_key for more reliable room URLs

### Enhanced
- Extended notification display time to 5 seconds for better readability
- Improved visual feedback with hover effects on notifications
- Better error handling and user feedback across all scenarios
- More intuitive messaging based on user actions

### Fixed
- Room URL construction now properly handles both access_key and room_key formats
- Tab detection works with all W2G URL formats (`/rooms/xxx` and `?access_key=xxx`)
- Notification styling improvements for better visibility and interaction

### Technical Improvements
- Enhanced API response data extraction and storage
- Improved background service worker for better tab management
- More robust URL matching for existing W2G tabs

## [1.0.0] - 2025-01-10

### 🎊 We're Live on Chrome Web Store!
- Y2W is now officially available on the [Chrome Web Store](https://chromewebstore.google.com/detail/y2w-youtube-to-watch2geth/afgajabndpahomibkdlpgejbfmlfckig)
- No more developer mode needed (unless you're into that sort of thing)

### Added
- Initial release! 🎉
- The magical "Y2W" button that appears in YouTube videos
- Configuration popup for API credentials (because security matters)
- Support for all YouTube layouts (yes, even that weird theater mode)
- Visual feedback for button states (loading, success, error)
- Icon that actually looks decent (took me way too many iterations)

### The Journey So Far

**2025-01-09** - Added proper open-source documentation
- Created CONTRIBUTING.md (come help me make this better!)
- Added CODE_OF_CONDUCT.md (be nice, please)
- Rewrote README to be less robotic and more human
- You're reading this CHANGELOG right now!

**2025-01-08** - The Great Rebranding
- Changed from W2Y to Y2W (because it makes more sense, duh)
- Updated all icons and references
- Fixed that annoying bug where the button wouldn't show up sometimes

**2025-01-07** - Birth of the Project
- Had the idea while manually copying URLs for the 100th time
- Built the MVP in a caffeine-fueled coding session
- It actually worked! (I was as surprised as you are)

### Known Issues
- Button might take a second to appear on slow connections
- Fullscreen mode can be finicky on some videos
- My friends keep asking for a Firefox version

### What's Next?
Check out the [README Roadmap](README.md#-roadmap) for planned features. Spoiler: keyboard shortcuts are coming!

---

_P.S. If you're actually reading this changelog, you're my kind of person. Drop a star on the repo!_ ⭐
