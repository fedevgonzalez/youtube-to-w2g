/**
 * Regresiones del issue 6 en js/background.js, con dobles de la API chrome.
 * Cada boot() es un arranque del service worker sobre el mismo almacenamiento,
 * que es lo que pasa cuando Chrome lo suspende y lo vuelve a levantar.
 *
 *   node --test test/service-worker.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../js/background.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const video = { action: 'sendToW2G', videoUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', videoTitle: 't' };

function area(data = {}) {
  return {
    get: async (keys) => {
      await tick();
      return structuredClone(Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]])));
    },
    set: async (values) => { await tick(); Object.assign(data, structuredClone(values)); },
  };
}

function browser({ openPopup, autoCopy = true, fetch = async () => ({ ok: true }), log = () => {}, timeout = AbortSignal.timeout } = {}) {
  const storage = {
    sync: area({ apiKey: 'test-key', roomKey: 'room', autoCopy }),
    local: area(),
    session: area(),
    onChanged: { addListener() {} },
  };
  const notes = [];
  const copies = [];
  const tabsOpened = [];
  const event = { addListener() {} };
  const boot = () => {
    let onMessage;
    const chrome = {
      storage,
      runtime: { onMessage: { addListener: (f) => (onMessage = f) }, onInstalled: event },
      tabs: {
        onUpdated: event,
        onRemoved: event,
        query: async () => [{ id: 1, url: video.videoUrl }],
        sendMessage: async (id, m) => { notes.push([id, m.message]); },
        create: async (o) => { tabsOpened.push(o.url); },
      },
      scripting: { executeScript: async ({ args }) => { copies.push(args[0]); } },
      action: { openPopup, setBadgeText() {}, setBadgeBackgroundColor() {} },
      contextMenus: { onClicked: event },
      commands: { onCommand: event },
    };
    vm.runInNewContext(source, {
      chrome, crypto, URL, AbortSignal: { timeout }, setTimeout, clearTimeout,
      console: { log, error: log, warn: log }, fetch,
    });
    return (request, tabId = 1) => new Promise((resolve) => {
      if (!onMessage(request, { tab: { id: tabId } }, r => resolve(structuredClone(r)))) resolve({});
    });
  };
  return { boot, notes, copies, tabsOpened, storage };
}

for (const autoCopy of [true, false]) {
  test(`S2 ignores saved autoCopy=${autoCopy} across tabs and restarts`, async () => {
    const { boot, copies, notes, storage } = browser({ autoCopy });
    assert.equal((await boot()(video)).success, true);
    const restarted = boot();
    const results = await Promise.all([restarted(video), restarted(video, 2)]);
    assert.ok(results.every(r => r.success));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([copies, notes], [[], []]);
    assert.deepEqual(await storage.sync.get(['autoCopy']), { autoCopy });
  });
}

const hint = [7, 'Click the Y2W icon in your browser toolbar to finish setting it up.'];
for (const [name, openPopup, expected] of [
  ['abre el popup sin avisos de mas', async () => {}, []],
  ['rechazado: avisa en la pestana desde la que se intento', async () => { throw new Error('Could not find an active browser window.'); }, [hint]],
  ['inexistente (Chrome < 127): avisa en la pestana desde la que se intento', undefined, [hint]],
]) {
  test(`openPopup ${name}`, async () => {
    const { boot, notes, tabsOpened } = browser({ openPopup });
    assert.equal((await boot()({ action: 'openPopup' }, 7)).success, true);
    assert.deepEqual(notes, expected);
    assert.deepEqual(tabsOpened, [], 'una pestana con los ajustes podria guardar una sala vieja');
  });
}

const item = n => ({ url: 'https://www.youtube.com/watch?v=' + String(n).padStart(11, 'a'), title: 'Title ' + n });
const batch = (items, batch = 'list') => ({ action: 'sendBatch', items, batch });
const play = { action: 'playNow', videoUrl: video.videoUrl };

function server(...answers) {
  const requests = [], logs = [], limits = [];
  const b = browser({
    log: (...args) => logs.push(args.join(' ')),
    timeout: ms => { limits.push(ms); return AbortSignal.timeout(ms === 3000 ? 10 : ms); },
    async fetch(url, opts) {
      requests.push({ url, ...opts, body: opts.body && JSON.parse(opts.body) });
      const answer = answers.shift() ?? 200;
      if (answer === 'offline') throw new TypeError('test-key private-room');
      if (answer === 'timeout') throw new DOMException('timeout', 'TimeoutError');
      if (answer === 'slow') return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason)));
      if (typeof answer === 'function') return answer();
      if (typeof answer === 'number') return new Response('test-key private-room', { status: answer });
      return Response.json(answer);
    }
  });
  return { ...b, requests, logs, limits };
}

test('S1/S4 creation keeps the room private, records the first video only and cannot play now', async () => {
  const b = server({ streamkey: 'private-room', access_key: 'secret-access' });
  await b.storage.sync.set({ roomKey: '' });
  const r = await b.boot()(video);
  assert.deepEqual([r.success, r.sent, r.hasRoom, r.title, r.canPlayNow], [true, 1, true, 't', false]);
  assert.doesNotMatch(JSON.stringify([r, b.notes, b.logs]), /test-key|private-room|secret-access|roomKey|roomUrl/);
  assert.equal((await b.boot()(play)).success, false);
  assert.equal(b.requests.length, 1);
  assert.deepEqual(b.tabsOpened, ['https://w2g.tv/?r=private-room']);
  const { roomNotes } = await b.storage.local.get('roomNotes');
  assert.ok(roomNotes['private-room'].at > 0);
  assert.equal(roomNotes['private-room'].created, true);
  assert.equal(roomNotes['private-room'].title, 't');
  await b.boot()({ ...video, videoTitle: 'second' });
  assert.deepEqual(await b.storage.local.get('roomNotes'), { roomNotes });
});

test('S1 a saved room gets its first note only after a confirmed send', async () => {
  const b = server(500);
  await b.storage.sync.set({ roomKey: 'private-room', recentRooms: ['other'] });
  await b.storage.local.set({ roomNotes: { other: { title: 'old' } } });
  const r = await b.boot()(video);
  assert.equal(r.success, false);
  assert.doesNotMatch(JSON.stringify([r, b.logs, b.notes]), /private-room|test-key/);
  assert.deepEqual(await b.storage.local.get('roomNotes'), { roomNotes: { other: { title: 'old' } } });
  await b.boot()(video);
  const { roomNotes } = await b.storage.local.get('roomNotes');
  assert.equal(roomNotes.other.title, 'old');
  const note = roomNotes['private-room'];
  assert.ok(note.at > 0);
  assert.deepEqual([note.title, note.created], ['t', false]);
});

test('S3 ordered batches stay in the created room after restart, then stop on a switch', async () => {
  const b = server({ streamkey: 'private-room' });
  await b.storage.sync.set({ roomKey: '', createNewRoom: true });
  const items = Array.from({ length: 25 }, (_, i) => item(i));
  const first = await b.boot()(batch(items));
  assert.deepEqual([first.success, first.sent, first.uncertain, first.roomChanged, first.hasRoom], [true, 25, false, false, true]);
  assert.equal(b.requests[0].body.share, items[0].url);
  assert.deepEqual(b.requests[1].body.add_items, items.slice(1));
  const next = await b.boot()(batch([item(25)]));
  assert.equal(next.sent, 1);
  assert.deepEqual(b.requests[2].body.add_items, [item(25)]);
  assert.ok(b.requests.slice(1).every(r => r.url.includes('/rooms/private-room/')));
  await b.storage.sync.set({ roomKey: 'other' });
  const stop = await b.boot()(batch([item(26)]));
  assert.deepEqual([stop.success, stop.sent, stop.uncertain, stop.roomChanged], [false, 0, false, true]);
  assert.match(stop.error, /room.*changed/i);
  assert.equal(b.requests.length, 3);
  assert.deepEqual(b.notes, []);
  assert.doesNotMatch(JSON.stringify([first, next, stop, b.logs]), /private-room|test-key|roomKey|roomUrl/);
});

for (const status of [401, 403, 429, 500, 'offline', 'timeout']) {
  const uncertain = typeof status === 'string';
  test(`S3 ${status} on a saved room never retries or splits a list`, async () => {
    const b = server(200, status);
    await b.storage.sync.set({ roomKey: 'private-room' });
    const start = await b.boot()(batch([item(1)]));
    assert.equal(start.sent, 1);
    const r = await b.boot()(batch([item(2)]));
    assert.deepEqual([r.success, r.sent, r.uncertain, r.roomChanged, r.hasRoom], [false, 0, uncertain, false, true]);
    assert.ok(r.error);
    assert.equal(b.requests.length, 2);
    assert.deepEqual(b.requests[1].body.add_items, [item(2)]);
    assert.deepEqual([b.tabsOpened, b.notes], [[], []]);
    assert.equal((await b.storage.sync.get('roomKey')).roomKey, 'private-room');
    assert.equal((await b.boot()({ action: 'checkApiKeyValid' })).valid, status !== 401);
    assert.doesNotMatch(JSON.stringify([r, b.logs]), /test-key|private-room/);
  });

  test(`S3 creation followed by ${status} counts the confirmed first video`, async () => {
    const b = server({ streamkey: 'private-room' }, status);
    await b.storage.sync.set({ roomKey: '' });
    const r = await b.boot()(batch([item(1), item(2)]));
    assert.deepEqual([r.success, r.sent, r.uncertain, r.hasRoom], [false, 1, uncertain, true]);
    assert.ok(r.error && !r.error.includes('queued'));
    assert.equal(b.requests.length, 2);
    assert.deepEqual(b.requests[1].body.add_items, [item(2)]);
    assert.equal((await b.storage.sync.get('roomKey')).roomKey, 'private-room');
    assert.deepEqual(b.tabsOpened, ['https://w2g.tv/?r=private-room']);
    assert.deepEqual(b.notes, []);
    await b.storage.sync.set({ roomKey: 'other' });
    assert.equal((await b.boot()(batch([item(2)]))).roomChanged, true);
    assert.equal(b.requests.length, 2);
  });
}

test('S3i first 403 replaces the saved room once, including after restart', async () => {
  const b = server(403, { streamkey: 'private-room' }, 200, 200, 403);
  const items = [item(1), item(2)];
  const first = await b.boot()(batch(items));
  assert.deepEqual([first.success, first.sent, first.hasRoom], [true, 2, true]);
  assert.equal((await b.boot()(batch([item(3)]))).sent, 1);
  const denied = await b.boot()(batch([item(4)]));
  assert.deepEqual([denied.success, denied.sent], [false, 0]);
  assert.deepEqual(b.requests.map(r => r.body.share || r.body.add_items), [items, item(1).url, [item(2)], [item(3)], [item(4)]]);
  assert.ok(b.requests.slice(2).every(r => r.url.includes('/rooms/private-room/')));
  assert.deepEqual(b.tabsOpened, ['https://w2g.tv/?r=private-room']);
  assert.doesNotMatch(JSON.stringify([first, denied, b.logs, b.notes]), /private-room|test-key/);
});

test('S3i first unconfirmed request can replace a refused room on retry after restart', async () => {
  const b = server('timeout', 403, { streamkey: 'new' }, 200, 403);
  const msg = batch([item(1), item(2)]);
  assert.equal((await b.boot()(msg)).uncertain, true);
  assert.equal((await b.boot()(msg)).sent, 2);
  assert.equal((await b.boot()(batch([item(3)]))).success, false);
  assert.deepEqual(b.requests.map(r => r.body.share || r.body.add_items),
    [msg.items, msg.items, item(1).url, [item(2)], [item(3)]]);
  assert.deepEqual(b.tabsOpened, ['https://w2g.tv/?r=new']);
});

test('S3i verified arrival or a room switch after timeout prevents replacement', async () => {
  for (const switched of [true, false]) {
    const b = server('timeout', 403, 403);
    assert.equal((await b.boot()(batch([item(1)]))).uncertain, true);
    if (switched) await b.storage.sync.set({ roomKey: 'other' });
    const r = await b.boot()({ ...batch([item(2)]), checked: true });
    assert.equal(r.roomChanged, switched);
    if (!switched) assert.equal((await b.boot()(batch([item(2)]))).sent, 0);
    assert.equal(b.requests.length, switched ? 1 : 3);
    assert.ok(b.requests.every(r => r.body.add_items));
  }
});

test('S3i a switch while waiting for the first 403 stops the batch', async () => {
  const b = server(async () => {
    await b.storage.sync.set({ roomKey: 'other' });
    return new Response('', { status: 403 });
  });
  const r = await b.boot()(batch([item(1)]));
  assert.deepEqual([r.roomChanged, r.sent, b.requests.length], [true, 0, 1]);
});

test('S3i/k unconfirmed replacement has no destination and retry only repeats creation', async () => {
  const b = server(403, 'timeout', { streamkey: 'new' });
  const msg = batch([item(1)]);
  const r = await b.boot()(msg);
  assert.deepEqual([r.uncertain, r.hasRoom, r.sent], [true, false, 0]);
  assert.equal((await b.boot()(msg)).sent, 1);
  assert.deepEqual(b.requests.map(r => r.body.share), [undefined, item(1).url, item(1).url]);
});

test('S3 rejects invalid batches before any post', async () => {
  const b = server();
  for (const message of [batch([]), batch([item(1)], ''), batch(Array.from({ length: 26 }, (_, i) => item(i))), batch([{ url: 'bad' }])]) {
    const r = await b.boot()(message);
    assert.deepEqual([r.success, r.sent, r.uncertain], [false, 0, false]);
    assert.ok(r.error);
  }
  assert.deepEqual([b.requests, b.notes, b.tabsOpened], [[], [], []]);
});

test('S4 two notices in the same tab play the same video in their own rooms', async () => {
  const b = server();
  const first = await b.boot()(video);
  await b.storage.sync.set({ roomKey: 'private-room' });
  const second = await b.boot()(video);
  const send = b.boot();
  assert.equal((await send({ ...play, sendId: first.sendId })).success, true);
  assert.equal(b.requests.at(-1).url, 'https://api.w2g.tv/rooms/room/sync_update');
  assert.equal((await send({ ...play, sendId: second.sendId })).success, true);
  assert.equal(b.requests.at(-1).url, 'https://api.w2g.tv/rooms/private-room/sync_update');
  assert.ok(first.sendId && second.sendId && first.sendId !== second.sendId);
  assert.doesNotMatch(JSON.stringify([first, second]), /private-room|test-key|roomKey|roomUrl/);
  for (const bad of [play, { ...play, sendId: 'unknown' }, { ...play, videoUrl: item(1).url, sendId: first.sendId }]) {
    assert.equal((await send(bad)).success, false);
  }
  assert.equal((await send({ ...play, sendId: first.sendId }, 2)).success, false);
  assert.equal(b.requests.length, 4);
});

test('S4 two tabs playing the same video target their own original rooms after restart', async () => {
  const b = server();
  const send = b.boot();
  const ids = {};
  for (const tab of [1, 2]) {
    await b.storage.sync.set({ roomKey: 'private-room' + tab });
    const r = await send(video, tab);
    ids[tab] = r.sendId;
    assert.deepEqual([r.title, r.hasRoom, r.canPlayNow], ['t', true, true]);
    assert.doesNotMatch(JSON.stringify(r), /private-room|test-key|roomKey|roomUrl/);
  }
  await b.storage.sync.set({ roomKey: 'other' });
  for (const tab of [1, 2]) {
    const r = await b.boot()({ ...play, sendId: ids[tab] }, tab);
    assert.equal(r.success, true);
    const post = b.requests.at(-1);
    assert.equal(post.url, `https://api.w2g.tv/rooms/private-room${tab}/sync_update`);
    assert.equal(post.method, 'POST');
    assert.equal(post.redirect, 'error');
    assert.deepEqual(post.body, { w2g_api_key: 'test-key', item_url: video.videoUrl });
  }
  assert.deepEqual([b.requests.length, b.notes, b.tabsOpened], [4, [], []]);
  assert.equal((await b.storage.sync.get('roomKey')).roomKey, 'other');
});

test('S4 only the last 20 eligible sends can play, never a queue or a batch', async () => {
  const b = server(), send = b.boot();
  const ids = [];
  for (let i = 0; i <= 20; i++) ids.push((await send({ ...video, videoUrl: item(i).url })).sendId);
  await send(batch([item(21)]));
  await b.storage.local.set({ queue: [item(22)] });
  await send({ action: 'queueSend' });
  for (const n of [0, 21, 22]) assert.equal((await b.boot()({ ...play, videoUrl: item(n).url, sendId: ids[n] })).success, false);
  assert.equal(b.requests.length, 23);
  assert.equal((await b.boot()({ ...play, videoUrl: item(1).url, sendId: ids[1] })).success, true);
});

for (const status of [401, 403, 429, 500, 'offline', 'timeout']) {
  test(`S4 playNow ${status} reports an error without creating or changing a room`, async () => {
    const b = server(200, status);
    await b.storage.sync.set({ roomKey: 'private-room' });
    const { sendId } = await b.boot()(video);
    const r = await b.boot()({ ...play, sendId });
    assert.equal(r.success, false);
    assert.ok(r.error);
    assert.doesNotMatch(JSON.stringify([r, b.logs]), /test-key|private-room/);
    assert.equal((await b.boot()({ action: 'checkApiKeyValid' })).valid, status !== 401);
    assert.deepEqual([b.requests.length, b.notes, b.tabsOpened], [2, [], []]);
    assert.equal((await b.storage.sync.get('roomKey')).roomKey, 'private-room');
  });
}

test('S3/S4 batches, singles and play now wait in the same line', async () => {
  let release, start;
  const gate = new Promise(r => { release = r; }), started = new Promise(r => { start = r; });
  const b = server(200, () => { start(); return gate; });
  const send = b.boot();
  const { sendId } = await send(video);
  const first = send(batch([item(2)]), 2);
  await Promise.race([started, first]);
  const second = send({ ...play, sendId }), third = send(video);
  for (let i = 0; i < 12; i++) await tick();
  assert.equal(b.requests.length, 2);
  release(new Response());
  assert.ok((await Promise.all([first, second, third])).every(r => r.success));
  assert.deepEqual(b.requests.map(r => r.body.item_url || r.body.add_items[0].url), [video.videoUrl, item(2).url, video.videoUrl, video.videoUrl]);
});

for (const [response, expected] of [[{ title: '  Resolved  ' }, 'Resolved'], [{ title: ' ' }, 'YouTube video'], [500, 'YouTube video'], ['offline', 'YouTube video'], ['slow', 'YouTube video']]) {
  test(`S6 oembed ${JSON.stringify(response)} on a single send`, async () => {
    const b = server(response);
    const r = await b.boot()({ ...video, videoTitle: 'YouTube Video' });
    assert.equal(b.requests[0].url, 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(video.videoUrl));
    assert.equal(b.requests[0].credentials, 'omit');
    assert.equal(b.limits[0], 3000);
    assert.deepEqual([r.success, r.title], [true, expected]);
    assert.deepEqual(b.requests[1].body.add_items, [{ url: video.videoUrl, title: expected }]);
    assert.deepEqual([b.notes, b.logs], [[], []]);
  });
}

test('S6 queue resolves missing titles on add and for legacy entries at send', async () => {
  const b = server({ title: 'Short' }, { title: 'Old' });
  await b.storage.local.set({ queue: [{ url: item(1).url, title: '', added: 1 }, item(2)] });
  const send = b.boot();
  const added = await send({ action: 'queueAdd', videoUrl: 'https://www.youtube.com/shorts/aaaaaaaaaaa', videoTitle: ' ' });
  assert.equal(added.count, 3);
  const { queue } = await b.storage.local.get('queue');
  assert.equal(queue[2].title, 'Short');
  assert.equal(queue[0].title, '');
  assert.equal(b.requests.length, 1);
  assert.equal((await send({ action: 'queueSend' })).sent, 3);
  assert.equal(b.requests.length, 3);
  assert.deepEqual(b.requests[2].body.add_items, [{ ...item(1), title: 'Old' }, item(2), { url: video.videoUrl, title: 'Short' }]);
  assert.deepEqual(await b.storage.local.get('queue'), { queue: [] });
  assert.deepEqual(b.notes, []);
});

test('S3 changing rooms during creation keeps the new selection and sends no remainder', async () => {
  const b = server(async () => {
    await b.storage.sync.set({ roomKey: 'selected' });
    return Response.json({ streamkey: 'created' });
  });
  await b.storage.sync.set({ roomKey: '' });
  const r = await b.boot()(batch([item(1), item(2)]));
  assert.deepEqual([r.success, r.sent, r.roomChanged, r.uncertain], [false, 1, true, false]);
  assert.deepEqual([b.requests.length, b.tabsOpened, b.notes], [1, [], []]);
  assert.equal((await b.storage.sync.get('roomKey')).roomKey, 'selected');
  assert.equal((await b.storage.local.get('roomNotes')).roomNotes.created.title, 'Title 1');
  assert.equal((await b.boot()(batch([item(2)]))).roomChanged, true);
  assert.equal(b.requests.length, 1);
});

test('S3 a rejected fetch has no HTTP response, even when the rejection is a plain Error', async () => {
  const b = server(() => { throw new Error('disconnected private-room test-key'); });
  const r = await b.boot()(batch([item(1)]));
  assert.deepEqual([r.success, r.sent, r.uncertain], [false, 0, true]);
  assert.doesNotMatch(JSON.stringify([r, b.logs]), /private-room|test-key/);
  assert.deepEqual([b.requests.length, b.notes, b.tabsOpened], [1, [], []]);
});

test('S1 a video removed and queued again while sending remains in the queue', async () => {
  const b = server(async () => {
    await send({ action: 'queueRemove', videoUrl: video.videoUrl });
    await send({ ...video, action: 'queueAdd', videoTitle: 'Queued again' });
    return new Response();
  });
  const send = b.boot();
  await b.storage.local.set({ queue: [{ url: video.videoUrl, title: 'Original', added: 1 }] });
  const r = await send({ action: 'queueSend' });
  assert.equal(r.sent, 1);
  assert.deepEqual(b.requests[0].body.add_items, [{ url: video.videoUrl, title: 'Original' }]);
  assert.deepEqual((await b.storage.local.get('queue')).queue.map(i => i.title), ['Queued again']);
  assert.deepEqual(b.notes, []);
});

test('S3 a queue send reserves its place before a batch from another tab', async () => {
  const b = server(), send = b.boot();
  await b.storage.local.set({ queue: [item(1)] });
  const results = await Promise.all([send({ action: 'queueSend' }), send(batch([item(2)]), 2)]);
  assert.ok(results.every(r => r.sent === 1));
  assert.deepEqual(b.requests.map(r => r.body.add_items[0]), [item(1), item(2)]);
  assert.deepEqual((await b.storage.local.get('queue')).queue, []);
  assert.deepEqual(b.notes, []);
});
