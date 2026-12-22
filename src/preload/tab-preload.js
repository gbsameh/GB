'use strict';

// Content script for every page (isolated world, no page access to our objects).
//
// It puts a small download button in the corner of real videos, and asks the
// main process to show the quality menu. The button is a fixed-position overlay
// outside the page's layout, so it never sits on top of the site's own controls
// and never takes part in its player markup.

const { ipcRenderer, webFrame } = require('electron');

const MIN_WIDTH = 200;
const MIN_HEIGHT = 120;
const MIN_DURATION = 10;

const AD_HOST_RE = /(^|\.)(doubleclick|googlesyndication|googleadservices|adservice|adsystem|amazon-adsystem|criteo|taboola|outbrain|scorecardresearch|quantserve|adnxs|rubiconproject|pubmatic|openx|yieldmo|teads|smartadserver|moatads|adsrvr)\./i;
const AD_TOKEN_RE = /(^|[\s_-])(ad|ads|adv|advert|adverts|advertisement|adsbygoogle|sponsor|sponsored|promo|promoted|preview|trailer|banner|adslot|adunit)([\s_-]|$)/i;

let tokens = {};
let privacy = { fingerprinting: false, httpsOnly: false };
const reportedAudio = new Set();
let root = null;
const entries = new Map(); // video -> { button, wrapper, listening }
let rafId = 0;
let lastTick = 0;
let themeRequested = false;

function safe(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    return fallback;
  }
}

function hostOf(url) {
  try {
    return new URL(url, location.href).hostname;
  } catch (err) {
    return '';
  }
}

function isAdLike(element) {
  let node = element;
  for (let depth = 0; depth < 5 && node && node !== document.documentElement; depth += 1) {
    const className = typeof node.className === 'string' ? node.className : '';
    const tokensText = (className + ' ' + (node.id || '')).toLowerCase();
    if (tokensText && AD_TOKEN_RE.test(tokensText)) return true;
    if (node.tagName === 'INS' && /adsbygoogle/i.test(tokensText)) return true;
    if (node.hasAttribute && node.hasAttribute('data-ad-slot')) return true;
    node = node.parentElement;
  }
  return false;
}

function hasAdSource(video) {
  const src = video.currentSrc || video.src || '';
  if (!src || !/^https?:/i.test(src)) return false;
  const host = hostOf(src);
  if (!host || host === location.hostname) return false;
  return AD_HOST_RE.test(host);
}

function durationKnown(video) {
  return Number.isFinite(video.duration) && video.duration > 0;
}

function shouldDecorate(video) {
  if (!video.isConnected) return false;
  const rect = video.getBoundingClientRect();
  if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) return false;
  // Muted autoplay is the usual signature of a background or preview clip.
  if (video.muted && video.autoplay) return false;
  if (durationKnown(video) && video.duration < MIN_DURATION) return false;
  if (isAdLike(video)) return false;
  if (hasAdSource(video)) return false;
  if (document.fullscreenElement) return false;
  return true;
}

function buttonStyle(button) {
  const accent = tokens['--accent'] || '#3DDC97';
  const contrast = tokens['--accent-contrast'] || '#062018';
  const surface = tokens['--surface'] || '#151A21';
  const border = tokens['--border'] || '#2A3441';
  Object.assign(button.style, {
    position: 'fixed',
    zIndex: '2147483647',
    display: 'grid',
    placeItems: 'center',
    width: '28px',
    height: '28px',
    padding: '0',
    margin: '0',
    border: '1px solid ' + border,
    borderRadius: '8px',
    background: surface,
    color: accent,
    boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
    cursor: 'pointer',
    opacity: '0.22',
    transition: 'opacity 120ms ease, background 120ms ease',
    pointerEvents: 'auto',
    lineHeight: '0',
  });
  button.dataset.accent = accent;
  button.dataset.contrast = contrast;
  button.dataset.surface = surface;
}

function ensureRoot() {
  if (root && root.isConnected) return root;
  root = document.createElement('div');
  root.id = 'gb-video-overlay-root';
  Object.assign(root.style, {
    position: 'fixed',
    inset: '0',
    width: '0',
    height: '0',
    margin: '0',
    padding: '0',
    border: '0',
    overflow: 'visible',
    pointerEvents: 'none',
    zIndex: '2147483647',
    contain: 'layout style',
  });
  (document.body || document.documentElement).appendChild(root);
  return root;
}

// Same glyph as GBIcons 'download' in src/renderer/icons.js. A sandboxed
// preload can only require electron, so the markup is inlined here instead of
// importing the module; keep the two in step.
function iconSvg() {
  return (
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" ' +
    'stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.6v9.4"/><path d="M8.2 10.4 12 14.2l3.8-3.8"/>' +
    '<path d="M5 19h14"/></svg>'
  );
}

function attach(video) {
  if (entries.has(video)) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', 'Download this video');
  button.innerHTML = iconSvg();
  buttonStyle(button);

  const show = () => {
    button.style.opacity = '0.95';
    button.style.background = tokens['--surface-2'] || tokens['--surface'] || '#1B222B';
  };
  const hide = () => {
    button.style.opacity = '0.22';
    button.style.background = tokens['--surface'] || '#151A21';
  };

  button.addEventListener('mouseenter', show);
  button.addEventListener('mouseleave', hide);
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const src = safe(() => video.currentSrc || video.src, '');
    ipcRenderer
      .invoke('overlay:menu', { videoSrc: src })
      .catch(() => {});
  });

  // Hovering the video reveals the button, without touching the page's events.
  video.addEventListener('mouseenter', show, { passive: true });
  video.addEventListener('mouseleave', hide, { passive: true });

  const onChanged = () => {
    if (!shouldDecorate(video)) detach(video);
    else place(video);
  };
  video.addEventListener('loadedmetadata', onChanged, { passive: true });
  video.addEventListener('durationchange', onChanged, { passive: true });
  video.addEventListener('resize', onChanged, { passive: true });
  video.addEventListener('emptied', onChanged, { passive: true });
  video.addEventListener('playing', onChanged, { passive: true });

  ensureRoot().appendChild(button);
  entries.set(video, { button, onChanged });
  place(video);
  startLoop();
}

function detach(video) {
  const entry = entries.get(video);
  if (!entry) return;
  safe(() => entry.button.remove());
  entries.delete(video);
  if (entries.size === 0) stopLoop();
}

function place(video) {
  const entry = entries.get(video);
  if (!entry) return;
  if (!video.isConnected || !shouldDecorate(video)) {
    detach(video);
    return;
  }
  const rect = video.getBoundingClientRect();
  const top = Math.max(4, rect.top + 8);
  // Top corner of the video box, inside the viewport.
  const left = Math.min(window.innerWidth - 36, Math.max(4, rect.right - 36));
  entry.button.style.top = Math.round(top) + 'px';
  entry.button.style.left = Math.round(left) + 'px';
}

function positionAll() {
  for (const video of Array.from(entries.keys())) place(video);
}

function tick(ts) {
  rafId = requestAnimationFrame(tick);
  if (ts - lastTick < 120) return;
  lastTick = ts;
  if (entries.size) positionAll();
}

function startLoop() {
  if (!rafId) rafId = requestAnimationFrame(tick);
}

function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function scan() {
  for (const video of Array.from(document.querySelectorAll('video'))) {
    if (shouldDecorate(video)) attach(video);
    else if (entries.has(video)) detach(video);
  }
  reportAudio();
}

// Audio elements are usually invisible or tiny, so they get no button; we just
// tell the main process about their source so it appears in the download menu.
function reportAudio() {
  for (const audio of Array.from(document.querySelectorAll('audio'))) {
    const src = safe(() => audio.currentSrc || audio.src, '');
    if (!src || !/^https?:/i.test(src) || reportedAudio.has(src)) continue;
    reportedAudio.add(src);
    safe(() => ipcRenderer.send('overlay:audio', { src }));
  }
}

function watch() {
  const observer = new MutationObserver(() => {
    scan();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'id', 'src', 'style', 'hidden'],
  });
}

function applyTokens(payload) {
  if (!payload || !payload.tokens) return;
  tokens = payload.tokens;
  for (const [video, entry] of entries) {
    buttonStyle(entry.button);
    place(video);
  }
}

function applyFingerprintHardening() {
  // Best effort, in the page's own world: trim the coarsest surfaces a
  // fingerprinting script would read. Sites that need the real values keep
  // working, they just see generic ones.
  const patch =
    '(function(){try{' +
    'Object.defineProperty(navigator,"hardwareConcurrency",{get:function(){return 4}});' +
    'Object.defineProperty(navigator,"deviceMemory",{get:function(){return 4}});' +
    'if(navigator.plugins)Object.defineProperty(navigator,"plugins",{get:function(){return []}});' +
    'if(navigator.mimeTypes)Object.defineProperty(navigator,"mimeTypes",{get:function(){return []}});' +
    '}catch(e){}})()';
  safe(() => webFrame.executeJavaScript(patch).catch(() => {}));
}

function readConfig() {
  try {
    const config = ipcRenderer.sendSync('tab:config');
    if (config && typeof config === 'object') {
      tokens = config.tokens || {};
      privacy = {
        fingerprinting: !!config.fingerprinting,
        httpsOnly: !!config.httpsOnly,
      };
    }
  } catch (err) {
    /* defaults are fine */
  }
}

function boot() {
  safe(() => {
    window.addEventListener('scroll', positionAll, { passive: true, capture: true });
    window.addEventListener('resize', positionAll, { passive: true });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) {
        for (const video of Array.from(entries.keys())) detach(video);
      } else {
        scan();
      }
    });
    ipcRenderer.on('gb:theme', (_event, payload) => applyTokens(payload));
    if (!themeRequested) {
      themeRequested = true;
      ipcRenderer
        .invoke('overlay:theme')
        .then((payload) => applyTokens(payload))
        .catch(() => {});
    }
    if (privacy.fingerprinting) applyFingerprintHardening();
    scan();
    watch();
  });
}

readConfig();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
