'use strict';

// Content script for every page (isolated world, no page access to our objects).
//
// It puts a small download button in the corner of real videos, and asks the
// main process to show the quality menu. The button is a fixed-position overlay
// outside the page's layout, so it never sits on top of the site's own controls
// and never takes part in its player markup.

const { ipcRenderer, webFrame } = require('electron');

// Internal pages (gb://bookmarks, gb://history) get a small bridge to the
// store. Ordinary web pages never see this object, and only these channels
// are reachable through it.
if (location.protocol === 'gb:') {
  const { contextBridge } = require('electron');
  const CHANNELS = new Set([
    'store:boot',
    'store:bookmarks',
    'store:bookmark',
    'store:folder',
    'store:history',
    'store:export',
    'store:import',
    'store:open',
    'share:link',
    'share:copy',
    'share:open-external',
    'page:print',
    'page:save-pdf',
    'focus:status',
    'focus:enable',
    'focus:sites',
    'focus:add-window',
    'focus:remove-window',
    'readlater:list',
    'readlater:save',
    'readlater:open',
    'readlater:remove',
    'workspaces:list',
    'workspaces:save',
    'workspaces:open',
    'workspaces:rename',
    'workspaces:remove',
    'workspaces:add-tab',
    'workspaces:remove-tab',
    'shields:lists',
    'shields:update-lists',
    'shields:blocked',
    'shields:allow',
    'office:load',
    'office:open-external',
    'camera:state',
    'camera:test',
    'camera:start',
    'camera:stop',
    'camera:play',
    'camera:update',
    'camera:pick-file',
    'camera:pick-folder',
    'camera:open-download',
    'camera:open-obs',
    'import:scan',
    'import:run',
    'import:passwords-csv',
  ]);
  contextBridge.exposeInMainWorld('gbStore', {
    call: (channel, payload) =>
      CHANNELS.has(channel) ? ipcRenderer.invoke(channel, payload) : Promise.reject(new Error('blocked')),
    // Live camera state, so the page follows what OBS is doing.
    onCamera: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (event, snapshot) => callback(snapshot);
      ipcRenderer.on('camera:state', listener);
      return () => ipcRenderer.removeListener('camera:state', listener);
    },
  });

  const DOWNLOAD_CHANNELS = new Set([
    'queue:state',
    'queue:add',
    'queue:action',
    'queue:open',
    'queue:show',
    'queue:copy',
  ]);
  contextBridge.exposeInMainWorld('gbDownloads', {
    call: (channel, payload) =>
      DOWNLOAD_CHANNELS.has(channel) ? ipcRenderer.invoke(channel, payload) : Promise.reject(new Error('blocked')),
    onState: (callback) => {
      if (typeof callback !== 'function') return;
      ipcRenderer.on('queue:state', (event, snapshot) => callback(snapshot));
    },
  });
}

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
      notifyMode = config.notifyMode === 'window' ? 'window' : 'windows';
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
    // Voices arrive asynchronously in Chromium; report now and again when the
    // list changes, so the menu knows whether reading aloud is possible here.
    reportSpeech();
    try {
      if (window.speechSynthesis) window.speechSynthesis.addEventListener('voiceschanged', () => reportSpeech());
    } catch (err) {
      /* older engines have no event; the first report stands */
    }
  });
}

/* ---------- notifications ----------
 * A page's own Notification API, routed to the main process so the panel's
 * corner, size, sound and duration are the ones actually used. The patch runs
 * in the page's world, before its scripts, and everything in it is guarded:
 * a site that never notifies never notices it. In "windows" mode the shim hands
 * every call straight to the real object, so Chromium behaves as it always did.
 *
 * Nothing here may require another file: a sandboxed tab preload cannot read
 * one of its own modules, and doing so takes the whole preload down with it.
 */

/* notifications:start */
const NOTIFY_SHIM =
  '(function(){try{' +
  'if(window.__gbNotifyShim)return;window.__gbNotifyShim=true;' +
  "if(!window.__gbNotifyMode)window.__gbNotifyMode='windows';" +
  'var Real=window.Notification;var seq=0;var handlers={};' +
  'function fire(id,kind){var entry=handlers[id];if(!entry)return;' +
  'var fn=kind==="click"?entry.onclick:entry.onclose;' +
  'if(typeof fn==="function"){try{fn.call(entry.self,{type:kind})}catch(e){}}' +
  'var list=(kind==="click"?entry.clicks:entry.closes)||[];' +
  'for(var i=0;i<list.length;i++){try{list[i].call(entry.self,{type:kind})}catch(e){}}' +
  'if(kind==="click")delete handlers[id];}' +
  'window.addEventListener("message",function(event){var data=event.data;' +
  'if(!data||data.__gbNotify!=="reply")return;' +
  'if(data.kind==="shown"&&data.pageId&&handlers[data.pageId]){handlers[data.pageId].mainId=data.id;return;}' +
  'if(data.kind==="click")fire(data.pageId,"click");},false);' +
  'function GBNotification(title,options){var opts=options||{};' +
  'if(window.__gbNotifyMode!=="window"||typeof Real!=="function")return new Real(title,options);' +
  'seq+=1;var id="gbn"+seq;handlers[id]={self:null,clicks:[],closes:[]};' +
  'var self={title:String(title==null?"":title),body:String(opts.body||""),icon:String(opts.icon||""),' +
  'tag:String(opts.tag||""),silent:!!opts.silent,dir:String(opts.dir||""),lang:String(opts.lang||""),' +
  'onclick:null,onclose:null,' +
  'addEventListener:function(type,fn){var e=handlers[id];if(!e)return;' +
  'if(type==="click")e.clicks.push(fn);else if(type==="close")e.closes.push(fn);},' +
  'removeEventListener:function(){},' +
  'close:function(){var e=handlers[id];if(!e)return;delete handlers[id];' +
  'if(e.mainId)window.postMessage({__gbNotify:"close",id:e.mainId},"*");}};' +
  'handlers[id].self=self;' +
  'window.postMessage({__gbNotify:"show",id:id,title:self.title,body:self.body,icon:self.icon,silent:self.silent},"*");' +
  'return self;}' +
  'Object.defineProperty(GBNotification,"permission",{get:function(){return Real&&Real.permission?Real.permission:"granted"}});' +
  'GBNotification.requestPermission=function(cb){if(Real&&Real.requestPermission)return Real.requestPermission(cb);' +
  'if(typeof cb==="function"){try{cb("granted")}catch(e){}}return Promise.resolve("granted")};' +
  'GBNotification.maxActions=0;window.Notification=GBNotification;' +
  '}catch(e){}})()';

let notifyMode = 'windows';

function applyNotifyMode(mode) {
  notifyMode = mode === 'window' ? 'window' : 'windows';
  safe(() => webFrame.executeJavaScript('window.__gbNotifyMode = ' + JSON.stringify(notifyMode) + ';').catch(() => {}));
}

function installNotifications() {
  safe(() => webFrame.executeJavaScript(NOTIFY_SHIM).catch(() => {}));
  safe(() => webFrame.executeJavaScript('window.__gbNotifyMode = ' + JSON.stringify(notifyMode) + ';').catch(() => {}));
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.__gbNotify !== 'show') return;
    ipcRenderer.send('notify:page-show', {
      pageId: String(data.id || ''),
      title: String(data.title || ''),
      body: String(data.body || ''),
      icon: String(data.icon || ''),
      silent: data.silent === true,
    });
  });
  ipcRenderer.on('gb:notify-shown', (_event, payload) => {
    const data = payload || {};
    window.postMessage({ __gbNotify: 'reply', kind: 'shown', pageId: data.pageId, id: data.id }, '*');
  });
  ipcRenderer.on('gb:notify-mode', (_event, payload) => {
    applyNotifyMode(payload && payload.mode);
  });
}

/* notifications:end */

readConfig();
installNotifications();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}

/* ---------- audio ----------
 * Chromium gives a tab one audio switch, mute. The mixer's per-tab and master
 * volumes are applied here, by scaling each media element's volume, kept apart
 * from the page's own value so a site that sets its own volume keeps working.
 */

const audioState = { gain: 1, normalize: false };
const pageVolume = new WeakMap();
const appliedVolume = new WeakMap();
const routed = new WeakSet();
let audioContext = null;

function clampVolume(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.max(0, Math.min(1, number));
}

function applyVolume(element) {
  if (!element || (element.tagName !== 'VIDEO' && element.tagName !== 'AUDIO')) return;
  const applied = appliedVolume.get(element);
  const current = clampVolume(element.volume);
  // A value we did not write is the page setting its own volume: remember it.
  if (applied === undefined || Math.abs(current - applied) > 0.001) pageVolume.set(element, current);
  const base = pageVolume.has(element) ? pageVolume.get(element) : 1;
  const next = clampVolume(base * audioState.gain);
  appliedVolume.set(element, next);
  if (Math.abs(current - next) > 0.001) element.volume = next;
}

function applyVolumeEverywhere() {
  for (const element of document.querySelectorAll('video,audio')) applyVolume(element);
}

// Routing a media element through WebAudio makes it audible again only when the
// element's source is same-origin or sends CORS headers. Routing anything else
// would silence it, so those elements are left exactly as they are.
function canRoute(element) {
  try {
    const source = element.currentSrc || element.src || '';
    if (!source) return false;
    const url = new URL(source, location.href);
    if (url.protocol === 'blob:' || url.protocol === 'data:') return true;
    if (url.origin === location.origin) return true;
    return element.crossOrigin === 'anonymous' || element.crossOrigin === 'use-credentials';
  } catch (err) {
    return false;
  }
}

function enableNormalization() {
  for (const element of document.querySelectorAll('video,audio')) {
    if (routed.has(element) || !canRoute(element)) continue;
    try {
      if (!audioContext) audioContext = new AudioContext();
      const source = audioContext.createMediaElementSource(element);
      const compressor = audioContext.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.25;
      source.connect(compressor).connect(audioContext.destination);
      routed.add(element);
    } catch (err) {
      /* leave the element untouched rather than risk silencing it */
    }
  }
}

ipcRenderer.on('audio:gain', (event, payload) => {
  audioState.gain = clampVolume(payload && typeof payload.gain === 'number' ? payload.gain : 1);
  audioState.normalize = !!(payload && payload.normalize);
  applyVolumeEverywhere();
  if (audioState.normalize) enableNormalization();
});

document.addEventListener('volumechange', (event) => applyVolume(event.target), true);

function startAudioWatch() {
  applyVolumeEverywhere();
  try {
    new MutationObserver(() => applyVolumeEverywhere()).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  } catch (err) {
    /* no observer: the volume still applies to elements that exist now */
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAudioWatch, { once: true });
else startAudioWatch();

/* ---------- video quality ----------
 * Two honest things: ask sites for the best stream they have, and improve the
 * picture on screen. GB cannot make a 720p source into 1080p, and nothing here
 * pretends to.
 */

// The rules live here, in one place, because a sandboxed preload cannot load a
// file of its own. They are pure functions of a source list, and the test suite
// pulls them out of this file and checks them directly.
// <gb-quality-rules>
function scoreOf(source) {
  const url = String((source && source.src) || '');
  const marker =
    (url + ' ' + String((source && source.quality) || '') + ' ' + String((source && source.label) || '')).toLowerCase();
  const height = /(\d{3,4})p/.exec(marker);
  if (height) return Number(height[1]);
  if (/2160|4k|uhd/.test(marker)) return 2160;
  if (/1080|fhd/.test(marker)) return 1080;
  if (/720|hd/.test(marker)) return 720;
  if (/480|sd/.test(marker)) return 480;
  return 0;
}

// The best of several sources a page lists. Null means "leave it to the page":
// one source, no quality marker, or a blob (a player managing its own stream).
function bestSource(sources) {
  if (!Array.isArray(sources) || sources.length < 2) return null;
  const scored = [];
  for (const source of sources) {
    const url = String((source && source.src) || '');
    if (!url || /^blob:/i.test(url) || /^data:/i.test(url)) return null;
    scored.push({ url: url, score: scoreOf(source) });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length || scored[0].score === 0) return null;
  return scored[0].url;
}
// </gb-quality-rules>

const qualityState = { filter: '', preferHighest: false, sharpen: false };

function injectSharpen() {
  if (qualityState.sharpen || document.getElementById('gb-sharpen-svg')) return;
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'gb-sharpen-svg';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    svg.innerHTML =
      '<filter id="gb-sharpen" x="0" y="0" width="100%" height="100%">' +
      '<feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="0 -0.12 0 -0.12 1.48 -0.12 0 -0.12 0"/>' +
      '</filter>';
    (document.body || document.documentElement).appendChild(svg);
    qualityState.sharpen = true;
  } catch (err) {
    /* no filter: the CSS part of the preset still applies */
  }
}

function applyQualityToVideos() {
  if (!document.body && !document.documentElement) return;
  if (qualityState.filter && qualityState.filter.indexOf('#gb-sharpen') !== -1) injectSharpen();
  for (const video of document.querySelectorAll('video')) {
    if (qualityState.filter) video.style.setProperty('filter', qualityState.filter, 'important');
    else video.style.removeProperty('filter');
  }
}

// Pick the highest of several sources, only when the page lists plain URLs with
// a quality marker. A blob means the player manages its own stream: leave it.
function preferHighestSources() {
  if (!qualityState.preferHighest) return;
  for (const video of document.querySelectorAll('video')) {
    const sources = Array.from(video.querySelectorAll('source')).map((node) => ({
      src: node.getAttribute('src') || node.src || '',
      quality: node.getAttribute('data-quality') || '',
      label: node.getAttribute('label') || '',
    }));
    const best = bestSource(sources);
    if (!best) continue;
    const current = String(video.currentSrc || video.src || '').split('?')[0];
    if (current && current === best.split('?')[0]) continue;
    try {
      video.src = best;
      video.load();
    } catch (err) {
      /* a player that refuses the switch keeps playing what it had */
    }
  }
}

// Sites choose a lower rendition when the connection looks slow or metered.
// Telling the truth about a fast, unmetered line is the one lever GB has there.
function installConnectionHint(hint) {
  if (!hint) return;
  try {
    Object.defineProperty(Navigator.prototype, 'connection', {
      configurable: true,
      get: () => ({
        effectiveType: hint.effectiveType,
        saveData: hint.saveData,
        downlink: hint.downlink,
        rtt: hint.rtt,
        type: 'wifi',
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
  } catch (err) {
    /* a page that locks it down keeps its own view */
  }
  try {
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { configurable: true, get: () => 8 });
  } catch (err) {
    /* nothing to do */
  }
}

function applyQuality(payload) {
  if (!payload) return;
  qualityState.filter = String(payload.filter || '');
  qualityState.preferHighest = payload.preferHighest === true;
  applyQualityToVideos();
  preferHighestSources();
}

// Before the page's own scripts run, so the rendition choice sees it.
try {
  applyQuality(ipcRenderer.sendSync('quality:boot'));
} catch (err) {
  /* a page with no main process behind it simply gets no hint */
}

ipcRenderer.on('quality:apply', (event, payload) => applyQuality(payload));

function startQualityWatch() {
  applyQualityToVideos();
  preferHighestSources();
  try {
    new MutationObserver(() => {
      applyQualityToVideos();
      preferHighestSources();
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (err) {
    /* no observer: the videos present now are still handled */
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startQualityWatch, { once: true });
else startQualityWatch();

/* ---------- saved logins ----------
 * Finds password fields on this page, asks the main process to fill them when a
 * login was saved for this exact origin, and offers to save what the user typed
 * when a form is submitted. Everything is origin-checked in the main process;
 * this side never decides who may read a password.
 */

const LOGIN_MAX_ATTEMPTS = 12;

function passwordInputs() {
  const list = [];
  for (const node of document.querySelectorAll('input[type="password"]')) {
    if (node.disabled || node.readOnly) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 8) continue;
    list.push(node);
  }
  return list;
}

function formOf(node) {
  return node.form || node.closest('form') || node.parentElement;
}

function usernameInput(form, passwordNode) {
  const selector = 'input[autocomplete="username"], input[type="email"], input[name*="user" i], input[name*="email" i], input[id*="user" i], input[id*="email" i], input[type="text"]';
  const candidates = form.querySelectorAll(selector);
  for (const node of candidates) {
    if (node === passwordNode || node.type === 'password') continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 20) continue;
    return node;
  }
  return null;
}

function setValue(node, value) {
  if (!node || typeof value !== 'string' || !value) return;
  node.focus({ preventScroll: true });
  node.value = value;
  node.dispatchEvent(new Event('input', { bubbles: true }));
  node.dispatchEvent(new Event('change', { bubbles: true }));
  node.blur();
}

let filledOrigin = '';

async function fillLogins() {
  if (!/^https?:$/.test(location.protocol)) return;
  const fields = passwordInputs();
  if (!fields.length) return;
  if (filledOrigin === location.origin) return;
  filledOrigin = location.origin;
  let result = null;
  try {
    result = await ipcRenderer.invoke('vault:fill', { origin: location.origin, url: location.href });
  } catch (err) {
    return;
  }
  if (!result || !result.ok || !result.credential) return;
  const password = fields[0];
  if (password.value) return; // never overwrite what the user typed
  setValue(usernameInput(formOf(password), password), result.credential.username);
  setValue(password, result.credential.password);
}

function watchLoginForms() {
  if (!/^https?:$/.test(location.protocol)) return;

  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target;
      if (!form || form.nodeType !== 1) return;
      const fields = Array.from(form.querySelectorAll ? form.querySelectorAll('input[type="password"]') : []);
      if (!fields.length) return;
      const password = fields[0];
      if (!password.value) return;
      const user = usernameInput(form, password);
      ipcRenderer
        .invoke('vault:submit', {
          origin: location.origin,
          url: location.href,
          username: user ? user.value : '',
          password: password.value,
          signup: fields.length > 1,
        })
        .catch(() => {});
    },
    true
  );

  // Some sites submit without a form element: catch the Enter key in a field.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter') return;
      const node = event.target;
      if (!node || node.type !== 'password' || !node.value) return;
      const form = formOf(node);
      if (!form) return;
      const user = usernameInput(form, node);
      ipcRenderer
        .invoke('vault:submit', {
          origin: location.origin,
          url: location.href,
          username: user ? user.value : '',
          password: node.value,
          signup: form.querySelectorAll('input[type="password"]').length > 1,
        })
        .catch(() => {});
    },
    true
  );

  let attempts = 0;
  const tick = () => {
    fillLogins().catch(() => {});
    try {
      offerGeneratedPassword();
    } catch (err) {
      /* a page that fights the DOM must not break this script */
    }
    attempts += 1;
    if (attempts < LOGIN_MAX_ATTEMPTS) setTimeout(tick, 900);
  };
  setTimeout(tick, 500);
}


/* ---------- strong password offer on sign-up forms ----------
 * Two password fields in one form is a sign-up form. A small button next to the
 * first field fills both with a generated password, and only when the user
 * presses it.
 */
function offerGeneratedPassword() {
  if (!/^https?:$/.test(location.protocol)) return;
  const fields = passwordInputs();
  if (fields.length < 2) return;
  const form = formOf(fields[0]);
  if (!form || form.querySelector('[data-gb-generate]')) return;
  if (fields.some((field) => field.value)) return;

  const chip = document.createElement('button');
  chip.type = 'button';
  chip.dataset.gbGenerate = '1';
  chip.textContent = 'Use a strong password';
  chip.style.cssText =
    'margin:6px 0;padding:5px 10px;border-radius:8px;border:1px solid currentColor;' +
    'background:transparent;font:inherit;font-size:12px;cursor:pointer;opacity:.85';

  chip.addEventListener('click', async (event) => {
    event.preventDefault();
    let generated = null;
    try {
      generated = await ipcRenderer.invoke('vault:generate', { length: 20 });
    } catch (err) {
      return;
    }
    if (!generated || !generated.password) return;
    for (const field of passwordInputs()) setValue(field, generated.password);
    chip.remove();
  });

  if (fields[0].parentElement) fields[0].parentElement.insertBefore(chip, fields[0].nextSibling);
}


if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', watchLoginForms, { once: true });
} else {
  watchLoginForms();
}

/* ---------- page translation ----------
 * The text leaves the machine, so this only runs when the user asks for it.
 * Originals are kept here so "restore" is exact.
 */
const TRANSLATABLE_SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|SELECT|OPTION|CODE|PRE|svg|SVG)$/;
let translatedNodes = null;

function collectTextNodes() {
  const nodes = [];
  if (!document.body) return nodes;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim() || node.nodeValue.trim().length < 2) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (TRANSLATABLE_SKIP.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (parent.closest('[contenteditable="true"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let node = walker.nextNode();
  while (node && nodes.length < 500) {
    nodes.push(node);
    node = walker.nextNode();
  }
  return nodes;
}

async function translatePage() {
  if (translatedNodes) return { ok: true, already: true };
  const nodes = collectTextNodes();
  if (!nodes.length) return { ok: false, error: 'nothing' };
  const texts = nodes.map((node) => node.nodeValue.trim());
  let result = null;
  try {
    result = await ipcRenderer.invoke('translate:texts', { texts, url: location.href });
  } catch (err) {
    return { ok: false, error: 'unavailable' };
  }
  if (!result || !result.ok) return result || { ok: false, error: 'unavailable' };
  const applied = [];
  nodes.forEach((node, index) => {
    const value = result.translations[index];
    if (!value) return;
    applied.push({ node, original: node.nodeValue });
    const leading = node.nodeValue.match(/^\s*/)[0];
    const trailing = node.nodeValue.match(/\s*$/)[0];
    node.nodeValue = leading + value + trailing;
  });
  translatedNodes = applied;
  document.documentElement.dataset.gbTranslated = result.target || '';
  return { ok: true, count: applied.length, failures: result.failures || 0 };
}

function restorePage() {
  if (!translatedNodes) return { ok: false, error: 'nothing' };
  for (const item of translatedNodes) {
    try {
      item.node.nodeValue = item.original;
    } catch (err) {
      /* the node may be gone */
    }
  }
  translatedNodes = null;
  delete document.documentElement.dataset.gbTranslated;
  return { ok: true };
}

ipcRenderer.on('translate:command', (event, payload) => {
  const action = payload && payload.action;
  const reply = (result) => {
    ipcRenderer.invoke('translate:result', Object.assign({ action }, result)).catch(() => {});
  };
  if (action === 'restore') reply(restorePage());
  else translatePage().then(reply).catch(() => reply({ ok: false, error: 'unavailable' }));
});


/* ---------- reading aloud ----------
 * The machine's own voices, through the page's speech engine. Nothing is sent
 * anywhere, no service is involved. A machine with no voices reports zero, and
 * the right-click menu then leaves the entry out instead of offering a button
 * that would stay silent.
 */
function voices() {
  try {
    if (!window.speechSynthesis) return [];
    const list = window.speechSynthesis.getVoices();
    return Array.isArray(list) ? list : [];
  } catch (err) {
    return [];
  }
}

function reportSpeech(extra) {
  let count = 0;
  try {
    count = voices().length;
  } catch (err) {
    count = 0;
  }
  ipcRenderer.invoke('speech:state', Object.assign({ voices: count }, extra || {})).catch(() => {});
}

let currentUtterance = null;

function stopSpeaking() {
  try {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  } catch (err) {
    /* no speech engine on this machine */
  }
  currentUtterance = null;
  reportSpeech({ speaking: false });
}

function speak(text, lang) {
  if (!text) return { ok: false, error: 'nothing' };
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return { ok: false, error: 'no-speech' };
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const wanted = String(lang || document.documentElement.lang || 'en').toLowerCase();
    utterance.lang = wanted;
    const list = voices();
    const match =
      list.find((voice) => String(voice.lang || '').toLowerCase() === wanted) ||
      list.find((voice) => String(voice.lang || '').toLowerCase().indexOf(wanted.slice(0, 2)) === 0);
    if (match) utterance.voice = match;
    utterance.onend = () => {
      currentUtterance = null;
      reportSpeech({ speaking: false });
    };
    utterance.onerror = () => {
      currentUtterance = null;
      reportSpeech({ speaking: false });
    };
    currentUtterance = utterance;
    window.speechSynthesis.speak(utterance);
    reportSpeech({ speaking: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

ipcRenderer.on('speech:speak', (event, payload) => {
  speak(String((payload && payload.text) || '').slice(0, 6000), payload && payload.lang);
});

ipcRenderer.on('speech:stop', () => stopSpeaking());

/* ---------- translating a selection ----------
 * A small card near the selection. It lives in a shadow root, so the page's
 * own CSS cannot reach it and it cannot disturb the page's layout.
 */
let selectionCard = null;

function closeSelectionCard() {
  if (selectionCard && selectionCard.host && selectionCard.host.parentNode) {
    selectionCard.host.parentNode.removeChild(selectionCard.host);
  }
  selectionCard = null;
}

function selectionAnchorRect() {
  try {
    const selection = window.getSelection();
    if (selection && selection.rangeCount) {
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.width || rect.height)) return rect;
    }
  } catch (err) {
    /* no selection left, fall back to the middle of the screen */
  }
  return { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0, bottom: window.innerHeight / 2 };
}

function openSelectionCard(labels, dir) {
  closeSelectionCard();
  const host = document.createElement('div');
  host.setAttribute('data-gb-selection-card', '');
  Object.assign(host.style, {
    position: 'fixed',
    zIndex: '2147483647',
    inset: '0',
    width: '0',
    height: '0',
    margin: '0',
    padding: '0',
    border: '0',
    pointerEvents: 'none',
  });
  const shadow = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host;
  const card = document.createElement('div');
  const accent = tokens['--accent'] || '#3DDC97';
  const surface = tokens['--surface'] || '#151A21';
  const border = tokens['--border'] || '#2A3441';
  const text = tokens['--text'] || '#E8EDF4';
  const muted = tokens['--muted'] || '#9AA7B8';
  Object.assign(card.style, {
    position: 'absolute',
    pointerEvents: 'auto',
    maxWidth: '360px',
    minWidth: '220px',
    padding: '12px 14px',
    borderRadius: '12px',
    border: '1px solid ' + border,
    background: surface,
    color: text,
    font: '14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif',
    boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
    direction: dir === 'rtl' ? 'rtl' : 'ltr',
    textAlign: dir === 'rtl' ? 'right' : 'left',
  });

  const head = document.createElement('div');
  Object.assign(head.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    marginBottom: '6px',
  });
  const title = document.createElement('span');
  title.textContent = labels.title || '';
  Object.assign(title.style, { color: muted, fontSize: '12px', letterSpacing: '0.02em' });
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '\u00d7';
  close.setAttribute('aria-label', labels.close || 'close');
  Object.assign(close.style, {
    border: '0',
    background: 'transparent',
    color: muted,
    fontSize: '18px',
    lineHeight: '1',
    cursor: 'pointer',
    padding: '0 2px',
  });
  close.addEventListener('click', () => closeSelectionCard());
  head.appendChild(title);
  head.appendChild(close);

  const body = document.createElement('div');
  body.textContent = labels.loading || '...';
  Object.assign(body.style, { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '240px', overflow: 'auto' });

  const foot = document.createElement('div');
  Object.assign(foot.style, { display: 'flex', justifyContent: 'flex-end', marginTop: '8px' });
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = labels.copy || 'copy';
  Object.assign(copy.style, {
    border: '1px solid ' + border,
    background: 'transparent',
    color: accent,
    borderRadius: '8px',
    padding: '3px 10px',
    font: 'inherit',
    cursor: 'pointer',
  });
  copy.addEventListener('click', () => {
    try {
      navigator.clipboard.writeText(body.textContent || '');
      copy.textContent = labels.copied || copy.textContent;
    } catch (err) {
      /* the clipboard may be blocked; the text is still on screen */
    }
  });
  foot.appendChild(copy);

  card.appendChild(head);
  card.appendChild(body);
  card.appendChild(foot);
  shadow.appendChild(card);

  const rect = selectionAnchorRect();
  const width = 360;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
  let top = rect.bottom + 10;
  if (top > window.innerHeight - 160) top = Math.max(12, rect.top - 170);
  card.style.left = Math.round(left) + 'px';
  card.style.top = Math.round(top) + 'px';

  (document.body || document.documentElement).appendChild(host);
  selectionCard = { host, body };
  return { body };
}

document.addEventListener(
  'keydown',
  (event) => {
    if (event.key === 'Escape') closeSelectionCard();
  },
  true
);

ipcRenderer.on('selection:translate', async (event, payload) => {
  const text = String((payload && payload.text) || '').slice(0, 1200);
  if (!text) return;
  const labels = (payload && payload.labels) || {};
  const card = openSelectionCard(labels, payload && payload.dir);
  let result = null;
  try {
    result = await ipcRenderer.invoke('translate:texts', { texts: [text], url: location.href });
  } catch (err) {
    result = null;
  }
  const translated = result && result.ok && result.translations && result.translations[0];
  card.body.textContent = translated || labels.failed || '';
  if (!translated) card.body.style.color = tokens['--danger'] || '#F0806A';
});

/* ---------- reader mode ----------
 * The article is taken from this page's own DOM: the densest block of
 * paragraphs, its title, its main image. Nothing is loaded from a third party.
 * The reader is an overlay, so the page underneath stays untouched and closing
 * it returns exactly where the reader was opened.
 */
const READER_MIN_SCORE = 600;
let readerOpen = false;
let readerNode = null;
let readerSettings = { fontSize: 19, width: 'normal', theme: 'auto' };

function textLength(node) {
  return (node.innerText || '').trim().length;
}

function scoreCandidate(node) {
  if (!node || !node.querySelectorAll) return 0;
  const paragraphs = node.querySelectorAll('p');
  if (paragraphs.length < 3) return 0;
  let score = 0;
  for (const paragraph of paragraphs) score += Math.min(600, textLength(paragraph));
  score += Math.min(400, node.querySelectorAll('h2, h3').length * 40);
  const links = node.querySelectorAll('a').length;
  const text = textLength(node) || 1;
  const linkDensity = links / (text / 100);
  return score / (1 + linkDensity);
}

function findArticle() {
  const preferred = document.querySelector('article, [itemprop="articleBody"], .article-body, .post-content, .entry-content, main');
  if (preferred && scoreCandidate(preferred) >= READER_MIN_SCORE) return preferred;
  let best = null;
  let bestScore = 0;
  for (const node of document.querySelectorAll('div, section, article, main')) {
    const score = scoreCandidate(node);
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return bestScore >= READER_MIN_SCORE ? best : null;
}

function articleTitle(article) {
  const heading = article.querySelector('h1') || document.querySelector('h1');
  const title = (heading && heading.innerText) || document.title || '';
  return title.trim().slice(0, 300);
}

function mainImage(article) {
  const candidates = [article.querySelector('img'), document.querySelector('meta[property="og:image"]')];
  const og = document.querySelector('meta[property="og:image"]');
  if (og && og.content) return og.content;
  const img = candidates.find((node) => node && (node.src || node.getAttribute));
  return img ? img.src || img.getAttribute('src') || '' : '';
}

function readerAvailable() {
  return !!findArticle();
}

function closeReader() {
  if (readerNode && readerNode.parentNode) readerNode.parentNode.removeChild(readerNode);
  readerNode = null;
  readerOpen = false;
  document.documentElement.style.overflow = '';
  ipcRenderer.invoke('reader:state', { open: false, available: readerAvailable() }).catch(() => {});
}

function applyReaderSettings(root) {
  root.style.setProperty('--gb-reader-size', readerSettings.fontSize + 'px');
  root.dataset.width = readerSettings.width;
  const dark = readerSettings.theme === 'dark'
    || (readerSettings.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
}

function openReader() {
  const article = findArticle();
  if (!article) return false;
  const clone = article.cloneNode(true);
  for (const junk of clone.querySelectorAll('script, style, iframe, form, nav, aside, footer, button, [aria-hidden="true"]')) {
    junk.remove();
  }
  // The reader draws its own title, so the article's heading would repeat it.
  for (const heading of clone.querySelectorAll('h1')) heading.remove();

  const root = document.createElement('div');
  root.id = 'gb-reader-root';
  root.style.cssText =
    'position:fixed;inset:0;z-index:2147483646;overflow:auto;background:#ffffff;color:#14181f;' +
    'font-family:Georgia,"Noto Naskh Arabic",serif;line-height:1.65;';

  const bar = document.createElement('div');
  bar.style.cssText =
    'position:sticky;top:0;display:flex;gap:8px;align-items:center;padding:10px 16px;' +
    'background:inherit;border-bottom:1px solid rgba(128,128,128,.28);font:13px/1.2 system-ui,sans-serif;';

  const label = document.createElement('span');
  label.style.cssText = 'flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.75';
  label.textContent = location.href;

  const mk = (text, title, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = title;
    button.style.cssText =
      'font:inherit;padding:4px 9px;border-radius:7px;border:1px solid rgba(128,128,128,.4);' +
      'background:transparent;color:inherit;cursor:pointer';
    button.addEventListener('click', onClick);
    return button;
  };

  bar.append(
    label,
    mk('A-', 'Smaller text', () => {
      readerSettings.fontSize = Math.max(14, readerSettings.fontSize - 1);
      applyReaderSettings(root);
    }),
    mk('A+', 'Larger text', () => {
      readerSettings.fontSize = Math.min(30, readerSettings.fontSize + 1);
      applyReaderSettings(root);
    }),
    mk('↔', 'Width', () => {
      const order = ['narrow', 'normal', 'wide'];
      readerSettings.width = order[(order.indexOf(readerSettings.width) + 1) % order.length];
      applyReaderSettings(root);
    }),
    mk('◐', 'Light or dark', () => {
      readerSettings.theme = readerSettings.theme === 'dark' ? 'light' : 'dark';
      applyReaderSettings(root);
    }),
    mk('✕', 'Back to the page', closeReader)
  );

  const body = document.createElement('div');
  body.style.cssText = 'margin:0 auto;padding:28px 22px 80px;';
  const heading = document.createElement('h1');
  heading.textContent = articleTitle(article);
  heading.style.cssText = 'font-size:1.7em;line-height:1.25;margin:0 0 6px;';
  const source = document.createElement('div');
  source.style.cssText = 'font:12.5px/1.4 system-ui,sans-serif;opacity:.6;margin-bottom:18px;';
  source.textContent = location.hostname;
  body.append(heading, source);

  const image = mainImage(article);
  if (image) {
    const figure = document.createElement('img');
    figure.src = image;
    figure.alt = '';
    figure.style.cssText = 'max-width:100%;height:auto;border-radius:10px;margin:0 0 18px;display:block;';
    body.append(figure);
  }
  body.append(clone);

  root.append(bar, body);
  document.documentElement.style.overflow = 'hidden';
  document.body.append(root);

  const widths = { narrow: '34rem', normal: '42rem', wide: '54rem' };
  body.style.maxWidth = widths[readerSettings.width] || widths.normal;
  applyReaderSettings(root);
  readerNode = root;
  readerOpen = true;
  ipcRenderer.invoke('reader:state', { open: true, available: true }).catch(() => {});
  return true;
}

ipcRenderer.on('reader:command', (event, payload) => {
  const action = payload && payload.action;
  if (action === 'close' || (action === 'toggle' && readerOpen)) {
    closeReader();
    return;
  }
  if (action === 'toggle' || action === 'open') openReader();
  if (payload && payload.settings) {
    readerSettings = Object.assign(readerSettings, payload.settings);
    if (readerNode) applyReaderSettings(readerNode);
  }
});

// Report whether this page looks like an article, shortly after it settles.
let readerProbe = 0;
const probeReader = () => {
  readerProbe += 1;
  if (readerProbe > 6) return;
  const available = readerAvailable();
  ipcRenderer.invoke('reader:state', { open: readerOpen, available }).catch(() => {});
  setTimeout(probeReader, 1200);
};
setTimeout(probeReader, 1500);

/* ---------- the loading mark ----------
 *
 * While a page is on its way, the G draws itself instead of a spinner, and the
 * way it moves is the only thing that says which part of the wait it is:
 *
 *   preparing  the arc draws itself in and out, unhurried: the browser is
 *              getting ready, nothing is on the wire yet
 *   connecting the same arc, thinner and sweeping round: waiting on the network
 *   loading    the arc closes in with the red bar breathing: the page is here
 *              and is being assembled
 *   failed     everything stops where it is, dimmed
 *
 * No text, no percentage, no timer that fills anything. It appears only if the
 * load is still going after a moment, so a fast page never sees it, and it
 * leaves at once when the load ends.
 */

const LOAD_CSS = `
#gb-load { position: fixed !important; top: 0 !important; left: 0 !important;
  width: 100vw !important; height: 100vh !important; margin: 0 !important;
  z-index: 2147483646; display: grid; place-items: center;
  background: rgba(10, 12, 16, 0.55); opacity: 0; pointer-events: none;
  transition: opacity 160ms ease-out; }
#gb-load[data-on="1"] { opacity: 1; }
#gb-load svg { width: 68px; height: 68px; overflow: visible; }
#gb-load .gb-ring { fill: none; stroke: #ffffff; stroke-width: 30; stroke-linecap: butt; }
#gb-load .gb-bar { fill: none; stroke: #D9432B; stroke-width: 30; stroke-linecap: butt; }
#gb-load[data-phase="preparing"] .gb-ring { animation: gb-draw 1.7s ease-in-out infinite alternate; }
#gb-load[data-phase="preparing"] .gb-bar { opacity: 0.25; }
#gb-load[data-phase="connecting"] .gb-ring { stroke-width: 22; animation: gb-sweep 1.15s linear infinite; }
#gb-load[data-phase="connecting"] .gb-bar { opacity: 0.15; }
#gb-load[data-phase="loading"] .gb-ring { animation: gb-close 0.95s ease-in-out infinite; }
#gb-load[data-phase="loading"] .gb-bar { animation: gb-breathe 1.3s ease-in-out infinite; }
#gb-load[data-phase="failed"] { opacity: 0; }
@keyframes gb-draw {
  from { stroke-dasharray: 20 120; stroke-dashoffset: 0; }
  to { stroke-dasharray: 92 120; stroke-dashoffset: -14; }
}
@keyframes gb-sweep {
  from { stroke-dasharray: 34 120; stroke-dashoffset: 0; }
  to { stroke-dasharray: 34 120; stroke-dashoffset: -154; }
}
@keyframes gb-close {
  0% { stroke-dasharray: 62 120; stroke-dashoffset: 0; }
  50% { stroke-dasharray: 104 120; stroke-dashoffset: -10; }
  100% { stroke-dasharray: 62 120; stroke-dashoffset: -20; }
}
@keyframes gb-breathe {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  #gb-load .gb-ring, #gb-load .gb-bar { animation: none !important; }
  #gb-load .gb-ring { stroke-dasharray: 78 120; }
}
`;

const LOAD_SVG =
  '<svg viewBox="0 0 256 256" aria-hidden="true" focusable="false">' +
  '<path class="gb-bar" pathLength="120" d="M 152,128 H 214"/>' +
  '<path class="gb-ring" pathLength="120" d="M 214,128 A 86,86 0 0 1 85,202.48 M 60.23,180.95 A 86,86 0 0 1 154.58,46.21"/>' +
  '</svg>';

let loadNode = null;
let loadTimer = 0;
let loadPhase = '';

function mountLoadMark() {
  if (loadNode || !document.documentElement) return;
  const style = document.createElement('style');
  style.textContent = LOAD_CSS;
  const node = document.createElement('div');
  node.id = 'gb-load';
  node.setAttribute('aria-hidden', 'true');
  node.dataset.phase = loadPhase || 'preparing';
  node.innerHTML = LOAD_SVG;
  document.documentElement.appendChild(style);
  document.documentElement.appendChild(node);
  loadNode = node;
  requestAnimationFrame(() => {
    if (loadNode) loadNode.dataset.on = '1';
  });
}

let loadDroppedAt = 0;

function dropLoadMark() {
  clearTimeout(loadTimer);
  loadTimer = 0;
  const node = loadNode;
  loadNode = null;
  loadDroppedAt = Date.now();
  if (!node) return;
  node.dataset.on = '0';
  setTimeout(() => {
    if (node.parentNode) node.parentNode.removeChild(node);
    const style = node.previousSibling;
    if (style && style.tagName === 'STYLE') style.remove();
  }, 180);
}

function setLoadPhase(phase) {
  loadPhase = phase;
  // 'done' is the browser saying the tab is no longer loading. It is the only
  // end signal that always arrives: a page can finish with a subresource still
  // hanging (a long poll, a stuck image), and then its own load event never
  // fires. 'failed' ends it too.
  if (phase === 'failed' || phase === 'done' || !phase) {
    dropLoadMark();
    return;
  }
  if (loadNode) {
    loadNode.dataset.phase = phase;
    return;
  }
  // A load that finishes quickly never shows anything at all.
  if (!loadTimer) {
    loadTimer = setTimeout(() => {
      loadTimer = 0;
      if (loadPhase && loadPhase !== 'failed') mountLoadMark();
    }, 260);
  }
}

// The page knows when it is done, so it puts the mark away itself: no message
// can hide a load that is still running, and a load that ends takes it away at
// once.
try {
  if (document.readyState === 'complete') {
    // Already done before this ran: nothing to show.
  } else {
    window.addEventListener('load', dropLoadMark, { once: true });
    window.addEventListener('pageshow', dropLoadMark, { once: true });
    document.addEventListener('DOMContentLoaded', () => {
      if (loadNode) loadNode.dataset.phase = 'loading';
    });
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'complete') dropLoadMark();
    });
  }
} catch (err) {
  /* no document: nothing to show */
}

// The start page owns the opening moment with its own assembly, so the loading
// mark stays out of its way.
const IS_START_PAGE = /\/start\/index\.html$/.test(location.pathname);

try {
  if (IS_START_PAGE) throw new Error('start page');
  ipcRenderer.on('tab:phase', (_event, payload) => {
    if (payload && payload.phase) setLoadPhase(String(payload.phase));
  });
} catch (err) {
  /* no bridge: the page simply shows nothing extra */
}
