// Browser test: the REAL unpacked extension in Chromium, used the way a person
// uses it (popup with the keyboard, Y2W buttons on live YouTube), against fake
// W2G answers. Nothing can reach Watch2G: api.w2g.tv / w2g.tv are answered by
// this script and, as a second lock, resolved to 127.0.0.1:9 by Chromium.
// Run: npm run browser   (needs network: YouTube is really loaded; no W2G key, W2G_KEY is never read)
// Exit codes: 0 all pass, 1 real failure (e.g. video cards without Y2W buttons), 2 inconclusive
// (consent / bot wall / not enough cards / end screen that could not be reached or was not drawn).
// node test/browser.mjs --endscreen-only   only checks endscreenOutcome, without a browser
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { matchesTitle, matchesPlaylist } from './browser-checks.mjs';

const repo = process.env.Y2W_EXT_DIR || resolve(import.meta.dirname, '..'); // Y2W_EXT_DIR: another copy of the extension (to prove the test fails on a broken one)
const SEARCH = 'https://www.youtube.com/results?search_query=lofi+music';
const EMBED_SEARCH = 'https://www.youtube.com/results?search_query=cat+videos'; // short videos for the embedded player
const FAKE_KEY = 'fake-key-for-tests-only';
const FAKE_ROOM = 'fakeroom123';
const MIN_CARDS = 5; // fewer video cards on the page: the result says nothing either way
const MIN_BUTTONS = 6; // the steps below click one button each
// A page of our own with a YouTube player in an iframe: where the extension adds its end screen buttons
const EMBED_HOST = 'https://y2w-embed.test/';
const WATCH_URL = (id) => `https://www.youtube.com/watch?v=${id}`;
const videoId = (s) => /^[\w-]{11}$/.test(s || '') ? s : s?.match(/[?&]v=([\w-]{11})|\/(?:vi|shorts|embed|live)\/([\w-]{11})/)?.slice(1).find(Boolean) || null;

// Outcome of the end screen case from what the player showed when the video ended: how many end
// screen elements YouTube drew and how many of them carry a Y2W button. Pure: checked without a browser (--endscreen-only)
export const endscreenOutcome = (endscreen, buttons) => endscreen === 0 ? 'inconclusive' : buttons === 0 ? 'fail' : 'ok';

const rows = [];
const check = (name, ok, detail) => rows.push({ case: name, result: ok ? 'PASS' : 'FAIL', detail });
const note = (name, result, detail) => rows.push({ case: name, result, detail });

// Fake W2G API: records every request the extension makes
const api = { mode: 'ok', calls: [] };
const apiRoute = async (route) => {
  const req = route.request();
  api.calls.push({ url: req.url(), body: req.postDataJSON() });
  if (api.mode === 'offline') return route.abort('internetdisconnected');
  if (api.mode === 'slow') await new Promise((r) => setTimeout(r, 600));
  if (api.mode === '403') return route.fulfill({ status: 403, contentType: 'text/plain', body: 'Forbidden' });
  if (req.url().endsWith('/rooms/create.json')) return route.fulfill({ json: { streamkey: FAKE_ROOM } });
  return route.fulfill({ json: { ok: true } });
};

// Records every notification the page shows (YouTube page or embedded player), with the text the person reads
const recordNotifications = () => {
  window.__y2wNotifs = [];
  const seen = new WeakSet(); // the manager appends, removes and re-appends each notice to measure it
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n instanceof Element && n.matches('.w2g-notification, .w2g-embed-notification') && !seen.has(n)) {
        seen.add(n);
        window.__y2wNotifs.push(n.querySelector('.w2g-notification-message')?.textContent || n.textContent || '');
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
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

if (process.argv.includes('--endscreen-only')) {
  // 2: nothing to measure; 1: YouTube drew the end screen and the extension put no button on it; otherwise go on
  const cases = [[0, 0, 'inconclusive'], [3, 0, 'fail'], [3, 2, 'ok']];
  const wrong = cases.filter(([endscreen, buttons, expected]) => endscreenOutcome(endscreen, buttons) !== expected);
  for (const [endscreen, buttons, expected] of cases) console.log(`endscreen=${endscreen} buttons=${buttons} -> ${endscreenOutcome(endscreen, buttons)} (expected ${expected})`);
  console.log(wrong.length ? `FAIL: ${wrong.length} case(s)` : 'All endscreenOutcome checks passed.');
  process.exit(wrong.length ? 1 : 0);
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
      '--mute-audio',
      `--disable-extensions-except=${repo}`, `--load-extension=${repo}`,
      '--host-resolver-rules=MAP api.w2g.tv 127.0.0.1:9, MAP w2g.tv 127.0.0.1:9, MAP *.w2g.tv 127.0.0.1:9',
    ],
  });
  await ctx.route('https://api.w2g.tv/**', apiRoute);
  const w2gPages = { hits: 0 };
  await ctx.route('https://w2g.tv/**', (route) => { w2gPages.hits++; return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>fake w2g</title>' }); });
  const embeds = { id: null };
  await ctx.route(EMBED_HOST + '**', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>video site</title><body style="margin:0"><iframe width="1280" height="720" src="https://www.youtube.com/embed/${embeds.id}?autoplay=1" allow="autoplay" style="border:0"></iframe>` }));

  const [sw] = ctx.serviceWorkers().length ? ctx.serviceWorkers() : [await ctx.waitForEvent('serviceworker')];
  const popupUrl = `chrome-extension://${new URL(sw.url()).host}/popup.html`;
  for (const p of ctx.pages()) await p.close();

  const openPopup = async () => {
    const page = await ctx.newPage();
    await page.goto(popupUrl);
    await page.waitForSelector('#apiKey:visible, #mainView:visible');
    return page;
  };

  // Types the key in the popup with the keyboard only and saves
  async function saveKeyWithKeyboard(label) {
    const page = await openPopup();
    check(`${label}: key field is masked`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches the key field`, await tabTo(page, '#apiKey'));
    await page.keyboard.press('Control+a');
    await page.keyboard.type(FAKE_KEY);
    check(`${label}: typed key is masked`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches "Show key"`, await tabTo(page, '#toggleApiKey'));
    await page.keyboard.press('Enter');
    check(`${label}: button reveals the key`, await page.getAttribute('#apiKey', 'type') === 'text' && (await page.inputValue('#apiKey')) === FAKE_KEY);
    await page.keyboard.press('Enter');
    check(`${label}: button hides the key again`, await page.getAttribute('#apiKey', 'type') === 'password');
    check(`${label}: Tab reaches "Save"`, await tabTo(page, 'button[type=submit]'));
    await page.keyboard.press('Enter');
    // the status is written after two storage writes: wait for it instead of racing it
    const saved = await page.waitForFunction(() => /Settings saved/.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 8000 }).then(() => true).catch(() => false);
    check(`${label}: saved message`, saved, saved ? '' : await page.textContent('#status'));
    check(`${label}: stays open on the room view`, await page.isVisible('#mainView') && !await page.isVisible('#apiKey'));
    await page.close();
  }

  const yt = await ctx.newPage();
  await yt.goto(SEARCH, { waitUntil: 'domcontentloaded' });
  try { await yt.waitForSelector('.w2g-thumbnail-button', { timeout: 20000 }); } catch { /* reported below */ }
  await yt.waitForTimeout(3000);
  await yt.evaluate(recordNotifications);
  const pageState = await yt.evaluate(() => ({
    wall: /consent\.|\/sorry\//.test(location.href) || /not a bot|unusual traffic/i.test(document.body?.innerText || ''),
    cards: document.querySelectorAll('a[href*="/watch?v="]').length,
  }));
  const buttonCount = await yt.locator('.w2g-thumbnail-button').count();
  if (pageState.wall) {
    inconclusive = 'YouTube: consent page or bot wall';
  } else if (pageState.cards < MIN_CARDS) {
    inconclusive = `YouTube: not enough video cards (${pageState.cards})`;
  } else if (buttonCount < MIN_BUTTONS) {
    // Normal results without buttons is what this test exists to catch
    check('YouTube: video cards get the Y2W buttons', false, `${buttonCount} buttons on ${pageState.cards} cards url=${yt.url()}`);
  } else {
    const buttons = yt.locator('.w2g-thumbnail-button');
    const cdp = await ctx.newCDPSession(yt);
    const extensionPopupOpen = async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.some(t => t.url === popupUrl) || ctx.pages().some(p => p.url() === popupUrl);
    };
    // What the person reads on the card: its visible title, and the video it links to
    const cardTitle = (i) => yt.evaluate((i) => {
      const host = document.querySelectorAll('.w2g-thumbnail-button')[i].closest('a');
      const card = host.closest('#dismissible') || host.parentElement;
      return (card.querySelector('#video-title, h3')?.textContent || '').trim();
    }, i);
    const cardUrl = async (i) => new URL(await yt.evaluate((i) => document.querySelectorAll('.w2g-thumbnail-button')[i].closest('a').getAttribute('href'), i), 'https://www.youtube.com').href.split('&')[0];
    // Clicks a thumbnail button like a person would: scrolled into view; a card YouTube keeps hidden
    // (zero size, not on screen) is skipped for the next visible one. Returns the index clicked.
    const clickCard = async (i) => {
      for (; i < buttonCount; i++) {
        const b = buttons.nth(i);
        if (!(await b.isVisible().catch(() => false))) continue;
        await b.scrollIntoViewIfNeeded().catch(() => {});
        const clicked = await b.click({ force: true, timeout: 5000 }).then(() => true).catch(() => false);
        if (!clicked) await b.evaluate((el) => el.click()).catch(() => {});
        return i;
      }
      await buttons.nth(0).evaluate((el) => el.click()).catch(() => {});
      return 0;
    };

    // 2. No key: click a thumbnail button
    {
      const before = (await notifs(yt)).length;
      await clickCard(0);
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
      check('1 popup: keyboard reaches Settings', await tabTo(page, '#settings'));
      await page.keyboard.press('Enter');
      await page.waitForSelector('#apiKey');
      check('1 popup: key still there after reopening, masked', (await page.inputValue('#apiKey')) === FAKE_KEY && (await page.getAttribute('#apiKey', 'type')) === 'password');
      await page.close();
    }

    // 4. No network: one clear notice, no retries
    {
      api.mode = 'offline'; api.calls = [];
      const before = (await notifs(yt)).length;
      await clickCard(1);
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
      await clickCard(2);
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      await yt.waitForTimeout(6000);
      check('4 rejected key: exactly one notice', (await notifs(yt)).length === before + 1, got.join(' | '));
      check('4 rejected key: it says the key is invalid', got.some(t => /invalid/i.test(t)), got.join(' | '));
      check('4 rejected key: no retry loop', api.calls.length === 1, `apiCalls=${api.calls.length}`);
      const page = await openPopup();
      check('4 rejected key: the heading explains the rejection', await page.textContent('#formTitle') === 'W2G rejected your API key' &&
        !await page.textContent('#status'), await page.textContent('#formTitle'));
      await page.close();
    }

    // 3. Fake key, no room: creates the room and keeps the link
    api.mode = 'ok'; api.calls = [];
    await saveKeyWithKeyboard('1 popup (resaved after 403)');
    {
      const before = (await notifs(yt)).length;
      const newPage = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null); // armed before the click
      const createdCard = await clickCard(3);
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      check('3 no room: says a new room was created', got.some(t => /New W2G room created/.test(t)), got.join(' | '));
      check('3 no room: no Play now', await yt.getByRole('button', { name: 'Play now', exact: true }).count() === 0);
      const create = api.calls.find(c => c.url.endsWith('/rooms/create.json'));
      const clickedVideo = await cardUrl(createdCard);
      // /shorts/ID and /watch?v=ID are the same video
      check('3 no room: one create request with the key and a video', api.calls.filter(c => c.url.endsWith('/rooms/create.json')).length === 1 && create?.body?.w2g_api_key === FAKE_KEY && !!videoId(create?.body?.share), JSON.stringify(create?.body));
      check('3 no room: the room is created with the clicked thumbnail\'s video', videoId(create?.body?.share) === videoId(clickedVideo), `created=${create?.body?.share} clicked=${clickedVideo}`);
      // A new tab announces itself as about:blank first; wait for its URL to commit
      const roomTab = await newPage;
      await roomTab?.waitForLoadState('domcontentloaded').catch(() => {});
      const roomUrl = roomTab ? await roomTab.evaluate(() => location.href).catch(() => '') : '';
      // an error page still remembers the address it tried: the tab is what the person gets
      const opened = [roomUrl, ...(await cdp.send('Target.getTargets')).targetInfos.filter(t => t.type === 'page').map(t => t.url)];
      check('3 no room: opens the new room', opened.some(u => u.includes('w2g.tv') && u.includes(FAKE_ROOM)), `tabUrls=${opened.join(' , ') || 'none'} fakeRouteHits=${w2gPages.hits}`);
      await roomTab?.close();
      for (const p of ctx.pages().filter(p => p.url().includes('w2g.tv') || p.url().includes('chromewebdata'))) await p.close();
      await yt.bringToFront();
      await yt.waitForTimeout(500);
      const page = await openPopup();
      check('3 no room: main view now shows the room', await page.isVisible('#openRoom') && await page.isVisible('#copyLink'));
      await page.click('#settings');
      check('3 no room: room link kept in settings', (await page.inputValue('#roomKey')) === FAKE_ROOM, `roomKey=${await page.inputValue('#roomKey')}`);
      await page.close();
    }

    // 3. With room: sends the video with the page's title and URL (a card with a real title: emoji-only
    // titles are reported by the extension as "YouTube Video")
    const roomCard = await (async () => {
      for (let i = 4; i < Math.min(buttonCount, 20); i++) {
        const t = await cardTitle(i);
        if (t.length >= 5 && t.includes(' ')) return i;
      }
      return 4;
    })();
    {
      const before = (await notifs(yt)).length;
      api.calls = [];
      const sentCard = await clickCard(roomCard);
      const got = (await waitNotifs(yt, before + 1)).slice(before);
      const call = api.calls[0];
      const href = await yt.evaluate((i) => document.querySelectorAll('.w2g-thumbnail-button')[i].closest('a').getAttribute('href'), sentCard);
      // the extension sends a short as its watch page: same video, same address
      const expectedUrl = WATCH_URL(videoId(href));
      const title = await cardTitle(sentCard);
      check('3 room: sent to the saved room', call?.url.includes(`/rooms/${FAKE_ROOM}/playlists/current/playlist_items/sync_update`), call?.url);
      check('3 room: item URL is the thumbnail video', call?.body?.add_items?.[0]?.url === expectedUrl, `sent=${call?.body?.add_items?.[0]?.url} expected=${expectedUrl} card=${href}`);
      check('3 room: item title is the title on the page', !!title && call?.body?.add_items?.[0]?.title === title, `sent=${call?.body?.add_items?.[0]?.title} page=${title}`);
      check('3 room: says which video was added', !!title && got.includes('Added: ' + title), got.join(' | '));
      note('3 room: other notices on the page', 'INFO', got.filter(t => !t.startsWith('Added: ')).join(' | '));
      const notice = yt.locator('.w2g-notification').last();
      const action = name => notice.getByRole('button', { name, exact: true });
      check('3 room: both actions', await action('Play now').isVisible() && await action('Go to Room').isVisible());
      await action('Play now').click({ timeout: 3000 });
      const confirm = notice.getByRole('button', { name: 'Play for everyone' });
      check('3 room: protects the room from a double click', await confirm.isDisabled() &&
        await notice.getByText('This changes the video for everyone in the room.', { exact: true }).isVisible());
      await notice.getByRole('button', { name: 'Cancel' }).click();
      check('3 room: cancel keeps the same video', api.calls.length === 1 && await action('Play now').isVisible());
      await action('Play now').press('Enter');
      await confirm.click();
      await notice.getByText('Playing now in the room', { exact: true }).waitFor({ timeout: 5000 });
      const played = api.calls[1];
      check('3 room: Play now changes playback once', api.calls.length === 2 &&
        played?.url === `https://api.w2g.tv/rooms/${FAKE_ROOM}/sync_update` &&
        played.body.item_url === expectedUrl && played.body.w2g_api_key === FAKE_KEY, played?.url);
      await yt.mouse.move(1275, 895);
    }

    // 8. Animated preview: YouTube lays one <ytd-video-preview> over the card under the pointer. With the
    // real mouse (clickCard forces its clicks), the button must still be there and send that card's video
    {
      const hosts = yt.locator('ytd-video-renderer a.w2g-thumb-host');
      const results = [];
      for (let i = 0; i < Math.min(await hosts.count(), 12) && results.length < 4; i++) {
        const host = hosts.nth(i);
        if (!(await host.isVisible().catch(() => false))) continue;
        await yt.mouse.move(1275, 895);
        await host.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await yt.waitForTimeout(1200);
        const box = await host.boundingBox();
        const spot = { x: box.x + 24, y: box.y + box.height - 24 }; // centre of the card's button
        await yt.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await yt.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2 + 3, { steps: 3 });
        const covered = await yt.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.closest('ytd-video-preview'), spot, { timeout: 4000 }).then(() => true).catch(() => false);
        if (!covered) continue; // no preview for this card: its own button was measured above
        await yt.waitForTimeout(results.length % 2 ? 1500 : 0); // right away, and with the video already playing
        const card = await host.evaluate((el) => ({ href: el.getAttribute('href'), title: (el.closest('#dismissible') || el.parentElement).querySelector('#video-title, h3')?.textContent.trim() }));
        const before = (await notifs(yt)).length;
        api.calls = [];
        await yt.mouse.move(spot.x, spot.y, { steps: 6 });
        const onButton = await yt.evaluate(({ x, y }) => { const b = document.elementFromPoint(x, y)?.closest('.w2g-thumbnail-button'); return !!b && +getComputedStyle(b).opacity > 0.9; }, spot);
        if (onButton) { // a click that misses the button opens the video and ends the run
          await yt.mouse.click(spot.x, spot.y);
          await waitNotifs(yt, before + 1);
        }
        const item = api.calls[0]?.body?.add_items?.[0];
        results.push({ ok: onButton && api.calls.length === 1 && item?.url === WATCH_URL(videoId(card.href)) && item?.title === card.title && yt.url().startsWith(SEARCH), onButton, sent: item?.url, title: item?.title, card });
        await yt.waitForTimeout(500);
      }
      if (!results.length) note('8 preview', 'INCONCLUSIVE', 'YouTube showed no animated preview over the cards');
      else check('8 preview: the button stays over the preview and sends that video', results.every(r => r.ok), `${results.filter(r => r.ok).length}/${results.length} ` + JSON.stringify(results.filter(r => !r.ok)));
      await yt.mouse.move(1275, 895);
    }

    // 9. Three videos clicked faster than W2G answers: none is lost, none is repeated, and each one says what happened
    {
      const cards = await yt.evaluate(() => [...document.querySelectorAll('ytd-video-renderer a.w2g-thumb-host')].slice(1, 4).map((a) => ({ href: a.getAttribute('href'), title: a.closest('ytd-video-renderer').querySelector('#video-title')?.textContent.trim() })));
      await yt.waitForTimeout(4500); // the notices of the case before are gone, and its videos can be sent again
      const before = (await notifs(yt)).length;
      api.calls = []; api.mode = 'slow';
      await yt.evaluate(() => { const b = [...document.querySelectorAll('ytd-video-renderer a.w2g-thumb-host .w2g-thumbnail-button')].slice(1, 4); [...b, b[2], b[0]].forEach((x) => x.click()); });
      const got = (await waitNotifs(yt, before + 3)).slice(before);
      const shown = await yt.locator('.w2g-notification').count();
      await yt.waitForTimeout(1500);
      api.mode = 'ok';
      check('9 quick clicks: the three videos go out, in order and once each', JSON.stringify(api.calls.map((c) => c.body?.add_items?.map((i) => i.url).join())) === JSON.stringify(cards.map((c) => WATCH_URL(videoId(c.href)))), `sent=${JSON.stringify(api.calls.map((c) => c.body?.add_items?.[0]?.title))}`);
      check('9 quick clicks: one notice per video, with its title, all on screen', got.length === 3 && shown === 3 && cards.every((c, i) => got[i] === 'Added: ' + c.title), `shown=${shown} ${JSON.stringify(got)}`);
      if (process.env.Y2W_SHOT) await yt.screenshot({ path: process.env.Y2W_SHOT });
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
      await clickCard(5);
      const got = (await waitNotifs(yt, total + 1)).slice(total);
      await yt.waitForTimeout(1500);
      const workersAfter = await swCount();
      check('5 worker restart: worker was stopped and came back', stopped && workersAfter > 0, `how=${how} stopped=${stopped} workersBefore=${workersBefore} workersAfter=${workersAfter}`);
      check('5 worker restart: the new send still works', got.includes('Added: ' + api.calls[0]?.body.add_items?.[0].title) && api.calls.length === 1, got.join(' | ') + ` apiCalls=${api.calls.length}`);
      check('5 worker restart: no repeated notices', (await notifs(yt)).length === total + 1 && copies === 0 && (await autoCopy()) === 0, `new=${JSON.stringify(got)} autoCopy ${copies} -> ${await autoCopy()}`);
    }

    // 6. Title on a video page
    {
      const href = await yt.evaluate(() => document.querySelector('a[href^="/watch?v="]').getAttribute('href'));
      const videoUrl = new URL(href, 'https://www.youtube.com').href.split('&')[0];
      const page = await ctx.newPage();
      await page.goto(videoUrl, { waitUntil: 'domcontentloaded' });
      await page.evaluate(recordNotifications);
      try { await page.waitForSelector('#w2g-send-button', { timeout: 15000 }); } catch { /* reported below */ }
      await page.waitForTimeout(3000);
      api.calls = [];
      const before = (await notifs(page)).length;
      // the player bar only appears with the pointer over the player, as for a person
      await page.locator('#movie_player').first().hover({ position: { x: 300, y: 250 } }).catch(() => {});
      const sendBtn = page.locator('#w2g-send-button');
      check('6 video page: player button is visible with the pointer on the player', await sendBtn.isVisible(), await sendBtn.evaluate(el => `${getComputedStyle(el).display}/${getComputedStyle(el).visibility}/opacity=${getComputedStyle(el).opacity}`).catch(() => 'gone'));
      // The bar fades in, and during an ad the ad's text is on top until it does: a person clicks what they can see
      const onTop = await page.waitForFunction(() => { const b = document.querySelector('#w2g-send-button'); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, null, { timeout: 5000 }).then(() => true).catch(() => false);
      check('6 video page: nothing covers the player button once the bar is shown', onTop, `ad=${await page.evaluate(() => !!document.querySelector('.ad-showing'))}`);
      await sendBtn.click({ force: true, timeout: 15000 });
      const got = (await waitNotifs(page, before + 1)).slice(before);
      const buttonState = await sendBtn.evaluate((b) => { const r = b.getBoundingClientRect(); return `${b.className} on top: ${document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.className || 'nothing'} ad: ${!!document.querySelector('.ad-showing')}`; }).catch(() => 'gone');
      const pageTitles = await page.evaluate(() => ({
        h1: document.querySelector('h1.ytd-watch-metadata, #above-the-player h1')?.textContent.trim(),
        tab: document.title.replace(/ - YouTube$/, ''),
      }));
      await page.waitForTimeout(2200); // the same video again within two seconds counts as a double click
      const before2 = (await notifs(page)).length;
      await sendBtn.click({ force: true, timeout: 15000 });
      const got2 = (await waitNotifs(page, before2 + 1)).slice(before2);
      const copiesOnPage = (await notifs(page)).slice(before).filter(t => /Auto-copy/.test(t)).length;
      check('6 video page: neither send shows an auto-copy notice', got2.includes('Added: ' + api.calls[1]?.body.add_items?.[0].title) && copiesOnPage === 0, `second=${JSON.stringify(got2)} autoCopyNotices=${copiesOnPage}`);
      const item = api.calls[0]?.body?.add_items?.[0];
      check('6 video page: player button sends the video', !!item && got.includes('Added: ' + item.title), `${got.join(' | ')} button=${buttonState}`);
      check('6 video page: title matches YouTube', !!item && (item.title === pageTitles.h1 || item.title === pageTitles.tab) && item.url === videoUrl, `sent=${item?.title} | h1=${pageTitles.h1} | tab=${pageTitles.tab} | url=${item?.url}`);

      // 6. Suggested videos beside the player: the title must come without the duration YouTube appends for screen readers
      for (const hl of ['es-419', 'en']) {
        await page.goto(`${videoUrl}&hl=${hl}&persist_hl=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#related a.w2g-thumb-host', { timeout: 20000 }).catch(() => {});
        const hosts = page.locator('#related yt-lockup-view-model a.w2g-thumb-host');
        const results = [];
        for (let i = 0; i < Math.min(await hosts.count(), 4); i++) {
          const card = await hosts.nth(i).evaluate((el) => ({ href: el.getAttribute('href'), title: el.closest('yt-lockup-view-model').querySelector('h3')?.textContent.trim() }));
          api.calls = [];
          const thumbnail = hosts.nth(i).locator('.w2g-thumbnail-button');
          await thumbnail.evaluate((el) => el.click());
          await hosts.nth(i).locator('.w2g-thumbnail-button.processing').waitFor({ state: 'detached', timeout: 8000 });
          const item = api.calls[0]?.body?.add_items?.[0];
          results.push({ ok: matchesTitle(card, item) && item?.url === WATCH_URL(videoId(card.href)), sent: item?.title, card });
        }
        if (!results.length) note(`6 side column (${hl})`, 'INCONCLUSIVE', 'YouTube showed no suggested videos');
        else check(`6 side column (${hl}): bare titles`, results.every(r => r.ok), JSON.stringify(results.filter(r => !r.ok)));
      }

      // 6. Full screen: the notice must not cover the button just clicked, nor stay open under the resting pointer
      {
        await page.goto(videoUrl, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#w2g-send-button', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(3000);
        await page.keyboard.press('f');
        await page.waitForTimeout(2000);
        if (!await page.evaluate(() => !!document.fullscreenElement)) note('6 full screen', 'INCONCLUSIVE', 'the player did not go full screen');
        else {
          await page.mouse.move(640, 400);
          await page.mouse.move(660, 420, { steps: 4 });
          const box = await page.locator('#w2g-send-button').boundingBox();
          const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await page.mouse.move(spot.x, spot.y, { steps: 5 });
          await page.mouse.click(spot.x, spot.y);
          await page.waitForTimeout(1500);
          const covered = await page.evaluate(({ x, y }) => ({ notices: document.querySelectorAll('.w2g-notification').length, over: !!document.elementFromPoint(x, y)?.closest('.w2g-notification') }), spot);
          await page.waitForTimeout(6000);
          const left = await page.locator('.w2g-notification').count();
          check('6 full screen: the notice shows, leaves the button free and goes away', covered.notices > 0 && !covered.over && left === 0, JSON.stringify({ covered, left }));
          await page.keyboard.press('f');
        }
      }

      // 6. A live stream shared as youtube.com/live/ID stays at that address: it needs the button too
      {
        await page.goto('https://www.youtube.com/results?search_query=lofi+radio&sp=EgJAAQ%253D%253D', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('ytd-video-renderer a[href*="/watch?v="]', { timeout: 15000 }).catch(() => {});
        const liveId = videoId(await page.evaluate(() => document.querySelector('ytd-video-renderer a[href*="/watch?v="]')?.getAttribute('href')));
        if (liveId) await page.goto(`https://www.youtube.com/live/${liveId}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(5000);
        if (!liveId || !page.url().includes('/live/')) note('6 live page', 'INCONCLUSIVE', `no live stream at /live/: ${page.url()}`);
        else {
          api.calls = [];
          await page.locator('#w2g-send-button').evaluate((el) => el.click(), null, { timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(1200);
          check('6 live page: the player button sends the stream', api.calls[0]?.body?.add_items?.[0]?.url === WATCH_URL(liveId), JSON.stringify(api.calls[0]?.body?.add_items));
        }
      }
      await page.close();

      // 7. End screen: the extension adds these buttons only inside an embedded player (video site with a
      // YouTube iframe). Only conclusive if the video really plays to its end there (no fake page).
      // The cards here are hour-long mixes: for the embedded player take short videos from another search
      // and play them to the end at high speed, without seeking (a seek outside what the player has
      // buffered never loads here). Some videos can't be embedded either: try several, the first that
      // reaches its end is the one measured (one longer than MAX_EMBED_SECONDS is dropped at once)
      const MAX_EMBED_SECONDS = 120;
      const shorts = await ctx.newPage();
      await shorts.goto(EMBED_SEARCH, { waitUntil: 'domcontentloaded' });
      await shorts.waitForTimeout(4000);
      const candidateIds = [...new Set([
        'https://www.youtube.com/watch?v=jNQXAC9IVRw', // "Me at the zoo": 19 s, always embeddable
        ...await shorts.evaluate(() => [...document.querySelectorAll('a[href*="/shorts/"]')].map(a => a.getAttribute('href'))),
        ...await shorts.evaluate(() => [...document.querySelectorAll('a[href*="/watch?v="]')].map(a => a.getAttribute('href'))),
      ].map(videoId).filter(Boolean))].slice(0, 12);
      const short = await shorts.locator('a[href^="/shorts/"]').first().getAttribute('href', { timeout: 3000 }).catch(() => null);
      if (!short) note('10 Short', 'INCONCLUSIVE', 'No Short in search results');
      else {
        await shorts.goto(new URL(short, SEARCH).href, { waitUntil: 'domcontentloaded' });
        await shorts.waitForSelector('reel-action-bar-view-model', { timeout: 15000 }).catch(() => {});
        if (!await shorts.locator('reel-action-bar-view-model:visible').count()) note('10 Short', 'INCONCLUSIVE', 'No action column');
        else {
          const send = shorts.locator('reel-action-bar-view-model').getByRole('button', { name: 'Send to Watch2Gether', exact: true });
          await send.waitFor({ timeout: 5000 });
          const shape = await send.evaluate(b => [b.offsetWidth, b.offsetHeight, b.innerText.trim()]);
          check('10 Short: one action matching its neighbors', await send.count() === 1 && shape.join() === '48,78,W2G', shape.join());
          api.calls = [];
          const expected = WATCH_URL(videoId(shorts.url()));
          await send.dblclick();
          await shorts.locator('.w2g-notification-message').filter({ hasText: 'Added: ' }).waitFor({ timeout: 8000 });
          const sent = api.calls[0]?.body.add_items?.[0];
          check('10 Short: one send of the current video with a title', api.calls.length === 1 &&
            sent?.url === expected && !!sent.title && (await shorts.locator('.w2g-notification-message').last().textContent()) === 'Added: ' + sent.title, sent?.url);
        }
      }
      await shorts.goto('https://www.youtube.com/results?search_query=blender+open+movies&sp=EgIQAw%253D%253D', { waitUntil: 'domcontentloaded' });
      const foundId = await shorts.waitForFunction(() => [...document.querySelectorAll('a[href*="list=PL"]')]
        .map(a => new URL(a.href).searchParams.get('list')).find(id => id?.startsWith('PL')), null, { timeout: 10000 }).then(h => h.jsonValue()).catch(() => null);
      for (const [label, url, minimum] of [
        ['11 playlist', foundId && 'https://www.youtube.com/playlist?list=' + encodeURIComponent(foundId), 1],
        ['12 long playlist', 'https://www.youtube.com/playlist?list=PL2ksDap3jYZs-YQyaxFTZ7Gs0om2MpMbL', 101]
      ]) {
        if (!url) {
          note(label, 'INCONCLUSIVE', 'No playlist in search results');
          continue;
        }
        const listId = new URL(url).searchParams.get('list');
        await shorts.goto(url, { waitUntil: 'domcontentloaded' });
        const rows = shorts.locator(':is(yt-lockup-view-model,ytd-playlist-video-renderer):visible')
          .filter({ has: shorts.locator(`a[href*="list=${listId}"]`) });
        await rows.first().waitFor({ timeout: 15000 }).catch(() => {});
        if (!await rows.count()) note(label, 'INCONCLUSIVE', 'No playlist rows');
        else {
          const send = shorts.getByRole('button', { name: /^Send (the whole list|\d+ videos?) to W2G$/ });
          await send.waitFor({ timeout: 5000 });
          check(label + ': one button under visible actions', await send.count() === 1 &&
            await send.evaluate(b => b.parentElement.previousElementSibling?.offsetWidth > 0));
          api.calls = [];
          api.mode = 'slow';
          await send.press('Enter');
          await shorts.getByRole('button', { name: 'Stop', exact: true }).waitFor({ timeout: 5000 });
          const status = shorts.locator('.w2g-playlist [role=status]');
          await status.filter({ hasText: /^Sent \d+ videos?\b/ }).waitFor({ timeout: 60000 });
          api.mode = 'ok';
          const expected = (await rows.evaluateAll(rows => rows.map(r => r.querySelector('a[href*="/watch?"],a[href*="/shorts/"]')?.href)))
            .map(videoId).filter(Boolean).slice(0, 500).map(WATCH_URL);
          check(label + ': in order, once, batches of 25, no playback', matchesPlaylist(api.calls, expected, minimum) &&
            api.calls.every(c => c.url.endsWith('/rooms/' + FAKE_ROOM + '/playlists/current/playlist_items/sync_update')) &&
            (await status.textContent()).startsWith('Sent ' + expected.length + ' video') &&
            await shorts.getByRole('button', { name: 'Play now' }).count() === 0, await status.textContent());
        }
      }
      await shorts.close();
      const attempts = [];
      let reached = null;
      for (const id of candidateIds) {
        embeds.id = id;
        const site = await ctx.newPage();
        await site.goto(EMBED_HOST, { waitUntil: 'domcontentloaded' });
        await site.waitForTimeout(2000);
        const frame = site.frames().find(f => /youtube\.com\/embed\//.test(f.url()));
        let end = { why: 'no embedded YouTube player loaded' };
        if (frame) {
          await frame.waitForFunction(() => { const v = document.querySelector('video'); return v && v.readyState >= 1; }, null, { timeout: 20000 }).catch(() => {});
          end = await frame.evaluate((max) => new Promise((resolve) => {
            const state = (why) => {
              const v = document.querySelector('video'); // may be gone by then
              resolve({ why, ended: !!v && v.ended, t: v ? Math.round(v.currentTime) : null, dur: v && isFinite(v.duration) ? Math.round(v.duration) : null, endMode: !!document.querySelector('.html5-video-player.ended-mode'), endscreen: document.querySelectorAll('.ytp-videowall-still, .ytp-endscreen-element, .ytp-ce-element, ytm-endscreen-video-renderer').length, buttons: document.querySelectorAll('.w2g-endscreen-button').length });
            };
            const v = document.querySelector('video');
            if (!v) return state('no <video>');
            v.muted = true;
            v.playbackRate = 16;
            v.play().catch(e => state(`play() refused: ${e.message}`));
            const t0 = Date.now();
            const timer = setInterval(() => {
              const v = document.querySelector('video');
              if (!v) { clearInterval(timer); return state('video element gone'); }
              if (v.duration > max) { clearInterval(timer); return state(`too long: ${Math.round(v.duration)} s`); }
              // the buttons are added a moment after the end screen appears
              if (v.ended || document.querySelector('.html5-video-player.ended-mode')) { clearInterval(timer); setTimeout(() => state('reached the end'), 4000); return; }
              if (v.paused) v.play().catch(() => {}); // a paused player never reaches the end
              if (Date.now() - t0 > 45000) { clearInterval(timer); state('gave up after 45 s'); }
            }, 500);
          }), MAX_EMBED_SECONDS).catch(e => ({ why: `evaluate threw: ${e.message.split('\n')[0]}` }));
        }
        const where = `${JSON.stringify(end)} frame=${frame?.url() || 'none'}`;
        if (end.ended) { reached = { site, frame, end, where }; break; }
        attempts.push(`${id}: ${end.why} (${where})`);
        await site.close();
      }
      if (!reached) {
        note('7 endscreen', 'INCONCLUSIVE', attempts.join(' || ') || 'no video to try');
      } else {
        const { site, frame, end, where } = reached;
        const outcome = endscreenOutcome(end.endscreen, end.buttons);
        if (outcome === 'inconclusive') {
          note('7 endscreen', 'INCONCLUSIVE', `the video ended but this Chromium shows no end screen to add buttons to: ${where}`);
        } else if (outcome === 'fail') {
          // YouTube drew the end screen and no card got a button: what this test exists to catch
          check('7 endscreen: end screen items get the Y2W buttons', false, `${end.endscreen} items, 0 buttons ${where}`);
        } else {
          // the end screen was reached and has buttons: a click that sends nothing is a real failure.
          // The new player keeps its suggestions behind a "More videos" button
          await frame.getByText(/^(More videos|Más videos|Más vídeos)$/).first().click({ timeout: 3000 }).catch(() => {});
          await site.waitForTimeout(1500);
          const wanted = await frame.evaluate(() => {
            const b = document.querySelector('.w2g-endscreen-button');
            const still = b.closest('.ytp-videowall-still, .ytp-ce-video, .ytp-ce-element, .ytp-endscreen-element, ytm-endscreen-video-renderer') || b.parentElement;
            // data-video-id is the ID itself when it has eleven characters; anything else is a link or an image address
            const id = still.getAttribute('data-video-id');
            return /^[\w-]{11}$/.test(id || '') ? id : still.querySelector('a[href]')?.getAttribute('href') || still.querySelector('img')?.getAttribute('src') || '';
          });
          const expected = WATCH_URL(videoId(wanted));
          const endBtn = frame.locator('.w2g-endscreen-button').first();
          const visible = await endBtn.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).catch(() => false);
          const wantedTitle = await frame.evaluate(() => document.querySelector('ytm-endscreen-video-renderer .media-item-headline')?.textContent.trim());
          api.calls = [];
          const clickError = await endBtn.click({ force: true, timeout: 5000 }).then(() => '').catch(e => e.message.split('\n')[0]);
          for (let i = 0; i < 20 && !api.calls.some(c => c.body?.add_items); i++) await site.waitForTimeout(500);
          const sent = api.calls.map(c => c.body?.add_items?.[0]?.url).join(',');
          const sentTitle = api.calls.find(c => c.body?.add_items)?.body.add_items[0].title;
          const sentOk = !!sent && (!expected || sent === expected) && (!wantedTitle || sentTitle === wantedTitle);
          check('7 endscreen: the end screen button sends that video', visible && sentOk, `sent=${sent} title=${sentTitle} expected=${expected || 'unknown'} title=${wantedTitle} visible=${visible} click=${clickError || 'ok'} ${where}`);
        }
        await site.close();
      }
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
// Any inconclusive case (YouTube wall, or an end screen that could not really be reached) is exit 2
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
