import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createController } from '../controller.mjs';

const url = 'https://www.youtube.com/watch?v=TQqBjSAK52s&list=PL_queue';
const current = 'TQqBjSAK52s', previous = '-u-nzTDFiSQ', next = 'JJ0lwY_QWQw';
const doc = 'B1100000000040008000000000000900';
const id = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function pageFixture() {
  const f = { now: 1000, url, videoID: current, playlistID: 'PL_queue', effects: [], ready: 'complete', state: 1, ad: -1, playerType: 1, managers: 1 };
  f.app = { isConnected: true, polymerController: { hasPendingNavigation: false } };
  f.player = { isConnected: true, getVideoData: () => ({ video_id: f.videoID }), getPlayerState: () => f.state,
    getPlaylistId: () => f.playlistID, getAdState: () => f.ad, getPresentingPlayerType: () => f.playerType,
    getCurrentTime: () => 34, nextVideo: () => f.effects.push('playerNext'), previousVideo: () => { throw Error('Do not rewind or guess previous'); },
    querySelectorAll: selector => selector === '.ytp-next-button' ? f.buttons : [] };
  f.button = { isConnected: true, disabled: false, getAttribute: name => name === 'href' ? `/watch?v=${next}` : null, hasAttribute: () => false };
  f.buttons = [f.button];
  f.panel = { isConnected: true, loopOn: false, shuffleOn: false, data: { playlistId: 'PL_queue', contents: [
    { playlistPanelVideoRenderer: { videoId: previous } }, { playlistPanelVideoRenderer: { videoId: current, selected: true } },
    { playlistPanelVideoRenderer: { videoId: next } },
  ] } };
  f.set = { mode: 'NORMAL', nextButtonVideo: { watchEndpoint: { videoId: next, playlistId: 'PL_queue' } },
    previousButtonVideo: { watchEndpoint: { videoId: previous, playlistId: 'PL_queue' } } };
  f.manager = { isConnected: true };
  f.manager.polymerController = { hostElement: f.manager, playlistComponent: f.panel, autoplayData: { sets: [f.set] },
    playerManager_: { getPlayer: () => f.player }, onPlaylistNext: () => f.effects.push('queueNext'), onPlaylistPrevious: () => f.effects.push('queuePrevious') };
  const context = { Date: { now: () => f.now }, URL, Number, Object,
    location: { get href() { return f.url; }, get origin() { return new URL(f.url).origin; } },
    document: { get readyState() { return f.ready; }, querySelectorAll: selector => selector === 'ytd-app' ? [f.app]
      : selector === '#movie_player' ? [f.player] : selector === 'yt-playlist-manager' ? Array(f.managers).fill(f.manager) : [] } };
  context.window = context; context.top = context;
  f.run = async (control, changes = {}) => {
    const module = await import('../page-youtube-controls.mjs');
    return vm.runInNewContext(`(${module.controlYouTubePage.toString()})(input)`, { ...context,
      input: { control, expectedURL: url, expectedVideoID: current, expiresAt: 2000,
        ...(changes.inspect === true ? {} : { expectedTargetVideoID: control === 'next' ? next : previous, expectedPlaylistID: 'PL_queue' }), ...changes } });
  };
  return f;
}

test('YouTube queue controls inspect exact target then select once without previous-button rewind', async () => {
  for (const control of ['next', 'previous']) {
    const f = pageFixture();
    const proof = await f.run(control, { inspect: true });
    assert.equal(proof.ok, true); assert.equal(proof.attempted, false); assert.equal(proof.targetVideoID, control === 'next' ? next : previous);
    assert.equal(proof.targetPlaylistID, 'PL_queue'); assert.equal(f.effects.length, 0);
    assert.equal((await f.run(control)).ok, true); assert.deepEqual(f.effects, [control === 'next' ? 'queueNext' : 'queuePrevious']);
  }
});
test('YouTube queue target follows the actual loop/shuffle mode rather than adjacent DOM order', async () => {
  const f = pageFixture(); f.panel.shuffleOn = true;
  f.manager.polymerController.autoplayData.sets.push({ mode: 'SHUFFLE', nextButtonVideo: { watchEndpoint: { videoId: previous, playlistId: 'PL_queue' } } });
  assert.equal((await f.run('next', { inspect: true })).targetVideoID, previous);
  assert.equal((await f.run('next', { expectedTargetVideoID: previous })).ok, true); assert.deepEqual(f.effects, ['queueNext']);
});
test('unset YouTube loop/shuffle flags mean off and preserve the exact queue mode and single effect', async () => {
  const targets = { NORMAL: next, LOOP: previous, SHUFFLE: 'Y_2y4y0kQig', LOOP_SHUFFLE: 'Ofyvd03j6xI' };
  for (const loopOn of [undefined, false, true]) for (const shuffleOn of [undefined, false, true]) {
    for (const control of ['next', 'previous']) {
      const f = pageFixture(); f.panel.loopOn = loopOn; f.panel.shuffleOn = shuffleOn;
      f.manager.polymerController.autoplayData.sets = Object.entries(targets).map(([mode, videoId]) => ({ mode,
        nextButtonVideo: { watchEndpoint: { videoId, playlistId: 'PL_queue' } },
        previousButtonVideo: { watchEndpoint: { videoId, playlistId: 'PL_queue' } },
      }));
      const mode = loopOn ? (shuffleOn ? 'LOOP_SHUFFLE' : 'LOOP') : (shuffleOn ? 'SHUFFLE' : 'NORMAL');
      const proof = await f.run(control, { inspect: true });
      assert.equal(proof.ok, true, `${control}: ${loopOn}/${shuffleOn}`);
      assert.equal(proof.targetVideoID, targets[mode]); assert.deepEqual(f.effects, []);
      const result = await f.run(control, { expectedTargetVideoID: targets[mode] });
      assert.equal(result.ok, true); assert.equal(result.attempted, true);
      assert.deepEqual(f.effects, [control === 'next' ? 'queueNext' : 'queuePrevious']);
    }
  }
});
test('YouTube loop/shuffle flags reject nonboolean values other than undefined without coercion or effect', async () => {
  for (const key of ['loopOn', 'shuffleOn']) for (const value of [null, 0, 1, 'false', 'true', {}, []]) {
    const f = pageFixture(); f.panel[key] = value;
    const result = await f.run('next');
    assert.equal(result.ok, false); assert.equal(result.attempted, false); assert.equal(result.phase, 'control_state');
    assert.deepEqual(f.effects, []);
  }
});
test('standalone Next follows the actual enabled player target and standalone Previous has no invented history', async () => {
  const f = pageFixture(); f.playlistID = ''; f.manager.polymerController.playlistComponent = null;
  assert.equal((await f.run('next', { inspect: true })).targetVideoID, next);
  assert.equal((await f.run('next', { expectedPlaylistID: undefined })).ok, true); assert.deepEqual(f.effects, ['playerNext']);
  f.effects = []; const result = await f.run('previous', { inspect: true });
  assert.equal(result.ok, false); assert.equal(result.code, 'no_previous'); assert.equal(result.attempted, false); assert.deepEqual(f.effects, []);
});
test('queue boundaries and disabled next return finite unavailable-target codes without an effect', async () => {
  for (const control of ['next', 'previous']) {
    const f = pageFixture(); delete f.set[control === 'next' ? 'nextButtonVideo' : 'previousButtonVideo'];
    const result = await f.run(control, { inspect: true }); assert.equal(result.code, `no_${control}`); assert.equal(result.attempted, false); assert.deepEqual(f.effects, []);
  }
  const f = pageFixture(); f.playlistID = ''; f.button.getAttribute = name => name === 'aria-disabled' ? 'true' : `/watch?v=${next}`;
  assert.equal((await f.run('next', { inspect: true })).code, 'no_next'); assert.deepEqual(f.effects, []);
});
test('stale source, target, queue, origin, ad, Cast and deadline reject before a YouTube effect', async () => {
  for (const mode of ['url', 'origin', 'video', 'deadline', 'pending', 'loading', 'manager', 'playerManager', 'selected', 'playlist', 'duplicateMode', 'target', 'targetPlaylist', 'ad', 'cast', 'control', 'extra']) {
    const f = pageFixture(); let changes = {};
    if (mode === 'url') f.url = 'https://www.youtube.com/'; if (mode === 'origin') f.url = url.replace('www.', 'music.');
    if (mode === 'video') f.videoID = next; if (mode === 'deadline') f.now = 2000;
    if (mode === 'pending') f.app.polymerController.hasPendingNavigation = true; if (mode === 'loading') f.ready = 'loading';
    if (mode === 'manager') f.managers = 2; if (mode === 'playerManager') f.manager.polymerController.playerManager_.getPlayer = () => ({});
    if (mode === 'selected') f.panel.data.contents[0].playlistPanelVideoRenderer.selected = true;
    if (mode === 'playlist') f.panel.data.playlistId = 'PL_other'; if (mode === 'duplicateMode') f.manager.polymerController.autoplayData.sets.push(f.set);
    if (mode === 'target') changes.expectedTargetVideoID = previous; if (mode === 'targetPlaylist') changes.expectedPlaylistID = 'PL_other';
    if (mode === 'ad') f.ad = 1; if (mode === 'cast') f.playerType = 3; if (mode === 'control') changes.control = 'pause'; if (mode === 'extra') changes.source = 'arbitrary';
    const result = await f.run('next', changes); assert.equal(result.ok, false, mode); assert.equal(result.attempted, false, mode); assert.deepEqual(f.effects, [], mode);
  }
});
test('a queue method exception after one invocation is uncertain and has no fallback effect', async () => {
  const f = pageFixture(); f.manager.polymerController.onPlaylistPrevious = () => { f.effects.push('queuePrevious'); throw Error('After invocation'); };
  const result = await f.run('previous'); assert.equal(result.ok, false); assert.equal(result.attempted, true); assert.deepEqual(f.effects, ['queuePrevious']);
});

function controllerFixture(saved = {}) {
  const f = { now: 1000, active: true, saved, effects: [], scripts: [], tab: { id: 27, windowId: 9, url, status: 'complete', incognito: false }, doc,
    page: { ok: true, url, videoID: current, playlistID: 'PL_queue', playerState: 1, mediaPlaying: true, mediaPaused: false, positionSeconds: 34 },
    proof: { ok: true, attempted: false, targetVideoID: next, targetPlaylistID: 'PL_queue' }, uncertain: false, beforeScript: null };
  const clone = value => structuredClone(value), forbidden = async () => { throw Error('No focus/window/tab effect allowed'); };
  f.chrome = { tabs: { query: async () => [clone(f.tab)], get: async () => clone(f.tab), update: forbidden, create: forbidden, remove: forbidden },
    windows: { get: async () => ({ id: 9, type: 'app', incognito: false, state: 'minimized' }), update: forbidden, create: forbidden, remove: forbidden },
    storage: { session: { get: async key => ({ [key]: clone(saved[key]) }), set: async data => Object.assign(saved, clone(data)) } },
    scripting: { executeScript: async options => {
      f.scripts.push(options); await f.beforeScript?.(options);
      if (options.target.documentIds && !options.target.documentIds.includes(f.doc)) throw Error('Document replaced');
      const control = options.func.name === 'controlYouTubePage', inspect = control && options.args[0].inspect === true;
      if (control && !inspect) { f.effects.push(options); if (f.uncertain) throw Error('After dispatch'); }
      return [{ frameId: 0, documentId: f.doc, result: clone(inspect ? f.proof : control ? { ok: true, attempted: true } : f.page) }];
    } } };
  f.controller = createController(f.chrome, { now: () => f.now, timeoutMs: 100 });
  f.request = (n = 1, operation = 'playerControl', changes = {}) => ({ kind: 'request', id: id(n), expiresAt: 3000, service: 'youtube', operation,
    ...(operation === 'playerControl' ? { control: 'next', expectedTabID: 27, expectedWindowID: 9, expectedURL: f.tab.url } : { controlID: id(1) }), ...changes });
  f.run = request => f.controller.handle(request ?? f.request(), () => f.active);
  return f;
}
test('YouTube next/previous stay in their exact service document and require the intended actual target', async () => {
  for (const control of ['next', 'previous']) {
    const f = controllerFixture(); f.proof.targetVideoID = control === 'next' ? next : previous;
    const accepted = await f.run(f.request(1, 'playerControl', { control }));
    assert.equal(accepted.ok, true); assert.equal(accepted.service, 'youtube'); assert.equal(accepted.initialVideoID, current);
    assert.equal(accepted.url, url); assert.equal(accepted.documentID, doc); assert.equal('expectedVideoID' in accepted, false);
    f.tab.url = f.page.url = `https://www.youtube.com/watch?v=${f.proof.targetVideoID}&list=PL_queue`;
    for (const [n, actual] of [current, control === 'next' ? previous : next, f.proof.targetVideoID].entries()) {
      f.page.videoID = actual; const status = await f.run(f.request(n + 2, 'controlStatus'));
      assert.equal(status.ok, true); assert.equal(status.ready, actual === f.proof.targetVideoID); assert.equal(status.paused, false);
    }
    assert.equal(f.effects.length, 1); assert.ok(f.scripts.every(script => script.target.tabId === 27));
    assert.ok(f.effects.every(script => script.target.documentIds[0] === doc)); assert.equal(f.saved.remoteMacMusicSessionV1, undefined);
  }
});
test('YouTube player commands reject Music-only controls, values, mixed origin and missing target without effects', async () => {
  for (const change of [{ control: 'pause' }, { control: 'volume_up' }, { value: 1 }, { service: 'music' }, { expectedURL: url.replace('www.', 'music.') }]) {
    const f = controllerFixture(); assert.equal((await f.run(f.request(1, 'playerControl', change))).ok, false); assert.equal(f.effects.length, 0);
  }
  const f = controllerFixture(); f.proof = { ok: false, attempted: false, code: 'no_next' };
  assert.equal((await f.run()).code, 'no_next'); assert.equal(f.effects.length, 0);
});
test('YouTube durable controls never replay after uncertainty and allow read-only exact-target reconciliation', async () => {
  const f = controllerFixture(), request = f.request(); f.uncertain = true;
  assert.equal((await f.run(request)).code, 'unknown'); assert.equal(f.effects.length, 1);
  f.uncertain = false; f.controller = createController(f.chrome, { now: () => f.now });
  assert.equal((await f.run(request)).code, 'unknown'); assert.equal(f.effects.length, 1);
  assert.equal((await f.run(f.request(2))).code, 'pending_navigation'); assert.equal(f.effects.length, 1);
  f.page.videoID = next; f.tab.url = f.page.url = `https://www.youtube.com/watch?v=${next}&list=PL_queue`;
  assert.equal((await f.run(f.request(3, 'controlStatus'))).ready, true); assert.equal(f.effects.length, 1);
});
test('YouTube control transition tolerates only its accepted target loading in the pinned document', async () => {
  for (const mode of ['target', 'different', 'foreign', 'document']) {
    const f = controllerFixture(); assert.equal((await f.run()).ok, true);
    f.tab.status = 'loading'; f.tab.pendingUrl = `https://www.youtube.com/watch?v=${next}&list=PL_queue`;
    f.page = { ok: false };
    if (mode === 'different') f.tab.pendingUrl = `https://www.youtube.com/watch?v=${previous}&list=PL_queue`;
    if (mode === 'foreign') f.tab.pendingUrl = 'https://example.com/';
    if (mode === 'document') f.doc = 'C1100000000040008000000000000900';
    const status = await f.run(f.request(2, 'controlStatus'));
    assert.equal(status.ok, mode === 'target', mode); if (status.ok) { assert.equal(status.ready, false); assert.equal(status.playing, false); assert.equal(status.paused, false); }
    assert.equal(f.effects.length, 1);
  }
});

test('a changed queue target or expired final player read cannot dispatch a stale YouTube effect', async () => {
  for (const mode of ['target', 'deadline']) {
    const f = pageFixture(); let reads = 0;
    f.player.getPlayerState = () => {
      reads++;
      if (mode === 'target' && reads === 2) f.set.nextButtonVideo.watchEndpoint.videoId = previous;
      if (mode === 'deadline' && reads === 3) f.now = 2000;
      return f.state;
    };
    const result = await f.run('next'); assert.equal(result.ok, false, mode); assert.equal(result.attempted, false, mode); assert.deepEqual(f.effects, []);
  }
});
test('cancellation or document replacement between target inspection and dispatch never follows another document', async () => {
  for (const mode of ['cancel', 'document']) {
    const f = controllerFixture();
    f.beforeScript = options => {
      if (options.func.name === 'controlYouTubePage' && options.args[0].inspect === true) {
        if (mode === 'cancel') f.active = false; else f.doc = 'C1100000000040008000000000000900';
      }
    };
    assert.equal((await f.run()).ok, false, mode); assert.equal(f.effects.length, 0);
  }
});
test('loaded YouTube control proof requires actual playlist and never emits Music volume fields', async () => {
  const f = controllerFixture(); assert.equal((await f.run()).ok, true);
  f.tab.url = f.page.url = `https://www.youtube.com/watch?v=${next}&list=PL_queue`; f.page.videoID = next;
  f.page.playlistID = 'PL_wrong'; f.page.volume = 20; f.page.muted = false;
  const wrong = await f.run(f.request(2, 'controlStatus')); assert.equal(wrong.ready, false); assert.equal('volume' in wrong, false); assert.equal('muted' in wrong, false);
  f.page.playlistID = 'PL_queue'; f.page.playerState = 2; f.page.mediaPlaying = false; f.page.mediaPaused = true;
  const paused = await f.run(f.request(3, 'controlStatus')); assert.equal(paused.ready, false); assert.equal(paused.playing, false); assert.equal(paused.paused, true);
});
test('a proven unavailable queue boundary does not block a fresh explicit control request', async () => {
  const f = controllerFixture(); f.proof = { ok: false, attempted: false, code: 'no_next' };
  assert.equal((await f.run()).code, 'no_next');
  f.proof = { ok: true, attempted: false, targetVideoID: previous, targetPlaylistID: 'PL_queue' };
  assert.equal((await f.run(f.request(2, 'playerControl', { control: 'previous' }))).ok, true); assert.equal(f.effects.length, 1);
});

test('YouTube target inspection reports only finite guard phases and performs no effect on failure', async () => {
  const cases = [
    ['control_api', f => { f.managers = 0; }],
    ['control_api', f => { f.manager.polymerController.hostElement = {}; }],
    ['control_movie_video_data', f => { f.manager.polymerController.playerManager_.getPlayer = () => ({}); }],
    ['control_bar', f => { f.panel.isConnected = false; }],
    ['control_bar', f => { f.panel.data.contents = null; }],
    ['control_identity', f => { f.panel.data.contents[1].playlistPanelVideoRenderer.videoId = next; }],
    ['control_state', f => { f.panel.shuffleOn = 'false'; }],
    ['control_value', f => { f.manager.polymerController.autoplayData = {}; }],
    ['control_value', f => { f.set.mode = 'OTHER'; }],
    ['control_method', f => { f.set.nextButtonVideo.watchEndpoint.playlistId = 'PL_other'; }],
    ['control_method', f => { delete f.manager.polymerController.onPlaylistNext; }],
  ];
  for (const [phase, change] of cases) {
    const f = pageFixture(); change(f); const result = await f.run('next', { inspect: true });
    assert.equal(result.ok, false, phase); assert.equal(result.attempted, false, phase); assert.equal(result.phase, phase);
    assert.deepEqual(Object.keys(result).sort(), ['attempted', 'ok', 'phase']); assert.deepEqual(f.effects, []);
  }
});

test('YouTube status emits one finite diagnostic without changing readiness or exposing page data', async () => {
  for (const diagnostic of ['shell_unready', 'target_missing', 'target_unchanged', 'target_other', 'playlist_mismatch', 'paused', 'buffering', 'content_not_playing', 'verified']) {
    const f = controllerFixture(); assert.equal((await f.run()).ok, true);
    f.page.videoID = next; f.page.shellReady = true;
    f.tab.url = f.page.url = `https://www.youtube.com/watch?v=${next}&list=PL_queue`;
    if (diagnostic === 'shell_unready') { f.page.shellReady = false; delete f.page.videoID; f.page.mediaPlaying = false; }
    if (diagnostic === 'target_missing') delete f.page.videoID;
    if (diagnostic === 'target_unchanged') f.page.videoID = current;
    if (diagnostic === 'target_other') f.page.videoID = previous;
    if (diagnostic === 'playlist_mismatch') f.page.playlistID = 'PL_wrong';
    if (diagnostic === 'paused') { f.page.playerState = 2; f.page.mediaPlaying = false; f.page.mediaPaused = true; }
    if (diagnostic === 'buffering') { f.page.playerState = 3; f.page.mediaPlaying = false; }
    if (diagnostic === 'content_not_playing') f.page.mediaPlaying = false;
    const result = await f.run(f.request(2, 'controlStatus'));
    assert.equal(result.ok, true, diagnostic); assert.equal(result.diagnostic, diagnostic); assert.equal(result.ready, diagnostic === 'verified');
    assert.equal(typeof result.diagnostic, 'string'); assert.equal(f.effects.length, 1);
  }
});
test('accepted YouTube loading reports shell_unready without replaying or claiming an actual video', async () => {
  const f = controllerFixture(); assert.equal((await f.run()).ok, true);
  f.tab.status = 'loading'; f.tab.pendingUrl = `https://www.youtube.com/watch?v=${next}&list=PL_queue`; f.page = { ok: false };
  const result = await f.run(f.request(2, 'controlStatus'));
  assert.equal(result.ok, true); assert.equal(result.diagnostic, 'shell_unready'); assert.equal(result.ready, false); assert.equal(result.playing, false);
  assert.equal('videoID' in result, false); assert.equal(f.effects.length, 1);
});

test('a stable YouTube PlayerProxy is accepted only through its exact connected ytd-player host and matching identities', async () => {
  const f = pageFixture();
  const proxy = { getVideoData: () => ({ video_id: current }), getPlaylistId: () => 'PL_queue' };
  const host = { localName: 'ytd-player', isConnected: true, querySelectorAll: () => [f.player], getPlayer: () => proxy };
  f.manager.polymerController.playerManager_ = host;
  assert.equal((await f.run('next', { inspect: true })).targetVideoID, next);
  assert.equal((await f.run('next')).ok, true); assert.deepEqual(f.effects, ['queueNext']);
});
test('a detached, foreign, ambiguous, mismatched or replaced YouTube PlayerProxy fails before any effect', async () => {
  for (const mode of ['detached', 'hostType', 'foreignPlayer', 'duplicatePlayer', 'video', 'playlist', 'missingAPI', 'proxyRace']) {
    const f = pageFixture();
    const proxy = { getVideoData: () => ({ video_id: mode === 'video' ? next : current }), getPlaylistId: () => mode === 'playlist' ? 'PL_other' : 'PL_queue' };
    const host = { localName: mode === 'hostType' ? 'div' : 'ytd-player', isConnected: mode !== 'detached',
      querySelectorAll: () => mode === 'foreignPlayer' ? [{}] : mode === 'duplicatePlayer' ? [f.player, f.player] : [f.player], getPlayer: () => proxy };
    if (mode === 'missingAPI') delete proxy.getVideoData;
    if (mode === 'proxyRace') { let reads = 0; host.getPlayer = () => ++reads === 1 ? proxy : { ...proxy }; }
    f.manager.polymerController.playerManager_ = host;
    const result = await f.run('next'); assert.equal(result.ok, false, mode); assert.equal(result.attempted, false, mode); assert.deepEqual(f.effects, []);
  }
});
