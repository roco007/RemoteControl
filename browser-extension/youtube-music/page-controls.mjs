// Packaged, closure-free code executed only in the admitted Music MAIN document.
// One explicit player API command or Music queue-button click; no focus or retry.
export function controlMusicPage(input) {
  let attempted = false;
  const failed = phase => ({ ok: false, attempted, phase });
  try {
    const controls = ['play', 'pause', 'next', 'previous', 'volume_up', 'volume_down', 'set_volume', 'mute', 'unmute'];
    if (!input || typeof input !== 'object' || Object.keys(input).some(key =>
      !['control', 'value', 'initialVolume', 'expectedURL', 'expectedVideoID', 'expectedTargetVideoID', 'inspect', 'expiresAt'].includes(key)) ||
        !controls.includes(input.control) || !Number.isSafeInteger(input.expiresAt) || Date.now() >= input.expiresAt ||
        window !== window.top || location.origin !== 'https://music.youtube.com' || location.href !== input.expectedURL ||
        !/^[A-Za-z0-9_-]{11}$/.test(input.expectedVideoID) || document.readyState === 'loading' ||
        document.querySelectorAll('ytmusic-app').length !== 1) return failed('control_context');
    const volumeControl = ['volume_up', 'volume_down', 'set_volume'].includes(input.control);
    const relativeVolume = ['volume_up', 'volume_down'].includes(input.control);
    const previousControl = input.control === 'previous';
    if (previousControl ? (input.inspect === true ? input.expectedTargetVideoID !== undefined :
      input.inspect !== undefined || !/^[A-Za-z0-9_-]{11}$/.test(input.expectedTargetVideoID)) :
      input.inspect !== undefined || input.expectedTargetVideoID !== undefined) return failed('control_value');
    const level = value => Number.isInteger(value) && value >= 0 && value <= 100;
    if (volumeControl ? !level(input.value) : input.value !== undefined) return failed('control_value');
    if (relativeVolume ? !level(input.initialVolume) : input.initialVolume !== undefined) return failed('control_value');
    const bars = document.querySelectorAll('ytmusic-player-bar');
    const players = document.querySelectorAll('#movie_player');
    if (bars.length !== 1 || players.length !== 1) return failed('control_bar');
    const api = players[0], bar = bars[0];
    if (typeof api.getVideoData !== 'function') return failed('control_movie_video_data');
    if (api.getVideoData()?.video_id !== input.expectedVideoID) return failed('control_identity');
    if (typeof api.getPlayerState !== 'function') return failed('control_state_api');
    const state = api.getPlayerState();
    if (![-1, 0, 1, 2, 3, 5].includes(state)) return failed('control_state');
    const muteControl = input.control === 'mute' || input.control === 'unmute';
    const controller = bar.polymerController ?? bar;
    if ((volumeControl || muteControl || previousControl) && controller.hostElement !== undefined && controller.hostElement !== bar) return failed('control_api');
    const method = { play: 'playVideo', pause: 'pauseVideo',
      volume_up: 'updateVolume', volume_down: 'updateVolume', set_volume: 'updateVolume', mute: 'onVolumeClick', unmute: 'onVolumeClick' }[input.control];
    const actionTarget = volumeControl || muteControl ? controller : api;
    const queueControl = input.control === 'next';
    const selector = '.next-button.ytmusic-player-bar';
    const enabled = button => button?.isConnected === true && typeof button.click === 'function' &&
      button.disabled !== true && !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') !== 'true';
    let queueButton;
    if (queueControl) {
      // Music owns the queue, which can differ from the embedded video playlist.
      // Invoke its exact control, as the user would, without focusing the page.
      const buttons = bar.querySelectorAll(selector);
      if (buttons.length !== 1 || !enabled(buttons[0])) return failed('control_method');
      queueButton = buttons[0];
    } else if (!previousControl && typeof actionTarget[method] !== 'function') return failed('control_method');
    // Read Music's own queue, not the embedded video's unrelated playlist.
    // selectQueueItem takes the original item and looks it up by endpoint index.
    let previousPhase = 'control_identity';
    function previousTarget() {
      const queue = controller.queue;
      if (!queue || typeof queue.getItems !== 'function' || typeof queue.getCurrentItemIndex !== 'function' ||
          typeof queue.selectQueueItem !== 'function' || typeof queue.store?.getState !== 'function') { previousPhase = 'control_api'; return null; }
      const state = queue.store.getState(), mode = state?.queue?.playbackContentMode;
      if (state?.castStatus?.castConnectionData?.castConnectionState !== 'DISCONNECTED' ||
          !['ATV_PREFERRED', 'OMV_PREFERRED'].includes(mode)) { previousPhase = 'control_context'; return null; }
      const items = queue.getItems(), index = queue.getCurrentItemIndex();
      if (!Array.isArray(items) || items.length > 10000 || !Number.isInteger(index) || index <= 0 || index >= items.length) return null;
      const primary = item => item?.playlistPanelVideoWrapperRenderer ?
        (item.playlistPanelVideoRenderer ? undefined : item.playlistPanelVideoWrapperRenderer.primaryRenderer?.playlistPanelVideoRenderer) : item?.playlistPanelVideoRenderer;
      const endpoint = renderer => renderer?.navigationEndpoint?.watchEndpoint;
      const variant = item => {
        const main = primary(item), wrapper = item?.playlistPanelVideoWrapperRenderer;
        if (!wrapper) return main;
        const type = endpoint(main)?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
        if (typeof type !== 'string') return undefined;
        const audio = ['MUSIC_VIDEO_TYPE_ATV', 'MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK'].includes(type);
        return audio === (mode === 'ATV_PREFERRED') ? main : wrapper.counterpart?.[0]?.counterpartRenderer?.playlistPanelVideoRenderer;
      };
      const id = renderer => {
        const value = renderer?.videoId;
        return typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value) && endpoint(renderer)?.videoId === value ? value : undefined;
      };
      const keys = new Set(); let selected = -1;
      for (let i = 0; i < items.length; i++) {
        const renderer = primary(items[i]), key = endpoint(renderer)?.index;
        if (!Number.isSafeInteger(key) || key < 0 || keys.has(key)) return null;
        keys.add(key);
        if (renderer.selected === true) { if (selected !== -1) return null; selected = i; }
      }
      if (selected !== index || id(variant(items[index])) !== input.expectedVideoID) return null;
      let targetIndex = index - 1;
      while (targetIndex >= 0 && (primary(items[targetIndex])?.isPlayable === false || variant(items[targetIndex])?.isPlayable === false)) targetIndex--;
      const item = items[targetIndex], targetVideoID = id(variant(item));
      if (!targetVideoID || targetVideoID === input.expectedVideoID) return null;
      return { queue, index, mode, item, key: endpoint(primary(item)).index, targetVideoID };
    }
    const previous = previousControl ? previousTarget() : undefined;
    if (previousControl && !previous) return failed(previousPhase);
    if (previousControl && input.inspect !== true && previous.targetVideoID !== input.expectedTargetVideoID) return failed('control_identity');
    let satisfied = (input.control === 'play' && state === 1) || (input.control === 'pause' && state === 2);
    if (volumeControl) {
      if (typeof api.getVolume !== 'function') return failed('control_volume_api');
      const raw = api.getVolume(), current = controller.isMuted ? 0 : controller.volume;
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 100 ||
          typeof controller.isMuted !== 'boolean' || !level(controller.volume) ||
          (relativeVolume && current !== input.initialVolume)) return failed('control_volume');
      // Music keeps its own volume state for the slider and later tracks.
      // Update that state even when the player already has the requested value.
    }
    if (muteControl) {
      if (typeof api.isMuted !== 'function') return failed('control_muted_api');
      const muted = api.isMuted();
      if (typeof muted !== 'boolean' || muted !== controller.isMuted || !level(controller.volume) ||
          (controller.volume === 0 && !muted)) return failed('control_muted');
      satisfied = muted === (input.control === 'mute');
    }
    if (Date.now() >= input.expiresAt || location.href !== input.expectedURL || api.getVideoData()?.video_id !== input.expectedVideoID ||
        document.querySelectorAll('#movie_player').length !== 1 || document.querySelectorAll('#movie_player')[0] !== api ||
        document.querySelectorAll('ytmusic-player-bar').length !== 1 || document.querySelectorAll('ytmusic-player-bar')[0] !== bar) return failed('control_changed');
    if ((volumeControl || muteControl || previousControl) && (bar.polymerController ?? bar) !== controller) return failed('control_changed');
    if (previousControl) {
      const fresh = previousTarget();
      if (!fresh || fresh.queue !== previous.queue || fresh.index !== previous.index || fresh.mode !== previous.mode ||
          fresh.item !== previous.item || fresh.key !== previous.key || fresh.targetVideoID !== previous.targetVideoID) return failed('control_changed');
      if (input.inspect === true) return { ok: true, attempted: false, targetVideoID: previous.targetVideoID };
    }
    if (queueControl) {
      const buttons = bar.querySelectorAll(selector);
      if (buttons.length !== 1 || buttons[0] !== queueButton || !enabled(queueButton)) return failed('control_changed');
    }
    if (Date.now() >= input.expiresAt || location.href !== input.expectedURL || api.getVideoData()?.video_id !== input.expectedVideoID) return failed('control_changed');
    if (satisfied) return { ok: true, attempted };
    attempted = true;
    if (previousControl) previous.queue.selectQueueItem(previous.item);
    else if (queueControl) queueButton.click();
    else if (volumeControl) actionTarget[method](input.value);
    else actionTarget[method]();
    return { ok: true, attempted };
  } catch { return failed('control_exception'); }
}
