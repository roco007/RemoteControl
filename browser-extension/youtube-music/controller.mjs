import { readMusicPage, navigateMusicPage } from './page-playback.mjs';
import { controlMusicPage } from './page-controls.mjs';
import { controlYouTubePage } from './page-youtube-controls.mjs';
import { readYouTubePage, navigateYouTubePage } from './page-youtube.mjs';
const ORIGINS = { music: 'https://music.youtube.com', youtube: 'https://www.youtube.com' };
const validService = value => value === 'music' || value === 'youtube';
const MAX_LEDGER = 128;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODES = new Set(['invalid_request', 'expired', 'not_ready', 'ambiguous', 'not_found', 'stale_binding',
  'wrong_tab', 'pending_navigation', 'navigation_failed', 'unavailable', 'unknown', 'no_next', 'no_previous']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const validID = value => typeof value === 'string' && value.length === 36 && ID.test(value);
// Chrome's document identity is base::UnguessableToken (32 hex), not a UUID.
const validDocumentID = value => typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value) && !/^0+$/.test(value);
const positiveID = value => Number.isSafeInteger(value) && value >= 0;
const CONTROLS = ['play', 'pause', 'next', 'previous', 'volume_up', 'volume_down', 'mute', 'unmute', 'set_volume'];
const CONTROL_PHASES = new Set(['control_context', 'control_value', 'control_bar', 'control_api', 'control_api_video_data',
  'control_movie_video_data', 'control_identity', 'control_state_api', 'control_state', 'control_method',
  'control_volume_api', 'control_volume', 'control_muted_api', 'control_muted', 'control_changed', 'control_exception']);
const volumeLevel = value => Number.isInteger(value) && value >= 0 && value <= 100;
const videoID = value => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
function serviceURL(value, service) {
  if (!validService(service)) return false;
  const origin = ORIGINS[service];
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith(`${origin}/`) || /[\u0000-\u0020\u007f]/u.test(value)) return false;
  try { const url = new URL(value); return url.origin === origin && !url.username && !url.password && url.href === value; }
  catch { return false; }
}
export function validWatchURL(value, service = 'music') {
  if (!serviceURL(value, service) || value.includes('#')) return false;
  const url = new URL(value);
  if (url.pathname !== '/watch') return false;
  const values = new Map();
  for (const [key, item] of url.searchParams) {
    if (!['v', 'list', 't', 'start', 'index', 'autoplay'].includes(key) || values.has(key)) return false;
    values.set(key, item);
  }
  if (!values.has('v') && !values.has('list')) return false;
  for (const [key, item] of values) {
    if (/[\u0000-\u0020\u007f]/u.test(item)) return false;
    if (key === 'v' && (item.length !== 11 || !/^[A-Za-z0-9_-]+$/.test(item))) return false;
    if (key === 'list' && (item.length < 1 || item.length > 256 || !/^[A-Za-z0-9_-]+$/.test(item))) return false;
    if (key === 'autoplay' && item !== '1') return false;
    if (['t', 'start', 'index'].includes(key)) {
      if (!item || item.length > 32) return false;
      if (key === 't' ? !/^(?:[0-9]+|(?:[0-9]+h)?(?:[0-9]+m)?(?:[0-9]+s)?)$/.test(item) : !/^[0-9]+$/.test(item)) return false;
    }
  }
  return true;
}
// YouTube can add playlist/radio parameters or remove autoplay after commit.
// Match only the requested media identity, never a different video or origin.
function sameMedia(actual, requested, service) {
  if (!serviceURL(actual, service) || !validWatchURL(requested, service)) return false;
  const page = new URL(actual), target = new URL(requested);
  if (page.pathname !== '/watch') return false;
  if (page.searchParams.getAll('v').length > 1 || page.searchParams.getAll('list').length > 1) return false;
  const video = target.searchParams.get('v');
  if (video !== null) return page.searchParams.get('v') === video &&
    (service !== 'youtube' || !target.searchParams.has('list') || page.searchParams.get('list') === target.searchParams.get('list'));
  return page.searchParams.get('list') === target.searchParams.get('list');
}
function validRequest(value, service) {
  if (!object(value) || !validID(value.id) || value.kind !== 'request' || !['inspect', 'navigate', 'navigateBackground', 'playbackStatus', 'minimizeWindow', 'playerControl', 'controlStatus'].includes(value.operation)
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0) return false;
  if (Object.hasOwn(value, 'service') && value.service !== service) return false;
  if (service === 'youtube' && value.operation === 'navigate') return false;
  const keys = ['kind', 'id', 'operation', 'expiresAt', 'service'];
  if (['playbackStatus', 'minimizeWindow'].includes(value.operation)) keys.push('navigationID');
  if (value.operation === 'controlStatus') keys.push('controlID');
  if (value.operation === 'playerControl') keys.push('control', 'value');
  if (['navigate', 'navigateBackground'].includes(value.operation)) keys.push('expectedURL', 'url');
  if (['minimizeWindow', 'playerControl'].includes(value.operation)) keys.push('expectedURL');
  if (['navigateBackground', 'minimizeWindow', 'playerControl'].includes(value.operation)) keys.push('expectedTabID', 'expectedWindowID');
  if (!Object.keys(value).every(key => keys.includes(key))) return false;
  if (value.operation === 'inspect') return true;
  if (value.operation === 'playbackStatus') return validID(value.navigationID);
  if (value.operation === 'controlStatus') return validID(value.controlID);
  if (!serviceURL(value.expectedURL, service)) return false;
  if (value.operation === 'minimizeWindow') return validID(value.navigationID) && positiveID(value.expectedTabID) && positiveID(value.expectedWindowID);
  if (value.operation === 'playerControl') return positiveID(value.expectedTabID) && positiveID(value.expectedWindowID) && (service === 'youtube' ? ['next', 'previous'] : CONTROLS).includes(value.control) &&
    (value.control === 'set_volume' ? volumeLevel(value.value) : value.value === undefined);
  // Keep old stored list-only URLs readable, but never admit a new YouTube
  // dispatch without a concrete starting video. resolve_url can return v empty.
  return validWatchURL(value.url, service) && (service !== 'youtube' || new URL(value.url).searchParams.has('v')) && (value.operation !== 'navigateBackground' ||
    (positiveID(value.expectedTabID) && positiveID(value.expectedWindowID)));
}
class Rejection extends Error { constructor(code, phase) { super(code); this.code = code; this.phase = phase; } }
const reject = (code, phase) => { throw new Rejection(code, phase); };
const reply = (id, details) => ({ kind: 'reply', id, ...details });
const failed = (id, code, phase) => reply(id, { ok: false, code: CODES.has(code) ? code : 'unavailable',
  ...(CONTROL_PHASES.has(phase) ? { phase } : {}) });
const fingerprint = request => JSON.stringify([request.operation, request.expectedURL ?? null, request.url ?? null, request.expiresAt,
  request.expectedTabID ?? null, request.expectedWindowID ?? null, request.navigationID ?? null,
  request.controlID ?? null, request.control ?? null, request.value ?? null,
  ...(Object.hasOwn(request, 'service') ? [request.service] : [])]);
function validPlayback(value, service) {
  return value === undefined || value === null || (object(value) && validID(value.id) && validDocumentID(value.documentID) &&
    positiveID(value.tabID) && positiveID(value.windowID) && validWatchURL(value.url, service) &&
    (value.sourceURL === undefined || serviceURL(value.sourceURL, service)) &&
    Number.isSafeInteger(value.until) && typeof value.accepted === 'boolean' && typeof value.confirmed === 'boolean');
}
function validControl(value, service) {
  return value === undefined || value === null || (object(value) && validID(value.id) && validDocumentID(value.documentID) &&
    positiveID(value.tabID) && positiveID(value.windowID) && serviceURL(value.url, service) && videoID(value.initialVideoID) &&
    (service === 'youtube' ? ['next', 'previous'] : CONTROLS).includes(value.control) && Number.isSafeInteger(value.until) && typeof value.accepted === 'boolean' && typeof value.confirmed === 'boolean' &&
    (['volume_up', 'volume_down', 'set_volume'].includes(value.control) ? volumeLevel(value.expectedVolume) : value.expectedVolume === undefined) &&
    (['mute', 'unmute'].includes(value.control) ? value.expectedMuted === (value.control === 'mute') : value.expectedMuted === undefined) &&
    (value.expectedVideoID === undefined ? service === 'music' : ((service === 'youtube' || value.control === 'previous') && videoID(value.expectedVideoID) && value.expectedVideoID !== value.initialVideoID)) &&
    (value.expectedPlaylistID === undefined || (service === 'youtube' && typeof value.expectedPlaylistID === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value.expectedPlaylistID))));
}
function validState(value, service) {
  return object(value) && value.version === 1 && validPlayback(value.playback, service) &&
    validControl(value.control, service) && Array.isArray(value.ledger) && value.ledger.length <= MAX_LEDGER &&
    value.ledger.every(entry => object(entry) && validID(entry.id) && typeof entry.fingerprint === 'string' &&
      entry.fingerprint.length <= 9000 && Number.isSafeInteger(entry.expiresAt) &&
      (entry.reply === null || (object(entry.reply) && entry.reply.kind === 'reply' && validID(entry.reply.id) && typeof entry.reply.ok === 'boolean'))) &&
    (value.binding === null || (object(value.binding) && positiveID(value.binding.tabID) && positiveID(value.binding.windowID) &&
      (value.binding.pending === null || (object(value.binding.pending) && validID(value.binding.pending.id) && validWatchURL(value.binding.pending.url, service) &&
        (value.binding.pending.accepted === undefined || typeof value.binding.pending.accepted === 'boolean')))));
}

/** One origin, app binding and durable operation ledger per service. */
function createServiceController(chrome, service, { now = Date.now, timeoutMs = 2500 } = {}) {
  const ORIGIN = ORIGINS[service];
  const SESSION_KEY = service === 'music' ? 'remoteMacMusicSessionV1' : 'remoteMacYouTubeSessionV1';
  const musicURL = value => serviceURL(value, service);
  const readPage = service === 'music' ? readMusicPage : readYouTubePage;
  const navigatePage = service === 'music' ? navigateMusicPage : navigateYouTubePage;
  const controlPage = service === 'music' ? controlMusicPage : controlYouTubePage;
  let state;
  let loading;
  let queue = Promise.resolve();
  const persist = () => chrome.storage.session.set({ [SESSION_KEY]: structuredClone(state) });
  async function load() {
    if (state) return;
    loading ??= chrome.storage.session.get(SESSION_KEY).then(values => {
      const saved = values[SESSION_KEY];
      if (saved !== undefined && !validState(saved, service)) reject('unavailable');
      state = saved ?? { version: 1, binding: null, ledger: [] };
    });
    try { await loading; } catch (error) { loading = null; throw error; }
  }
  function live(context) {
    if (!context.live || now() >= context.until) reject('expired');
    if (!context.isActive()) reject('not_ready');
  }
  async function save(context) { live(context); await persist(); live(context); }
  async function appTabs(context) {
    live(context);
    const tabs = await chrome.tabs.query({ windowType: 'app', url: `${ORIGIN}/*` });
    live(context);
    if (!Array.isArray(tabs) || tabs.length > 256) reject('unavailable');
    return tabs.filter(tab => positiveID(tab.id) && positiveID(tab.windowId) && tab.incognito === false && musicURL(tab.url));
  }
  async function validateTabState(tabID, windowID, context) {
    live(context);
    const tab = await chrome.tabs.get(tabID);
    live(context);
    if (!tab || tab.id !== tabID || tab.windowId !== windowID || tab.incognito !== false || !musicURL(tab.url)) reject('stale_binding');
    const window = await chrome.windows.get(windowID);
    live(context);
    if (!window || window.id !== windowID || window.type !== 'app' || window.incognito !== false) reject('wrong_tab');
    const fresh = await chrome.tabs.get(tabID);
    live(context);
    if (!fresh || fresh.id !== tabID || fresh.windowId !== windowID || fresh.incognito !== false || !musicURL(fresh.url)) reject('stale_binding');
    return { tab: fresh, window };
  }
  async function validateTab(tabID, windowID, context) {
    return (await validateTabState(tabID, windowID, context)).tab;
  }
  async function settlePending(tab, context, expectedURL) {
    const pending = state.binding?.pending;
    if (!pending) return;
    const targetCommitted = sameMedia(tab.url, pending.url, service);
    // A known accepted update may be followed by an explicit native search or
    // manual page change. A fresh exact expectedURL authorizes that current page.
    // Uncertain updates retain the stronger requested-media barrier.
    const freshPage = pending.accepted === true && expectedURL !== undefined && tab.url === expectedURL;
    if ((targetCommitted || freshPage) && !tab.pendingUrl && tab.status === 'complete') {
      live(context); state.binding.pending = null; await save(context);
    } else { reject('pending_navigation'); }
  }
  async function inspect(context) {
    const tabs = await appTabs(context);
    if (tabs.length === 0 && state.binding) { live(context); state.binding = null; state.playback = null; state.control = null; await save(context); }
    if (tabs.length > 1 && state.binding) {
      const bound = await validateTab(state.binding.tabID, state.binding.windowID, context);
      return { ok: true, tabCount: tabs.length, tabID: bound.id, windowID: bound.windowId, url: bound.url, bound: true,
        loaded: await musicLoaded(bound, context) };
    }
    if (tabs.length !== 1) return { ok: true, tabCount: tabs.length };
    const tab = await validateTab(tabs[0].id, tabs[0].windowId, context);
    if (state.binding?.tabID === tab.id && state.binding.windowID === tab.windowId &&
        state.binding.pending && sameMedia(tab.url, state.binding.pending.url, service) && !tab.pendingUrl && tab.status === 'complete') await settlePending(tab, context);
    return { ok: true, tabCount: 1, tabID: tab.id, windowID: tab.windowId, url: tab.url, loaded: await musicLoaded(tab, context) };
  }
  async function script(context, tabID, documentID, func, args) {
    live(context);
    if (typeof chrome.scripting?.executeScript !== 'function') reject('unavailable');
    const result = await chrome.scripting.executeScript({ target: documentID ? { tabId: tabID, documentIds: [documentID] } : { tabId: tabID, frameIds: [0] },
      world: 'MAIN', func, args: [args] });
    live(context);
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.frameId !== 0 || !validDocumentID(result[0]?.documentId) ||
        (documentID && result[0].documentId !== documentID) || !object(result[0].result)) reject('unavailable');
    return result[0];
  }
  const tabLoaded = tab => tab.status === 'complete' && !tab.pendingUrl && tab.frozen !== true && tab.discarded !== true;
  async function musicLoaded(tab, context) {
    if (!tabLoaded(tab)) return false;
    const page = (await script(context, tab.id, null, readPage, { expectedURL: tab.url, expiresAt: context.until })).result;
    const fresh = await validateTab(tab.id, tab.windowId, context);
    if (fresh.url !== tab.url || (page.ok === true && page.url !== tab.url)) reject('stale_binding');
    return tabLoaded(fresh) && page.ok === true && (service === 'music' || page.shellReady === true);
  }
  function endpoint(url) {
    const parts = new URL(url).searchParams, value = {};
    if (parts.has('v')) value.videoID = parts.get('v');
    if (parts.has('list')) value.playlistID = parts.get('list');
    const bounded = n => { if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) reject('invalid_request'); return n; };
    if (parts.has('start')) value.startTimeSeconds = bounded(Number(parts.get('start')));
    else if (parts.has('t')) {
      const time = parts.get('t');
      if (/^[0-9]+$/.test(time)) value.startTimeSeconds = bounded(Number(time));
      else { const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(time);
        if (!match) reject('invalid_request'); value.startTimeSeconds = bounded(Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)); }
    }
    if (parts.has('index')) value.index = bounded(Number(parts.get('index')));
    return value;
  }
  async function playbackStatus(request, context) {
    const playback = state.playback;
    if (!playback || playback.id.toLowerCase() !== request.navigationID.toLowerCase() || now() >= playback.until ||
        state.binding?.tabID !== playback.tabID || state.binding?.windowID !== playback.windowID) reject('stale_binding');
    const pending = tab => !!tab.pendingUrl || tab.status === 'loading';
    const ownPending = tab => service === 'youtube' && playback.accepted === true &&
      (tab.url === playback.sourceURL || sameMedia(tab.url, playback.url, service)) &&
      (!tab.pendingUrl || sameMedia(tab.pendingUrl, playback.url, service));
    const tab = await validateTab(playback.tabID, playback.windowID, context);
    const wasPending = pending(tab);
    if (wasPending && !ownPending(tab)) reject('pending_navigation');
    const observation = await script(context, tab.id, playback.documentID, readPage, { expiresAt: context.until });
    const page = observation.result;
    const fresh = await validateTab(playback.tabID, playback.windowID, context);
    if ((wasPending || pending(fresh)) && !ownPending(fresh)) reject('pending_navigation');
    if (wasPending || pending(fresh)) {
      // Only an accepted YouTube navigation may wait through Chrome's transient
      // loading state. The script above must still execute in the original
      // document; a reload/replacement cannot be followed or replayed.
      if (page.ok !== true && page.ok !== false) reject('unavailable');
      if (page.ok === true && (!musicURL(page.url) || page.url !== fresh.url)) reject('stale_binding');
      return { ok: true, tabID: fresh.id, windowID: fresh.windowId, documentID: playback.documentID,
        url: fresh.url, ready: false, playing: false };
    }
    if (page.ok !== true || !musicURL(page.url)) reject('unavailable');
    if (fresh.url !== page.url) reject('stale_binding');
    const target = endpoint(playback.url);
    const videoID = typeof page.videoID === 'string' && /^[A-Za-z0-9_-]{11}$/.test(page.videoID) ? page.videoID : undefined;
    const playlistID = typeof page.playlistID === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(page.playlistID) ? page.playlistID : undefined;
    const ready = !!videoID && (target.videoID ? videoID === target.videoID : playlistID === target.playlistID) &&
      (service !== 'youtube' || !target.playlistID || playlistID === target.playlistID);
    const playing = ready && page.playerState === 1 && page.mediaPlaying === true;
    if (ready && !playback.confirmed) { live(context); playback.confirmed = true; await save(context); }
    const result = { ok: true, tabID: tab.id, windowID: tab.windowId, documentID: playback.documentID, url: page.url, ready, playing };
    if (videoID) result.videoID = videoID;
    if (playlistID) result.playlistID = playlistID;
    if (typeof page.positionSeconds === 'number' && Number.isFinite(page.positionSeconds) && page.positionSeconds >= 0) result.positionSeconds = page.positionSeconds;
    return result;
  }
  async function minimizeWindow(request, context) {
    const playback = state.playback;
    if (!playback || playback.id.toLowerCase() !== request.navigationID.toLowerCase() ||
        !playback.accepted || !playback.confirmed || playback.tabID !== request.expectedTabID ||
        playback.windowID !== request.expectedWindowID) reject('stale_binding');
    const proof = await playbackStatus(request, context);
    if (proof.url !== request.expectedURL) reject('stale_binding');
    if (!proof.ready || !proof.playing) reject('not_ready');
    async function exactWindow() {
      live(context);
      const window = await chrome.windows.get(playback.windowID);
      live(context);
      if (!window || window.id !== playback.windowID || window.type !== 'app' || window.incognito !== false) reject('wrong_tab');
      const fresh = await validateTabState(playback.tabID, playback.windowID, context);
      const tab = fresh.tab;
      if (tab.url !== request.expectedURL) reject('stale_binding');
      if (!tabLoaded(tab)) reject('pending_navigation');
      return fresh.window;
    }
    const current = await exactWindow();
    if (current.state !== 'minimized') {
      live(context);
      context.effectStarted = true;
      // State only: never activate, resize, create, close, or navigate a window.
      await chrome.windows.update(playback.windowID, { state: 'minimized' });
      live(context);
    }
    // macOS applies miniaturization through asynchronous Mojo and reports its
    // cached state until windowDidMiniaturize. Only observation is repeated.
    while ((await exactWindow()).state !== 'minimized') {
      live(context);
      await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(0, context.until - now()))));
      live(context);
    }
    return { ok: true, tabID: playback.tabID, windowID: playback.windowID, minimized: true };
  }
  async function controlStatus(request, context) {
    const control = state.control;
    if (!control || control.id.toLowerCase() !== request.controlID.toLowerCase() || now() >= control.until ||
        state.binding?.tabID !== control.tabID || state.binding?.windowID !== control.windowID) reject('stale_binding');
    const targetURL = videoID(control.expectedVideoID) ? `${ORIGIN}/watch?v=${control.expectedVideoID}${control.expectedPlaylistID ? `&list=${control.expectedPlaylistID}` : ''}` : undefined;
    const pending = tab => !!tab.pendingUrl || tab.status === 'loading';
    const ownPending = tab => service === 'youtube' && control.accepted === true && targetURL !== undefined &&
      (tab.url === control.url || sameMedia(tab.url, targetURL, service)) &&
      (!tab.pendingUrl || sameMedia(tab.pendingUrl, targetURL, service));
    const tab = await validateTab(control.tabID, control.windowID, context);
    const wasPending = pending(tab);
    if (!tabLoaded(tab) && !(wasPending && ownPending(tab))) reject('pending_navigation');
    const page = (await script(context, tab.id, control.documentID, readPage, { expiresAt: context.until })).result;
    const fresh = await validateTab(control.tabID, control.windowID, context);
    if ((wasPending || pending(fresh)) && !ownPending(fresh)) reject('pending_navigation');
    if (wasPending || pending(fresh)) {
      if (page.ok !== true && page.ok !== false) reject('unavailable');
      if (page.ok === true && (!musicURL(page.url) || page.url !== fresh.url)) reject('stale_binding');
      return { ok: true, tabID: fresh.id, windowID: fresh.windowId, documentID: control.documentID,
        url: fresh.url, ready: false, playing: false, paused: false, diagnostic: 'shell_unready' };
    }
    if (!tabLoaded(fresh)) reject('pending_navigation');
    if (page.ok !== true || !musicURL(page.url)) reject('unavailable');
    if (fresh.url !== page.url) reject('stale_binding');
    const currentVideo = videoID(page.videoID) ? page.videoID : undefined;
    const playing = !!currentVideo && page.playerState === 1 && page.mediaPlaying === true;
    const paused = !!currentVideo && page.playerState === 2 && page.mediaPaused === true;
    const sameVideo = currentVideo === control.initialVideoID;
    let ready = false;
    switch (control.control) {
      case 'play': ready = sameVideo && playing; break;
      case 'pause': ready = sameVideo && paused; break;
      case 'next': ready = !!currentVideo && !sameVideo && playing && (service === 'music' || currentVideo === control.expectedVideoID); break;
      case 'previous': ready = videoID(control.expectedVideoID) && currentVideo === control.expectedVideoID && !sameVideo && playing; break;
      case 'volume_up': case 'volume_down': case 'set_volume': ready = sameVideo && page.volume === control.expectedVolume && typeof page.muted === 'boolean' && page.volumeCoherent === true; break;
      case 'mute': case 'unmute': ready = sameVideo && page.muted === control.expectedMuted; break;
    }
    if (service === 'youtube' && control.expectedPlaylistID !== undefined && page.playlistID !== control.expectedPlaylistID) ready = false;
    if (ready && !control.confirmed) { live(context); control.confirmed = true; await save(context); }
    const result = { ok: true, tabID: tab.id, windowID: tab.windowId, documentID: control.documentID, url: page.url, ready, playing, paused };
    if (currentVideo) result.videoID = currentVideo;
    if (typeof page.positionSeconds === 'number' && Number.isFinite(page.positionSeconds) && page.positionSeconds >= 0) result.positionSeconds = page.positionSeconds;
    if (service === 'music' && volumeLevel(page.volume)) result.volume = page.volume;
    if (service === 'music' && typeof page.muted === 'boolean') result.muted = page.muted;
    if (service === 'youtube') {
      // Finite observation only. This field never admits an action or proves success.
      result.diagnostic = ready ? 'verified' : page.shellReady === false ? 'shell_unready' : !currentVideo ? 'target_missing'
        : sameVideo ? 'target_unchanged' : currentVideo !== control.expectedVideoID ? 'target_other'
        : control.expectedPlaylistID !== undefined && page.playlistID !== control.expectedPlaylistID ? 'playlist_mismatch'
        : paused ? 'paused' : page.playerState === 3 ? 'buffering' : 'content_not_playing';
    }
    return result;
  }
  async function reconcileControl(context) {
    if (!state.control || state.control.confirmed) return;
    // A fresh explicit command may supersede a known, accepted dispatch (for
    // example Next at the queue boundary). An uncertain effect is never replayed
    // or silently cleared; only an observed target can reconcile it.
    if (state.control.accepted) { live(context); state.control = null; await save(context); return; }
    await controlStatus({ controlID: state.control.id }, context);
    if (!state.control.confirmed) reject('pending_navigation');
  }
  async function playerControl(request, context) {
    let tab;
    if (state.binding) {
      try { tab = await validateTab(state.binding.tabID, state.binding.windowID, context); }
      catch (error) {
        live(context);
        if (!(error instanceof Rejection) && error?.message === `No tab with id: ${state.binding.tabID}.`) {
          state.binding = null; state.playback = null; state.control = null; await save(context);
        } else throw error;
      }
    }
    if (!tab) {
      const tabs = await appTabs(context);
      if (tabs.length !== 1) reject(tabs.length ? 'ambiguous' : 'not_found');
      tab = await validateTab(tabs[0].id, tabs[0].windowId, context);
    }
    function exact() {
      if (tab.id !== request.expectedTabID || tab.windowId !== request.expectedWindowID || tab.url !== request.expectedURL) reject('stale_binding');
      if (!tabLoaded(tab)) reject('pending_navigation');
    }
    exact();
    await reconcileControl(context);
    if (state.playback && !state.playback.confirmed) {
      await playbackStatus({ navigationID: state.playback.id }, context);
      if (!state.playback.confirmed) reject('pending_navigation');
    }
    await settlePending(tab, context, request.expectedURL);
    const preflight = await script(context, tab.id, null, readPage, { expectedURL: request.expectedURL, expiresAt: context.until });
    const before = preflight.result;
    if (before.ok !== true || before.url !== request.expectedURL || !videoID(before.videoID)) reject('not_ready');
    const args = { control: request.control, expectedURL: request.expectedURL, expectedVideoID: before.videoID, expiresAt: context.until };
    const control = { id: request.id, control: request.control, tabID: tab.id, windowID: tab.windowId,
      documentID: preflight.documentId, url: request.expectedURL, initialVideoID: before.videoID,
      until: now() + 300_000, accepted: false, confirmed: false };
    if (service === 'youtube' || request.control === 'previous') {
      const proof = (await script(context, tab.id, preflight.documentId, controlPage, { ...args, inspect: true })).result;
      if (proof.ok !== true || proof.attempted !== false || !videoID(proof.targetVideoID) || proof.targetVideoID === before.videoID) reject(service === 'youtube' && proof.code === `no_${request.control}` ? proof.code : 'unavailable', proof.phase);
      control.expectedVideoID = proof.targetVideoID;
      args.expectedTargetVideoID = proof.targetVideoID;
      if (service === 'youtube' && proof.targetPlaylistID !== undefined) {
        if (typeof proof.targetPlaylistID !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(proof.targetPlaylistID)) reject('unavailable');
        control.expectedPlaylistID = proof.targetPlaylistID;
        args.expectedPlaylistID = proof.targetPlaylistID;
      }
    }
    if (['volume_up', 'volume_down', 'set_volume'].includes(request.control)) {
      if (!volumeLevel(before.volume)) reject('not_ready');
      control.expectedVolume = request.control === 'set_volume' ? request.value : Math.min(100, Math.max(0, before.volume + (request.control === 'volume_up' ? 10 : -10)));
      args.value = control.expectedVolume;
      if (request.control !== 'set_volume') args.initialVolume = before.volume;
    }
    if (['mute', 'unmute'].includes(request.control)) {
      if (typeof before.muted !== 'boolean') reject('not_ready');
      control.expectedMuted = request.control === 'mute';
    }
    tab = await validateTab(tab.id, tab.windowId, context); exact();
    live(context);
    state.binding = { tabID: tab.id, windowID: tab.windowId, pending: null };
    state.control = control;
    await save(context);
    tab = await validateTab(tab.id, tab.windowId, context); exact();
    live(context); context.effectStarted = true;
    const outcome = (await script(context, tab.id, preflight.documentId, controlPage, args)).result;
    if (outcome.ok !== true || (service === 'youtube' && outcome.attempted !== true)) {
      if (outcome.ok === false && outcome.attempted === false) { context.effectStarted = false; state.control = null; }
      reject(service === 'youtube' && outcome.code === `no_${request.control}` ? outcome.code : 'unavailable', outcome.phase);
    }
    live(context); control.accepted = true;
    const result = { ok: true, tabID: tab.id, windowID: tab.windowId, documentID: preflight.documentId,
      url: request.expectedURL, control: request.control, initialVideoID: before.videoID };
    if (control.expectedVolume !== undefined) result.expectedVolume = control.expectedVolume;
    if (control.expectedMuted !== undefined) result.expectedMuted = control.expectedMuted;
    return result;
  }
  async function navigateBackground(request, context) {
    if (typeof chrome.scripting?.executeScript !== 'function') reject('unavailable');
    const target = endpoint(request.url);
    let tab;
    if (state.binding) {
      try { tab = await validateTab(state.binding.tabID, state.binding.windowID, context); }
      catch (error) {
        live(context);
        if (!(error instanceof Rejection) && error?.message === `No tab with id: ${state.binding.tabID}.`) {
          state.binding = null; state.playback = null; state.control = null; await save(context);
        } else throw error;
      }
    }
    if (!tab) {
      const tabs = await appTabs(context);
      if (tabs.length !== 1) reject(tabs.length ? 'ambiguous' : 'not_found');
      tab = await validateTab(tabs[0].id, tabs[0].windowId, context);
    }
    function exact() {
      if (tab.id !== request.expectedTabID || tab.windowId !== request.expectedWindowID || tab.url !== request.expectedURL) reject('stale_binding');
      if (tab.pendingUrl || tab.status === 'loading') reject('pending_navigation');
    }
    exact();
    await reconcileControl(context);
    if (state.playback && !state.playback.confirmed) {
      // Only a fresh read proving the earlier requested media may clear an
      // uncertain effect. This read never resends that earlier request.
      await playbackStatus({ navigationID: state.playback.id }, context);
      if (!state.playback.confirmed) reject('pending_navigation');
    }
    await settlePending(tab, context, request.expectedURL);
    const preflight = await script(context, tab.id, null, readPage, { expectedURL: request.expectedURL, expiresAt: context.until });
    if (preflight.result.ok !== true || preflight.result.url !== request.expectedURL) reject('unavailable');
    tab = await validateTab(tab.id, tab.windowId, context); exact();
    live(context);
    state.binding = { tabID: tab.id, windowID: tab.windowId, pending: null };
    state.playback = { id: request.id, tabID: tab.id, windowID: tab.windowId, documentID: preflight.documentId,
      url: request.url, ...(service === 'youtube' ? { sourceURL: request.expectedURL } : {}),
      until: now() + 300_000, accepted: false, confirmed: false };
    await save(context);
    tab = await validateTab(tab.id, tab.windowId, context); exact();
    live(context); context.effectStarted = true;
    const outcome = await script(context, tab.id, preflight.documentId, navigatePage,
      { expectedURL: request.expectedURL, expiresAt: context.until, ...target });
    if (outcome.result.ok !== true) {
      if (outcome.result.ok === false && outcome.result.attempted === false) { context.effectStarted = false; state.playback = null; }
      reject('unavailable');
    }
    live(context); state.playback.accepted = true;
    return { ok: true, tabID: tab.id, windowID: tab.windowId, documentID: preflight.documentId, url: request.url };
  }
  async function navigate(request, context) {
    let tab;
    if (state.binding) {
      const bound = state.binding;
      try { tab = await validateTab(bound.tabID, bound.windowID, context); }
      catch (error) {
        live(context);
        // Only a definite missing-tab result permits a fresh exact-URL bind.
        // A changed live tab or transient API error never selects another.
        if (!(error instanceof Rejection) && error?.message === `No tab with id: ${bound.tabID}.`) {
          state.binding = null; state.playback = null; state.control = null; await save(context);
        } else { throw error; }
      }
    }
    if (!tab) {
      const tabs = await appTabs(context);
      const matches = tabs.filter(candidate => candidate.url === request.expectedURL);
      if (matches.length !== 1) reject(matches.length > 1 ? 'ambiguous' : tabs.length ? 'stale_binding' : 'not_found');
      tab = await validateTab(matches[0].id, matches[0].windowId, context);
      live(context); state.binding = { tabID: tab.id, windowID: tab.windowId, pending: null }; await save(context);
    }
    await settlePending(tab, context, request.expectedURL);
    if (tab.url !== request.expectedURL) reject('stale_binding');
    if (tab.pendingUrl || tab.status === 'loading') reject('pending_navigation');
    await reconcileControl(context);
    if (state.playback && !state.playback.confirmed) reject('pending_navigation');
    live(context);
    await chrome.windows.update(tab.windowId, { focused: true });
    live(context);
    // Focus is asynchronous: re-read the exact tab and app window before the URL
    // effect, so a user move/navigation during that handoff cannot be followed.
    tab = await validateTab(tab.id, tab.windowId, context);
    if (tab.url !== request.expectedURL) reject('stale_binding');
    if (tab.pendingUrl || tab.status === 'loading') reject('pending_navigation');
    live(context);
    state.binding.pending = { id: request.id, url: request.url, accepted: false };
    await save(context);
    tab = await validateTab(tab.id, tab.windowId, context);
    if (tab.url !== request.expectedURL) reject('stale_binding');
    if (tab.pendingUrl || tab.status === 'loading') reject('pending_navigation');
    live(context);
    context.effectStarted = true;
    await chrome.tabs.update(tab.id, { url: request.url, active: true });
    live(context);
    state.binding.pending.accepted = true;
    return { ok: true, tabCount: 1, tabID: tab.id, windowID: tab.windowId, url: request.url };
  }
  async function execute(request, isActive) {
    if (!validID(request?.id)) return null;
    if (!validRequest(request, service)) return failed(request.id, 'invalid_request');
    if (now() >= request.expiresAt) return failed(request.id, 'expired');
    const context = { live: true, effectStarted: false, isActive, until: Math.min(request.expiresAt, now() + timeoutMs) };
    let entry;
    let timer;
    let result;
    const work = async () => {
      await load(); live(context);
      const key = request.id.toLowerCase();
      const previous = state.ledger.find(item => item.id.toLowerCase() === key);
      if (previous) {
        if (previous.fingerprint !== fingerprint(request)) reject('invalid_request');
        return previous.reply ? { ...previous.reply, id: request.id } : failed(request.id, 'unknown');
      }
      state.ledger = state.ledger.filter(item => item.expiresAt > now());
      if (state.ledger.length >= MAX_LEDGER) reject('unavailable');
      entry = { id: request.id, fingerprint: fingerprint(request), expiresAt: request.expiresAt, reply: null };
      state.ledger.push(entry); await save(context);
      const handlers = { inspect, navigate, navigateBackground, playbackStatus, minimizeWindow, playerControl, controlStatus };
      return reply(request.id, request.operation === 'inspect' ? await inspect(context) : await handlers[request.operation](request, context));
    };
    try {
      result = await Promise.race([work(), new Promise((_, rejectTimeout) => {
        timer = setTimeout(() => { context.live = false; rejectTimeout(new Rejection('expired')); }, Math.max(0, context.until - now()));
      })]);
    } catch (error) { result = failed(request.id, context.effectStarted ? 'unknown' : error?.code, error?.phase); }
    finally { context.live = false; clearTimeout(timer); }
    if (entry) {
      entry.reply = result;
      if (!context.effectStarted && state.binding?.pending?.id === request.id) state.binding.pending = null;
      if (!context.effectStarted && state.playback?.id === request.id) state.playback = null;
      if (!context.effectStarted && state.control?.id === request.id) state.control = null;
      // The durable pre-effect ledger already prevents replay if a terminal save
      // cannot finish. Never keep the native caller waiting on storage forever.
      let saveTimer;
      try {
        await Promise.race([persist(), new Promise((_, rejectSave) => {
          saveTimer = setTimeout(() => rejectSave(new Error('Save timeout')), 100);
        })]);
      } catch { result = failed(request.id, context.effectStarted ? 'unknown' : 'unavailable'); }
      finally { clearTimeout(saveTimer); }
    }
    return result;
  }
  return {
    handle(request, isActive = () => true) {
      const work = queue.then(() => execute(request, isActive));
      queue = work.catch(() => {});
      return work;
    },
  };
}

/** An absent service is the original Music protocol, never a URL-based guess. */
export function createController(chrome, options = {}) {
  const controllers = {
    music: createServiceController(chrome, 'music', options),
    youtube: createServiceController(chrome, 'youtube', options),
  };
  return {
    async handle(request, isActive = () => true) {
      if (!validID(request?.id)) return null;
      const explicit = object(request) && Object.hasOwn(request, 'service');
      const service = explicit ? request.service : 'music';
      if (!validService(service)) return failed(request.id, 'invalid_request');
      const result = await controllers[service].handle(request, isActive);
      return explicit && result ? { ...result, service } : result;
    },
  };
}
