let lastUnknownAccessKey = null;

// Auto-sync: Listen for W2G URL visits and extract room ID
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only process when URL is updated and complete
  if (changeInfo.status === 'complete' && tab.url) {
    try {
      // Check if auto-sync is enabled
      const settings = await chrome.storage.sync.get(['autoSync', 'roomKey']);
      if (settings.autoSync === false) {
        return;
      }

      // Match W2G URLs: https://w2g.tv/?r=xxxx or https://w2g.tv/rooms/xxxx or ?access_key=xxx
      const url = new URL(tab.url);
      if (url.hostname === 'w2g.tv' || url.hostname === 'www.w2g.tv') {
        let newRoomKey = null;

        // Extract from ?r= parameter (direct streamkey)
        if (url.searchParams.has('r')) {
          newRoomKey = url.searchParams.get('r');
        }
        // Extract from /rooms/ path (direct streamkey)
        else if (url.pathname.includes('/rooms/')) {
          const pathParts = url.pathname.split('/rooms/');
          if (pathParts[1]) {
            newRoomKey = pathParts[1].split('/')[0]; // Get first part after /rooms/
          }
        }
        // Extract from ?access_key= parameter (need to lookup streamkey)
        else if (url.searchParams.has('access_key')) {
          const accessKey = url.searchParams.get('access_key');

          // Load stored room info to find matching roomKey
          const roomData = await chrome.storage.sync.get(['roomInfo', 'roomKey']);
          if (roomData.roomInfo && roomData.roomInfo.accessKey === accessKey) {
            // We have this room's info, use its roomKey
            newRoomKey = roomData.roomInfo.roomKey;
            // Reset last unknown access key since we found a match
            lastUnknownAccessKey = null;
          } else if (roomData.roomKey && roomData.roomKey.trim()) {
            // User has manually saved a roomKey - associate it with this access_key
            newRoomKey = roomData.roomKey;

            // Create roomInfo to remember this association
            const roomInfo = {
              roomKey: newRoomKey,
              streamkey: newRoomKey,
              accessKey: accessKey,
              created: Date.now(),
              source: 'manual-association'
            };
            await chrome.storage.sync.set({ roomInfo: roomInfo });

            // Reset last unknown access key
            lastUnknownAccessKey = null;
          } else {
            // Unknown access_key and no manual roomKey - can't sync without streamkey
            // Only show notification if this is a new unknown access_key
            // (different from the previous one or from the stored one)
            const shouldNotify = accessKey !== lastUnknownAccessKey &&
                               (!roomData.roomInfo || roomData.roomInfo.accessKey !== accessKey);

            if (shouldNotify) {
              await showNotification('Cannot sync: Room not created through Y2W extension', 'info');
              lastUnknownAccessKey = accessKey;
            }
          }
        }

        if (newRoomKey) {
          const currentRoomKey = settings.roomKey;

          // Only sync and notify if room key changed
          if (newRoomKey !== currentRoomKey) {
            await chrome.storage.sync.set({ roomKey: newRoomKey });

            // Show notification via content script
            await showNotification('Auto-sync: Room synced!', 'success');

            // Reset last unknown access key since we successfully synced a room
            lastUnknownAccessKey = null;
          }
        }
      }
    } catch (error) {
      console.error('Auto-sync error:');
    }
  }
});

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'sendToW2G') {
    // Get the tab ID from sender
    const tabId = sender.tab?.id;
    handleSendToW2G(request.videoUrl, request.videoTitle, tabId)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true; // Keep message channel open for async response
  } else if (request.action === 'sendBatch') {
    sendBatch(request.items, request.batch, request.checked).then(sendResponse);
    return true;
  } else if (request.action === 'playNow') {
    playNow(request.videoUrl, sender.tab?.id ?? null, request.sendId).then(sendResponse)
      .catch(() => sendResponse({ success: false, error: 'Could not play the video.' }));
    return true;
  } else if (request.action === 'isSending') {
    sendResponse({ sending: isSending(request.videoUrl) });
  } else if (request.action === 'queueAdd') {
    queueAdd(request.videoUrl, request.videoTitle)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'queueRemove') {
    queueRemove(request.videoUrl)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'queueClear') {
    queueClear()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'queueSend') {
    queueSend()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'checkApiKeyValid') {
    checkApiKeyValid()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ valid: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'openPopup') {
    openSettings(sender.tab?.id)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'goToRoom') {
    handleGoToRoom(request.roomUrl)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  } else if (request.action === 'streamkeyFound') {
    handleStreamkeyFound(request.streamkey, request.accessKey, request.source)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: 'Could not complete the request.' }));
    return true;
  }
});

/**
 * Opens the settings popup. openPopup() needs Chrome 127+ and can reject (e.g.
 * no focused window); the person is then told to open it from the toolbar. Not
 * opened as a tab: a lingering form could save a stale room over an auto-sync.
 */
async function openSettings(tabId) {
  try {
    await chrome.action.openPopup();
  } catch (e) {
    await showNotification('Click the Y2W icon in your browser toolbar to finish setting it up.', 'info', tabId);
  }
}

/**
 * Handles streamkey found by W2G content script
 *
 * @param {string} streamkey - The room streamkey extracted from W2G
 * @param {string} accessKey - The access_key from the URL
 * @param {string} source - Detection method used
 * @returns {Promise<Object>} Result object
 */
async function handleStreamkeyFound(streamkey, accessKey, source) {
  try {
    // Check if auto-sync is enabled
    const settings = await chrome.storage.sync.get(['autoSync', 'roomKey']);
    if (settings.autoSync === false) {
      return { success: false, message: 'Auto-sync is disabled' };
    }

    // Check if this is a new/different room
    const currentRoomKey = settings.roomKey;
    if (streamkey === currentRoomKey) {
      return { success: true, message: 'Already synced' };
    }

    // Create room info object
    const roomInfo = {
      roomKey: streamkey,
      streamkey: streamkey,
      accessKey: accessKey,
      created: Date.now(),
      source: source
    };

    // Save the streamkey and room info
    await chrome.storage.sync.set({
      roomKey: streamkey,
      roomInfo: roomInfo
    });

    // Show notification
    await showNotification('Auto-sync: Room synced!', 'success');

    // Reset last unknown access key since we successfully synced a room
    lastUnknownAccessKey = null;

    return { success: true, message: 'Streamkey synced' };

  } catch (error) {
    console.error('[Y2W] Error handling streamkey:');
    return { success: false, error: 'Could not complete the request.' };
  }
}

function handleSendToW2G(videoUrl, videoTitle, tabId = null) {
  return sendItems([{ url: videoUrl, title: videoTitle }], { tabId });
}

async function videoTitleFor({ url, title }) {
  const text = typeof title === 'string' ? title.trim() : '';
  if (text && !/^YouTube( Video)?$/i.test(text)) return text;
  try {
    const response = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), {
      credentials: 'omit', signal: AbortSignal.timeout(3000)
    });
    if (response.ok) {
      const data = await response.json();
      if (data.title?.trim()) return data.title.trim();
    }
  } catch {
    // A title lookup must never prevent a send.
  }
  return 'YouTube video';
}

function apiErrorMessage(status) {
  if (status === 429) return 'Too many videos sent to Watch2Gether. Wait a minute and try again.';
  if (status >= 500) return 'Watch2Gether is not responding right now. Try again in a few minutes.';
  return 'Watch2Gether did not accept the video. Check the room in the extension settings.';
}

const missingKey = 'Please configure your W2G API key in the extension popup.';
const changedRoom = 'The room changed. The list was stopped.';

async function postToW2G(path, apiKey, body) {
  let response;
  const creating = path === 'create.json';
  try {
    response = await fetch('https://api.w2g.tv/rooms/' + path, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ w2g_api_key: apiKey, ...body }),
      redirect: 'error', // Never forward the key to a redirect target.
      signal: AbortSignal.timeout(25000)
    });
    if (response.ok) return creating ? await response.json() : null;
  } catch (error) {
    const late = error.name === 'TimeoutError';
    const message = late ? 'Watch2Gether is taking too long. Check the room before sending again.'
      : 'Could not reach Watch2Gether. Check your connection and try again.';
    throw { error: message, uncertain: !response || late || error.name === 'AbortError' || error.name === 'TypeError' };
  }

  // Never log a response body: W2G can echo a room address or a key.
  const status = response.status;
  if (status === 401 || (creating && status === 403)) {
    await setApiKeyValidity(apiKey, false);
    throw { error: 'Invalid API key. Please check your API key in the extension settings.', status };
  }
  throw { error: apiErrorMessage(status), status };
}

let sendLine = Promise.resolve();
const inLine = new Set();

function inOrder(fn) {
  const result = sendLine.then(fn);
  sendLine = result.catch(() => {});
  return result;
}

function sendItems(items, options = {}) {
  // A queue snapshot can still be loading when it takes its place in line.
  if (Array.isArray(items)) inLine.add(items);
  return inOrder(async () => {
    items = await items;
    if (!items.length) return { success: false, error: 'Queue is empty' };
    inLine.add(items);
    const resolved = await Promise.all(items.map(async item => ({
      url: item.url, title: await videoTitleFor(item)
    })));
    return postItems(resolved, options);
  }).finally(() => inLine.delete(items));
}

function isSending(videoUrl) {
  return [...inLine].some(items => items.some(i => i.url === videoUrl));
}

async function sendBatch(items, batch, checked) {
  if (typeof batch !== 'string' || !batch.trim() || !Array.isArray(items) ||
      !items.length || items.length > 25 || items.some(i => !canonicalVideoUrl(i?.url))) {
    return { success: false, sent: 0, uncertain: false, roomChanged: false, hasRoom: false, error: 'Invalid video batch.' };
  }
  return sendItems(items.map(i => ({ url: canonicalVideoUrl(i.url), title: i.title })), { batch, checked });
}

async function postItems(items, { batch, tabId, checked }, newRoom = false) {
  const result = { success: false, sent: 0, uncertain: false, roomChanged: false, hasRoom: false };
  const single = tabId !== undefined;
  if (single) Object.assign(result, { title: items[0].title, canPlayNow: false });
  const batchKey = batch && 'batch:' + batch;
  try {
    const config = await chrome.storage.sync.get(['apiKey', 'roomKey', 'createNewRoom']);
    const { apiKey } = config;
    let roomKey = config.roomKey;
    result.hasRoom = !!roomKey;
    if (!apiKey) return { ...result, error: missingKey };

    // A batch owns its destination even when the first request went unconfirmed.
    const saved = batch && (await chrome.storage.session.get([batchKey]))[batchKey];
    const target = saved?.replacing || saved?.pending || saved;
    if (target && target !== roomKey) return { ...result, roomChanged: true, error: changedRoom };
    // A pending destination is pinned, but only W2G or "They are there" confirms delivery.
    const first = batch && !checked && (!target || !!saved.pending);
    const creating = !roomKey || newRoom || saved?.replacing || (config.createNewRoom && !target);
    if (creating) {
      if (batch) result.hasRoom = false;
      const data = await postToW2G('create.json', apiKey, { share: items[0].url });
      if (!data?.streamkey) return { ...result, error: 'Invalid room creation response - missing streamkey' };
      roomKey = data.streamkey;
      result.sent = 1;
      result.hasRoom = true;
      if (batch) await chrome.storage.session.set({ [batchKey]: roomKey });
      const roomInfo = {
        roomKey, streamkey: roomKey,
        accessKey: data.access_key || data.accesskey || null,
        roomId: data.room_id || data.roomid || null,
        created: Date.now()
      };
      const current = await chrome.storage.sync.get(['roomKey', 'recentRooms']);
      if (current.roomKey !== config.roomKey) {
        const recentRooms = [...new Set([current.roomKey, roomKey, ...(current.recentRooms || [])].filter(Boolean))].slice(0, 6);
        await chrome.storage.sync.set({ recentRooms });
      } else {
        await chrome.storage.sync.set({ roomKey, roomInfo });
        await chrome.tabs.create({ url: 'https://w2g.tv/?r=' + roomKey });
      }
      await setApiKeyValidity(apiKey, true);
      await noteRoom(roomKey, items[0].title, true);
    } else if (first && !target) {
      await chrome.storage.session.set({ [batchKey]: { pending: roomKey } });
    } else if (checked && saved?.pending) {
      await chrome.storage.session.set({ [batchKey]: roomKey });
    }

    if (items.length > result.sent) {
      if (batch && (await chrome.storage.sync.get(['roomKey'])).roomKey !== roomKey) {
        return { ...result, roomChanged: true, error: changedRoom };
      }
      try {
        await postToW2G(roomKey + '/playlists/current/playlist_items/sync_update', apiKey, {
          add_items: items.slice(result.sent)
        });
      } catch (failure) {
        // Only the first request can replace a refused playlist destination.
        // Remember the pending creation in case its answer never arrives.
        if (failure.status === 403 && first && !creating) {
          await chrome.storage.session.set({ [batchKey]: { replacing: roomKey } });
          return postItems(items, { batch });
        }
        if (failure.status === 403 && !creating && !batch) {
          await showNotification('Room access denied. Creating new room...', 'info');
          const current = await chrome.storage.sync.get(['roomKey']);
          return postItems(items, { tabId }, current.roomKey === roomKey);
        }
        throw failure;
      }
      result.sent = items.length;
      if (first && !creating) await chrome.storage.session.set({ [batchKey]: roomKey });
      if (!creating) await noteRoom(roomKey, items[0].title, false);
    }
    result.success = true;
    if (batch) return { ...result, error: null };

    if (single && !creating) {
      const { recentSends = [] } = await chrome.storage.session.get(['recentSends']);
      result.sendId = crypto.randomUUID();
      recentSends.unshift({ sendId: result.sendId, tabId, url: canonicalVideoUrl(items[0].url), roomKey });
      await chrome.storage.session.set({ recentSends: recentSends.slice(0, 20) });
      result.canPlayNow = true;
    }
    if (!creating) {
      const tabs = await chrome.tabs.query({ url: '*://w2g.tv/*' });
      result.tabFocused = tabs.some(tab => tab.url?.includes(roomKey));
    }
    const count = items.length;
    const message = creating
      ? (count > 1 ? `Created new W2G room with ${count} videos!` : 'Created new W2G room with video!')
      : (count > 1 ? `${count} videos added to W2G playlist!` : 'Video added to W2G playlist!');
    return { ...result, count, action: creating ? 'created_room' : 'added_to_playlist', message };
  } catch (failure) {
    const error = !batch && result.sent === 1 && failure.status
      ? `Room created with 1 of ${items.length} videos; ${items.length - 1} remain queued`
      : failure.error || 'Could not finish the send. Check the room.';
    return { ...result, success: false, uncertain: !!failure.uncertain, error };
  }
}

function playNow(videoUrl, tabId, sendId) {
  return inOrder(async () => {
    const url = canonicalVideoUrl(videoUrl);
    const { recentSends = [] } = await chrome.storage.session.get(['recentSends']);
    const send = sendId && recentSends.find(s => s.sendId === sendId && s.tabId === tabId && s.url === url);
    if (!url || !send) return { success: false, error: 'This video is no longer available to play.' };
    const { apiKey } = await chrome.storage.sync.get(['apiKey']);
    if (!apiKey) return { success: false, error: missingKey };
    try {
      await postToW2G(send.roomKey + '/sync_update', apiKey, { item_url: url });
      return { success: true, error: null };
    } catch (failure) {
      return { success: false, error: failure.error || 'Could not play the video.' };
    }
  });
}

/**
 * Normalizes any YouTube video URL (watch?v=, /shorts/, /live/, youtu.be/, /embed/)
 * to https://www.youtube.com/watch?v=ID. Returns null if it isn't one.
 */
function canonicalVideoUrl(raw) {
  try {
    const u = new URL(raw);
    let id = null;
    if (u.hostname === 'youtu.be') {
      id = u.pathname.split('/')[1];
    } else if (/(^|\.)youtube\.com$/.test(u.hostname)) {
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/);
      id = m ? m[1] : (u.pathname === '/watch' ? u.searchParams.get('v') : null);
    }
    return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
  } catch (e) {
    return null;
  }
}

const QUEUE_MAX = 50;

// Serializes read-modify-write cycles (queue, recentRooms) so they never
// interleave; the callback must re-read its data inside the lock.
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

function noteRoom(key, title, created) {
  return serial(async () => {
    const { roomKey, recentRooms = [] } = await chrome.storage.sync.get(['roomKey', 'recentRooms']);
    const { roomNotes = {} } = await chrome.storage.local.get(['roomNotes']);
    const keep = new Set([roomKey, ...recentRooms]);
    let changed = false;
    for (const old of Object.keys(roomNotes)) {
      if (!keep.has(old)) {
        delete roomNotes[old];
        changed = true;
      }
    }
    if (key && keep.has(key) && !Object.hasOwn(roomNotes, key)) {
      roomNotes[key] = { title, created, at: Date.now() };
      changed = true;
    }
    if (changed) await chrome.storage.local.set({ roomNotes });
  });
}

async function getQueue() {
  const { queue } = await chrome.storage.local.get(['queue']);
  return Array.isArray(queue) ? queue : [];
}

function queueAdd(videoUrl, videoTitle) {
  const url = canonicalVideoUrl(videoUrl);
  if (!url) {
    return Promise.resolve({ success: false, error: 'Not a YouTube video URL' });
  }
  return serial(async () => {
    const queue = await getQueue();
    if (queue.some(i => i.url === url)) {
      return { success: true, count: queue.length, duplicate: true };
    }
    if (queue.length >= QUEUE_MAX) {
      return { success: false, error: `Queue is full (${QUEUE_MAX} videos)` };
    }
    queue.push({ url, title: await videoTitleFor({ url, title: videoTitle }), added: Date.now() });
    await chrome.storage.local.set({ queue });
    return { success: true, count: queue.length, duplicate: false };
  });
}

function queueRemove(videoUrl) {
  const url = canonicalVideoUrl(videoUrl) || videoUrl;
  return serial(async () => {
    const queue = (await getQueue()).filter(i => i.url !== url);
    await chrome.storage.local.set({ queue });
    return { success: true, count: queue.length };
  });
}

function queueClear() {
  return serial(async () => {
    await chrome.storage.local.set({ queue: [] });
    return { success: true, count: 0 };
  });
}

let sendingQueue = false;

// Sends the whole queue and removes exactly the delivered items: all of them
// on success, only the delivered prefix on a partial failure, none otherwise.
// A retry after a partial failure goes to the saved room, or, with createNewRoom
// on, to a new room for only the remaining items (each send creates a room).
async function queueSend() {
  if (sendingQueue) {
    return { success: false, error: 'A send is already in progress' };
  }
  sendingQueue = true;
  try {
    const snapshot = serial(getQueue);
    const result = await sendItems(snapshot);
    if (result.sent > 0) {
      const delivered = (await snapshot).slice(0, result.sent);
      await serial(async () => {
        const queue = (await getQueue()).filter(i => !delivered.some(d => d.url === i.url && d.added === i.added));
        await chrome.storage.local.set({ queue });
      });
    }
    return result;
  } finally {
    sendingQueue = false;
  }
}

// While a result flash is showing, queue-count updates wait for the timer
let flashTimer = null;
let badgeGen = 0; // bumped on every badge write so a stale async restore can be dropped

function updateBadge(count) {
  if (flashTimer) return;
  badgeGen++;
  chrome.action.setBadgeText({ text: count ? String(count) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#4CAF50' });
}

// Briefly shows the outcome on the toolbar icon (works on any site), then
// restores the queue count.
function flashBadge(ok) {
  clearTimeout(flashTimer);
  badgeGen++;
  chrome.action.setBadgeText({ text: ok ? '✓' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#4CAF50' : '#D93025' });
  flashTimer = setTimeout(() => {
    flashTimer = null;
    refreshBadge();
  }, 2500);
}

// Shows the stored queue count, unless a newer badge write happened while reading
function refreshBadge() {
  const gen = badgeGen;
  return getQueue().then(q => { if (gen === badgeGen) updateBadge(q.length); }).catch(() => {});
}

// Restore badge whenever the service worker starts
refreshBadge();

chrome.storage.onChanged.addListener(async (changes, area) => {
  try {
    if (area === 'local' && changes.queue) {
      updateBadge((changes.queue.newValue || []).length);
    } else if (area === 'sync' && changes.roomKey && changes.roomKey.newValue) {
      // Keep the most recent rooms (max 6, deduped) whatever path changed roomKey
      const key = changes.roomKey.newValue;
      await serial(async () => {
        const { recentRooms } = await chrome.storage.sync.get(['recentRooms']);
        const list = [key, ...(recentRooms || []).filter(k => k !== key)].slice(0, 6);
        await chrome.storage.sync.set({ recentRooms: list });
      });
    }
    if (area === 'sync' && (changes.roomKey || changes.recentRooms)) await noteRoom();
  } catch (error) {
    console.error('storage.onChanged error:');
  }
});

const VIDEO_PATTERNS = ['*://*.youtube.com/watch*', '*://*.youtube.com/shorts/*', '*://*.youtube.com/embed/*', '*://*.youtube.com/live/*', '*://youtu.be/*'];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const items = [['send', 'Send to Watch2Gether'], ['queue', 'Add to Y2W queue']];
    for (const [kind, title] of items) {
      chrome.contextMenus.create({
        id: `${kind}-link`, title, contexts: ['link'], targetUrlPatterns: VIDEO_PATTERNS
      });
      chrome.contextMenus.create({
        id: `${kind}-page`, title, contexts: ['page', 'video'], documentUrlPatterns: VIDEO_PATTERNS
      });
    }
  });
});

/**
 * Sends or queues a video from a context menu / shortcut and reports the
 * outcome through the in-page notification and a toolbar badge flash (the
 * latter also works on non-YouTube sites, where link items can be used).
 */
async function actOnVideo(send, rawUrl, title, tabId) {
  const url = canonicalVideoUrl(rawUrl);
  if (!url) {
    await showNotification('Open a video first', 'info');
    flashBadge(false);
    return;
  }
  if (send) {
    const r = await handleSendToW2G(url, title, tabId);
    flashBadge(r.success);
    const message = r.canPlayNow ? 'Added: ' + r.title : r.message;
    await showNotification(r.success ? message : r.error, r.success ? 'success' : 'error', tabId, r.success && r.hasRoom, r.canPlayNow ? url : null, r.sendId);
  } else {
    const r = await queueAdd(url, title);
    flashBadge(r.success);
    await showNotification(
      r.success ? (r.duplicate ? 'Already in the Y2W queue' : `Added to Y2W queue (${r.count})`) : r.error,
      r.success ? 'success' : 'error'
    );
  }
}

const pageTitle = (tab) => ((tab && tab.title) || '').replace(/ - YouTube$/, '');

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const isLink = info.menuItemId.endsWith('-link');
  actOnVideo(
    info.menuItemId.startsWith('send'),
    isLink ? info.linkUrl : info.pageUrl,
    isLink ? '' : pageTitle(tab),
    tab && tab.id
  ).catch(error => console.error('Context menu error:'));
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  try {
    if (!tab || !tab.url) {
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    }
    if (!tab || !/^https?:\/\/([^/]*\.)?(youtube\.com|youtu\.be)\//.test(tab.url || '')) {
      return; // Not a YouTube tab - nothing to do
    }
    await actOnVideo(command === 'send-video', tab.url, pageTitle(tab), tab.id);
  } catch (error) {
    console.error('Command error:');
  }
});

/**
 * Short fingerprint identifying which API key a cached validity result
 * belongs to, so a result produced by one key is never applied to another.
 *
 * @param {string|null|undefined} apiKey
 * @returns {string|null}
 */
function keyFingerprint(apiKey) {
  return apiKey ? apiKey.slice(-6) : null;
}

/**
 * Caches whether a real API request (create room, or add to playlist)
 * succeeded or failed with an invalid-key response, tagged with a
 * fingerprint of the key that produced the result.
 *
 * Guards against a stale write: if the user changes/clears the API key
 * while a request made with the old key is still in flight (or chrome.storage.sync
 * synced a different key from another device), a late-arriving result for
 * that old key is discarded instead of being applied to the current key.
 *
 * @param {string} apiKeyUsed - The API key that produced this result
 * @param {boolean} valid
 */
async function setApiKeyValidity(apiKeyUsed, valid) {
  const current = await chrome.storage.sync.get(['apiKey']);
  if (keyFingerprint(current.apiKey) !== keyFingerprint(apiKeyUsed)) {
    // The stored key changed since this request was issued - stale result.
    return;
  }
  await chrome.storage.sync.set({
    apiKeyValid: valid,
    apiKeyValidFor: keyFingerprint(apiKeyUsed)
  });
}

/**
 * Checks if the stored API key is valid.
 *
 * The W2G API has no side-effect-free way to validate a key (every
 * documented endpoint creates or modifies a room), so this never makes a
 * network request. Validity is only known once a real request has been
 * made (see handleSendToW2G / setApiKeyValidity): a successful room
 * creation or playlist add marks the key valid, a 401 (or a 401/403 on
 * room creation) marks it invalid. Until a real request has happened for
 * the currently saved key, the key is assumed valid so the user isn't
 * blocked from trying.
 *
 * @returns {Promise<Object>} Object with valid status and API key if exists
 */
async function checkApiKeyValid() {
  try {
    const config = await chrome.storage.sync.get(['apiKey', 'apiKeyValid', 'apiKeyValidFor']);

    if (!config.apiKey) {
      return { valid: false, hasApiKey: false };
    }

    // Only trust the cached result if it was produced by this exact key.
    const cacheAppliesToCurrentKey = config.apiKeyValidFor === keyFingerprint(config.apiKey);
    const valid = cacheAppliesToCurrentKey ? config.apiKeyValid !== false : true;

    return {
      valid,
      hasApiKey: true,
      error: valid ? undefined : 'Invalid API key'
    };

  } catch (error) {
    console.error('Error checking API key validity:');
    return { valid: false, hasApiKey: false, error: 'Could not complete the request.' };
  }
}

/**
 * Handles navigating to a W2G room - either focuses existing tab or opens new one
 *
 * @param {string} [roomUrl] - The room URL to navigate to; when omitted, the
 *   saved room is used (the content script never receives the room address)
 * @returns {Promise<Object>} Result object with success status
 */
async function handleGoToRoom(roomUrl) {
  try {
    if (!roomUrl) {
      const { roomKey } = await chrome.storage.sync.get(['roomKey']);
      if (!roomKey) {
        return { success: false, error: 'No room saved yet' };
      }
      roomUrl = `https://w2g.tv/?r=${roomKey}`;
    }
    // Extract identifiers from URL to match existing tabs
    const url = new URL(roomUrl);
    let searchParams = [];

    if (url.searchParams.has('access_key')) {
      searchParams.push(url.searchParams.get('access_key'));
    }

    if (url.pathname.includes('/rooms/')) {
      const roomKey = url.pathname.split('/rooms/')[1];
      if (roomKey) {
        searchParams.push(roomKey);
      }
    }

    if (url.searchParams.has('r')) {
      searchParams.push(url.searchParams.get('r'));
    }

    // Find existing W2G tabs
    const tabs = await chrome.tabs.query({ url: '*://w2g.tv/*' });

    // Try to find a tab that matches any of our search parameters
    let matchingTab = null;
    for (const tab of tabs) {
      for (const param of searchParams) {
        if (tab.url && tab.url.includes(param)) {
          matchingTab = tab;
          break;
        }
      }
      if (matchingTab) break;
    }

    if (matchingTab) {
      // Focus existing tab
      await chrome.tabs.update(matchingTab.id, { active: true });
      await chrome.windows.update(matchingTab.windowId, { focused: true });
      return { success: true, action: 'focused_existing_tab' };
    } else {
      // Open new tab
      await chrome.tabs.create({ url: roomUrl });
      return { success: true, action: 'opened_new_tab' };
    }

  } catch (error) {
    console.error('Error navigating to W2G room:');
    return { success: false, error: 'Could not complete the request.' };
  }
}

/**
 * Shows a notification to the user via content script on YouTube tabs. Never
 * pass a room key or room address here: page scripts can read what YouTube
 * shows, so the content script asks for the room when "Go to Room" is clicked.
 *
 * @param {string} message - The notification message
 * @param {string} type - The notification type ('success', 'error', 'info')
 * @param {number} [tabId] - Tab to notify; defaults to the active YouTube tab
 * @param {boolean} [goToRoom] - Offer a "Go to Room" button (success notices only)
 * @returns {Promise<void>}
 */
async function showNotification(message, type = 'info', tabId, goToRoom = false, videoUrl = null, sendId) {
  try {
    // The given tab, else the active YouTube tabs
    const tabs = tabId ? [{ id: tabId }] : await chrome.tabs.query({ url: '*://*.youtube.com/*', active: true });

    if (tabs.length > 0) {
      // Send notification to the first of them
      chrome.tabs.sendMessage(tabs[0].id, {
        action: 'showNotification',
        message: message,
        type: type,
        goToRoom: !!goToRoom,
        ...(videoUrl && { videoUrl, sendId, canPlayNow: true })
      }).catch(() => {
        // Content script may not be loaded yet
      });
    }
  } catch (error) {
    console.error('Error showing notification:');
  }
}
