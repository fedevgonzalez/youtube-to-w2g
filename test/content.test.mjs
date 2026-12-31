/**
 * The content script and the service worker in a VM with a fake page and a fake Chrome: what is sent, and what
 * the person reads, when the answer is slow, wrong or never comes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../js/${f}.js`, import.meta.url), 'utf8');
const A = 'jNQXAC9IVRw', B = 'dQw4w9WgXcQ', WATCH = 'https://www.youtube.com/watch?v=';

function page(path = `/watch?v=${A}`) {
  const location = new URL(path, WATCH), sent = [], notes = [], due = {};
  // timers[ms]() runs every timer set for that long, once
  const timers = new Proxy({}, { get: (_, t) => () => { const now = due[t] || []; due[t] = []; now.forEach((f) => f()); } });
  class Element {
    dataset = { videoId: A };
    classList = Object.assign(new Set(), { contains: Set.prototype.has, remove: Set.prototype.delete });
    querySelector() {} closest() {} getAttribute() {}
    addEventListener(k, f) { this[k] = f; }
    appendChild(x) { this.btn = x; }
  }
  const document = { readyState: 'loading', title: 'Test video', querySelectorAll: () => [], querySelector() {}, addEventListener() {}, createElement: () => new Element() };
  const runtime = {
    id: 'ext', getURL: String, onMessage: { addListener() {} },
    sendMessage(m, f) { if (m.action === 'sendToW2G') sent.push(m.videoUrl); f({ valid: true, success: true }); }
  };
  const quiet = { log() {}, warn() {}, error() {} };
  const c = { Element, document, location, window: { location }, chrome: { runtime }, console: quiet, URL, URLSearchParams, setTimeout: (f, t) => { (due[t] ??= []).push(f); } };
  for (const f of ['selectors', 'content']) vm.runInNewContext(read(f), c);
  c.showNotification = c.showEmbedNotification = (m) => notes.push(m);
  const click = (b) => b.click({ preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  const tooLong = () => { timers[30000](); timers[1000](); }; // the time is up and the service worker does not say it is still at it
  return { c, sent, notes, timers, tooLong, runtime, click, button: c.createW2GButton() };
}

for (const [path, wanted] of [
  [`/live/${A}`, [WATCH + A]], [`/live/${A}/`, [WATCH + A]], [`/live/${A}?v=${B}`, [WATCH + A]],
  [`/live/${A}X`, []], [`/live/?v=${B}`, []], [`/watch?v=${B}`, [WATCH + B]]
]) {
  test(`the player button on ${path} sends ${wanted[0] || 'nothing'}`, () => {
    const x = page(path);
    x.click(x.button);
    assert.deepEqual(x.sent, wanted);
    assert.equal(x.c.isVideoPage(), wanted.length > 0);
  });
}

test('a card that links to /live/ID is a video card', () => {
  const { c } = page();
  assert.equal(c.videoIdFromHref(`/live/${A}`), A);
  assert.equal(c.videoIdFromHref(`/live/${A}X`), null);
  assert.match(c.YT_SELECTORS.thumbLink, /\/live\//);
});

test("a card's own title is kept even when it is short or looks like a duration", () => {
  const { c } = page();
  for (const title of ['3:45', 'ABBA']) {
    const heading = { id: '', closest: (q) => q === 'h3', textContent: title, getAttribute: () => `${title} 2 minutes` };
    const card = { querySelector: (q) => (q.startsWith('h3 a') ? heading : null) };
    const link = { href: WATCH + A, getAttribute() {} };
    const host = { closest: (q) => (q === 'a[href]' ? link : card), querySelectorAll: () => [] };
    assert.equal(c.resolveThumbVideo(host).videoTitle, title);
  }
});

test('a label that is not the title ("Play") is not sent as the title', () => {
  const { c } = page();
  const overlay = { id: '', closest: () => null, textContent: '', getAttribute: () => 'Play' };
  const card = { querySelector: (q) => (q.startsWith('a[aria-label]') ? overlay : null) };
  const link = { href: WATCH + A, getAttribute() {}, querySelector() {} };
  const host = { closest: (q) => (q === 'a[href]' ? link : card), querySelectorAll: () => [] };
  assert.equal(c.resolveThumbVideo(host).videoTitle, 'YouTube Video');
  overlay.textContent = '12:34';
  assert.equal(c.resolveThumbVideo(host).videoTitle, 'YouTube Video');
});

test('embedded player: after the extension is updated, the notice asks to reload', () => {
  const x = page(), video = new x.c.Element();
  x.c.addButtonToEndscreenVideo(video);
  delete x.runtime.id;
  x.click(video.btn);
  assert.match(x.notes[0], /reload/i);
});

test('an extension that never answers ends in one notice, not in silence', () => {
  const x = page(), asked = [];
  x.runtime.sendMessage = (m) => asked.push(m.action);
  x.click(x.button);
  x.click(x.c.createW2GButton());
  x.tooLong();
  assert.deepEqual(asked, ['checkApiKeyValid', 'isSending']);
  assert.equal(x.notes.length, 1);
});

for (const late of ['checkApiKeyValid', 'sendToW2G']) {
  test(`an answer to ${late} after the notice sends nothing and says nothing else`, () => {
    const x = page(), asked = [];
    let answer;
    x.runtime.sendMessage = (m, f) => { asked.push(m.action); if (m.action === late) answer = f; else f({ valid: true, success: true }); };
    x.click(x.button);
    x.tooLong();
    const before = asked.length;
    answer({ valid: true, success: true });
    assert.equal(asked.length, before);
    assert.equal(x.notes.length, 1);
  });
}

test('a double click sends one video even when W2G answers at once', () => {
  const x = page();
  x.click(x.button);
  x.click(x.button);
  assert.equal(x.sent.length, 1);
  x.timers[2000](); // the green check is gone: it can be sent again
  x.click(x.button);
  assert.equal(x.sent.length, 2);
});

test('two different videos in a row are both sent, even from the same button (the preview shares one)', () => {
  const x = page();
  x.click(x.button);
  x.c.location.search = `?v=${B}`;
  x.click(x.button);
  assert.deepEqual(x.sent, [WATCH + A, WATCH + B]);
});

for (const roomKey of ['', 'old']) {
  test(`${roomKey ? 'room refused and no new one' : 'no room'}: the saved room stays, the key is not logged or redirected`, async () => {
    const data = { apiKey: 'fake1234567', roomKey, roomInfo: { roomKey } }, logs = [], modes = [];
    const log = (...a) => logs.push(a.join(' '));
    const api = new Proxy({
      get: async () => ({ ...data }), set: async (o) => Object.assign(data, o), query: async () => [],
      addListener() {}, setBadgeText() {}, setBadgeBackgroundColor() {}
    }, { get: (t, k) => t[k] || api });
    const c = {
      chrome: api, URL, AbortSignal, console: { log, warn: log, error: log },
      fetch: async (u, o) => { modes.push(new Request(u, o).redirect); return new Response(data.apiKey, { status: modes.length === 1 && roomKey ? 403 : 500 }); }
    };
    vm.runInNewContext(read('background'), c);
    const r = await c.handleSendToW2G(WATCH + A, 'Title');
    assert.equal(r.success, false);
    assert.equal(modes.length, roomKey ? 2 : 1);
    assert.deepEqual([data.roomKey, data.roomInfo.roomKey], [roomKey, roomKey]);
    assert.ok(!logs.join().includes(data.apiKey), 'the key reached the console');
    assert.ok(modes.every((m) => m === 'error'), modes.join());
  });
}

// Three clicks before the first answer: C is a third video, and every answer is given by hand
const C = 'M7lc1UVf-VE';
function threeClicks() {
  const x = page(), answers = {}, buttons = [A, B, C].map(() => x.c.createW2GButton());
  x.runtime.sendMessage = (m, f) => { if (m.action !== 'sendToW2G') return f({ valid: true }); x.sent.push(m.videoUrl); answers[m.videoUrl.slice(-11)] = f; };
  [A, B, C].forEach((id, i) => { x.c.location.search = `?v=${id}`; x.c.document.title = `Title ${i + 1}`; x.click(buttons[i]); });
  return { ...x, answers, buttons };
}

test('three quick clicks on different videos send the three, in order and once each', () => {
  const x = threeClicks();
  assert.deepEqual(x.sent, [A, B, C].map((id) => WATCH + id));
  x.click(x.buttons[2]); // C again while it waits
  assert.equal(x.sent.length, 3);
  assert.ok(x.buttons.every((b) => b.classList.contains('processing')), 'each button shows it is on its way');
});

test('one that fails or never answers does not touch the others, and each notice names its video', () => {
  const x = threeClicks();
  x.answers[A]({ success: false, error: 'Nope' });
  x.answers[C]({ success: true, action: 'added_to_playlist' });
  assert.deepEqual(x.buttons.map((b) => b.classList.contains('processing')), [false, true, false]);
  x.tooLong();
  assert.equal(x.buttons[1].classList.contains('processing'), false);
  assert.equal(x.notes.length, 3);
  assert.match(x.notes[0], /^Title 1: Nope/);
  assert.match(x.notes[1], /^Title 3: Video added/);
  assert.match(x.notes[2], /^Title 2: .*too long/);
  x.timers[500]();
  x.c.location.search = `?v=${B}`;
  x.click(x.buttons[1]);
  x.answers[B]({ success: true });
  assert.equal(x.notes[3], 'Video added to W2G!'); // alone again: no title
});

test('the preview button, shared by every card, stays busy until its last video is answered', () => {
  const x = page(), answers = [];
  x.runtime.sendMessage = (m, f) => (m.action === 'sendToW2G' ? answers.push(f) : f({ valid: true }));
  for (const id of [A, B]) { x.c.location.search = `?v=${id}`; x.click(x.button); }
  assert.equal(answers.length, 2);
  answers[0]({ success: true });
  assert.ok(x.button.classList.contains('processing'));
  answers[1]({ success: true });
  assert.ok(!x.button.classList.contains('processing'));
});

test('a busy button still takes the click: letting it through would open the video', () => {
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  for (const name of ['w2g-button', 'w2g-thumbnail-button']) {
    assert.doesNotMatch(css.match(new RegExp(`\\.${name}\\.processing \\{[^}]*\\}`))[0], /pointer-events/);
  }
});

// The service worker with a fake W2G: `answer(url, body, options)` gives each response
function worker(data, answer) {
  const calls = [], opened = [], urls = [], line = { now: 0, most: 0 };
  const api = new Proxy({
    get: async () => ({ ...data }), set: async (o) => Object.assign(data, o), query: async () => [], create: async (o) => opened.push(o),
    addListener() {}, setBadgeText() {}, setBadgeBackgroundColor() {}
  }, { get: (t, k) => t[k] || api });
  const quiet = { log() {}, warn() {}, error() {} };
  const c = { chrome: api, crypto, URL, AbortSignal, console: quiet, setTimeout, clearTimeout };
  c.fetch = async (url, o) => { urls.push(url); const body = JSON.parse(o.body); calls.push(body.share || body.add_items.map((i) => i.url).join()); line.most = Math.max(line.most, ++line.now); try { return await answer(url, body, o); } finally { line.now--; } };
  vm.runInNewContext(read('background'), c);
  return { c, calls, opened, line, urls, data };
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const later = (ms, r) => new Promise((f) => setTimeout(() => f(r), ms));

test('with no room, the videos behind the first one wait for its room instead of creating more', async () => {
  const w = worker({ apiKey: 'fake1234567' }, (url) => (url.endsWith('create.json') ? later(30, json({ streamkey: 'room1' })) : json({})));
  const r = await Promise.all([A, B, C].map((id) => w.c.handleSendToW2G(WATCH + id, id)));
  assert.deepEqual(r.map((x) => [x.success, x.action, x.hasRoom]), [[true, 'created_room', true], [true, 'added_to_playlist', true], [true, 'added_to_playlist', true]]);
  assert.equal(w.data.roomKey, 'room1');
  assert.ok(w.urls.slice(1).every(url => url.includes('/rooms/room1/')));
  assert.deepEqual(w.calls, [A, B, C].map((id) => WATCH + id));
  assert.equal(w.opened.length, 1);
});

test('a slow or refused video keeps its place and the next ones still go', async () => {
  let n = 0;
  const w = worker({ apiKey: 'fake1234567', roomKey: 'room1' }, () => [later(30, json({})), json({}, 500), json({})][n++]);
  const r = await Promise.all([A, B, C].map((id) => w.c.handleSendToW2G(WATCH + id, id)));
  assert.deepEqual(r.map((x) => x.success), [true, false, true]);
  assert.equal(w.line.most, 1, 'one request at a time');
  assert.deepEqual(w.calls, [A, B, C].map((id) => WATCH + id));
});

test('a room that refuses the video makes way for a new one without locking the line', async () => {
  const w = worker({ apiKey: 'fake1234567', roomKey: 'old' }, (url) => (url.includes('/old/') ? json({}, 403) : json({ streamkey: 'room2' })));
  const r = await Promise.all([A, B].map((id) => w.c.handleSendToW2G(WATCH + id, id)));
  assert.deepEqual(r.map((x) => [x.success, x.hasRoom]), [[true, true], [true, true]]);
  assert.equal(w.data.roomKey, 'room2');
  assert.ok(w.urls.at(-1).includes('/rooms/room2/'));
  assert.equal(w.opened.length, 1);
});

test('W2G never answering ends in a notice and lets the next video go', async () => {
  let n = 0;
  const w = worker({ apiKey: 'fake1234567', roomKey: 'room1' }, (url, body, o) => (n++ ? json({}) : new Promise((_, no) => {
    assert.ok(o.signal, 'the request has a time limit');
    o.signal.addEventListener('abort', () => no(o.signal.reason));
  })));
  w.c.AbortSignal = { timeout: () => AbortSignal.timeout(20) };
  const r = await Promise.all([A, B].map((id) => w.c.handleSendToW2G(WATCH + id, id)));
  assert.match(r[0].error, /too long.*Check the room/);
  assert.equal(r[1].success, true);
});

test('sending two videos never tries to copy the room address', async () => {
  const w = worker({ apiKey: 'fake1234567', roomKey: 'room1' }, () => json({}));
  const copies = [];
  w.c.copyToClipboard = url => copies.push(url);
  w.c.handleSendToW2G(WATCH + A, 'A');
  const r = await Promise.race([w.c.handleSendToW2G(WATCH + B, 'B'), later(500, null)]);
  assert.equal(r?.success, true);
  assert.deepEqual(copies, []);
});

test('no copy after creation and notices keep the order of the clicks', async () => {
  const w = worker({ apiKey: 'fake1234567' }, () => json({ streamkey: 'room1' }));
  const order = [], copies = [];
  w.c.copyToClipboard = url => copies.push(url);
  await Promise.all([A, B].map((id) => w.c.handleSendToW2G(WATCH + id, id).then(() => order.push(id))));
  assert.deepEqual(order, [A, B]);
  assert.deepEqual(copies, []);
});

test('a video still in line in the service worker is not reported as lost, and its answer is shown', () => {
  const x = page();
  let answer, sending = true;
  x.runtime.sendMessage = (m, f) => { if (m.action === 'sendToW2G') answer = f; else f({ valid: true, sending }); };
  x.click(x.button);
  x.tooLong();
  x.tooLong();
  assert.deepEqual(x.notes, []);
  answer({ success: true });
  assert.deepEqual(x.notes, ['Video added to W2G!']);
});

test('a double click whose first send fails at once is still one send', () => {
  const x = page();
  x.runtime.sendMessage = (m, f) => { if (m.action === 'sendToW2G') x.sent.push(m.videoUrl); f(m.action === 'sendToW2G' ? { success: false, error: 'Nope' } : { valid: true }); };
  x.click(x.button);
  x.click(x.button);
  assert.equal(x.sent.length, 1);
  x.timers[500]();
  x.click(x.button);
  assert.equal(x.sent.length, 2);
});

test('the service worker knows which videos are still in line', async () => {
  const w = worker({ apiKey: 'fake1234567', roomKey: 'room1' }, () => later(10, json({})));
  const both = Promise.all([A, B].map((id) => w.c.handleSendToW2G(WATCH + id, id)));
  assert.deepEqual([A, B, C].map((id) => w.c.isSending(WATCH + id)), [true, true, false]);
  await both;
  assert.deepEqual([A, B].map((id) => w.c.isSending(WATCH + id)), [false, false]);
});

test('a room created before the connection drops is saved but never copied', async () => {
  const w = worker({ apiKey: 'fake1234567' }, (url) => { if (url.endsWith('create.json')) return json({ streamkey: 'room1' }); throw new TypeError('Failed to fetch'); });
  const copied = [];
  w.c.copyToClipboard = async (t) => { copied.push(t); };
  const r = await w.c.sendItems([A, B].map((id) => ({ url: WATCH + id, title: id })));
  assert.deepEqual([r.success, r.sent], [false, 1]);
  await later(0);
  assert.equal(w.data.roomKey, 'room1');
  assert.deepEqual(copied, []);
});
