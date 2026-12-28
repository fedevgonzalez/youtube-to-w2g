// Browser test: the REAL unpacked extension in Chromium, used the way a person
// uses it (popup with the keyboard, Y2W buttons on live YouTube), against fake
// W2G answers. Nothing can reach Watch2G: api.w2g.tv / w2g.tv are answered by
// this script and, as a second lock, resolved to 127.0.0.1:9 by Chromium.
// Run: npm run browser   (needs network; no W2G key, W2G_KEY is never read)
// Exit codes: 0 all pass, 1 real failure, 2 inconclusive (consent / bot wall / no results).
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = process.env.Y2W_EXT_DIR || resolve(import.meta.dirname, '..'); // Y2W_EXT_DIR: another copy of the extension (to prove the test fails on a broken one)
const SEARCH = 'https://www.youtube.com/results?search_query=lofi+music';
const FAKE_KEY = 'fake-key-for-tests-only';
const FAKE_ROOM = 'fakeroom123';

const rows = [];
const check = (name, ok, detail) => rows.push({ case: name, result: ok ? 'PASS' : 'FAIL', detail });
const note = (name, result, detail) => rows.push({ case: name, result, detail });

// Fake W2G API: records every request the extension makes
const api = { mode: 'ok', calls: [] };
const apiRoute = async (route) => {
  const req = route.request();
  api.calls.push({ url: req.url(), body: req.postDataJSON() });
  if (api.mode === 'offline') return route.abort('internetdisconnected');
  if (api.mode === '403') return route.fulfill({ status: 403, contentType: 'text/plain', body: 'Forbidden' });
  if (req.url().endsWith('/rooms/create.json')) return route.fulfill({ json: { streamkey: FAKE_ROOM } });
  return route.fulfill({ json: { ok: true } });
};

// Records every notification the page shows, with the text the person reads
const recordNotifications = () => {
  window.__y2wNotifs = [];
  const seen = new WeakSet(); // the manager appends, removes and re-appends each notice to measure it
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n instanceof Element && n.classList.contains('w2g-notification') && !seen.has(n)) {
        seen.add(n);
        window.__y2wNotifs.push(n.querySelector('.w2g-notification-message')?.textContent || '');
      }
    }
  }).observe(document.body, { childList: true });
};
const notifs = (page) => page.evaluate(() => window.__y2wNotifs);
const waitNotifs = async (page, n, timeout = 8000) => {
  await page.waitForFunction((n) => window.__y2wNotifs.length >= n, n, { timeout }).catch(() => {});
  return notifs(page);
};

// Keyboard only: Tab until `selector` has focus
async function tabTo(page, selector, max = 20) {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s), selector)) return true;
    await page.keyboard.press('Tab');
  }
  return false;
}

const dir = mkdtempSync(join(tmpdir(), 'y2w-browser-'));
let ctx;
let inconclusive = '';
try {
  ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${repo}`, `--load-extension=${repo}`,
      '--host-resolver-rules=MAP api.w2g.tv 127.0.0.1:9, MAP w2g.tv 127.0.0.1:9, MAP *.w2g.tv 127.0.0.1:9',
    ],
  });
  await ctx.route('https://api.w2g.tv/**', apiRoute);
  const w2gPages = { hits: 0 };
  await ctx.route('https://w2g.tv/**', (route) => { w2gPages.hits++; return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>fake w2g</title>' }); });

  const [sw] = ctx.serviceWorkers().length ? ctx.serviceWorkers() : [await ctx.waitForEvent('serviceworker')];
  const popupUrl = `chrome-extension://${new URL(sw.url()).host}/popup.html`;
  for (const p of ctx.pages()) await p.close();

  const openPopup = async () => {
    const page = await ctx.newPage();
    await page.goto(popupUrl);
    await page.waitForSelector('#apiKey');
    return page;
  };

  // Types the key in the popup with the keyboard only and saves
  async function saveKeyWithKeyboard(label) {
    const page = await openPopup();
    check(`${label}: key field is masked`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches the key field`, await tabTo(page, '#apiKey'));
    await page.keyboard.type(FAKE_KEY);
    check(`${label}: typed key is masked`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches "Show key"`, await tabTo(page, '#toggleApiKey'));
    await page.keyboard.press('Enter');
    check(`${label}: button reveals the key`, await page.getAttribute('#apiKey', 'type') === 'text' && (await page.inputValue('#apiKey')) === FAKE_KEY);
    await page.keyboard.press('Enter');
    check(`${label}: button hides the key again`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches "Save Settings"`, await tabTo(page, 'button[type=submit]'));
    await page.keyboard.press('Enter');
    // the status is written after two storage writes: wait for it instead of racing it
    const saved = await page.waitForFunction(() => /Settings saved/.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 8000 }).then(() => true).catch(() => false);
    check(`${label}: saved message`, saved, saved ? '' : await page.textContent('#status'));
    await page.waitForEvent('close', { timeout: 5000 }); // the popup closes itself
  }

  const yt = await ctx.newPage();
  await yt.goto(SEARCH, { waitUntil: 'domcontentloaded' });
  try { await yt.waitForSelector('.w2g-thumbnail-button', { timeout: 20000 }); } catch { /* reported below */ }
  await yt.waitForTimeout(3000);
  await yt.evaluate(recordNotifications);
  const blocked = await yt.evaluate(() => /consent\.|\/sorry\//.test(location.href) || /not a bot|unusual traffic/i.test(document.body?.innerText || '') || !document.querySelector('a[href*="/watch?v="]'));
  if (blocked || (await yt.locator('.w2g-thumbnail-button').count()) < 5) {
    inconclusive = 'YouTube: consent page, bot wall or not enough thumbnails';
  } else {
    const buttons = yt.locator('.w2g-thumbnail-button');
    const cdp = await ctx.newCDPSession(yt);
    // headless tabs are never "focused", which would block the clipboard auto-copy; a person's tab is
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const extensionPopupOpen = async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.some(t => t.url === popupUrl) || ctx.pages().some(p => p.url() === popupUrl);
    };
    // What the person reads on the card: its visible title
    const cardTitle = (i) => yt.evaluate((i) => {
      const host = document.querySelectorAll('.w2g-thumbnail-button')[i].closest('a');
      const card = host.closest('#dismissible') || host.parentElement;
      return (card.querySelector('#video-title, h3')?.textContent || '').trim();
    }, i);

    // 2. No key: click a thumbnail button
    {
      const before = (await notifs(yt)).length;
      await buttons.nth(0).click({ force: true });
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      const asked = got.some(t => t.includes('Please configure your W2G API key'));
      await yt.waitForTimeout(1500);
      const hint = (await notifs(yt)).slice(before).some(t => t.includes('Click the Y2W icon'));
      check('2 no key: asks to configure the key', asked, got.join(' | '));
      check('2 no key: settings popup opens or the toolbar hint is shown', (await extensionPopupOpen()) || hint, `popupOpen=${await extensionPopupOpen()} hint=${hint}`);
      check('2 no key: nothing sent to W2G', api.calls.length === 0, `apiCalls=${api.calls.length}`);
      for (const p of ctx.pages().filter(p => p.url() === popupUrl)) await p.close();
      await yt.bringToFront();
    }

    // 1. Popup: masked key, show/hide, saved and still there on reopen
    await saveKeyWithKeyboard('1 popup');
    {
      const page = await openPopup();
      check('1 popup: key still there after reopening, masked', (await page.inputValue('#apiKey')) === FAKE_KEY && (await page.getAttribute('#apiKey', 'type')) === 'password');
      await page.close();
    }

    // 4. No network: one clear notice, no retries
    {
      api.mode = 'offline'; api.calls = [];
      const before = (await notifs(yt)).length;
      await buttons.nth(1).click({ force: true });
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      await yt.waitForTimeout(6000);
      check('4 no network: exactly one notice', (await notifs(yt)).length === before + 1, got.join(' | '));
      check('4 no network: no retry loop', api.calls.length === 1, `apiCalls=${api.calls.length}`);
      note('4 no network: text the person sees', 'INFO', got.join(' | '));
    }

    // 4. Rejected key (403): one clear notice, no retries
    {
      api.mode = '403'; api.calls = [];
      const before = (await notifs(yt)).length;
      await buttons.nth(2).click({ force: true });
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      await yt.waitForTimeout(6000);
      check('4 rejected key: exactly one notice', (await notifs(yt)).length === before + 1, got.join(' | '));
      check('4 rejected key: it says the key is invalid', got.some(t => /invalid/i.test(t)), got.join(' | '));
      check('4 rejected key: no retry loop', api.calls.length === 1, `apiCalls=${api.calls.length}`);
      const page = await openPopup();
      check('4 rejected key: popup says the saved key was rejected', /rejected/.test(await page.textContent('#status')), await page.textContent('#status'));
      await page.close();
    }

    // 3. Fake key, no room: creates the room and keeps the link
    api.mode = 'ok'; api.calls = [];
    await saveKeyWithKeyboard('1 popup (resaved after 403)');
    {
      const before = (await notifs(yt)).length;
      await buttons.nth(3).click({ force: true });
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      check('3 no room: says a new room was created', got.some(t => /New W2G room created/.test(t)), got.join(' | '));
      const create = api.calls.find(c => c.url.endsWith('/rooms/create.json'));
      check('3 no room: one create request with the key and the video', api.calls.filter(c => c.url.endsWith('/rooms/create.json')).length === 1 && create?.body?.w2g_api_key === FAKE_KEY && /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(create?.body?.share), JSON.stringify(create?.body));
      // A new tab announces itself as about:blank first; wait for its URL to commit
      const newPage = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
      const roomTab = await newPage;
      await roomTab?.waitForLoadState('domcontentloaded').catch(() => {});
      const roomUrl = roomTab ? await roomTab.evaluate(() => location.href).catch(() => '') : '';
      // an error page still remembers the address it tried: the tab is what the person gets
      const tried = (await cdp.send('Target.getTargets')).targetInfos.filter(t => t.type === 'page' && /w2g\.tv/.test(t.url)).map(t => t.url);
      check('3 no room: opens the new room', (roomUrl.includes('w2g.tv') || tried.some(u => u.includes(FAKE_ROOM))) && (roomUrl.includes(FAKE_ROOM) || tried.some(u => u.includes(FAKE_ROOM))), `page=${roomUrl || 'none'} tabTargets=${tried.join(',') || 'none'} fakeRouteHits=${w2gPages.hits}`);
      await roomTab?.close();
      for (const p of ctx.pages().filter(p => p.url().includes('w2g.tv') || p.url().includes('chromewebdata'))) await p.close();
      await yt.bringToFront();
      await yt.waitForTimeout(500);
      const page = await openPopup();
      check('3 no room: room link kept in settings', (await page.inputValue('#roomKey')) === FAKE_ROOM, `roomKey=${await page.inputValue('#roomKey')}`);
      await page.close();
    }

    // 3. With room: sends the video with the page's title and URL
    {
      const before = (await notifs(yt)).length;
      api.calls = [];
      await buttons.nth(4).click({ force: true });
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      check('3 room: says the video was added', got.some(t => /^Video added to (W2G )?playlist!$/.test(t)), got.join(' | '));
      const call = api.calls[0];
      const href = await yt.evaluate(() => document.querySelectorAll('.w2g-thumbnail-button')[4].closest('a').getAttribute('href'));
      const expectedUrl = new URL(href, 'https://www.youtube.com').href.split('&')[0];
      const title = await cardTitle(4);
      check('3 room: sent to the saved room', call?.url.includes(`/rooms/${FAKE_ROOM}/playlists/current/playlist_items/sync_update`), call?.url);
      check('3 room: item URL is the thumbnail video', call?.body?.add_items?.[0]?.url === expectedUrl, `sent=${call?.body?.add_items?.[0]?.url} expected=${expectedUrl}`);
      check('3 room: item title is the title on the page', !!title && call?.body?.add_items?.[0]?.title === title, `sent=${call?.body?.add_items?.[0]?.title} page=${title}`);
      note('3 room: other notices on the page', 'INFO', got.filter(t => !/Video added/.test(t)).join(' | '));
    }

    // 5. Service worker stops and comes back: no repeated notices
    {
      const autoCopy = async () => (await notifs(yt)).filter(t => /Auto-copy/.test(t)).length;
      const total = (await notifs(yt)).length;
      const copies = await autoCopy();
      // Only the extension's own worker: YouTube pages register service workers too
      const extOrigin = popupUrl.slice(0, -'popup.html'.length);
      const swCount = async () => (await cdp.send('Target.getTargets')).targetInfos.filter(t => t.type === 'service_worker' && t.url.startsWith(extOrigin)).length;
      // Chrome stops an idle worker by itself after 30 s; that is the real way it "goes away"
      let stopped = false;
      for (let i = 0; i < 40 && !stopped; i++) {
        await yt.waitForTimeout(2000);
        stopped = (await swCount()) === 0;
      }
      let how = 'idle timeout';
      if (!stopped) {
        const page = await openPopup();
        const cdpPopup = await ctx.newCDPSession(page);
        await cdpPopup.send('ServiceWorker.enable');
        await cdpPopup.send('ServiceWorker.stopAllWorkers');
        const { targetInfos } = await cdpPopup.send('Target.getTargets');
        for (const t of targetInfos.filter(t => t.type === 'service_worker' && t.url.startsWith(extOrigin))) await cdp.send('Target.closeTarget', { targetId: t.targetId });
        await page.close();
        await yt.waitForTimeout(1500);
        stopped = (await swCount()) === 0;
        how = 'CDP ServiceWorker.stopAllWorkers + Target.closeTarget';
      }
      const workersBefore = await swCount();
      api.calls = [];
      await buttons.nth(5).click({ force: true });
      const got = (await waitNotifs(yt, total + 1)).slice(total);
      await yt.waitForTimeout(1500);
      const workersAfter = await swCount();
      check('5 worker restart: worker was stopped and came back', stopped && workersAfter > 0, `how=${how} stopped=${stopped} workersBefore=${workersBefore} workersAfter=${workersAfter}`);
      check('5 worker restart: the new send still works', got.some(t => /Video added/.test(t)) && api.calls.length === 1, got.join(' | ') + ` apiCalls=${api.calls.length}`);
      check('5 worker restart: no repeated notices', (await notifs(yt)).length === total + 1 && (await autoCopy()) === copies, `new=${JSON.stringify(got)} autoCopy ${copies} -> ${await autoCopy()}`);
      note('5 worker restart: auto-copy notices on this tab so far', 'INFO', `${copies} (the room tab was the active one when the room was created, so the notice had nowhere to show)`);
    }

    // 6. Title on a video page
    {
      const href = await yt.evaluate(() => document.querySelector('a[href^="/watch?v="]').getAttribute('href'));
      const page = await ctx.newPage();
      await page.goto(new URL(href, 'https://www.youtube.com').href, { waitUntil: 'domcontentloaded' });
      await page.evaluate(recordNotifications);
      try { await page.waitForSelector('#w2g-send-button', { timeout: 15000 }); } catch { /* reported below */ }
      await page.waitForTimeout(3000);
      api.calls = [];
      const before = (await notifs(page)).length;
      // the player bar only appears with the pointer over the player, as for a person
      await page.locator('#movie_player').first().hover({ position: { x: 300, y: 250 } }).catch(() => {});
      const sendBtn = page.locator('#w2g-send-button');
      check('6 video page: player button is visible with the pointer on the player', await sendBtn.isVisible(), await sendBtn.evaluate(el => `${getComputedStyle(el).display}/${getComputedStyle(el).visibility}/opacity=${getComputedStyle(el).opacity}`).catch(() => 'gone'));
      await sendBtn.click({ force: true, timeout: 15000 });
      const got = (await waitNotifs(page, before + 1)).slice(before);
      const pageTitles = await page.evaluate(() => ({
        h1: document.querySelector('h1.ytd-watch-metadata, #above-the-player h1')?.textContent.trim(),
        tab: document.title.replace(/ - YouTube$/, ''),
      }));
      const before2 = (await notifs(page)).length;
      await sendBtn.click({ force: true, timeout: 15000 });
      const got2 = (await waitNotifs(page, before2 + 1)).slice(before2);
      const copiesOnPage = [...got, ...got2].filter(t => /Auto-copy/.test(t)).length;
      check('6 video page: a second send does not repeat the auto-copy notice (once per tab)', got2.some(t => /Video added/.test(t)) && copiesOnPage === 1, `second=${JSON.stringify(got2)} autoCopyNotices=${copiesOnPage}`);
      const item = api.calls[0]?.body?.add_items?.[0];
      check('6 video page: player button sends the video', !!item && got.some(t => /Video added/.test(t)), got.join(' | '));
      check('6 video page: title matches YouTube', !!item && (item.title === pageTitles.h1 || item.title === pageTitles.tab) && item.url === new URL(href, 'https://www.youtube.com').href.split('&')[0], `sent=${item?.title} | h1=${pageTitles.h1} | tab=${pageTitles.tab} | url=${item?.url}`);

      // 7. Endscreen: only reachable if the video really plays to the end here (no fake page)
      const end = await page.evaluate(() => new Promise((resolve) => {
        const state = (why) => {
          const v = document.querySelector('video');
          resolve({ why, ended: v.ended, t: v.currentTime, dur: v.duration, endscreen: !!document.querySelector('.ytp-endscreen-content'), endscreenVisible: !!document.querySelector('.ytp-endscreen-content') && getComputedStyle(document.querySelector('.ytp-endscreen-content')).display !== 'none', buttons: document.querySelectorAll('.w2g-endscreen-button').length });
        };
        const v = document.querySelector('video');
        if (!v) return state('no <video>');
        v.muted = true;
        v.play().catch(e => state(`play() refused: ${e.message}`));
        const t0 = Date.now();
        const trace = [];
        const timer = setInterval(() => {
          const v = document.querySelector('video');
          if (!v) { clearInterval(timer); return state('video element gone'); }
          trace.push(`${Math.round(v.currentTime)}/${Math.round(v.duration) || '?'}`);
          if (v.ended) { clearInterval(timer); setTimeout(() => state('reached the end'), 2500); return; }
          // a pre-roll ad plays first (short duration): jump near the end of the real video only
          if (v.duration > 30 && !(v.currentTime > v.duration - 8)) v.currentTime = v.duration - 4;
          if (Date.now() - t0 > 60000) { clearInterval(timer); state('gave up after 60 s'); }
        }, 1000);
        window.__y2wEndTrace = trace;
      }));
      if (!end.ended) note('7 endscreen', 'INCONCLUSIVE', `${end.why}: ${JSON.stringify(end)} player=${(await page.evaluate(() => window.__y2wEndTrace || [])).join(' ')} url=${page.url()}`);
      else {
        const clicked = end.buttons > 0;
        let sent7 = null;
        if (clicked) {
          api.calls = [];
          await page.locator('.w2g-endscreen-button').first().click({ force: true, timeout: 5000 }).catch(e => { sent7 = `click failed: ${e.message.split('\n')[0]}`; });
          await page.waitForTimeout(3000);
          sent7 = api.calls.map(c => c.body?.add_items?.[0]?.url).join(',');
        }
        note('7 endscreen', 'INFO', `${JSON.stringify(end)} y2gButtonClicked=${clicked} sent=${sent7}`);
      }
      await page.close();
    }
  }
} catch (e) {
  // a step that threw is a failed run, not a lost one: keep what was measured
  rows.push({ case: 'run', result: 'FAIL', detail: `threw: ${e.message.split('\n')[0]}` });
} finally {
  await ctx?.close();
  rmSync(dir, { recursive: true, force: true });
}

console.table(rows);
const failed = rows.filter(r => r.result === 'FAIL');
// Any inconclusive case (YouTube wall, or a step that could not really be reached) is exit 2
const notConclusive = rows.filter(r => r.result === 'INCONCLUSIVE');
if (inconclusive) notConclusive.unshift({ case: 'YouTube', detail: inconclusive });
if (failed.length) {
  console.error(`FAIL: ${failed.length} check(s): ` + failed.map(f => `${f.case} (${f.detail})`).join('; '));
  process.exit(1);
}
if (notConclusive.length) {
  console.error(`INCONCLUSIVE: ` + notConclusive.map(r => `${r.case}: ${r.detail}`).join('; '));
  process.exit(2);
}
console.log('All browser checks passed.');
