// Packaged, closure-free code for the admitted YouTube app MAIN document only.
// Music has separate page functions because the two sites use different routers.
export function readYouTubePage(input) {
  try {
    if (!input || Object.keys(input).some(key => !['expectedURL', 'expiresAt'].includes(key)) ||
        !Number.isSafeInteger(input.expiresAt) || Date.now() >= input.expiresAt || window !== window.top ||
        location.origin !== 'https://www.youtube.com' || document.readyState === 'loading' ||
        (input.expectedURL !== undefined && location.href !== input.expectedURL)) return { ok: false };
    const apps = document.querySelectorAll('ytd-app');
    if (apps.length !== 1 || apps[0].isConnected !== true) return { ok: false };
    const app = apps[0], controller = app.polymerController ?? app;
    if (controller.hostElement !== undefined && controller.hostElement !== app) return { ok: false };
    const result = { ok: true, url: location.href, mediaPlaying: false, mediaPaused: false, shellReady: controller.hasPendingNavigation !== true };
    // A warm navigation can leave the old player visible until its response lands.
    if (!result.shellReady) return result;
    const players = document.querySelectorAll('#movie_player');
    if (players.length !== 1 || players[0].isConnected !== true) return result;
    const player = players[0];
    if (typeof player.getVideoData !== 'function' || typeof player.getPlayerState !== 'function') return result;
    const videoID = player.getVideoData()?.video_id, state = player.getPlayerState();
    if (typeof videoID === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoID)) result.videoID = videoID;
    if ([-1, 0, 1, 2, 3, 5].includes(state)) result.playerState = state;
    if (typeof player.getPlaylistId === 'function') {
      const playlistID = player.getPlaylistId();
      if (typeof playlistID === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(playlistID)) result.playlistID = playlistID;
    }
    if (typeof player.getCurrentTime === 'function') {
      const position = player.getCurrentTime();
      if (typeof position === 'number' && Number.isFinite(position) && position >= 0) result.positionSeconds = position;
    }
    const media = player.querySelectorAll('video');
    // The public player reports -1 when no ad is active. Ad progress is not
    // evidence that the requested video itself has started.
    const content = typeof player.getAdState === 'function' && player.getAdState() === -1;
    result.mediaPlaying = content && state === 1 && media.length === 1 && media[0].paused === false && media[0].ended === false &&
      Number.isInteger(media[0].readyState) && media[0].readyState >= 2;
    result.mediaPaused = content && state === 2 && media.length === 1 && media[0].paused === true && media[0].ended === false;
    if (Date.now() >= input.expiresAt || location.href !== result.url || location.origin !== 'https://www.youtube.com' ||
        app.isConnected !== true || controller.hasPendingNavigation === true ||
        document.querySelectorAll('ytd-app').length !== 1 || document.querySelectorAll('ytd-app')[0] !== app ||
        document.querySelectorAll('#movie_player').length !== 1 || document.querySelectorAll('#movie_player')[0] !== player) return { ok: false };
    return result;
  } catch { return { ok: false }; }
}

export function navigateYouTubePage(input) {
  let attempted = false;
  try {
    if (!input || typeof input !== 'object' || Object.keys(input).some(key =>
      !['expectedURL', 'expiresAt', 'videoID', 'playlistID', 'startTimeSeconds', 'index'].includes(key)) ||
        !Number.isSafeInteger(input.expiresAt) || Date.now() >= input.expiresAt || window !== window.top ||
        location.origin !== 'https://www.youtube.com' || location.href !== input.expectedURL ||
        document.readyState === 'loading') return { ok: false, attempted };
    if (typeof input.videoID !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(input.videoID)) return { ok: false, attempted };
    if (input.playlistID !== undefined && (typeof input.playlistID !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(input.playlistID))) return { ok: false, attempted };
    for (const field of ['startTimeSeconds', 'index']) {
      if (input[field] !== undefined && (!Number.isSafeInteger(input[field]) || input[field] < 0 || input[field] > 2147483647)) return { ok: false, attempted };
    }
    const apps = document.querySelectorAll('ytd-app');
    if (apps.length !== 1 || apps[0].isConnected !== true || typeof apps[0].dispatchEvent !== 'function') return { ok: false, attempted };
    const app = apps[0], controller = app.polymerController ?? app;
    if ((controller.hostElement !== undefined && controller.hostElement !== app) || controller.hasPendingNavigation === true) return { ok: false, attempted };
    const data = {}, query = new URLSearchParams();
    if (input.videoID !== undefined) { data.videoId = input.videoID; query.set('v', input.videoID); }
    if (input.playlistID !== undefined) { data.playlistId = input.playlistID; query.set('list', input.playlistID); }
    if (input.startTimeSeconds !== undefined) { data.startTimeSeconds = input.startTimeSeconds; query.set('t', `${input.startTimeSeconds}s`); }
    if (input.index !== undefined) { data.index = input.index; query.set('index', String(input.index)); }
    // YouTube requires a concrete starting video even for a playlist. Its
    // list-only resolve_url result can contain an empty v and play a fallback.
    const endpoint = { commandMetadata: { webCommandMetadata: {
      url: `/watch?${query.toString()}`, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832,
    } }, watchEndpoint: data };
    const event = new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint } });
    if (Date.now() >= input.expiresAt || location.href !== input.expectedURL || app.isConnected !== true ||
        (app.polymerController ?? app) !== controller || controller.hasPendingNavigation === true ||
        document.querySelectorAll('ytd-app').length !== 1 || document.querySelectorAll('ytd-app')[0] !== app) return { ok: false, attempted };
    attempted = true;
    app.dispatchEvent(event);
    return { ok: true };
  } catch { return { ok: false, attempted }; }
}
