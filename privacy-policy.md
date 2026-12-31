# Privacy Policy for Y2W - YouTube to Watch2Gether

**Last updated: December 31, 2026**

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
- Your settings, including any old auto-copy preference, which is ignored

### `storage.local`
Kept in this browser:

- Your video queue of up to 50 videos, with each address, title and time added
- `roomNotes` for your current and recent rooms, identified by their room keys. Each note records the first video's title, when you sent it and whether Y2W created the room. Older rooms get a note the next time you successfully send a video. Notes are removed as rooms leave this history.

### `storage.session`
Kept in memory, and cleared when the browser closes or the extension is reloaded:

- Playlist batch identifiers, destination room keys and confirmation state, to stop a list if you change rooms and handle retries
- Random send identifiers, tab IDs, video addresses and destination room keys for the last 20 individual additions eligible for Play now

## What the extension reads
- **YouTube pages**, including YouTube players embedded in other websites: video links and titles, to add the Y2W buttons and send the video you choose.
- **Tab addresses**: when a page finishes loading in any tab, the extension checks whether it is a w2g.tv page. If auto-sync is on, it takes the room key from that address. It does not save or send the addresses of other websites.
- **w2g.tv pages** whose address contains an access key: it looks for the room's stream key in the address, the page content, data the page keeps in the browser and text you copy on that page. It saves what it finds only if auto-sync is on. The script also has code that tries to read responses from api.w2g.tv requests made by that page. Chrome keeps extension scripts apart from the page's own code, so it does not see the page's requests.
- **Quick Join** (off by default): if you turn it on, the extension clicks "Join the Room" on w2g.tv for you.

## What YouTube receives
When a video has no title, Y2W sends its address to YouTube's oEmbed endpoint (`https://www.youtube.com/oembed`) when you queue or send it. This includes older queue entries without titles. The request omits cookies and times out after three seconds. YouTube can see your IP address. If the lookup fails, Y2W uses "YouTube video".

## What Watch2Gether receives
The extension sends requests to the W2G API (api.w2g.tv) when you send videos or confirm Play now. A request includes:

- Your W2G API key
- The room key, when adding to an existing room
- The address and title of each video added to a playlist. Room creation sends only the first video's address with the API key. Play now sends the video address and API key to the original room.

The extension also opens rooms on w2g.tv in a browser tab, so W2G receives the room key in that address. As with any website, W2G can also see your IP address and basic browser information. W2G handles this data under its own privacy policy.

## Clipboard
Y2W writes the room address to the clipboard only when you click **Copy link** in the popup. Version 1.4.0 removed automatic copying and the scripting permission.

## Notices on YouTube
The extension shows notices inside YouTube pages after a send or room change. Notices can include video titles. The extension keeps the room key, room address, API key and server error bodies out of these messages. **Go to Room** asks the extension to open your saved room.

## Deleting your data
- **Queue**: use **Clear queue** in the extension popup, or remove videos one by one.
- **API key**: open **Settings**, empty the field and save.
- **Everything in this browser**: remove the extension.
- Copies synced to your Google Account are handled by Google. You can manage your Chrome sync data in your Google Account.

## Permissions
- `storage`: to save the data listed above.
- `tabs`: to read tab addresses and titles (for auto-sync, the keyboard shortcuts and the right-click menu), and to find, open and focus your room's tab.
- `contextMenus`: to add "Send to Watch2Gether" and "Add to Y2W queue" to the right-click menu.
- `*://*.youtube.com/*`: to add the buttons, read video links and titles, look up missing titles via oEmbed and show notices on YouTube.
- `https://w2g.tv/*`: to find your room's tab and work with w2g.tv pages.
- `https://api.w2g.tv/*`: to send the requests described above.

The extension's page scripts run on `*://*.youtube.com/*`, `*://w2g.tv/*` and `*://*.w2g.tv/*`.

## Changes to this policy
Changes are published in this document, in the project repository.

## Contact
Questions? Open an issue in our [GitHub repository](https://github.com/fedevgonzalez/youtube-to-w2g). Issues are public: do not include your API key or room keys.
