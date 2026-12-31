/**
 * Content Script for Y2W (YouTube to Watch2Gether) Extension
 *
 * This script is injected into YouTube pages and handles:
 * - Creating and managing the Y2W button in the YouTube player
 * - Extracting video information (URL and title)
 * - Communicating with the background script to send videos to W2G
 * - Monitoring for YouTube's dynamic content changes
 *
 * @file content.js
 */

let w2gButton = null;
const pending = new Map(); // video address -> its button, from the click to the answer: the service worker sends them in order
const justSent = new Set(); // videos answered a moment ago: a double click must not send them again
let several = false; // more than one on the way: each notice says which video it is about
let thumbnailObserver = null;
let pageObserver = null;
let endscreenObserver = null;
let isEmbeddedPlayer = false;

// Cache SVG URL at script load time to avoid "Extension context invalidated" errors
let cachedSvgUrl = null;
try {
  cachedSvgUrl = chrome.runtime.getURL('assets/icons/y2w.svg');
} catch (e) {
  console.error('[Y2W] Failed to get SVG URL:', e);
}

// Check if extension context is valid
function isExtensionValid() {
  try {
    return chrome.runtime && chrome.runtime.id;
  } catch (e) {
    return false;
  }
}

// Safe wrapper for chrome.runtime.sendMessage that handles context invalidation
function safeRuntimeSendMessage(message, callback) {
  // Double-check extension validity
  if (!isExtensionValid()) {
    console.warn('[Y2W] Extension context invalidated. Please reload the page.');
    if (callback) {
      callback({ success: false, error: 'Could not reach Y2W. Reload the page and try again.' });
    }
    return;
  }

  try {
    // Verify chrome.runtime.sendMessage exists before calling
    if (!chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      console.warn('[Y2W] Extension context invalidated. Please reload the page.');
      if (callback) {
        callback({ success: false, error: 'Could not reach Y2W. Reload the page and try again.' });
      }
      return;
    }

    chrome.runtime.sendMessage(message, (response) => {
      // Check if context was invalidated during the async operation
      if (!isExtensionValid()) {
        console.warn('[Y2W] Extension context invalidated during message handling.');
        if (callback) {
          callback({ success: false, error: 'Could not reach Y2W. Reload the page and try again.' });
        }
        return;
      }

      if (chrome.runtime.lastError) {
        if (callback) {
          callback({ success: false, uncertain: true, error: 'Could not reach Y2W. Reload the page and try again.' });
        }
      } else if (callback) {
        callback(response);
      }
    });
  } catch (e) {
    console.error('[Y2W] Failed to send message:', e);
    if (callback) {
      callback({ success: false, error: 'Could not reach Y2W. Reload the page and try again.' });
    }
  }
}

// Reloading the extension can drop an outstanding message without a callback.
// Don't put a deadline on videos still waiting in the worker's shared line.
function sendAndWatch(message, done) {
  const reload = 'Could not reach Y2W. Reload the page and try again.';
  if (!isExtensionValid()) return done({ error: reload });
  const watch = setInterval(() => {
    if (!isExtensionValid()) finish();
  }, 500);
  function finish(result) {
    clearInterval(watch);
    const disconnected = !isExtensionValid();
    if (done) done(disconnected || !result ? { error: reload, uncertain: true, disconnected } : result);
    done = null;
  }
  safeRuntimeSendMessage(message, finish);
}

// Listen for notification requests from background script
if (isExtensionValid()) {
  try {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === 'showNotification') {
        showNotification(request.message, request.type, request.goToRoom === true, request.canPlayNow && request.videoUrl, request.sendId);
        sendResponse({ success: true });
      }
      return true;
    });
  } catch (e) {
    console.error('[Y2W] Failed to register message listener:', e);
  }
}

// The two page addresses with a full player: /watch?v=ID and, for shared live streams, /live/ID
function isVideoPage() {
  return window.location.pathname === '/watch' || !!liveVideoId(window.location.pathname);
}

// Video id of a /live/ID path, else null
function liveVideoId(pathname) {
  return pathname.match(/^\/live\/([\w-]{11})\/?$/)?.[1] || null;
}

/**
 * Extracts the current YouTube video URL from the page
 * @returns {string|null} The full YouTube video URL or null if not on a video page
 */
function getCurrentVideoUrl() {
  const { pathname, search } = window.location;
  const videoId = pathname.startsWith('/live/') ? liveVideoId(pathname) : new URLSearchParams(search).get('v');
  if (videoId) {
    return `https://www.youtube.com/watch?v=${videoId}`;
  }
  return null;
}

/**
 * Cleans and validates video titles, filtering out channel names and generic titles
 * 
 * This function handles various edge cases where YouTube might show channel names
 * or generic text instead of actual video titles. It uses multiple regex patterns
 * to detect and filter out non-video-title content.
 * 
 * @param {string} title - The raw title text extracted from YouTube
 * @param {boolean} own - The title comes from the video's own card: it is kept however short it is
 * @returns {string} A cleaned title or 'YouTube Video' as fallback
 */
function cleanVideoTitle(title, own = false) {
  if (!title) return 'YouTube Video';
  
  // Remove common suffixes
  let cleanTitle = title.replace(/ - YouTube$/, '').trim();
  
  // Check if title is generic
  const genericTitles = ['YouTube', 'YouTube Video', ''];
  if (genericTitles.includes(cleanTitle)) {
    return 'YouTube Video';
  }
  
  // Check if it's just a channel name (various patterns)
  const channelPatterns = [
    /^by\s+/i,                          // Starts with "by "
    /^[^-]+ - YouTube$/,                // Just channel name followed by " - YouTube"
    /^@[\w-]+$/,                        // Just a handle like "@channelname"
    /^[\w\s]+'s channel$/i,             // "Someone's channel"
    /^[\w\s]+channel$/i,                // Ends with "channel"
    /subscribers?$/i,                    // Contains subscriber count
    /^\d+[\.\d]*[KMB]?\s+subscribers?$/i,  // Just subscriber count
    /^Visit\s/i,                        // Starts with "Visit"
    /^Go to\s/i,                        // Starts with "Go to"
    /^Subscribe to\s/i,                 // Starts with "Subscribe to"
    /^[\w\s]+·[\w\s]+subscribers?$/i,   // Name · X subscribers
    /^[\w\s]+•[\w\s]+subscribers?$/i    // Name • X subscribers
  ];
  
  for (const pattern of channelPatterns) {
    if (pattern.test(cleanTitle)) {
      return 'YouTube Video';
    }
  }
  
  // Additional check: if title is too short (likely just a channel name)
  if (!own && cleanTitle.length < 5 && !cleanTitle.includes(' ')) {
    return 'YouTube Video';
  }
  
  return cleanTitle;
}

// Function to get video title
function getVideoTitle() {
  // Try multiple selectors for YouTube title
  const titleSelectors = YT_SELECTORS.title;
  
  let title = null;
  
  // Try selectors
  for (const selector of titleSelectors) {
    const element = document.querySelector(selector);
    if (element) {
      if (element.tagName === 'META') {
        title = element.getAttribute('content');
      } else {
        title = element.textContent.trim();
      }
      if (title && title.length > 0) break;
    }
  }
  
  // Fallback to document.title but clean it up
  if (!title) {
    title = document.title;
  }
  
  // Use the clean function to validate the title
  const cleanedTitle = cleanVideoTitle(title);
  
  // If we got a generic title, try alternative methods
  if (cleanedTitle === 'YouTube Video' && title) {
    // Try to get title from structured data
    const structuredData = document.querySelector('script[type="application/ld+json"]');
    if (structuredData) {
      try {
        const data = JSON.parse(structuredData.textContent);
        if (data.name && data.name.length > 0) {
          return cleanVideoTitle(data.name);
        }
      } catch (e) {
        console.error('[Y2W] Could not parse structured data');
      }
    }
    
    // Last resort: try more specific selectors
    const retryElement = document.querySelector(YT_SELECTORS.titleRetry);
    if (retryElement && retryElement.textContent.trim()) {
      return cleanVideoTitle(retryElement.textContent.trim());
    }
  }
  
  return cleanedTitle;
}

// Sends (or, with queue=true, enqueues) a video. getVideo() is called at click
// time and returns {videoUrl, videoTitle}. Shared by thumbnail and player-bar buttons.
function sendVideo(button, getVideo, queue) {
  const { videoUrl, videoTitle } = getVideo();
  if (!videoUrl) {
    showNotification('Could not get video URL', 'error');
    return;
  }
  if (!queue && (pending.has(videoUrl) || justSent.has(videoUrl))) return;
  const flash = (cls) => {
    button.classList.add(cls);
    setTimeout(() => button.classList.remove(cls), 2000);
  };

  if (queue) {
    safeRuntimeSendMessage({ action: 'queueAdd', videoUrl, videoTitle }, (response) => {
      if (response && response.success) {
        showNotification(response.duplicate ? 'Already in queue' : `Added to queue (${response.count})`, 'info');
        flash('queued');
      } else {
        showNotification(response?.error || 'Failed to add to queue', 'error');
      }
    });
    return;
  }

  if (pending.size) several = true;
  pending.set(videoUrl, button);
  button.classList.add('processing');
  let finished = false;
  const done = (ok) => {
    finished = true;
    pending.delete(videoUrl);
    justSent.add(videoUrl);
    setTimeout(() => justSent.delete(videoUrl), ok ? 2000 : 500);
    if (!pending.size) several = false;
    // The preview shares one button between cards: it is busy until its last video is answered
    if (![...pending.values()].includes(button)) button.classList.remove('processing');
  };
  let title = videoTitle;
  const say = (message, ...rest) => showNotification(several && title ? `${title}: ${message}` : message, ...rest);
  // Failsafe: a service worker that never answers must not lock the button. One that says the video is still
  // in line, behind others from any tab, gets more time: it has its own limit for each
  const watch = () => setTimeout(() => {
    if (finished) return;
    let inLine = false;
    safeRuntimeSendMessage({ action: 'isSending', videoUrl }, (response) => { inLine = !!response?.sending; });
    setTimeout(() => {
      if (finished) return;
      if (inLine) return watch();
      say('Y2W is taking too long. Check the room before sending the video again.', 'error');
      done();
    }, 1000);
  }, 30000);
  watch();

  // First check if API key is valid
  safeRuntimeSendMessage({ action: 'checkApiKeyValid' }, (response) => {
    if (finished) return; // too late: the notice already told the person to check the room
    if (!response || (response.error && response.success === false)) {
      console.error('[Y2W] Extension error:', response?.error);
      say(response?.error || 'Could not reach Y2W. Reload the page and try again.', 'error');
      done();
      return;
    }

    if (!response.valid) {
      // No API key configured, or a previously invalid key - open popup
      say(response.hasApiKey
        ? 'Your W2G API key is invalid. Please check it in the extension settings.'
        : 'Please configure your W2G API key', 'error');
      done();
      safeRuntimeSendMessage({ action: 'openPopup' }, () => {});
      return;
    }

    safeRuntimeSendMessage({ action: 'sendToW2G', videoUrl, videoTitle }, (response) => {
      if (finished) return;
      title = response?.title || videoTitle;
      if (!response) {
        say('Could not reach Y2W. Reload the page and try again.', 'error');
      } else if (response.success) {
        let message;
        if (response.action === 'created_room') {
          message = 'New W2G room created!';
        } else if (response.action === 'added_to_playlist') {
          message = response.tabFocused ? 'Video added to playlist!' : 'Video added to W2G playlist!';
        } else {
          message = 'Video added to W2G!';
        }
        if (response.canPlayNow) {
          const notice = showNotification('Added: ' + response.title, 'success', response.hasRoom, videoUrl, response.sendId);
          if (document.activeElement === button && button.matches(':focus-visible')) {
            notice.querySelector('button')?.focus({ preventScroll: true });
          }
        } else {
          say(message, 'success', response.hasRoom);
        }
        flash('success');
      } else {
        say(response.error || 'Failed to add video', 'error');
      }
      done(response?.success);
    });
  });
}

// Function to create the Y2W button
function createW2GButton() {
  const button = document.createElement('button');
  button.id = 'w2g-send-button';
  button.className = 'w2g-button';
  button.innerHTML = getW2GSvg();
  button.title = 'Send to Watch2Gether (Shift+click: add to queue)';
  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    sendVideo(button, () => ({ videoUrl: getCurrentVideoUrl(), videoTitle: getVideoTitle() }), e.shiftKey);
  });
  return button;
}


function actionButton(label, run, delay = 0) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (delay) {
    // Keep the replacement control focusable for keyboard users.
    button.ariaDisabled = 'true';
    setTimeout(() => { button.ariaDisabled = null; }, delay);
  }
  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (button.isConnected && button.ariaDisabled !== 'true' && event.detail < 2) run(button);
  });
  return button;
}

// Unified Notification Manager - handles all notifications with proper stacking
const NotificationManager = {
  notifications: [],
  MAX_NOTIFICATIONS: 4,
  BASE_BOTTOM: 20,
  SPACING: 12,

  init() {
    // Clean up any existing notifications on init
    document.querySelectorAll('.w2g-notification').forEach(el => el.remove());
    this.notifications = [];
  },

  show(message, type = 'info', goToRoom = false, videoUrl, sendId) {
    // At capacity the oldest one goes, an error only if there is nothing else to remove
    if (this.notifications.length >= this.MAX_NOTIFICATIONS) {
      const idle = this.notifications.filter(n => !n.isHovered && !n.confirming && !n.element.matches(':focus-within'));
      const oldest = idle.find((n) => n.type !== 'error') || idle[0];
      if (oldest) this.remove(oldest);
    }

    return this.create(message, type, goToRoom, videoUrl, sendId);
  },

  create(message, type, goToRoom, videoUrl, sendId) {
    // Create notification element
    const element = document.createElement('div');
    element.className = `w2g-notification ${type}`;

    // Create message
    const messageEl = document.createElement('div');
    messageEl.className = 'w2g-notification-message';
    messageEl.setAttribute('role', 'status');
    messageEl.textContent = message;
    element.appendChild(messageEl);

    // Add "Go to Room" button if needed. The room address is never kept in
    // the page: the service worker looks it up when the button is clicked.
    if (goToRoom && type === 'success') {
      const buttonContainer = document.createElement('div');
      buttonContainer.className = 'w2g-notification-actions';

      if (videoUrl) element.classList.add('w2g-playable');
      const actions = (text, ...buttons) => {
        const focused = buttonContainer.contains(document.activeElement);
        messageEl.textContent = text;
        for (const b of buttons) b.className = 'w2g-notification-button';
        buttonContainer.replaceChildren(...buttons);
        if (!element.isConnected) return;
        if (focused) buttons[0]?.focus({ preventScroll: true });
        notif.height = element.offsetHeight;
        this.updatePositions();
        this.scheduleAutoHide(notif);
      };
      const original = () => {
        const go = actionButton('Go to Room', button => {
          button.disabled = true;
          handleGoToRoom();
          this.remove(notif);
        });
        actions(message, ...(videoUrl ? [actionButton('Play now', confirmPlay), go] : [go]));
      };
      const confirmPlay = () => {
        notif.confirming = true;
        const cancel = actionButton('Cancel', () => {
          notif.confirming = false;
          original();
        });
        const play = actionButton('Play for everyone', () => {
          notif.playPending = true;
          actions('Starting playback…');
          sendAndWatch({ action: 'playNow', videoUrl, sendId }, result => {
            notif.playPending = false;
            notif.confirming = false;
            if (!result?.success) element.classList.replace('success', 'error');
            actions(result?.success ? 'Playing now in the room' : result?.error || 'Could not play the video.');
          });
        }, 600);
        actions('This changes the video for everyone in the room.', cancel, play);
      };
      original();
      element.appendChild(buttonContainer);
    }

    // Create notification object
    const notif = {
      element: element,
      type,
      isHovered: false,
      autoHideTimeout: null,
      height: 0
    };

    // Add to DOM to measure height
    element.style.visibility = 'hidden';
    element.style.position = 'fixed';
    document.body.appendChild(element);

    // Force layout calculation
    element.offsetHeight;

    // Get actual height
    notif.height = element.offsetHeight;

    // Remove from DOM temporarily
    element.remove();
    element.style.visibility = '';

    // Add to notifications array
    this.notifications.push(notif);

    // Calculate position based on actual heights
    this.updatePositions();

    // Add back to DOM at correct position
    document.body.appendChild(element);

    // Set up hover handlers
    element.addEventListener('focusin', () => clearTimeout(notif.autoHideTimeout));
    element.addEventListener('focusout', () => this.scheduleAutoHide(notif));
    element.addEventListener('mouseenter', () => {
      notif.isHovered = true;
      element.classList.add('persistent', 'hovered');
      clearTimeout(notif.autoHideTimeout);
    });

    element.addEventListener('mouseleave', () => {
      notif.isHovered = false;
      element.classList.remove('persistent', 'hovered');
      this.scheduleAutoHide(notif);
    });

    // Show with animation
    setTimeout(() => {
      element.classList.add('show');
    }, 10);

    // Start auto-hide timer
    this.scheduleAutoHide(notif);
    return element;
  },

  scheduleAutoHide(notif) {
    clearTimeout(notif.autoHideTimeout);
    if (notif.playPending) return;
    notif.autoHideTimeout = setTimeout(() => {
      if (!notif.isHovered && !notif.element.matches(':focus-within')) {
        this.remove(notif);
      } else {
        this.scheduleAutoHide(notif);
      }
    }, notif.confirming ? 10000 : 4000);
  },

  remove(notif) {
    const index = this.notifications.indexOf(notif);
    if (index === -1) return;

    // Remove from array first
    this.notifications.splice(index, 1);

    // Animate out
    notif.element.classList.remove('show');

    // Update remaining positions
    this.updatePositions();

    // Remove from DOM after animation
    setTimeout(() => {
      if (notif.element.parentNode) {
        notif.element.remove();
      }
    }, 300);
  },

  updatePositions() {
    // Full screen, theater mode or a short window put the player bar where the notices go: they stack above
    // the button instead of covering it (the pointer resting there would also keep them open forever)
    const bar = w2gButton?.isConnected ? w2gButton.getBoundingClientRect() : null;
    const overBar = bar && bar.height && bar.top < window.innerHeight && bar.top > window.innerHeight - 220;
    let currentBottom = overBar ? window.innerHeight - bar.top + this.SPACING : this.BASE_BOTTOM;

    this.notifications.forEach((notif, index) => {
      notif.element.style.bottom = `${currentBottom}px`;
      notif.element.style.zIndex = 999999 + index;

      // Add this notification's height plus spacing for next one
      currentBottom += notif.height + this.SPACING;
    });
  }
};

// Initialize notification manager
NotificationManager.init();

// Unified notification function - single entry point
function showNotification(message, type = 'info', goToRoom = false, videoUrl, sendId) {
  return NotificationManager.show(message, type, goToRoom, videoUrl, sendId);
}

// Function to handle "Go to Room" button click
function handleGoToRoom() {
  safeRuntimeSendMessage({ action: 'goToRoom' }, (response) => {
    if (response && response.error) {
      console.error('Error navigating to room:', response.error);
    }
  });
}

// Function to get W2G logo SVG (using external file)
function getW2GSvg() {
  // Use cached SVG URL to avoid "Extension context invalidated" errors
  const svgUrl = cachedSvgUrl || 'assets/icons/y2w.svg';
  return `<img src="${svgUrl}" style="width: 20px; height: 20px;" alt="W2G">`;
}

/**
 * Returns inline SVG for embedded mode where chrome-extension:// URLs don't work
 */
function getW2GInlineSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" style="width: 22px; height: 22px;">
    <defs>
      <clipPath id="w2g-rounded-rect">
        <rect width="48" height="48" rx="8" ry="8"/>
      </clipPath>
    </defs>
    <g clip-path="url(#w2g-rounded-rect)">
      <path d="M0 0 L48 0 L48 48 L0 48 Z" fill="#FDBD00"/>
      <path d="M0 0 L48 48 L0 48 Z" fill="#FF0033"/>
      <path d="M40 12L32 7L32 17L40 12Z" fill="white" opacity="0.9"/>
      <path d="M18 36L10 31L10 41L18 36Z" fill="white" opacity="0.9"/>
      <g transform="translate(24, 24)">
        <circle cx="0" cy="0" r="8" fill="white" opacity="0.95"/>
        <path d="M-5 0L4 0M4 0L0 -4M4 0L0 4" fill="none" stroke="#333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
    </g>
  </svg>`;
}

// Function to check if an element is likely a channel-related element
function isChannelElement(element) {
  if (!element) return false;
  
  // Check common channel element indicators
  const channelIndicators = YT_SELECTORS.channelIndicators;
  
  const elementClasses = element.className?.toLowerCase() || '';
  const elementId = element.id?.toLowerCase() || '';
  const parentClasses = element.parentElement?.className?.toLowerCase() || '';
  const grandparentClasses = element.parentElement?.parentElement?.className?.toLowerCase() || '';
  
  // Check element and its ancestors
  for (const indicator of channelIndicators) {
    if (elementClasses.includes(indicator) || 
        elementId.includes(indicator) || 
        parentClasses.includes(indicator) ||
        grandparentClasses.includes(indicator)) {
      return true;
    }
  }
  
  // Additional check: if the element is within a channel info section
  const channelSection = element.closest(YT_SELECTORS.channelName);
  if (channelSection) {
    return true;
  }
  
  return false;
}

// Function to get video title from container element
function getVideoTitleFromContainer(container) {
  // Priority order of selectors for video titles
  const titleSelectors = YT_SELECTORS.cardTitle;
  
  for (const selector of titleSelectors) {
    const element = container.querySelector(selector);
    if (element && !isChannelElement(element)) {
      // aria-labels of #video-title and of a card's heading append duration/views; their text is the bare title
      const bare = (element.id.startsWith('video-title') || element.closest('h3')) && element.textContent?.trim();
      if (bare) return bare;

      // Any other element may be a control ("Play"), so its text goes through the title filter
      // Get aria-label first (usually complete title)
      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel && !ariaLabel.toLowerCase().includes('channel')) {
        return cleanVideoTitle(ariaLabel);
      }
      
      // Fallback to text content
      const textContent = element.textContent?.trim();
      if (textContent && !textContent.toLowerCase().includes('channel')) {
        return cleanVideoTitle(textContent);
      }
    }
  }
  
  return '';
}

// Structural thumbnail discovery: any /watch?v= or /shorts/ anchor that wraps
// thumbnail media is a host, regardless of the (frequently renamed) YouTube classes.
// music.youtube.com and studio.youtube.com are also matched by the manifest but have no thumbnails to decorate
const SKIP_THUMBNAILS = ['music.youtube.com', 'studio.youtube.com'].includes(location.hostname);

// Video id of a /watch?v=, /shorts/ or /live/ href, else null
function videoIdFromHref(href) {
  try {
    const u = new URL(href, location.origin);
    if (u.pathname === '/watch') return u.searchParams.get('v');
    if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || null;
    return liveVideoId(u.pathname);
  } catch (e) { /* invalid href */ }
  return null;
}

// Resolved at click time: YouTube recycles renderer elements on SPA navigation
function resolveThumbVideo(host) {
  const links = [host.closest('a[href]'), ...host.querySelectorAll('a[href]')].filter(Boolean);
  const link = links.find(a => videoIdFromHref(a.href));
  if (!link) return {};
  const card = host.closest(YT_SELECTORS.card) || host.parentElement || host;
  const id = videoIdFromHref(link.href);
  // A cover's heading names the list. Let the worker resolve the first video's title.
  if (new URL(link.href, location.origin).searchParams.has('list') && card.matches(YT_SELECTORS.cover) &&
      !card.closest(YT_SELECTORS.playlistPanel) && (!playlistId() || card.closest(YT_SELECTORS.playlistExclude))) {
    return { videoUrl: `https://www.youtube.com/watch?v=${id}`, videoTitle: '' };
  }
  // A playlist's cover has no title of its own: the same video is in the list, with its title
  const twin = () => {
    const other = [...document.querySelectorAll('a.w2g-thumb-host')].find(a => a !== link && videoIdFromHref(a.href) === id)?.closest(YT_SELECTORS.card);
    return other && other !== card ? getVideoTitleFromContainer(other) : '';
  };
  const own = getVideoTitleFromContainer(card);
  const title = own ||
    card.querySelector('h3')?.textContent.trim() ||
    link.getAttribute('aria-label') || link.title || link.querySelector('img[alt]')?.alt || twin();
  return {
    videoUrl: `https://www.youtube.com/watch?v=${id}`,
    videoTitle: cleanVideoTitle(title, !!own)
  };
}

// Adds the Y2W button to a thumbnail host (the anchor wrapping the media)
function addButtonToThumbnail(host) {
  if (host.classList.contains('w2g-thumb-host')) return;
  host.classList.add('w2g-thumb-host');
  // Only static elements need a containing block; YouTube's own absolute/relative positioning must stay untouched
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  host.appendChild(createThumbnailButton(() => resolveThumbVideo(host)));
}

// The animated preview covers the card's own button, so it carries one in the same corner. YouTube reuses
// the element for every card: the video is the one it links to at click time, with the title of its card
function addButtonToPreview() {
  const preview = document.querySelector(YT_SELECTORS.preview);
  if (!preview || preview.querySelector('.w2g-preview-button')) return;
  const button = createThumbnailButton(() => {
    const video = resolveThumbVideo(preview);
    const card = [...document.querySelectorAll('a.w2g-thumb-host')].find(a => video.videoUrl?.endsWith(`=${videoIdFromHref(a.href)}`));
    return card ? resolveThumbVideo(card) : video;
  });
  button.classList.add('w2g-preview-button');
  button.tabIndex = -1; // the card's own button is the one the keyboard reaches
  preview.appendChild(button);
}

function createThumbnailButton(getVideo) {
  const button = document.createElement('button');
  button.className = 'w2g-thumbnail-button youtube';
  button.title = 'Send to Watch2Gether (Shift+click: add to queue)';
  button.setAttribute('aria-label', 'Send to Watch2Gether');
  button.innerHTML = getW2GSvg();
  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.detail > 1) return;
    sendVideo(button, getVideo, e.shiftKey);
  });
  return button;
}

// Function to process all video thumbnails on the page
function processVideoThumbnails() {
  if (SKIP_THUMBNAILS) return;
  document.querySelectorAll(YT_SELECTORS.thumbLink).forEach(a => {
    if (a.classList.contains('w2g-thumb-host') || !videoIdFromHref(a.href)) return;
    // innermost anchor only (playlist rows wrap the thumbnail anchor in another one)
    if (!a.querySelector(YT_SELECTORS.thumbMedia) || a.querySelector('a[href]') || a.closest(YT_SELECTORS.thumbExclude)) return;
    addButtonToThumbnail(a);
  });
}

// The same column can survive several swipes. Read the URL only at click time.
let shortButton;
function updateShort() {
  const id = () => location.pathname.match(/^\/shorts\/([\w-]{11})\/?$/)?.[1];
  const bars = id() ? [...document.querySelectorAll(YT_SELECTORS.shortBar)].filter(visible) : [];
  const bar = bars.find(b => b.closest(YT_SELECTORS.activeShort)) || bars.find(b => {
    const rect = b.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight;
  });
  if (!bar) {
    shortButton?.remove();
    shortButton = null;
    return;
  }
  if (!shortButton) {
    shortButton = createThumbnailButton(() => ({
      videoUrl: id() && 'https://www.youtube.com/watch?v=' + id(), videoTitle: ''
    }));
    shortButton.className = 'w2g-short';
    shortButton.append('W2G');
  }
  const save = bar.querySelector(YT_SELECTORS.shortSave);
  const next = save ? save.nextElementSibling : bar.lastElementChild;
  if (next !== shortButton && (shortButton.parentNode !== bar || shortButton.nextElementSibling !== next)) {
    bar.insertBefore(shortButton, next);
  }
}

function visible(el) {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
}

function playlistId() {
  return location.pathname === '/playlist' && new URLSearchParams(location.search).get('list');
}

const videos = n => n + (n === 1 ? ' video' : ' videos');
const listLimit = 500;
let playlist;
const pausedPlaylists = new Map();

function playlistRoot(page, id) {
  const legacy = page.querySelector(YT_SELECTORS.playlistRows);
  if (legacy) return legacy;
  // Suggestions and their continuation are siblings of the playlist section.
  let first;
  for (const section of page.querySelectorAll(YT_SELECTORS.playlistSection)) {
    if (section.closest(YT_SELECTORS.playlistExclude) || !section.querySelector(YT_SELECTORS.playlistRow)) continue;
    first ||= section; // A list of unavailable videos may have no links.
    for (const link of section.querySelectorAll(YT_SELECTORS.thumbLink)) {
      if (new URL(link.href).searchParams.get('list') === id) return section;
    }
  }
  return first;
}

function readPlaylist(page, id, withTitles = true) {
  const items = [];
  let missing = 0;
  const root = playlistRoot(page, id);
  if (!root) return { items, missing };
  const legacy = root.matches(YT_SELECTORS.playlistRows);
  const continuation = root.querySelector(YT_SELECTORS.continuation);
  for (const row of root.querySelectorAll(YT_SELECTORS.playlistRow)) {
    if (row.closest(YT_SELECTORS.playlistExclude) || row.parentElement.closest(YT_SELECTORS.playlistRow)) continue;
    const link = [...row.querySelectorAll(YT_SELECTORS.thumbLink)].find(a => {
      if (a.matches(YT_SELECTORS.unavailable)) return false;
      const list = new URL(a.href).searchParams.get('list');
      return list === id || (legacy && !list);
    });
    const video = link && videoIdFromHref(link.href);
    if (!video || !/^[\w-]{11}$/.test(video) || row.matches(YT_SELECTORS.unavailable) ||
        getComputedStyle(row).display === 'none') {
      missing++;
      continue;
    }
    if (items.length === listLimit) return { items, missing, capped: true };
    const title = withTitles && (getVideoTitleFromContainer(row) || row.querySelector('h3')?.textContent.trim() || '');
    items.push({ url: 'https://www.youtube.com/watch?v=' + video, title });
  }
  const capped = items.length === listLimit && !!continuation;
  return { items, missing, capped, more: !capped && continuation };
}

// Keep a snapshot from the first POST onwards. YouTube can replace the header
// or recycle every row without changing a retry's contents or destination.
function createPlaylist(id) {
  const panel = document.createElement('div');
  panel.className = 'w2g-playlist';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  panel.append(status);
  let list, batch, scroll, timer;
  const read = withTitles => readPlaylist(panel.closest(YT_SELECTORS.playlistPage) || document, id, withTitles);
  let sent = 0, batchStart = 0, stopped = false, busy = false, checked = false;
  const announce = text => {
    if (status.textContent !== text) status.textContent = text;
  };
  function controls(...buttons) {
    const focused = panel.contains(document.activeElement);
    for (const b of panel.querySelectorAll('button')) b.remove();
    panel.append(...buttons);
    if (focused) buttons[0]?.focus({ preventScroll: true });
  }
  const unavailable = () => list.missing ? videos(list.missing) + (list.missing === 1 ? ' is' : ' are') + ' not available' : '';
  const sendLabel = () => list.more || list.capped ? 'Send the whole list to W2G' : 'Send ' + videos(list.items.length) + ' to W2G';
  function sendButton(label) {
    const button = actionButton(label, () => start());
    const img = document.createElement('img');
    img.src = cachedSvgUrl;
    img.alt = '';
    button.prepend(img);
    return button;
  }
  function update(header) {
    if (header.nextElementSibling !== panel) header.after(panel);
    if (batch) return;
    list = read(false);
    announce(list.items.length ? '' : unavailable());
    const label = list.items.length || list.more ? sendLabel() : '';
    if ((panel.querySelector('button')?.textContent || '') !== label) controls(...(label ? [sendButton(label)] : []));
  }
  function stop() {
    stopped = true;
    if (scroll) finish();
    else if (busy) {
      announce(`Stopping… Sent ${sent} of ${list.items.length}`);
      controls();
    }
  }
  function restore() {
    clearTimeout(timer);
    panel.classList.remove('loading');
    if (scroll && playlistId() === id) window.scrollTo(scroll);
    scroll = null;
  }
  function finish(error, ...choices) {
    restore();
    busy = false;
    const total = list.items.length;
    const left = total - sent;
    if (!left && !list.more) pausedPlaylists.delete(id);
    const result = list.more ? `Stopped: ${sent} sent` + (error ? '. ' + error : '')
      : error ? `Sent ${sent} of ${total}. ${error}`
      : stopped ? `Stopped: ${sent} of ${total} sent` : 'Sent ' + videos(sent);
    const message = [result, unavailable(), list.capped && 'Only the first 500 videos can be sent'].filter(Boolean).join('. ');
    if (playlistId() !== id || !panel.isConnected) {
      showNotification(message, error ? 'error' : 'info');
    }
    announce(message);
    if (!choices.length && (left || list.more)) choices.push(sendButton(list.more ? sendLabel() : 'Send the other ' + left));
    controls(...choices);
  }
  function start(retryCount) {
    if (busy || playlistId() !== id) return;
    busy = true;
    stopped = false;
    if (!batch || list.more) list = read();
    batch ||= crypto.randomUUID();
    const cancel = actionButton('Stop', stop, 600);
    cancel.className = 'w2g-stop';
    controls(cancel);
    if (list.more) {
      scroll = { left: scrollX, top: scrollY, behavior: 'instant' };
      panel.classList.add('loading');
      load();
    } else send(retryCount);
  }
  function load() {
    let lastSeen = Date.now();
    let deadline = lastSeen + 10000;
    function advance() {
      announce('Loading ' + videos(list.items.length) + '…');
      list.more.scrollIntoView({ block: 'center', behavior: 'instant' });
      timer = setTimeout(check, Math.min(300, deadline - Date.now()));
    }
    function check() {
      if (playlistId() !== id) return stop();
      const next = read();
      const now = Date.now();
      const grew = next.items.length + next.missing > list.items.length + list.missing;
      if (next.more) {
        if (grew) deadline = now + 10000;
        if (now >= deadline) return finish('YouTube did not load the rest of the list.');
        lastSeen = now;
        list = next;
        return advance();
      }
      // Even a reused continuation can disappear before its next rows arrive.
      if (!grew && !next.capped && now - lastSeen < 1500) {
        timer = setTimeout(check, 300);
        return;
      }
      list = next;
      restore();
      send();
    }
    advance();
  }
  function send(count = 25) {
    if (playlistId() !== id) stopped = true;
    if (stopped || sent === list.items.length) return finish();
    const items = list.items.slice(sent, sent + count);
    announce(`Sent ${sent} of ${list.items.length}`);
    sendAndWatch({ action: 'sendBatch', batch, items, ...(checked && { checked }) }, result => {
      const confirmed = result?.sent || 0;
      sent += confirmed;
      if (result?.roomChanged) {
        batch = crypto.randomUUID();
        batchStart = sent;
        checked = false;
      }
      if (result?.uncertain && confirmed < items.length) {
        const unknown = items.slice(confirmed);
        const title = item => item.title || item.url;
        const message = `W2G did not confirm ${videos(unknown.length)}, from «${title(unknown[0])}» to «${title(unknown.at(-1))}». Check the room.`;
        const retry = actionButton('Send them again', () => start(unknown.length));
        if (result.disconnected) return finish(message + ' ' + result.error, retry);
        const hasRoom = result.hasRoom ?? (sent > batchStart);
        if (!hasRoom) return finish(message, retry);
        return finish(message, actionButton('They are there', () => {
          checked = true;
          sent += unknown.length;
          start();
        }), retry);
      }
      if (!result?.success || confirmed !== items.length) return finish(result?.error || 'Check the room before sending again.');
      send();
    });
  }
  return {
    id, update,
    leave() {
      panel.remove();
      if (busy) stop();
      if (batch && (list.more || sent < list.items.length)) {
        if (list.more) list.more = true; // Don't retain the old page while paused.
        pausedPlaylists.set(id, this);
      }
    }
  };
}

function updatePageActions() {
  if (SKIP_THUMBNAILS) return;
  const id = playlistId();
  if (playlist && playlist.id !== id) {
    playlist.leave();
    playlist = null;
  }
  if (id) {
    const headers = [...document.querySelectorAll(YT_SELECTORS.playlistActions)];
    // Watch layout changes only on the candidate headers, never on every player frame.
    for (const header of headers) pageObserver.observe(header, { attributeFilter: ['class', 'style'] });
    const header = headers.find(visible);
    if (header) {
      playlist ||= pausedPlaylists.get(id) || createPlaylist(id);
      pausedPlaylists.delete(id);
      playlist.update(header);
    }
  }
  if (shortButton || location.pathname.startsWith('/shorts/')) updateShort();
}

// Function to inject the button into YouTube player
function injectButton() {
  // Check if we're on a video page
  if (!isVideoPage()) {
    if (w2gButton) {
      w2gButton.remove();
      w2gButton = null;
    }
    return;
  }
  
  // Wait for player controls to load
  const playerControls = document.querySelector(YT_SELECTORS.playerControls);
  if (!playerControls || w2gButton) return;
  
  // Create and inject the button
  w2gButton = createW2GButton();
  
  // Find the volume panel to insert after it
  const volumePanel = playerControls.querySelector(YT_SELECTORS.volumePanel);
  if (volumePanel && volumePanel.nextSibling) {
    playerControls.insertBefore(w2gButton, volumePanel.nextSibling);
  } else {
    playerControls.appendChild(w2gButton);
  }
}

// Function to handle YouTube's single-page app navigation
function handleNavigation() {
  // Remove existing button if any
  if (w2gButton) {
    w2gButton.remove();
    w2gButton = null;
  }
  
  // Wait a bit for the page to load
  setTimeout(() => {
    injectButton();
  }, 1000);
}

// =====================================================
// EMBEDDED PLAYER / IFRAME SUPPORT (for W2G integration)
// =====================================================

/**
 * Detects if we're running inside an embedded YouTube player (iframe)
 * This is used to enable special handling for W2G's YouTube embed
 * @returns {boolean} True if inside an embedded player
 */
function detectEmbeddedPlayer() {
  // Check if we're in an iframe
  const inIframe = window.self !== window.top;

  // Check if it's a YouTube embed URL
  const isEmbed = window.location.pathname.includes('/embed/');

  return inIframe && isEmbed;
}

/**
 * Extracts video ID from a YouTube embed URL or endscreen element
 * @param {string|Element} source - URL string or DOM element
 * @returns {string|null} Video ID or null
 */
function extractVideoIdFromEmbed(source) {
  if (typeof source === 'string') {
    // Extract from URL
    const patterns = [
      /\/embed\/([^?/]+)/,
      /[?&]v=([^&]+)/,
      /youtu\.be\/([^?]+)/,
      /\/vi\/([a-zA-Z0-9_-]{11})\//  // From thumbnail URLs like i.ytimg.com/vi/VIDEO_ID/
    ];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return match[1];
    }
  } else if (source instanceof Element) {
    // Extract from element attributes
    // Try data-video-id attribute (used in endscreen)
    if (source.dataset.videoId) {
      return source.dataset.videoId;
    }

    // Try href attribute of the element itself
    const href = source.getAttribute('href');
    if (href) {
      const extracted = extractVideoIdFromEmbed(href);
      if (extracted) return extracted;
    }

    // Try href of child link
    const childLink = source.querySelector('a');
    if (childLink && childLink.href) {
      const extracted = extractVideoIdFromEmbed(childLink.href);
      if (extracted) return extracted;
    }

    // Try parent link (for elements inside <a> tags like an endscreen still)
    const parentLink = source.closest('a');
    if (parentLink && parentLink.href) {
      const extracted = extractVideoIdFromEmbed(parentLink.href);
      if (extracted) return extracted;
    }

    // Try to extract from background-image URL (thumbnail images)
    const imageDiv = source.querySelector(YT_SELECTORS.endscreenImage);
    if (imageDiv) {
      const bgImage = window.getComputedStyle(imageDiv).backgroundImage;
      if (bgImage && bgImage !== 'none') {
        const extracted = extractVideoIdFromEmbed(bgImage);
        if (extracted) return extracted;
      }
    }

    // Try to find in onclick or data attributes
    const onclick = source.getAttribute('onclick') || '';
    const videoIdMatch = onclick.match(/['"]([a-zA-Z0-9_-]{11})['"]/);
    if (videoIdMatch) return videoIdMatch[1];
  }

  return null;
}

/**
 * Gets video title from endscreen element
 * @param {Element} element - The endscreen video element
 * @returns {string} Video title or fallback
 */
function getEndscreenVideoTitle(element) {
  // Try various selectors for title in endscreen
  const titleSelectors = YT_SELECTORS.endscreenTitle;
  const card = element.closest(YT_SELECTORS.endscreenCard) || element;

  for (const selector of titleSelectors) {
    const titleEl = card.querySelector(selector);
    if (titleEl && titleEl.textContent.trim()) {
      return titleEl.textContent.trim();
    }
  }

  // Try aria-label
  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel) {
    return ariaLabel;
  }

  return 'YouTube Video';
}

/**
 * Adds Y2W button to an endscreen video element
 * @param {Element} videoElement - The endscreen video element
 */
function addButtonToEndscreenVideo(videoElement) {
  // Skip if button already exists
  if (videoElement.querySelector('.w2g-endscreen-button')) {
    return;
  }

  // Extract video ID
  const videoId = extractVideoIdFromEmbed(videoElement);
  if (!videoId) {
    return;
  }

  // Get video title
  const videoTitle = getEndscreenVideoTitle(videoElement);

  // Create the button with INLINE SVG (chrome-extension:// URLs don't work in cross-origin iframes)
  const button = document.createElement('button');
  button.className = 'w2g-endscreen-button';
  button.title = 'Add to Watch2Gether';
  button.innerHTML = getW2GInlineSvg();

  // Handle click - prevent any propagation to parent link
  const handleClick = (e) => {
    // Prevent the link from being followed
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    // Prevent any default browser action
    if (e.cancelable) {
      e.returnValue = false;
    }

    if (button.classList.contains('processing')) return false;

    button.classList.add('processing');

    // Check API key validity first
    safeRuntimeSendMessage({ action: 'checkApiKeyValid' }, (response) => {
      if (!response || (response.error && response.success === false)) {
        showEmbedNotification(response?.error || 'Could not reach Y2W. Reload the page and try again.', 'error');
        button.classList.remove('processing');
        return;
      }

      if (!response.valid) {
        const invalidKeyMessage = response.hasApiKey
          ? 'Your W2G API key is invalid. Please check it in the extension settings.'
          : 'Please configure Y2W extension first';
        showEmbedNotification(invalidKeyMessage, 'error');
        button.classList.remove('processing');
        safeRuntimeSendMessage({ action: 'openPopup' }, () => {});
        return;
      }

      // Send video to W2G
      const fullVideoUrl = `https://www.youtube.com/watch?v=${videoId}`;

      safeRuntimeSendMessage({
        action: 'sendToW2G',
        videoUrl: fullVideoUrl,
        videoTitle: videoTitle
      }, (response) => {
        button.classList.remove('processing');

        if (!response || (response.error && response.success === false)) {
          showEmbedNotification('Error: ' + (response?.error || 'Unknown error'), 'error');
        } else if (response && response.success) {
          let message;
          if (response.action === 'created_room') {
            message = 'New W2G room created!';
          } else if (response.action === 'added_to_playlist') {
            message = 'Video added to playlist!';
          } else {
            message = 'Video added to W2G!';
          }

          if (response.canPlayNow) showNotification('Added: ' + response.title, 'success', response.hasRoom, fullVideoUrl, response.sendId);
          else showEmbedNotification(message, 'success');
          button.classList.add('success');
          setTimeout(() => {
            button.classList.remove('success');
          }, 2000);
        } else {
          showEmbedNotification(response?.error || 'Failed to add video', 'error');
        }
      });
    });

    return false;
  };

  // Add click listener with capture phase to intercept before the link
  button.addEventListener('click', handleClick, true);

  // Also prevent mousedown/mouseup/pointerdown from propagating to the link
  ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend'].forEach(eventType => {
    button.addEventListener(eventType, (e) => {
      e.stopPropagation();
      e.stopImmediatePropagation();
    }, true);
  });

  // Set onclick as backup
  button.onclick = handleClick;

  // Add button inside the video element
  videoElement.appendChild(button);
}

/**
 * Shows a notification in the embedded player context
 * Creates a simple notification since we're in an iframe
 * @param {string} message - Message to show
 * @param {string} type - 'success', 'error', or 'info'
 */
function showEmbedNotification(message, type = 'info') {
  // Remove existing notification if any
  const existing = document.querySelector('.w2g-embed-notification');
  if (existing) {
    existing.remove();
  }

  const notification = document.createElement('div');
  notification.className = `w2g-embed-notification ${type}`;
  notification.textContent = message;

  document.body.appendChild(notification);

  // Trigger animation
  setTimeout(() => {
    notification.classList.add('show');
  }, 10);

  // Auto-remove after 3 seconds
  setTimeout(() => {
    notification.classList.remove('show');
    setTimeout(() => {
      notification.remove();
    }, 300);
  }, 3000);
}

/**
 * Processes all endscreen videos and adds Y2W buttons
 */
function processEndscreenVideos() {
  // Selectors for endscreen video elements, one query
  const videos = document.querySelectorAll(YT_SELECTORS.endscreenVideo.join(', '));

  videos.forEach(video => {
    // Only process elements that have a video ID or look like video links
    if (extractVideoIdFromEmbed(video)) {
      addButtonToEndscreenVideo(video);
    }
  });
}

/**
 * Sets up observer for endscreen appearance in embedded player
 */
function setupEndscreenObserver() {
  if (endscreenObserver) {
    endscreenObserver.disconnect();
  }

  endscreenObserver = new MutationObserver((mutations) => {
    // Check if endscreen became visible
    const endscreen = document.querySelector(YT_SELECTORS.endscreenVisible);
    if (endscreen) {
      // Debounce processing
      clearTimeout(endscreenObserver.timeout);
      endscreenObserver.timeout = setTimeout(() => {
        processEndscreenVideos();
      }, 200);
    }
  });

  // Observe the player for endscreen changes
  const player = document.querySelector(YT_SELECTORS.player);
  if (player) {
    endscreenObserver.observe(player, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style']
    });
  }

  // Also observe body as fallback
  endscreenObserver.observe(document.body, {
    childList: true,
    subtree: true
  });
}

/**
 * Injects CSS styles for embedded mode
 * This is needed because Chrome doesn't always inject extension CSS into iframes
 */
function injectEmbeddedStyles() {
  // Check if styles already injected
  if (document.getElementById('w2g-embedded-styles')) {
    return;
  }

  const styles = document.createElement('style');
  styles.id = 'w2g-embedded-styles';
  styles.textContent = `
    /* Endscreen button styling */
    .w2g-endscreen-button {
      position: absolute !important;
      bottom: 8px !important;
      left: 8px !important;
      width: 36px !important;
      height: 36px !important;
      background-color: rgba(0, 0, 0, 0.85) !important;
      border: 2px solid rgba(255, 255, 255, 0.3) !important;
      border-radius: 6px !important;
      cursor: pointer !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      opacity: 1 !important;
      transition: all 0.2s ease !important;
      z-index: 2147483647 !important;
      padding: 6px !important;
    }

    .w2g-endscreen-button:hover {
      background-color: rgba(0, 0, 0, 0.95) !important;
      border-color: rgba(255, 255, 255, 0.6) !important;
      transform: scale(1.1) !important;
    }

    .w2g-endscreen-button:active {
      transform: scale(0.95) !important;
    }

    .w2g-endscreen-button.processing {
      pointer-events: none !important;
      background-color: rgba(255, 152, 0, 0.8) !important;
      border-color: rgba(255, 152, 0, 0.9) !important;
    }

    .w2g-endscreen-button.processing img {
      animation: w2g-spin 1s linear infinite !important;
    }

    .w2g-endscreen-button.success {
      background-color: rgba(76, 175, 80, 0.9) !important;
      border-color: rgba(76, 175, 80, 1) !important;
    }

    .w2g-endscreen-button img {
      width: 22px !important;
      height: 22px !important;
    }

    /* Embedded notification */
    .w2g-embed-notification {
      position: fixed !important;
      top: 20px !important;
      left: 50% !important;
      transform: translateX(-50%) translateY(-100px) !important;
      background-color: #333 !important;
      color: white !important;
      padding: 12px 20px !important;
      border-radius: 8px !important;
      font-size: 14px !important;
      font-family: Roboto, Arial, sans-serif !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3) !important;
      z-index: 999999 !important;
      opacity: 0 !important;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
      max-width: 300px !important;
      text-align: center !important;
    }

    .w2g-embed-notification.show {
      transform: translateX(-50%) translateY(0) !important;
      opacity: 1 !important;
    }

    .w2g-embed-notification.success {
      background-color: #4CAF50 !important;
    }

    .w2g-embed-notification.error {
      background-color: #f44336 !important;
    }

    .w2g-embed-notification.info {
      background-color: #2196F3 !important;
    }

    @keyframes w2g-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `;

  document.head.appendChild(styles);
}

/**
 * Initializes embedded player mode
 * This sets up special handling for YouTube embeds (like in W2G)
 */
function initEmbeddedMode() {
  isEmbeddedPlayer = true;

  // Inject CSS styles manually (Chrome doesn't always inject extension CSS into iframes)
  injectEmbeddedStyles();

  // Set up endscreen observer
  setupEndscreenObserver();

  // Process any existing endscreen videos
  processEndscreenVideos();

  // Also check periodically for endscreen (backup)
  setInterval(() => {
    const endscreen = document.querySelector(YT_SELECTORS.endscreenContent);
    if (endscreen && endscreen.offsetParent !== null) { // Check if visible
      processEndscreenVideos();
    }
  }, 2000);
}

// Function to set up thumbnail observer
function setupThumbnailObserver() {
  // Disconnect existing observer if any
  if (thumbnailObserver) {
    thumbnailObserver.disconnect();
  }

  // Create observer for dynamically loaded thumbnails
  thumbnailObserver = new MutationObserver((mutations) => {
    // Ignore churn inside the player (captions, ads) and our own nodes
    const relevant = mutations.some(m => {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      return el && !el.closest(`${YT_SELECTORS.player}, [class*="w2g-"]`);
    });
    if (!relevant) return;
    addButtonToPreview(); // no debounce: it is under the pointer already
    // Debounce processing to avoid excessive calls
    clearTimeout(thumbnailObserver.timeout);
    thumbnailObserver.timeout = setTimeout(processVideoThumbnails, 300);
  });

  if (SKIP_THUMBNAILS) return;

  // Start observing
  const targetNode = document.querySelector(YT_SELECTORS.observeRoot);
  if (targetNode) {
    thumbnailObserver.observe(targetNode, {
      childList: true,
      subtree: true
    });
  }
}

// Initialize the extension
function init() {
  // Check if we're in an embedded player (iframe in W2G or similar)
  if (detectEmbeddedPlayer()) {
    initEmbeddedMode();
    return; // Don't run normal YouTube mode in embeds
  }

  // Normal YouTube mode below
  // Initial injection for video player button
  injectButton();

  // Wait a bit for YouTube to fully load, then process thumbnails
  setTimeout(() => {
    processVideoThumbnails();
  }, 2000);

  // Set up observer for thumbnails
  setupThumbnailObserver();

  // Set up mutation observer for YouTube's dynamic content
  let scheduled = false;
  pageObserver = new MutationObserver(() => {
    if (!scheduled && (playlist || shortButton || playlistId() || location.pathname.startsWith('/shorts/'))) {
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        updatePageActions();
      });
    }
    // Check if URL changed (YouTube is a single-page app)
    if (isVideoPage()) {
      injectButton();
    } else if (w2gButton) {
      w2gButton.remove();
      w2gButton = null;
    }
  });

  // Start observing
  pageObserver.observe(document.body, {
    childList: true,
    attributeFilter: ['is-active', 'hidden', 'href'],
    subtree: true
  });
  updatePageActions();
  document.addEventListener('yt-navigate-finish', updatePageActions);
  window.addEventListener('resize', updatePageActions);

  // Listen for YouTube's navigation events
  let lastUrl = location.href;
  new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
      lastUrl = url;
      handleNavigation();
      // Re-process thumbnails on navigation
      setTimeout(() => {
        processVideoThumbnails();
      }, 1000);
    }
  }).observe(document, { subtree: true, childList: true });
}

// Wait for DOM to be ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
