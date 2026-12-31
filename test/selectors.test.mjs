/**
 * Issue 4: every YouTube selector lives in js/selectors.js. No browser: reads
 * the files and evaluates the module.
 *
 *   node --test test/selectors.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

// The module is a classic content script: evaluating it twice in one page must not throw
function loadSelectors() {
  const context = vm.createContext({});
  vm.runInContext(read('js/selectors.js'), context);
  vm.runInContext(read('js/selectors.js'), context);
  return context.YT_SELECTORS;
}

const YOUTUBE_SELECTOR = /ytd-|ytp-|ytm-|yt-lockup|yt-formatted-string|#movie_player|\.html5-video-player/;

test('js/content.js has no hand-written YouTube selector', () => {
  const offending = read('js/content.js').split('\n')
    .map((text, i) => [i + 1, text.trim()])
    .filter(([, text]) => YOUTUBE_SELECTOR.test(text));
  assert.deepEqual(offending, []);
});

test('manifest loads selectors.js before content.js', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const entries = manifest.content_scripts.filter((script) => script.js.includes('js/content.js'));
  assert.ok(entries.length > 0, 'content.js is declared in the manifest');
  for (const script of entries) {
    assert.ok(script.js.includes('js/selectors.js') && script.js.indexOf('js/selectors.js') < script.js.indexOf('js/content.js'), `${script.js.join(', ')}: selectors.js must come first`);
  }
});

test('every chrome.scripting.executeScript that injects files also loads selectors.js first', () => {
  const background = read('js/background.js');
  const files = [...background.matchAll(/executeScript\(\s*\{[^}]*\bfiles:\s*\[([^\]]*)\]/g)].map((m) =>
    m[1].split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '')));
  for (const list of files) {
    if (!list.includes('js/content.js')) continue;
    assert.ok(list.includes('js/selectors.js') && list.indexOf('js/selectors.js') < list.indexOf('js/content.js'), `${list.join(', ')}: selectors.js must come first`);
  }
});

// Values in js/content.js at ed95cd1, in the order they were tried back then
const BEFORE = {
  title: [
    'h1.ytd-video-primary-info-renderer yt-formatted-string.ytd-video-primary-info-renderer',
    'h1.title.style-scope.ytd-video-primary-info-renderer',
    'ytd-watch-metadata h1 yt-formatted-string',
    '#title h1 yt-formatted-string',
    'h1.ytd-watch-metadata yt-formatted-string',
    '#above-the-fold h1',
    'meta[property="og:title"]',
    'meta[name="title"]'
  ],
  titleRetry: 'ytd-watch-metadata h1 yt-formatted-string, #title h1 yt-formatted-string',
  cardTitle: [
    '#video-title[aria-label]',
    '#video-title-link[aria-label]',
    'a#video-title',
    'a#video-title-link',
    'yt-formatted-string#video-title',
    'span#video-title',
    'h3 a[aria-label]:not([href*="/channel/"]):not([href*="/@"])',
    'a.ytLockupMetadataViewModelTitle[aria-label]',
    'a.yt-lockup-metadata-view-model__title[aria-label]',
    'a[aria-label]:not([href*="/channel/"]):not([href*="/@"])'
  ],
  channelIndicators: ['channel-name', 'channel-info', 'byline', 'owner', 'author', 'creator', 'subscriber', 'channel-thumbnail', 'ytd-channel-name'],
  channelName: 'ytd-channel-name, [id*="channel"], [class*="channel-name"]',
  thumbLink: 'a[href*="/watch"], a[href*="/shorts/"]',
  thumbMedia: 'img, yt-image, yt-thumbnail-view-model',
  thumbExclude: '#movie_player, .html5-video-player, [class*="ytp-"], ytd-masthead, ytd-guide-renderer, ytd-channel-renderer, ytd-comments, ytd-comment-view-model, ytd-comment-thread-renderer, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-display-ad-renderer, ytd-promoted-video-renderer, ytd-banner-promo-renderer',
  card: 'yt-lockup-view-model, ytm-shorts-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, ytd-reel-item-renderer',
  playerControls: '.ytp-left-controls',
  volumePanel: '.ytp-volume-area, .ytp-volume-panel',
  endscreenImage: '.ytp-videowall-still-image',
  endscreenTitle: ['.ytp-videowall-still-info-title', '.ytp-ce-video-title', '.ytp-ce-element-title', '[class*="title"]'],
  endscreenVideo: ['.ytp-videowall-still', '.ytp-ce-video', '.ytp-ce-element[data-video-id]', '.ytp-endscreen-element'],
  endscreenVisible: '.ytp-endscreen-content, .ytp-ce-element',
  endscreenContent: '.ytp-endscreen-content',
  player: '#movie_player, .html5-video-player',
  observeRoot: '#content, #page-manager, body'
};
// Added since then
const ADDED = {
  preview: 'ytd-video-preview', endscreenCard: 'ytm-endscreen-video-renderer',
  playlistActions: 'yt-flexible-actions-view-model, ytd-playlist-header-renderer .metadata-buttons-wrapper',
  playlistPage: 'ytd-browse',
  playlistRows: 'ytd-playlist-video-list-renderer',
  playlistSection: '.ytSectionListRendererContents > yt-item-section-renderer > #contents',
  playlistRow: 'yt-lockup-view-model, ytd-playlist-video-renderer',
  playlistExclude: 'ytd-playlist-header-renderer, yt-page-header-renderer, ytd-playlist-sidebar-renderer, #secondary, ytd-playlist-panel-renderer',
  unavailable: '[hidden], [disabled], [is-unplayable], [unplayable], [aria-disabled="true"], [aria-hidden="true"]',
  continuation: 'ytd-continuation-item-renderer, yt-continuation-item-view-model',
  cover: 'yt-lockup-view-model',
  playlistPanel: 'ytd-playlist-panel-renderer, ytd-playlist-panel-video-renderer',
  shortBar: 'reel-action-bar-view-model',
  activeShort: 'ytd-reel-video-renderer[is-active]',
  shortSave: ':scope > toggle-button-view-model',
};
// Extended since then: YouTube's new embedded player (December 2026) draws its suggestions with other elements
const EXTENDED = {
  thumbLink: `${BEFORE.thumbLink}, a[href*="/live/"]`,
  endscreenVideo: [...BEFORE.endscreenVideo, 'ytm-endscreen-video-renderer a.media-item-thumbnail-container'],
  endscreenTitle: ['.media-item-headline', ...BEFORE.endscreenTitle],
  endscreenVisible: `${BEFORE.endscreenVisible}, ytm-endscreen-video-renderer`
};

test('the module holds exactly the selectors of ed95cd1, in the same order, plus the ones added since', () => {
  const s = loadSelectors();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b); // arrays come from another vm realm
  assert.deepEqual(Object.keys(s).sort(), Object.keys({ ...BEFORE, ...ADDED, ...EXTENDED }).sort(), 'same keys');
  for (const [name, value] of Object.entries({ ...BEFORE, ...ADDED, ...EXTENDED })) {
    assert.ok(same(s[name], value), name);
  }
});

test('the module is frozen', () => {
  const s = loadSelectors();
  assert.ok(Object.isFrozen(s));
  for (const value of Object.values(s)) assert.ok(Object.isFrozen(value));
});
