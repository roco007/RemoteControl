// Fixed, packaged MAIN-world actions. Queue targets come from YouTube's own
// playlist manager, including shuffle/loop; Previous never uses its rewind button.
export function controlYouTubePage(input) {
  let attempted = false;
  const fail = (phase, code) => ({ ok: false, attempted, phase, ...(code ? { code } : {}) });
  try {
    const validVideo = value => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
    const validList = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['control', 'expectedURL', 'expectedVideoID',
      'expectedTargetVideoID', 'expectedPlaylistID', 'expiresAt', 'inspect'].includes(key)) ||
        !['next', 'previous'].includes(input.control) || !validVideo(input.expectedVideoID) ||
        (input.inspect !== undefined && input.inspect !== true) ||
        (!input.inspect && (!validVideo(input.expectedTargetVideoID) || input.expectedTargetVideoID === input.expectedVideoID)) ||
        (input.expectedPlaylistID !== undefined && !validList(input.expectedPlaylistID)) ||
        !Number.isSafeInteger(input.expiresAt)) return fail('control_value');
    const live = () => Date.now() < input.expiresAt && window === window.top && location.origin === 'https://www.youtube.com' &&
      location.href === input.expectedURL && document.readyState !== 'loading';
    if (!live()) return fail('control_context');
    const apps = document.querySelectorAll('ytd-app'), players = document.querySelectorAll('#movie_player');
    if (apps.length !== 1 || apps[0].isConnected !== true || players.length !== 1 || players[0].isConnected !== true) return fail('control_api');
    const app = apps[0], controller = app.polymerController ?? app, player = players[0];
    if ((controller.hostElement !== undefined && controller.hostElement !== app) || controller.hasPendingNavigation === true) return fail('control_context');
    if (['getVideoData', 'getPlaylistId', 'getPlayerState', 'getAdState', 'getPresentingPlayerType'].some(key => typeof player[key] !== 'function')) return fail('control_movie_video_data');
    const identity = () => live() && app.isConnected === true && player.isConnected === true &&
      (app.polymerController ?? app) === controller && controller.hasPendingNavigation !== true &&
      document.querySelectorAll('ytd-app').length === 1 && document.querySelectorAll('ytd-app')[0] === app &&
      document.querySelectorAll('#movie_player').length === 1 && document.querySelectorAll('#movie_player')[0] === player &&
      player.getVideoData()?.video_id === input.expectedVideoID && [0, 1, 2, 3, 5].includes(player.getPlayerState()) &&
      player.getAdState() === -1 && player.getPresentingPlayerType() === 1;
    if (!identity()) return fail('control_identity');
    const playlistID = player.getPlaylistId();
    if (playlistID !== undefined && playlistID !== null && playlistID !== '' && !validList(playlistID)) return fail('control_identity');
    const endpointKey = input.control === 'next' ? 'nextButtonVideo' : 'previousButtonVideo';
    const methodKey = input.control === 'next' ? 'onPlaylistNext' : 'onPlaylistPrevious';
    // ytd-player can return a PlayerProxy API object. Its DOM host and actual
    // video/playlist must agree with the sole admitted movie_player element.
    function linkedPlayerMatches(playerManager, linkedPlayer, playerHost) {
      if (playerManager.getPlayer() !== linkedPlayer) return false;
      if (linkedPlayer === player) return true;
      if (!linkedPlayer || playerHost !== (playerManager.hostElement ?? playerManager) ||
          playerHost?.isConnected !== true || playerHost.localName !== 'ytd-player' ||
          (playerManager !== playerHost && playerHost.polymerController !== playerManager) ||
          typeof playerHost.querySelectorAll !== 'function') return false;
      const contained = playerHost.querySelectorAll('#movie_player');
      return contained.length === 1 && contained[0] === player && typeof linkedPlayer.getVideoData === 'function' &&
        typeof linkedPlayer.getPlaylistId === 'function' && linkedPlayer.getVideoData()?.video_id === input.expectedVideoID &&
        linkedPlayer.getPlaylistId() === playlistID;
    }
    // A read-only snapshot is repeated immediately before the single effect.
    function target() {
      if (player.getPlaylistId() !== playlistID) return { phase: 'control_identity' };
      if (validList(playlistID)) {
        const managers = document.querySelectorAll('yt-playlist-manager');
        if (managers.length !== 1 || managers[0].isConnected !== true) return { phase: 'control_api' };
        const host = managers[0], manager = host.polymerController ?? host;
        if (manager.hostElement !== undefined && manager.hostElement !== host) return { phase: 'control_api' };
        const playerManager = manager.playerManager_;
        if (typeof playerManager?.getPlayer !== 'function') return { phase: 'control_movie_video_data' };
        const linkedPlayer = playerManager.getPlayer(), playerHost = playerManager.hostElement ?? playerManager;
        if (!linkedPlayerMatches(playerManager, linkedPlayer, playerHost)) return { phase: 'control_movie_video_data' };
        const panel = manager.playlistComponent, data = panel?.data;
        if (panel?.isConnected !== true || !data || data.playlistId !== playlistID || !Array.isArray(data.contents) ||
            data.contents.length < 1 || data.contents.length > 10000) return { phase: 'control_bar' };
        // YouTube's Boolean properties have no default, and toggling off can
        // assign undefined. Its playlist manager treats that unset state as off.
        const loopOn = panel.loopOn, shuffleOn = panel.shuffleOn;
        if ((loopOn !== undefined && typeof loopOn !== 'boolean') ||
            (shuffleOn !== undefined && typeof shuffleOn !== 'boolean')) return { phase: 'control_state' };
        const selected = data.contents.map(item => item?.playlistPanelVideoRenderer).filter(item => item?.selected === true);
        if (selected.length !== 1 || selected[0].videoId !== input.expectedVideoID) return { phase: 'control_identity' };
        const mode = loopOn === true ? (shuffleOn === true ? 'LOOP_SHUFFLE' : 'LOOP') : (shuffleOn === true ? 'SHUFFLE' : 'NORMAL');
        const sets = manager.autoplayData?.sets;
        if (!Array.isArray(sets) || sets.length > 16) return { phase: 'control_value' };
        const matches = sets.filter(set => set?.mode === mode);
        if (matches.length !== 1) return { phase: 'control_value' };
        const endpoint = matches[0][endpointKey]?.watchEndpoint;
        if (!endpoint || endpoint.videoId === input.expectedVideoID) return { unavailable: true };
        if (!validVideo(endpoint.videoId) || endpoint.playlistId !== playlistID || typeof manager[methodKey] !== 'function') return null;
        return { videoID: endpoint.videoId, playlistID, owner: manager, method: manager[methodKey], host, panel, selected: selected[0],
          playerManager, linkedPlayer, playerHost };
      }
      // YouTube offers no previous item outside a queue. Never use browser history.
      if (input.control === 'previous') return { unavailable: true };
      if (typeof player.nextVideo !== 'function' || typeof player.querySelectorAll !== 'function') return null;
      const buttons = player.querySelectorAll('.ytp-next-button');
      if (buttons.length === 0) return { unavailable: true };
      if (buttons.length !== 1) return null;
      const button = buttons[0];
      if (button.isConnected !== true) return null;
      if (button.disabled === true || button.getAttribute('aria-disabled') === 'true' || button.hasAttribute('disabled')) return { unavailable: true };
      const href = button.getAttribute('href');
      if (typeof href !== 'string' || href.length === 0) return { unavailable: true };
      if (href.length > 4096) return null;
      const next = new URL(href, location.href);
      if (next.origin !== 'https://www.youtube.com' || next.pathname !== '/watch' || next.username || next.password ||
          next.searchParams.getAll('v').length !== 1 || next.searchParams.getAll('list').length > 1 ||
          !validVideo(next.searchParams.get('v')) || (next.searchParams.has('list') && !validList(next.searchParams.get('list')))) return null;
      if (next.searchParams.get('v') === input.expectedVideoID) return { unavailable: true };
      return { videoID: next.searchParams.get('v'), playlistID: next.searchParams.get('list') ?? undefined,
        owner: player, method: player.nextVideo, host: button };
    }
    const before = target();
    if (!before) return fail('control_method');
    if (before.phase) return fail(before.phase);
    if (before.unavailable) return fail('control_method', `no_${input.control}`);
    if (!identity()) return fail('control_changed');
    if (input.inspect) return { ok: true, attempted: false, targetVideoID: before.videoID,
      ...(before.playlistID === undefined ? {} : { targetPlaylistID: before.playlistID }) };
    if (before.videoID !== input.expectedTargetVideoID || before.playlistID !== input.expectedPlaylistID) return fail('control_changed');
    const fresh = target();
    if (!fresh || fresh.phase || fresh.unavailable || fresh.videoID !== before.videoID || fresh.playlistID !== before.playlistID ||
        fresh.owner !== before.owner || fresh.method !== before.method || fresh.host !== before.host || fresh.panel !== before.panel ||
        fresh.selected !== before.selected || fresh.playerManager !== before.playerManager || fresh.linkedPlayer !== before.linkedPlayer ||
        fresh.playerHost !== before.playerHost || !identity() ||
        (fresh.playerManager && !linkedPlayerMatches(fresh.playerManager, fresh.linkedPlayer, fresh.playerHost)) || !live()) return fail('control_changed');
    attempted = true;
    fresh.method.call(fresh.owner);
    return { ok: true, attempted: true };
  } catch { return fail('control_exception'); }
}
