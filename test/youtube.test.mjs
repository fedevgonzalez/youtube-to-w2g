// Chromium runs the real content script against local DOM fixtures. No external requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

let browser;
before(async () => {
  browser = await chromium.launch({ channel: 'chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
});
after(() => browser?.close());

const item = n => ({ url: 'https://www.youtube.com/watch?v=' + String(n).padStart(11, '0'), title: 'Clip ' + n });
const rows = (count, start = 1) => Array.from({ length: count }, (_, i) => {
  const { url, title } = item(start + i);
  const tag = i % 2 ? 'ytd-playlist-video-renderer' : 'yt-lockup-view-model';
  return `<div><${tag}><a href="${url}&list=L"><img></a><h3><a href="${url}&list=L" aria-label="${title} 1:00">${title}</a></h3></${tag}></div>`;
}).join('');
const actions = `<yt-flexible-actions-view-model style="display:none"></yt-flexible-actions-view-model>
  <yt-flexible-actions-view-model id="actions">▶</yt-flexible-actions-view-model>`;
const marker = '<yt-continuation-item-view-model style="display:block"></yt-continuation-item-view-model>';
const more = '<div>' + marker + '</div>';
const section = body => `<yt-item-section-renderer><div id="contents">${body}</div></yt-item-section-renderer>`;
const list = (body, siblings = '', header = actions) =>
  header + '<div class="ytSectionListRendererContents">' + section(body) + siblings + '</div>';
const continuation = p => p.locator('#contents > div:has(yt-continuation-item-view-model)');
const appendRows = (p, html) => p.locator('#contents').first().evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), html);
const finishLoading = (p, html = '') => continuation(p).evaluate((el, html) => el.outerHTML = html, html);
const path = '/playlist?list=L';
const start = 'Send the whole list to W2G';
const status = p => p.locator('[role=status]').allTextContents().then(a => a.join(' '));
const button = (p, name) => p.getByRole('button', { name, exact: true });
const messages = p => p.evaluate(() => window.messages);
const answer = (p, data = {}) => p.evaluate(data => {
  const [done, count] = window.waiting.shift();
  done({ success: true, sent: count, hasRoom: true, ...data });
}, data);
async function click(p, name, twice = false) {
  const b = button(p, name);
  assert.equal(await b.count(), 1, name);
  await b.evaluate((b, twice) => { b.click(); if (twice) b.click(); }, twice);
}
async function page(t, body, url = path) {
  const p = await browser.newPage({ offline: true, reducedMotion: 'reduce' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await p.close(); assert.deepEqual(errors, []); });
  p.setDefaultTimeout(2000);
  await p.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><html dark><style>
      yt-flexible-actions-view-model,yt-lockup-view-model,ytd-playlist-video-renderer,reel-action-bar-view-model,
      ytd-continuation-item-renderer {display:block;min-height:20px} body{background:#222;color:white}
    </style><body>${body}</body></html>` }) : route.abort());
  await p.goto(new URL(url, 'https://www.youtube.com').href);
  await p.evaluate(() => {
    window.messages = [];
    window.waiting = [];
    chrome.runtime = {
      id: 'test', getURL: () => 'data:,', onMessage: { addListener(f) { window.notify = f; } },
      sendMessage(m, done) {
        if (m.action === 'checkApiKeyValid') return done({ valid: true });
        messages.push(m);
        waiting.push([done, m.items?.length]);
      }
    };
  });
  const file = name => fileURLToPath(new URL('../' + name, import.meta.url));
  await p.addStyleTag({ path: file('css/style.css') });
  for (const script of ['selectors', 'content']) await p.addScriptTag({ path: file('js/' + script + '.js') });
  return p;
}

test('S3a SPA uses only the visible actions and follows replaced rows', async t => {
  const p = await page(t, list(rows(1)), '/');
  assert.equal(await p.locator('#actions + * button').count(), 0);
  await p.evaluate(url => { history.pushState({}, '', url); document.dispatchEvent(new Event('yt-navigate-finish')); }, path);
  const b = button(p, 'Send 1 video to W2G');
  await b.waitFor();
  assert.equal(await p.locator('#actions + * button img').count(), 1);
  await p.locator('#contents').evaluate((el, html) => el.innerHTML = html, rows(26));
  await button(p, 'Send 26 videos to W2G').waitFor();
  assert.equal(await b.count(), 0);
  await p.locator('.w2g-thumbnail-button').first().waitFor({ state: 'attached' });
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await p.evaluate(() => {
    document.querySelector('#actions').style.display = 'none';
    document.querySelector('yt-flexible-actions-view-model').style.display = 'block';
  });
  await button(p, 'Send 26 videos to W2G').waitFor();
  await p.waitForFunction(() => document.querySelector('.w2g-playlist').previousElementSibling.offsetWidth > 0);
  assert.equal(await p.locator('.w2g-playlist').count(), 1);
});

for (const total of [1, 25, 26]) test('S3c/d keyboard, one ordered request at a time, total ' + total, async t => {
  const p = await page(t, list(rows(total)));
  const name = 'Send ' + total + (total === 1 ? ' video' : ' videos') + ' to W2G';
  assert.equal(await button(p, name).count(), 1, name);
  await button(p, name).press('Enter');
  for (let i = 0; i < total; i += 25) {
    const calls = await messages(p);
    assert.equal(calls.length, i / 25 + 1);
    assert.ok(calls[0].batch);
    assert.deepEqual(calls.at(-1), { action: 'sendBatch', batch: calls[0].batch,
      items: Array.from({ length: Math.min(25, total - i) }, (_, n) => item(i + n + 1)) });
    assert.equal(await status(p), 'Sent ' + i + ' of ' + total);
    assert.equal(await button(p, 'Stop').count(), 1);
    await answer(p);
  }
  assert.equal(await status(p), 'Sent ' + total + (total === 1 ? ' video' : ' videos'));
  assert.equal(await button(p, 'Play now').count(), 0);
  assert.equal(await button(p, 'Stop').count(), 0);
});

test('S3a/b Uploads uses the previous header and the inner marker alone', async t => {
  const header = '<ytd-playlist-header-renderer><div class="metadata-buttons-wrapper">▶</div></ytd-playlist-header-renderer>';
  const uploads = n => rows(100, n).replaceAll('list=L', 'list=UU123');
  const p = await page(t, list(uploads(1) + more, '', header), '/playlist?list=UU123');
  assert.equal(await p.locator('.metadata-buttons-wrapper + .w2g-playlist').count(), 1);
  await click(p, start);
  assert.equal(await status(p), 'Loading 100 videos…');
  await finishLoading(p, uploads(101));
  await p.getByText('Sent 0 of 200').waitFor();
  assert.deepEqual((await messages(p))[0].items[0], item(1));
});

test('S3b 95 rows with only a sibling marker are complete', async t => {
  const p = await page(t, list(rows(95), marker));
  await click(p, 'Send 95 videos to W2G');
  for (let i = 0; i < 4; i++) await answer(p);
  assert.equal(await status(p), 'Sent 95 videos');
});

test('S3b zero-height inner marker loads 199 visible rows of 201 and ignores eight suggestions', async t => {
  const p = await page(t, list(rows(100) + more, marker));
  await click(p, start);
  assert.equal(await status(p), 'Loading 100 videos…');
  assert.ok(await p.evaluate(() => scrollY > 0));
  await p.locator('.ytSectionListRendererContents > yt-continuation-item-view-model').evaluate(
    (el, html) => el.insertAdjacentHTML('beforebegin', html), section(rows(8, 500).replaceAll('&list=L', '')));
  await finishLoading(p, rows(99, 101));
  await p.getByText('Sent 0 of 199').waitFor();
  for (let i = 0; i < 8; i++) await answer(p);
  assert.equal(await status(p), 'Sent 199 videos');
  assert.deepEqual((await messages(p)).flatMap(m => m.items), Array.from({ length: 199 }, (_, i) => item(i + 1)));
});

test('S3b legacy renderer still loads its own continuation', async t => {
  const p = await page(t, actions + '<ytd-playlist-video-list-renderer>' + rows(2).replaceAll('&list=L', '') +
    '<ytd-continuation-item-renderer>…</ytd-continuation-item-renderer></ytd-playlist-video-list-renderer>');
  await click(p, start);
  assert.equal(await status(p), 'Loading 2 videos…');
  await p.locator('ytd-continuation-item-renderer').evaluate((el, html) => el.outerHTML = html, rows(1, 3));
  await p.getByText('Sent 0 of 3').waitFor();
  assert.deepEqual((await messages(p))[0].items, [item(1), item(2), item(3)]);
});

test('S3b reused marker disappears before the third group arrives', async t => {
  const p = await page(t, list(rows(100) + more));
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await click(p, start);
  await continuation(p).evaluate((el, html) => el.insertAdjacentHTML('beforebegin', html), rows(100, 101));
  await p.clock.runFor(600);
  assert.equal(await status(p), 'Loading 200 videos…');
  await finishLoading(p);
  await p.clock.runFor(1200);
  assert.equal((await messages(p)).length, 0);
  await appendRows(p, rows(100, 201));
  await p.clock.runFor(600);
  assert.equal(await status(p), 'Sent 0 of 300');
  for (let i = 0; i < 12; i++) await answer(p);
  assert.deepEqual((await messages(p)).flatMap(m => m.items), Array.from({ length: 300 }, (_, i) => item(i + 1)));
});

test('S3b loads continuation, announces once per group and restores scroll', async t => {
  const p = await page(t, list(rows(100) + more, marker));
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await p.evaluate(() => { scrollTo(0, 80); window.updates = [];
    new MutationObserver(() => updates.push(document.querySelector('[role=status]').textContent))
      .observe(document.querySelector('[role=status]') || document.body, { childList: true, subtree: true });
  });
  await click(p, start, true);
  assert.equal(await status(p), 'Loading 100 videos…');
  assert.ok(await p.evaluate(() => scrollY > 80));
  await continuation(p).evaluate((el, html) => el.insertAdjacentHTML('beforebegin', html), rows(100, 101));
  await p.clock.runFor(600);
  assert.equal(await status(p), 'Loading 200 videos…');
  await finishLoading(p);
  await p.clock.runFor(1500);
  assert.equal(await status(p), 'Sent 0 of 200');
  assert.equal(await p.evaluate(() => scrollY), 80);
  assert.equal(await p.evaluate(() => updates.filter(x => x.startsWith('Loading')).length), 2);
  for (let i = 0; i < 8; i++) await answer(p);
  assert.deepEqual((await messages(p)).flatMap(m => m.items), Array.from({ length: 200 }, (_, i) => item(i + 1)));
});

test('S3b stuck marker times out at 10 seconds and retry rereads the replaced section', async t => {
  const p = await page(t, list(rows(100) + more, marker));
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await click(p, start);
  await p.locator('.ytSectionListRendererContents > yt-continuation-item-view-model').evaluate(el => el.remove());
  await p.clock.runFor(9999);
  assert.equal(await status(p), 'Loading 100 videos…');
  await p.clock.runFor(1);
  assert.equal(await status(p), 'Stopped: 0 sent. YouTube did not load the rest of the list.');
  assert.deepEqual(await messages(p), []);
  await p.locator('yt-item-section-renderer').evaluate((el, html) => el.outerHTML = html, section(rows(101, 2)));
  await click(p, start);
  assert.equal(await status(p), 'Sent 0 of 101');
  assert.deepEqual((await messages(p))[0].items[0], item(2));
});

test('S3b Stop while loading restores scroll and allows finishing the load', async t => {
  const p = await page(t, list(rows(100) + more));
  await click(p, start);
  await p.waitForTimeout(610);
  await click(p, 'Stop', true);
  assert.equal(await p.evaluate(() => scrollY), 0);
  assert.equal(await status(p), 'Stopped: 0 sent');
  assert.deepEqual(await messages(p), []);
  await click(p, start);
  await finishLoading(p, rows(1, 101));
  await p.getByText('Sent 0 of 101').waitFor();
  assert.equal((await messages(p)).length, 1);
});

test('S3b 500 maximum, reports truncation', async t => {
  const p = await page(t, list(rows(503) + more));
  await click(p, start);
  for (let i = 0; i < 20; i++) await answer(p);
  assert.deepEqual((await messages(p)).flatMap(m => m.items), Array.from({ length: 500 }, (_, i) => item(i + 1)));
  assert.match(await status(p), /^Sent 500 videos.*first 500/i);
});

test('S3g Stop keeps keyboard focus and position in a centered header', async t => {
  const p = await page(t, list(rows(51)));
  await p.addStyleTag({ content: '.w2g-playlist { width: max-content; margin: auto; }' });
  await button(p, 'Send 51 videos to W2G').press('Enter');
  const before = await button(p, 'Stop').boundingBox();
  await answer(p);
  assert.deepEqual(await button(p, 'Stop').boundingBox(), before);
  assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Stop');
});

test('S3g Stop ignores the second click for 600 ms', async t => {
  const p = await page(t, list(rows(51)));
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await click(p, 'Send 51 videos to W2G');
  await p.clock.runFor(599);
  await click(p, 'Stop');
  await answer(p);
  assert.equal(await status(p), 'Sent 25 of 51');
  await p.clock.runFor(1);
  await click(p, 'Stop');
  await answer(p);
  assert.equal(await status(p), 'Stopped: 50 of 51 sent');
});

test('S3c/g double click and Stop wait for the outstanding answer, resume skips confirmed videos', async t => {
  const p = await page(t, list(rows(51)));
  await click(p, 'Send 51 videos to W2G', true);
  const before = await button(p, 'Stop').boundingBox();
  await answer(p);
  assert.deepEqual(await button(p, 'Stop').boundingBox(), before);
  await p.waitForTimeout(610);
  await click(p, 'Stop', true);
  assert.equal((await messages(p)).length, 2);
  await answer(p);
  assert.equal(await status(p), 'Stopped: 50 of 51 sent');
  await click(p, 'Send the other 1', true);
  const calls = await messages(p);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].batch, calls[0].batch);
  assert.deepEqual(calls[2].items, [item(51)]);
  await answer(p);
  assert.equal(await status(p), 'Sent 51 videos');
});

for (const roomChanged of [true, false]) test('S3d/h/j partial failure, roomChanged=' + roomChanged, async t => {
  const p = await page(t, list(rows(26)));
  await click(p, 'Send 26 videos to W2G');
  const error = roomChanged ? 'The room changed. The list was stopped.' : 'Rejected';
  await answer(p, { success: false, sent: 1, roomChanged, error });
  assert.equal(await status(p), 'Sent 1 of 26. ' + error);
  await click(p, 'Send the other 25', true);
  const calls = await messages(p);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].batch !== calls[0].batch, roomChanged);
  assert.deepEqual(calls[1].items, Array.from({ length: 25 }, (_, i) => item(i + 2)));
  await answer(p);
  assert.equal(await status(p), 'Sent 26 videos');
});

for (const choice of ['They are there', 'Send them again', 'no room']) test('S3e/k unconfirmed request, ' + choice, async t => {
  const p = await page(t, list(rows(26)));
  await click(p, 'Send 26 videos to W2G');
  const sent = choice === 'no room' ? 0 : 1;
  await answer(p, { success: false, uncertain: true, sent, hasRoom: choice !== 'no room' });
  assert.match(await status(p), new RegExp(`Sent ${sent} of 26.*W2G did not confirm ${25 - sent} videos, from «Clip ${1 + sent}» to «Clip 25». Check the room.`));
  assert.equal((await messages(p)).length, 1);
  assert.equal(await button(p, 'They are there').count(), sent);
  await click(p, choice === 'no room' ? 'Send them again' : choice, true);
  const calls = await messages(p);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].batch, calls[1].batch);
  assert.equal(!!calls[1].checked, choice === 'They are there');
  assert.deepEqual(calls[1].items, choice === 'They are there' ? [item(26)] : calls[0].items.slice(sent));
  await answer(p);
  if (choice !== 'They are there') {
    assert.deepEqual((await messages(p))[2].items, [item(26)]);
    await answer(p);
  }
  assert.equal(await status(p), 'Sent 26 videos');
});

test('S3f unmatched playlist rows count as unavailable, even when suggestions have matching links', async t => {
  const body = rows(1) + rows(1, 2).replaceAll('list=L', 'list=B') + rows(1, 3).replaceAll('&list=L', '');
  const p = await page(t, list(body, section(rows(1, 4) + '<div><yt-lockup-view-model>—</yt-lockup-view-model></div>')));
  await click(p, 'Send 1 video to W2G');
  assert.deepEqual((await messages(p))[0].items, [item(1)]);
  await answer(p);
  assert.equal(await status(p), 'Sent 1 video. 2 videos are not available');
});

for (const available of [0, 1]) test('S3f unavailable rows with ' + available + ' playable', async t => {
  const p = await page(t, list('<div><yt-lockup-view-model>—</yt-lockup-view-model></div>' +
    '<div><ytd-playlist-video-renderer hidden><a href="' + item(2).url + '">X</a></ytd-playlist-video-renderer></div>' + rows(available)));
  if (available) {
    await click(p, 'Send 1 video to W2G');
    assert.deepEqual((await messages(p))[0].items, [item(1)]);
    await answer(p);
  } else assert.deepEqual(await messages(p), []);
  assert.equal(await status(p), (available ? 'Sent 1 video. ' : '') + '2 videos are not available');
});

test('S3a a decorative thumbnail can be hidden from readers while the title links to a playable video', async t => {
  const p = await page(t, list(rows(1).replace('<a ', '<a aria-hidden="true" ')));
  await click(p, 'Send 1 video to W2G');
  assert.deepEqual((await messages(p))[0].items, [item(1)]);
});

test('S3g leaving during a request reports its result once and never sends the next group', async t => {
  const p = await page(t, list(rows(26)));
  await click(p, 'Send 26 videos to W2G');
  await p.evaluate(() => { history.pushState({}, '', '/'); document.body.replaceChildren(); });
  await answer(p);
  assert.equal(await status(p), 'Stopped: 25 of 26 sent');
  assert.equal((await messages(p)).length, 1);
  await p.evaluate(html => {
    history.pushState({}, '', '/playlist?list=L');
    document.body.innerHTML = html;
    document.dispatchEvent(new Event('yt-navigate-finish'));
  }, list(rows(26)));
  await click(p, 'Send the other 1');
  const calls = await messages(p);
  assert.equal(calls[1].batch, calls[0].batch);
  assert.deepEqual(calls[1].items, [item(26)]);
});

test('S3g two paused lists in one tab each resume with their own remaining video', async t => {
  const p = await page(t, list(rows(26)));
  const visit = (id, n) => p.evaluate(([id, html]) => {
    history.pushState({}, '', '/playlist?list=' + id);
    document.body.innerHTML = html;
    document.dispatchEvent(new Event('yt-navigate-finish'));
  }, [id, list(rows(26, n)).replaceAll('list=L', 'list=' + id)]);
  await click(p, 'Send 26 videos to W2G');
  await visit('B', 51);
  await answer(p);
  await click(p, 'Send 26 videos to W2G');
  await visit('L', 1);
  await answer(p);
  await click(p, 'Send the other 1');
  await answer(p);
  await visit('B', 51);
  await click(p, 'Send the other 1');
  const calls = await messages(p);
  assert.deepEqual(calls.slice(2).map(m => [m.batch, m.items]), [[calls[0].batch, [item(26)]], [calls[1].batch, [item(76)]]]);
});

test('S3g a last request confirmed after leaving has no pending list to resume', async t => {
  const p = await page(t, list(rows(1)));
  await click(p, 'Send 1 video to W2G');
  await p.evaluate(() => {
    history.pushState({}, '', '/');
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await answer(p);
  await p.evaluate(url => {
    history.pushState({}, '', url);
    document.dispatchEvent(new Event('yt-navigate-finish'));
  }, path);
  assert.equal(await button(p, 'Send 1 video to W2G').count(), 1);
});

test('S3 extension reloaded before a list send', async t => {
  const p = await page(t, list(rows(1)));
  await p.evaluate(() => delete chrome.runtime.id);
  await click(p, 'Send 1 video to W2G');
  assert.match(await status(p), /Sent 0 of 1.*Reload the page/);
  assert.deepEqual(await messages(p), []);
});

test('S3d zero confirmed: retry keeps the original rows after YouTube recycles them', async t => {
  const p = await page(t, list(rows(1)));
  await click(p, 'Send 1 video to W2G');
  await answer(p, { success: false, sent: 0, error: 'Refused' });
  await p.locator('#contents').evaluate((el, html) => el.innerHTML = html, rows(1, 9));
  await click(p, 'Send the other 1');
  const calls = await messages(p);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], calls[0]);
});

for (const sent of [0, 25]) test('S3e/k lost reply after ' + sent + ' sent', async t => {
  const p = await page(t, list(rows(70)));
  await click(p, 'Send 70 videos to W2G');
  if (sent) await answer(p);
  await p.evaluate(() => {
    chrome.runtime.lastError = { message: 'The message port closed' };
    waiting.shift()[0]();
    delete chrome.runtime.lastError;
  });
  assert.match(await status(p), /W2G did not confirm 25 videos/);
  assert.doesNotMatch(await status(p), /message port/);
  assert.equal(await button(p, 'They are there').count(), sent ? 1 : 0);
  assert.equal(await p.getByText(/Send the other/).count(), 0);
  assert.equal((await messages(p)).length, sent / 25 + 1);
  await click(p, 'Send them again');
  const calls = await messages(p);
  assert.deepEqual(calls.at(-1), calls.at(-2));
});

test('S3k lost first reply in the new room cannot rely on the previous room', async t => {
  const p = await page(t, list(rows(51)));
  await click(p, 'Send 51 videos to W2G');
  await answer(p);
  await answer(p, { success: false, sent: 0, roomChanged: true, error: 'Room changed' });
  await click(p, 'Send the other 26');
  await p.evaluate(() => waiting.shift()[0]());
  assert.equal(await button(p, 'They are there').count(), 0);
  assert.equal(await button(p, 'Send them again').count(), 1);
});

test('S3e invalidation during a request warns about the unconfirmed group and never retries', async t => {
  const p = await page(t, list(rows(26)));
  await click(p, 'Send 26 videos to W2G');
  await p.evaluate(() => delete chrome.runtime.id);
  await p.getByText(/Reload the page/).waitFor();
  assert.match(await status(p), /W2G did not confirm 25 videos/);
  await answer(p);
  assert.equal((await messages(p)).length, 1);
  assert.match(await status(p), /Check the room/);
});

test('S3g leaving during loading stops without waiting for more rows', async t => {
  const p = await page(t, list(rows(2) + more));
  await click(p, start);
  await p.evaluate(() => { history.pushState({}, '', '/'); document.dispatchEvent(new Event('yt-navigate-finish')); });
  assert.equal(await status(p), 'Stopped: 0 sent');
  assert.deepEqual(await messages(p), []);
});

test('S3a/b a continuation can disappear before the next group arrives', async t => {
  const p = await page(t, list(rows(2) + more));
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await click(p, start);
  await finishLoading(p);
  await p.clock.runFor(900);
  assert.deepEqual(await messages(p), []);
  await appendRows(p, rows(1, 3));
  await p.clock.runFor(1000);
  await p.getByText('Sent 0 of 3').waitFor();
  assert.deepEqual((await messages(p))[0].items, [item(1), item(2), item(3)]);
});

test('S6 two untitled videos use each resolved title even on failure', async t => {
  const p = await page(t, rows(1) + rows(1, 2), '/results?search_query=x');
  await p.evaluate(() => {
    processVideoThumbnails();
    document.querySelectorAll('.w2g-thumbnail-button').forEach(b => b.click());
  });
  assert.deepEqual((await messages(p)).map(m => m.videoTitle), ['', '']);
  await answer(p, { action: 'created_room', title: 'First' });
  await answer(p, { success: false, title: 'Second', error: 'Refused' });
  assert.equal(await status(p), 'First: New W2G room created! Second: Refused');
});

const watch = '<div class="ytp-left-controls"></div>';
async function added(t) {
  const p = await page(t, watch, item(1).url);
  await p.locator('#w2g-send-button').evaluate(b => b.click());
  await answer(p, { action: 'added_to_playlist', canPlayNow: true, title: 'Resolved', sendId: 'notice-1' });
  return p;
}

test('S4a/d added title and both actions, Go to Room sends no address', async t => {
  const p = await added(t);
  assert.equal(await status(p), 'Added: Resolved');
  assert.deepEqual(await p.locator('.w2g-notification button').allTextContents(), ['Play now', 'Go to Room']);
  await click(p, 'Go to Room', true);
  assert.deepEqual((await messages(p)).slice(1), [{ action: 'goToRoom' }]);
});

test('S4a created room has only Go to Room, queue has neither', async t => {
  const p = await page(t, watch, item(1).url);
  await p.locator('#w2g-send-button').evaluate(b => b.click());
  await answer(p, { action: 'created_room', canPlayNow: false });
  await p.evaluate(() => notify({ action: 'showNotification', message: 'Added to queue', type: 'info' }, {}, () => {}));
  assert.deepEqual(await p.locator('.w2g-notification button').allTextContents(), ['Go to Room']);
  assert.equal(await status(p), 'New W2G room created! Added to queue');
});

test('S4b a pointer double click cannot play or move Cancel', async t => {
  const p = await added(t);
  const play = button(p, 'Play now');
  await play.hover();
  const before = await play.boundingBox();
  await play.click();
  const after = await button(p, 'Cancel').boundingBox();
  assert.deepEqual(after, before);
  await p.mouse.click(before.x + 5, before.y + 5, { clickCount: 2 });
  assert.equal((await messages(p)).length, 1);
});

test('S4 keyboard reaches Play now without tabbing through YouTube, defaults to Cancel', async t => {
  const p = await page(t, watch + '<button>Other videos</button>', item(1).url);
  const focused = () => p.evaluate(() => document.activeElement.textContent);
  await p.locator('#w2g-send-button').press('Enter');
  await answer(p, { action: 'added_to_playlist', title: 'One', canPlayNow: true });
  assert.equal(await focused(), 'Play now');
  await p.keyboard.press('Enter');
  assert.equal(await focused(), 'Cancel');
  await p.keyboard.press('Enter');
  assert.equal(await focused(), 'Play now');
  assert.equal((await messages(p)).length, 1);
});

test('S4b shortcut notice, Cancel stays put, confirmation lasts 10 seconds', async t => {
  const p = await page(t, '', '/');
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await p.evaluate(videoUrl => notify({ action: 'showNotification', message: 'Added: X', type: 'success',
    goToRoom: true, canPlayNow: true, videoUrl }, {}, () => {}), item(1).url);
  await p.clock.runFor(3990);
  const before = await button(p, 'Play now').boundingBox();
  await click(p, 'Play now');
  assert.equal(await status(p), 'This changes the video for everyone in the room.');
  assert.deepEqual(await button(p, 'Cancel').boundingBox(), before);
  await p.clock.runFor(599);
  await click(p, 'Play for everyone', true);
  assert.deepEqual(await messages(p), []);
  await p.clock.runFor(9400);
  await click(p, 'Cancel', true);
  assert.equal(await status(p), 'Added: X');
  assert.equal(await button(p, 'Play now').count(), 1);
  assert.deepEqual(await messages(p), []);
});

test('S4c pointer leaving during a slow play request keeps the result visible', async t => {
  const p = await added(t);
  await p.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await click(p, 'Play now');
  await p.clock.runFor(600);
  await click(p, 'Play for everyone');
  await p.locator('.w2g-notification').dispatchEvent('mouseleave');
  await p.clock.runFor(15000);
  await answer(p);
  assert.equal(await status(p), 'Playing now in the room');
  await p.clock.runFor(4500);
  assert.equal(await status(p), '');
});

for (const success of [true, false]) test('S4c confirmation once, success=' + success, async t => {
  const p = await added(t);
  await button(p, 'Play now').press('Enter');
  await p.waitForTimeout(610);
  await click(p, 'Play for everyone', true);
  assert.deepEqual((await messages(p)).slice(1), [{ action: 'playNow', videoUrl: item(1).url, sendId: 'notice-1' }]);
  await answer(p, { success, error: success ? null : 'Room refused' });
  assert.equal(await status(p), success ? 'Playing now in the room' : 'Room refused');
  assert.equal(await p.locator('.w2g-notification button').count(), 0);
});

const bar = '<reel-action-bar-view-model><like-button-view-model></like-button-view-model><toggle-button-view-model></toggle-button-view-model><pivot-button-view-model></pivot-button-view-model></reel-action-bar-view-model>';
test('S5 active Short, keyboard and Shift+click after recycling and leaving', async t => {
  const p = await page(t, `<ytd-reel-video-renderer>${bar}</ytd-reel-video-renderer><ytd-reel-video-renderer is-active>${bar}</ytd-reel-video-renderer>`, '/shorts/00000000001');
  const b = button(p, 'Send to Watch2Gether');
  assert.equal(await b.count(), 1);
  assert.equal(await b.innerText(), 'W2G');
  assert.deepEqual(await b.evaluate(b => [!!b.closest('[is-active]'), b.previousElementSibling.localName, b.offsetWidth, b.offsetHeight]), [true, 'toggle-button-view-model', 48, 78]);
  await b.press('Enter');
  await answer(p, { action: 'added_to_playlist', title: 'Short one', canPlayNow: true });
  assert.equal(await status(p), 'Added: Short one');
  await p.evaluate(() => {
    document.querySelector('[is-active]').removeAttribute('is-active');
    document.querySelector('ytd-reel-video-renderer').setAttribute('is-active', '');
    document.querySelector('toggle-button-view-model').remove();
    history.pushState({}, '', '/shorts/00000000002');
  });
  await p.locator('[is-active] button + pivot-button-view-model').waitFor({ state: 'attached' });
  await p.evaluate(() => history.pushState({}, '', '/shorts/00000000003'));
  await b.dblclick({ modifiers: ['Shift'] });
  await answer(p, { count: 1 });
  assert.match(await status(p), /Added to queue \(1\)/);
  assert.deepEqual(await messages(p), [
    { action: 'sendToW2G', videoUrl: item(1).url, videoTitle: '' },
    { action: 'queueAdd', videoUrl: item(3).url, videoTitle: '' }
  ]);
  await p.evaluate(() => { history.pushState({}, '', '/'); document.dispatchEvent(new Event('yt-navigate-finish')); });
  await b.waitFor({ state: 'detached' });
});

test('S6b list cover asks for the video title, panel and playlist rows keep their own', async t => {
  const p = await page(t, rows(1), '/results?search_query=x');
  await p.evaluate(() => processVideoThumbnails());
  const b = p.locator('.w2g-thumbnail-button');
  await b.evaluate(b => b.click());
  assert.deepEqual((await messages(p))[0], { action: 'sendToW2G', videoUrl: item(1).url, videoTitle: '' });
  await answer(p, { action: 'added_to_playlist', title: 'First video', canPlayNow: true });
  assert.equal(await status(p), 'Added: First video');
  for (const path of ['/watch?v=00000000002&list=L', '/playlist?list=L']) {
    await p.evaluate(path => {
      history.pushState({}, '', path);
      const card = document.querySelector('yt-lockup-view-model');
      if (path.startsWith('/watch')) {
        const panel = document.createElement('ytd-playlist-panel-renderer');
        document.body.append(panel);
        panel.append(card);
      } else document.body.append(card);
      card.querySelector('button').dispatchEvent(new MouseEvent('click', { shiftKey: true }));
    }, path);
    assert.deepEqual((await messages(p)).at(-1), { action: 'queueAdd', videoUrl: item(1).url, videoTitle: 'Clip 1' });
  }
});
