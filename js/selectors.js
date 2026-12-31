/**
 * Every YouTube selector the content script relies on, in one place.
 *
 * Grouped by where each one is used; each group says what it looks for and
 * where it shows up. A list is tried in order, so its order is the fallback
 * order. When YouTube changes its markup, the fix should be a one-liner here.
 *
 * Not here, on purpose:
 * - the extension's own `.w2g-…` classes (not YouTube's);
 * - the YouTube selectors in css/style.css (`.ytp-fullscreen`, `.ytp-autohide`,
 *   `html[dark]`, `[dark]`): CSS cannot read a constant.
 *
 * Declared with `var` so that a second injection in the same page reassigns
 * instead of throwing "already declared".
 *
 * @file selectors.js
 */

var YT_SELECTORS = Object.freeze({
  // Title of the video being watched: the heading above / under the player on a watch page
  title: Object.freeze([
    'h1.ytd-video-primary-info-renderer yt-formatted-string.ytd-video-primary-info-renderer',
    'h1.title.style-scope.ytd-video-primary-info-renderer',
    'ytd-watch-metadata h1 yt-formatted-string',
    '#title h1 yt-formatted-string',
    'h1.ytd-watch-metadata yt-formatted-string',
    '#above-the-fold h1',
    'meta[property="og:title"]',
    'meta[name="title"]'
  ]),
  // Same heading, tried once more when the first pass only yielded a generic title
  titleRetry: 'ytd-watch-metadata h1 yt-formatted-string, #title h1 yt-formatted-string',

  // Thumbnail discovery: anchors to a video that wrap the thumbnail media (home, search results, subscriptions)
  thumbLink: 'a[href*="/watch"], a[href*="/shorts/"], a[href*="/live/"]',
  thumbMedia: 'img, yt-image, yt-thumbnail-view-model',
  // Never decorated: the player itself, its overlays (captions, ads) and the chrome around the content
  thumbExclude: '#movie_player, .html5-video-player, [class*="ytp-"], ytd-masthead, ytd-guide-renderer, ytd-channel-renderer, ytd-comments, ytd-comment-view-model, ytd-comment-thread-renderer, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-display-ad-renderer, ytd-promoted-video-renderer, ytd-banner-promo-renderer',

  // Animated preview: the single element YouTube lays over the card under the pointer, in a layer above every card
  preview: 'ytd-video-preview',

  // Playlist header, rows and continuation, then the action column of a Short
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

  // Cards: the renderer that wraps a thumbnail, where its title is looked up
  card: 'yt-lockup-view-model, ytm-shorts-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, ytd-reel-item-renderer',
  cardTitle: Object.freeze([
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
  ]),
  // Marks a card element as the channel's name rather than the video's title: substrings of its class / id, and an ancestor
  channelIndicators: Object.freeze([
    'channel-name',
    'channel-info',
    'byline',
    'owner',
    'author',
    'creator',
    'subscriber',
    'channel-thumbnail',
    'ytd-channel-name'
  ]),
  channelName: 'ytd-channel-name, [id*="channel"], [class*="channel-name"]',

  // Player: the root element (thumbnails inside it are skipped, the endscreen is observed from it)
  player: '#movie_player, .html5-video-player',
  // Player bar: the Y2W button goes into the left controls, right after the volume control
  playerControls: '.ytp-left-controls',
  volumePanel: '.ytp-volume-area, .ytp-volume-panel',

  // Endscreen: the videos suggested when a video ends (embedded player in a W2G room)
  endscreenVideo: Object.freeze([
    '.ytp-videowall-still',
    '.ytp-ce-video',
    '.ytp-ce-element[data-video-id]',
    '.ytp-endscreen-element',
    'ytm-endscreen-video-renderer a.media-item-thumbnail-container'
  ]),
  endscreenImage: '.ytp-videowall-still-image',
  // New embedded player: the renderer around a suggestion, where its title is looked up
  endscreenCard: 'ytm-endscreen-video-renderer',
  endscreenTitle: Object.freeze([
    '.media-item-headline',
    '.ytp-videowall-still-info-title',
    '.ytp-ce-video-title',
    '.ytp-ce-element-title',
    '[class*="title"]'
  ]),
  // The endscreen container, whose presence / visibility triggers the processing
  endscreenVisible: '.ytp-endscreen-content, .ytp-ce-element, ytm-endscreen-video-renderer',
  endscreenContent: '.ytp-endscreen-content',

  // Navigation: page root that is observed for thumbnails appearing on SPA navigation
  observeRoot: '#content, #page-manager, body'
});
