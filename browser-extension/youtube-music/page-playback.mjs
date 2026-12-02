// Closure-free functions: Chrome serializes these into only the admitted MAIN
// document. No extension secrets, arbitrary source, listeners, or timers enter it.
export function readMusicPage(input) {
  try {
    if (!input || !Number.isSafeInteger(input.expiresAt) || Date.now() >= input.expiresAt || window !== window.top ||
        location.origin !== 'https://music.youtube.com' || document.readyState === 'loading' ||
        (input.expectedURL !== undefined && location.href !== input.expectedURL) ||
        document.querySelectorAll('ytmusic-app').length !== 1) return { ok: false };
    const result = { ok: true, url: location.href, mediaPlaying: false };
    const players = document.querySelectorAll('#movie_player');
    if (players.length !== 1) return result;
    const player = players[0];
    if (typeof player.getVideoData !== 'function' || typeof player.getPlayerState !== 'function') return result;
    const data = player.getVideoData();
    const videoID = data?.video_id;
    const state = player.getPlayerState();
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
    result.mediaPlaying = state === 1 && media.length === 1 && media[0].paused === false && media[0].ended === false &&
      Number.isInteger(media[0].readyState) && media[0].readyState >= 2;
    result.mediaPaused = state === 2 && media.length === 1 && media[0].paused === true;
    const bars = document.querySelectorAll('ytmusic-player-bar');
    if (bars.length === 1 && typeof player.getVolume === 'function' && typeof player.isMuted === 'function') {
      const bar = bars[0], controller = bar.polymerController ?? bar;
      const rawVolume = player.getVolume(), rawMuted = player.isMuted();
      // Music can apply a nonlinear raw player scale. Its displayed percentage
      // is the retained UI volume, or zero while muted; never invert that scale.
      if ((controller.hostElement === undefined || controller.hostElement === bar) &&
          typeof rawVolume === 'number' && Number.isFinite(rawVolume) && rawVolume >= 0 && rawVolume <= 100 &&
          typeof rawMuted === 'boolean' && typeof controller.isMuted === 'boolean' &&
          Number.isInteger(controller.volume) && controller.volume >= 0 && controller.volume <= 100) {
        result.volume = controller.isMuted ? 0 : controller.volume;
        if (controller.isMuted === rawMuted) result.muted = rawMuted;
        result.volumeCoherent = controller.isMuted === true && rawMuted === true;
        if (controller.isMuted === false && rawMuted === false) {
          // Match Music's deployed dgb conversion and its actual experiment flag.
          // An absent config is not evidence that the raw player uses a linear scale.
          const config = window.yt?.config_ || window.ytcfg?.data_;
          if (config && typeof config === 'object' && !Array.isArray(config)) {
            const flag = config.EXPERIMENT_FLAGS?.music_web_enable_exponential_volume_control;
            const exponential = flag === 'false' ? false : !!flag;
            const expectedRaw = exponential ? Math.min(100, Math.max(0, Math.pow(2, 0.03917 * controller.volume + 2.82823) - 7.13431)) : controller.volume;
            // The public player setVolume path floors its input before storing
            // the value exposed by getVolume. Accept that exact conversion,
            // not an arbitrary tolerance that could hide a different volume.
            result.volumeCoherent = Math.abs(rawVolume - expectedRaw) <= 0.000001 || rawVolume === Math.floor(expectedRaw);
          }
        }
      }
    }
    if (Date.now() >= input.expiresAt || location.origin !== 'https://music.youtube.com') return { ok: false };
    return result;
  } catch { return { ok: false }; }
}
export function navigateMusicPage(input) {
  let attempted = false;
  try {
    if (!input || typeof input !== 'object' || Object.keys(input).some(key =>
      !['expectedURL', 'expiresAt', 'videoID', 'playlistID', 'startTimeSeconds', 'index'].includes(key))) return { ok: false, attempted };
    if (!Number.isSafeInteger(input.expiresAt) || Date.now() >= input.expiresAt || window !== window.top ||
        location.origin !== 'https://music.youtube.com' || location.href !== input.expectedURL ||
        document.readyState === 'loading' || document.querySelectorAll('ytmusic-app').length !== 1) return { ok: false, attempted };
    if (input.videoID === undefined && input.playlistID === undefined) return { ok: false, attempted };
    if (input.videoID !== undefined && (typeof input.videoID !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(input.videoID))) return { ok: false, attempted };
    if (input.playlistID !== undefined && (typeof input.playlistID !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(input.playlistID))) return { ok: false, attempted };
    for (const field of ['startTimeSeconds', 'index']) {
      if (input[field] !== undefined && (!Number.isSafeInteger(input[field]) || input[field] < 0 || input[field] > 2147483647)) return { ok: false, attempted };
    }
    const data = {};
    if (input.videoID !== undefined) data.videoId = input.videoID;
    if (input.playlistID !== undefined) data.playlistId = input.playlistID;
    if (input.startTimeSeconds !== undefined) data.startTimeSeconds = input.startTimeSeconds;
    if (input.index !== undefined) data.index = input.index;
    // Use Music's playlist play endpoint when no individual track was requested.
    const endpoint = input.videoID === undefined ? { watchPlaylistEndpoint: data } : { watchEndpoint: data };
    const event = new CustomEvent('yt-navigate', { detail: { endpoint } });
    // Synchronous final guard and one effect. No retry, delayed play, or location
    // fallback if the undocumented Music hook no longer handles this event.
    if (Date.now() >= input.expiresAt || location.href !== input.expectedURL) return { ok: false, attempted };
    attempted = true;
    document.dispatchEvent(event);
    return { ok: true };
  } catch { return { ok: false, attempted }; }
}
