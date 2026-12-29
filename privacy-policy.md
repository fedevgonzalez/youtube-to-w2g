# Privacy Policy for Y2W - YouTube to Watch2Gether

**Last updated: December 28, 2026**

## Overview
Y2W (YouTube to Watch2Gether) is a Chrome extension that lets you send YouTube videos to a Watch2Gether (W2G) room. The developer of Y2W does not run a server and does not receive your data. The extension has no analytics and no ads.

## What the extension stores
It uses Chrome's extension storage. The extension does not add its own encryption to stored data.

### `storage.sync`
**If you have Chrome sync turned on, Chrome may copy this data to your Google Account and to your other signed-in browsers.**

- Your W2G API key
- The result of the last key check, together with the last 6 characters of the key. It may not reflect every request: for example, a successful send to an existing room does not update it
- Your current room key
- Details of a room: stream key, access key and room ID (when available), when they were saved and, in some cases, how the room was found. They may belong to an earlier room than the current one
- Up to 6 recent room keys
- Your settings

### `storage.local`
Kept in this browser:

- Your video queue: up to 50 videos, each with its address, its title (when available) and the time you added it

### `storage.session`
Kept in memory, and cleared when the browser closes or the extension is reloaded:

- The IDs of the tabs you sent a video from, saved when the extension tries to show the "Room URL copied" notice for them

## What the extension reads
- **YouTube pages**, including YouTube players embedded in other websites: video links and titles, to add the Y2W buttons and send the video you choose.
- **Tab addresses**: when a page finishes loading in any tab, the extension checks whether it is a w2g.tv page. If auto-sync is on, it takes the room key from that address. It does not save or send the addresses of other websites.
- **w2g.tv pages** whose address contains an access key: it looks for the room's stream key in the address, the page content, data the page keeps in the browser and text you copy on that page. It saves what it finds only if auto-sync is on. The script also has code that tries to read responses from api.w2g.tv requests made by that page. Chrome keeps extension scripts apart from the page's own code, so it does not see the page's requests.
- **Quick Join** (off by default): if you turn it on, the extension clicks "Join the Room" on w2g.tv for you.

## What Watch2Gether receives
The extension sends requests to the W2G API (api.w2g.tv) when you send a video or your queue, using a button, the right-click menu or a keyboard shortcut. A request includes:

- Your W2G API key
- The room key, when adding to an existing room
- The address of each video and its title, when available (it is empty, for example, when you use the right-click menu on a link). When a new room is created, only the address is sent for the first video.

The extension also opens rooms on w2g.tv in a browser tab, so W2G receives the room key in that address. As with any website, W2G can also see your IP address and basic browser information. W2G handles this data under its own privacy policy.

## Clipboard
If auto-copy is on (it is by default), the extension tries to copy the room address to your clipboard after sending. The copy may not succeed.

## Notices on YouTube
The extension shows small notices inside YouTube pages (for example after you send a video or when a room is synced). Notices written by the extension do not include the room key or the room address; if Watch2Gether returns an error, the notice shows the message from Watch2Gether. The "Go to Room" button in a notice does not hold the address either: the extension opens your saved room when you click it.

## Deleting your data
- **Queue**: use "Clear" in the extension popup, or remove videos one by one.
- **API key**: empty the field in the popup and save.
- **Everything in this browser**: remove the extension.
- Copies synced to your Google Account are handled by Google. You can manage your Chrome sync data in your Google Account.

## Permissions
- `storage`: to save the data listed above.
- `tabs`: to read tab addresses and titles (for auto-sync, the keyboard shortcuts and the right-click menu), and to find, open and focus your room's tab.
- `scripting`: to copy the room address to your clipboard from a YouTube or w2g.tv tab.
- `contextMenus`: to add "Send to Watch2Gether" and "Add to Y2W queue" to the right-click menu.
- `*://*.youtube.com/*`: to add the buttons, read video links and titles, and show notices on YouTube.
- `https://w2g.tv/*`: to find your room's tab and work with w2g.tv pages.
- `https://api.w2g.tv/*`: to send the requests described above.

The extension's page scripts run on `*://*.youtube.com/*`, `*://w2g.tv/*` and `*://*.w2g.tv/*`.

## Changes to this policy
Changes are published in this document, in the project repository.

## Contact
Questions? Open an issue in our [GitHub repository](https://github.com/fedevgonzalez/youtube-to-w2g). Issues are public: do not include your API key or room keys.
