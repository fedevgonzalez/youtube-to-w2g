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
  const location = new URL(path, WATCH), sent = [], notes = [], timers = {};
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
  const c = { Element, document, location, window: { location }, chrome: { runtime }, console: quiet, URL, URLSearchParams, setTimeout: (f, t) => { timers[t] = f; } };
  for (const f of ['selectors', 'content']) vm.runInNewContext(read(f), c);
  c.showNotification = c.showEmbedNotification = (m) => notes.push(m);
  const click = (b) => b.click({ preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  return { c, sent, notes, timers, runtime, click, button: c.createW2GButton() };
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
  x.timers[30000]();
  assert.deepEqual(asked, ['checkApiKeyValid']);
  assert.equal(x.notes.length, 1);
});

for (const late of ['checkApiKeyValid', 'sendToW2G']) {
  test(`an answer to ${late} after the notice sends nothing and says nothing else`, () => {
    const x = page(), asked = [];
    let answer;
    x.runtime.sendMessage = (m, f) => { asked.push(m.action); if (m.action === late) answer = f; else f({ valid: true, success: true }); };
    x.click(x.button);
    x.timers[30000]();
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
      chrome: api, URL, console: { log, warn: log, error: log },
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
