import test from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../controller.mjs';

const origin = 'https://music.youtube.com';
const oldURL = `${origin}/watch?v=TQqBjSAK52s`, nextURL = `${origin}/watch?v=-u-nzTDFiSQ`;
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const documentID = 'A1100000000040008000000000000900';
const clone = x => structuredClone(x);
function fixture(saved = {}) {
  const f = { now: 1000, active: true, saved, effects: [], scripts: [], focuses: [], updates: [], minimizes: [],
    tab: { id: 17, windowId: 8, url: oldURL, status: 'complete', incognito: false },
    window: { id: 8, type: 'app', incognito: false, state: 'normal' }, all: null, documentID,
    page: { ok: true, url: oldURL, videoID: 'TQqBjSAK52s', playerState: 1, mediaPlaying: true, positionSeconds: 7 },
    beforeScript: null, beforeStore: null, beforeGet: null, beforeWindow: null, onMinimize: null,
    scriptError: false, actionResult: { ok: true } };
  f.chrome = {
    tabs: { query: async () => clone(f.all ?? [f.tab]), get: async value => {
      await f.beforeGet?.(); if (!f.tab || value !== f.tab.id) throw Error(`No tab with id: ${value}.`); return clone(f.tab);
    }, update: async (...args) => { f.updates.push(args); throw Error('Forbidden URL update'); } },
    windows: { get: async () => { await f.beforeWindow?.(); return clone(f.window); }, update: async (windowID, changes) => {
      if (changes.state === 'minimized') {
        f.minimizes.push({ windowID, changes });
        if (f.onMinimize) return f.onMinimize(windowID, changes);
        f.window.state = 'minimized'; return clone(f.window);
      }
      f.focuses.push([windowID, changes]); throw Error('Forbidden focus');
    } },
    storage: { session: { get: async key => ({ [key]: clone(saved[key]) }), set: async data => { await f.beforeStore?.(); Object.assign(saved, clone(data)); } } },
    scripting: { executeScript: async options => {
      f.scripts.push(options); await f.beforeScript?.(options);
      if (options.target.documentIds && !options.target.documentIds.includes(f.documentID)) throw Error('No matching document');
      const action = options.func.name === 'navigateMusicPage';
      if (action) { f.effects.push(options); if (f.scriptError) throw Error('Injection outcome unknown'); }
      return [{ frameId: 0, documentId: f.documentID, result: action ? clone(f.actionResult) : clone(f.page) }];
    } },
  };
  f.controller = createController(f.chrome, { now: () => f.now, timeoutMs: 40 });
  f.request = (n = 1, operation = 'navigateBackground', changes = {}) => ({ kind: 'request', id: id(n), operation, expiresAt: f.now + 3000,
    ...(operation === 'navigateBackground' ? { expectedTabID: 17, expectedWindowID: 8, expectedURL: oldURL, url: nextURL }
      : operation === 'playbackStatus' ? { navigationID: id(1) }
      : operation === 'minimizeWindow' ? { navigationID: id(1), expectedTabID: 17, expectedWindowID: 8, expectedURL: oldURL } : {}), ...changes });
  f.run = request => f.controller.handle(request ?? f.request(), () => f.active);
  return f;
}

test('background navigation injects one exact-document event without focus or URL update', async () => {
  const f = fixture(); const result = await f.run();
  assert.equal(result.ok, true); assert.equal(result.documentID, documentID);
  assert.equal(result.tabID, 17); assert.equal(result.windowID, 8); assert.equal(result.url, nextURL);
  assert.equal(f.effects.length, 1); assert.equal(f.focuses.length, 0); assert.equal(f.updates.length, 0);
  assert.deepEqual(f.effects[0].target, { tabId: 17, documentIds: [documentID] });
  assert.equal(f.effects[0].world, 'MAIN');
  assert.equal(f.effects[0].args[0].videoID, '-u-nzTDFiSQ');
});
test('background target IDs, app type, URL and request shape are strict', async () => {
  for (const changes of [{ expectedTabID: 99 }, { expectedWindowID: 99 }, { expectedURL: origin+'/' }, { extra: true }, { expectedTabID: -1 }]) {
    const f = fixture(); assert.equal((await f.run(f.request(1, 'navigateBackground', changes))).ok, false); assert.equal(f.effects.length, 0);
  }
  const f = fixture(); f.window.type = 'normal'; assert.equal((await f.run()).ok, false); assert.equal(f.effects.length, 0);
});
test('background duplicate admission survives worker restart without another event', async () => {
  const f = fixture(); const request = f.request(); const result = await f.run(request); assert.equal(result.ok, true);
  const restarted = createController(f.chrome, { now: () => f.now });
  assert.deepEqual(await restarted.handle(request), result); assert.equal(f.effects.length, 1);
});
test('disconnect, target change or document replacement during preflight prevents the event', async () => {
  for (const mode of ['disconnect', 'url', 'document']) {
    const f = fixture(); f.beforeScript = async () => {
      if (mode === 'disconnect') f.active = false;
      if (mode === 'url') f.tab.url = origin+'/';
      if (mode === 'document' && f.scripts.length === 2) f.documentID = 'A1100000000040008000000000000901';
    };
    const result = await f.run(); assert.equal(result.ok, false); assert.equal(f.effects.length, 0);
  }
});
test('malformed page results and missing scripting API fail without navigation fallback', async () => {
  for (const mode of ['document', 'uuid', 'zero', 'page', 'api']) {
    const f = fixture(); if (mode === 'document') f.documentID = 'bad';
    if (mode === 'uuid') f.documentID = id(900);
    if (mode === 'zero') f.documentID = '0'.repeat(32);
    if (mode === 'page') f.page = { ok: true, url: 'https://example.com/' };
    if (mode === 'api') delete f.chrome.scripting;
    assert.equal((await f.run()).ok, false); assert.equal(f.effects.length, 0); assert.equal(f.updates.length, 0);
  }
});
test('playback proof is read-only, exact-media and retains original document after dispatch TTL', async () => {
  const f = fixture(); assert.equal((await f.run()).ok, true); f.now += 4000;
  f.page = { ok: true, url: `${origin}/search?q=old`, videoID: '-u-nzTDFiSQ', playerState: 1, mediaPlaying: true, positionSeconds: 3.5 };
  f.tab.url = f.page.url;
  const result = await f.run(f.request(2, 'playbackStatus'));
  assert.equal(result.ok, true); assert.equal(result.ready, true); assert.equal(result.playing, true);
  assert.equal(result.videoID, '-u-nzTDFiSQ'); assert.equal(result.positionSeconds, 3.5);
  assert.equal(result.documentID, documentID); assert.equal(f.effects.length, 1);
});
test('wrong song, paused state and absent position never become playing proof', async () => {
  const f = fixture(); await f.run();
  let result = await f.run(f.request(2, 'playbackStatus')); assert.equal(result.ready, false); assert.equal(result.playing, false);
  f.page.videoID = '-u-nzTDFiSQ'; f.page.playerState = 2; delete f.page.positionSeconds;
  result = await f.run(f.request(3, 'playbackStatus')); assert.equal(result.ready, true); assert.equal(result.playing, false);
  assert.equal(result.positionSeconds, undefined); assert.equal(f.effects.length, 1);
});
test('status cannot follow another document, another operation or a closed binding', async () => {
  for (const mode of ['document', 'operation', 'tab']) {
    const f = fixture(); await f.run();
    if (mode === 'document') f.documentID = 'A1100000000040008000000000000901';
    if (mode === 'tab') f.tab.id = 99;
    const result = await f.run(f.request(2, 'playbackStatus', mode === 'operation' ? { navigationID: id(8) } : {}));
    assert.equal(result.ok, false); assert.equal(f.effects.length, 1);
  }
});
test('uncertain SPA effect is not repeated and following commands remain blocked until observed', async () => {
  const f = fixture(); f.scriptError = true; assert.equal((await f.run()).code, 'unknown');
  f.scriptError = false; assert.equal((await f.run(f.request(2))).code, 'pending_navigation');
  f.page.videoID = '-u-nzTDFiSQ'; f.page.playerState = 1;
  assert.equal((await f.run(f.request(3, 'playbackStatus'))).ready, true);
  assert.equal((await f.run(f.request(4))).ok, true); assert.equal(f.effects.length, 2);
});
test('inspect reports a retained valid app binding even when another Music tab appears', async () => {
  const f = fixture(); await f.run(); f.all = [f.tab, { ...f.tab, id: 18 }];
  const result = await f.run(f.request(2, 'inspect'));
  assert.equal(result.tabCount, 2); assert.equal(result.bound, true); assert.equal(result.tabID, 17);
});
test('playlist and seek fields map to bounded endpoint values without dropping parameters', async () => {
  const f = fixture(); await f.run(f.request(1, 'navigateBackground', { url: nextURL+'&list=PL_one&t=1m2s&index=3' }));
  assert.equal(f.effects.length, 1);
  assert.equal(f.effects[0].args[0].playlistID, 'PL_one'); assert.equal(f.effects[0].args[0].startTimeSeconds, 62); assert.equal(f.effects[0].args[0].index, 3);
});
test('playlist playback requires actual exact playlist identity and a loaded video rather than the matching URL', async () => {
  const f = fixture(), url = `${origin}/watch?list=RDCLAK5uy_requested`;
  assert.equal((await f.run(f.request(1, 'navigateBackground', { url }))).ok, true);
  assert.equal(f.effects[0].args[0].videoID, undefined);
  assert.equal(f.effects[0].args[0].playlistID, 'RDCLAK5uy_requested');
  f.tab.url = f.page.url = url;
  let requestID = 2;
  for (const playlistID of [undefined, 'RDCLAK5uy_other']) {
    f.page.playlistID = playlistID;
    const result = await f.run(f.request(requestID++, 'playbackStatus'));
    assert.equal(result.ready, false); assert.equal(result.playing, false);
  }
  f.page.playlistID = 'RDCLAK5uy_requested'; delete f.page.videoID;
  assert.equal((await f.run(f.request(requestID++, 'playbackStatus'))).ready, false);
  f.page.videoID = '-u-nzTDFiSQ';
  const result = await f.run(f.request(requestID++, 'playbackStatus'));
  assert.equal(result.ready, true); assert.equal(result.playing, true);
  assert.equal(result.playlistID, 'RDCLAK5uy_requested'); assert.equal(result.videoID, '-u-nzTDFiSQ');
  assert.equal(f.effects.length, 1); assert.equal(f.focuses.length, 0); assert.equal(f.updates.length, 0);
});
test('song and playlist transitions reuse one background app document without creating or closing tabs or windows', async () => {
  const f = fixture(), forbidden = [];
  for (const scope of ['tabs', 'windows']) for (const action of ['create', 'remove']) {
    f.chrome[scope][action] = async () => { forbidden.push(`${scope}.${action}`); throw Error('Forbidden window or tab effect'); };
  }
  const transitions = [
    { url: `${origin}/watch?list=PL_first`, videoID: '-u-nzTDFiSQ', playlistID: 'PL_first' },
    { url: `${origin}/watch?list=PL_second`, videoID: 'JJ0lwY_QWQw', playlistID: 'PL_second' },
    { url: oldURL, videoID: 'TQqBjSAK52s' },
    { url: `${origin}/watch?list=PL_first`, videoID: '-u-nzTDFiSQ', playlistID: 'PL_first' },
  ];
  for (let index = 0; index < transitions.length; index++) {
    const target = transitions[index], navigationID = 1 + index * 3;
    const accepted = await f.run(f.request(navigationID, 'navigateBackground', { expectedURL: f.tab.url, url: target.url }));
    assert.equal(accepted.ok, true); assert.equal(accepted.tabID, 17); assert.equal(accepted.windowID, 8); assert.equal(accepted.documentID, documentID);
    f.page = { ok: true, url: target.playlistID ? `${origin}/watch?v=${target.videoID}&list=${target.playlistID}` : target.url,
      videoID: target.videoID, ...(target.playlistID ? { playlistID: target.playlistID } : {}),
      playerState: 1, mediaPlaying: true, positionSeconds: 1 };
    f.tab.url = f.page.url;
    for (let sample = 1; sample <= 2; sample++) {
      f.page.positionSeconds = sample;
      const status = await f.run(f.request(navigationID + sample, 'playbackStatus', { navigationID: id(navigationID) }));
      assert.equal(status.ready, true); assert.equal(status.playing, true); assert.equal(status.positionSeconds, sample);
      assert.equal(status.tabID, 17); assert.equal(status.windowID, 8); assert.equal(status.documentID, documentID);
    }
  }
  assert.equal(f.effects.length, transitions.length); assert.equal(f.focuses.length, 0); assert.equal(f.updates.length, 0);
  assert.equal(f.minimizes.length, 0); assert.deepEqual(forbidden, []);
});
test('an exception after page dispatch stays uncertain and cannot be retried by either route', async () => {
  const f = fixture(); f.actionResult = { ok: false, attempted: true };
  assert.equal((await f.run()).code, 'unknown');
  assert.equal((await f.run(f.request(2))).code, 'pending_navigation');
  assert.equal((await f.run(f.request(3, 'navigate', { expectedURL: oldURL, url: nextURL }))).code, 'pending_navigation');
  assert.equal(f.effects.length, 1); assert.equal(f.updates.length, 0); assert.equal(f.focuses.length, 0);
});
test('a later command may reconcile an observed uncertain target through reads only', async () => {
  const f = fixture(); f.scriptError = true; await f.run(); f.scriptError = false;
  f.page.videoID = '-u-nzTDFiSQ';
  assert.equal((await f.run(f.request(2))).ok, true); assert.equal(f.effects.length, 2);
});
for (const transition of ['loading', 'pending', 'url']) {
  test(`playback proof is rejected when the tab changes to ${transition} after the injected read`, async () => {
    const f = fixture(); assert.equal((await f.run()).ok, true);
    f.page.videoID = '-u-nzTDFiSQ';
    f.beforeGet = async () => {
      if (f.scripts.length < 3) return;
      if (transition === 'loading') f.tab.status = 'loading';
      if (transition === 'pending') f.tab.pendingUrl = nextURL;
      if (transition === 'url') f.tab.url = origin + '/search?q=changed';
    };
    const result = await f.run(f.request(2, 'playbackStatus'));
    assert.equal(result.ok, false);
    assert.equal(result.code, transition === 'url' ? 'stale_binding' : 'pending_navigation');
    assert.equal(result.playing, undefined);
    assert.equal(f.saved.remoteMacMusicSessionV1.playback.confirmed, false);
    assert.equal(f.effects.length, 1); assert.equal(f.focuses.length, 0); assert.equal(f.updates.length, 0);
  });
}

test('inspect reports Music shell readiness without navigation or window effects', async () => {
  const f = fixture();
  assert.equal((await f.run(f.request(1, 'inspect'))).loaded, true);
  assert.equal(f.effects.length, 0); assert.equal(f.minimizes.length, 0); assert.equal(f.focuses.length, 0);
  for (const mode of ['loading', 'pending', 'shell', 'frozen', 'discarded']) {
    const f = fixture();
    if (mode === 'loading') f.tab.status = 'loading';
    if (mode === 'pending') f.tab.pendingUrl = nextURL;
    if (mode === 'shell') f.page = { ok: false };
    if (mode === 'frozen') f.tab.frozen = true;
    if (mode === 'discarded') f.tab.discarded = true;
    const result = await f.run(f.request(1, 'inspect'));
    assert.equal(result.ok, true); assert.equal(result.loaded, false, mode);
    assert.equal(result.tabID, 17); assert.equal(f.effects.length, 0);
  }
});
test('inspect cannot report ready from a page replaced during its shell probe', async () => {
  const f = fixture(); f.beforeScript = async () => { f.tab.url = origin + '/search?q=changed'; };
  const result = await f.run(f.request(1, 'inspect'));
  assert.equal(result.ok, false); assert.equal(result.code, 'stale_binding'); assert.equal(f.effects.length, 0);
});
test('inspect readiness rechecks loading after its shell probe', async () => {
  const f = fixture(); f.beforeScript = async () => { f.tab.status = 'loading'; };
  const result = await f.run(f.request(1, 'inspect'));
  assert.equal(result.ok, true); assert.equal(result.loaded, false); assert.equal(f.effects.length, 0);
});

async function playingFixture() {
  const f = fixture(); assert.equal((await f.run()).ok, true);
  f.page.videoID = '-u-nzTDFiSQ';
  assert.equal((await f.run(f.request(2, 'playbackStatus'))).playing, true);
  return f;
}
test('minimize changes only the exact confirmed Music window and verifies its state', async () => {
  const f = await playingFixture();
  const result = await f.run(f.request(3, 'minimizeWindow'));
  assert.deepEqual(result, { kind: 'reply', id: id(3), ok: true, tabID: 17, windowID: 8, minimized: true });
  assert.deepEqual(f.minimizes, [{ windowID: 8, changes: { state: 'minimized' } }]);
  assert.equal(f.effects.length, 1); assert.equal(f.updates.length, 0); assert.equal(f.focuses.length, 0);
});
test('minimize duplicate admission survives restart without a second window effect', async () => {
  const f = await playingFixture(), request = f.request(3, 'minimizeWindow');
  const result = await f.run(request); assert.equal(result.ok, true);
  const restarted = createController(f.chrome, { now: () => f.now });
  assert.deepEqual(await restarted.handle(request), result); assert.equal(f.minimizes.length, 1);
});
test('an already minimized exact Music window is confirmed without another effect', async () => {
  const f = await playingFixture(); f.window.state = 'minimized';
  assert.equal((await f.run(f.request(3, 'minimizeWindow'))).minimized, true);
  assert.equal(f.minimizes.length, 0);
});
test('minimize request shape and expected identity are strict', async () => {
  for (const changes of [{ navigationID: id(99) }, { expectedTabID: 99 }, { expectedWindowID: 99 },
    { expectedURL: origin + '/' }, { expectedURL: 'https://example.com/' }, { expectedTabID: -1 },
    { arbitrary: true }, { url: nextURL }, { navigationID: 'bad' }, { expiresAt: 1000 }]) {
    const f = await playingFixture();
    const result = await f.run(f.request(3, 'minimizeWindow', changes));
    assert.equal(result.ok, false); assert.equal(f.minimizes.length, 0);
  }
});
test('minimize requires previously accepted and confirmed playback', async () => {
  for (const mode of ['absent', 'unconfirmed', 'uncertain']) {
    const f = fixture();
    if (mode !== 'absent') { f.scriptError = mode === 'uncertain'; await f.run(); }
    if (mode === 'uncertain') { f.scriptError = false; f.page.videoID = '-u-nzTDFiSQ'; await f.run(f.request(2, 'playbackStatus')); }
    const result = await f.run(f.request(3, 'minimizeWindow'));
    assert.equal(result.code, 'stale_binding', mode); assert.equal(f.minimizes.length, 0);
  }
});
test('minimize requires fresh playing proof in the same live Music document', async () => {
  for (const mode of ['paused', 'differentSong', 'document', 'normalWindow', 'loading', 'pending', 'closed']) {
    const f = await playingFixture();
    if (mode === 'paused') f.page.playerState = 2;
    if (mode === 'differentSong') f.page.videoID = 'TQqBjSAK52s';
    if (mode === 'document') f.documentID = 'B1100000000040008000000000000900';
    if (mode === 'normalWindow') f.window.type = 'normal';
    if (mode === 'loading') f.tab.status = 'loading';
    if (mode === 'pending') f.tab.pendingUrl = nextURL;
    if (mode === 'closed') f.tab = null;
    const result = await f.run(f.request(3, 'minimizeWindow'));
    assert.equal(result.ok, false, mode); assert.equal(f.minimizes.length, 0);
  }
});
test('cancellation, expiry or changed URL during the fresh proof prevents minimization', async () => {
  for (const mode of ['cancel', 'expiry', 'url']) {
    const f = await playingFixture(); f.beforeScript = async () => {
      if (mode === 'cancel') f.active = false;
      if (mode === 'expiry') f.now += 3000;
      if (mode === 'url') f.tab.url = origin + '/search?q=changed';
    };
    assert.equal((await f.run(f.request(3, 'minimizeWindow'))).ok, false);
    assert.equal(f.minimizes.length, 0);
  }
});
test('minimize revalidates the tab after reading the window immediately before its effect', async () => {
  const f = await playingFixture();
  let reads = 0;
  f.beforeWindow = async () => { if (++reads === 3) f.tab.url = origin + '/'; };
  assert.equal((await f.run(f.request(3, 'minimizeWindow'))).code, 'stale_binding');
  assert.equal(f.minimizes.length, 0);
});
test('minimize failures after the one effect stay unknown without automatic retry', async () => {
  for (const mode of ['throw', 'notMinimized', 'url', 'window', 'cancel']) {
    const f = await playingFixture(); f.onMinimize = async () => {
      if (mode === 'throw') throw Error('Outcome uncertain');
      if (mode === 'url') f.tab.url = origin + '/';
      if (mode === 'window') f.window.id = 99;
      if (mode === 'cancel') f.active = false;
      return clone(f.window);
    };
    const request = f.request(3, 'minimizeWindow');
    const result = await f.run(request);
    assert.equal(result.code, 'unknown', mode); assert.equal(result.minimized, undefined);
    f.active = true;
    assert.equal((await f.run(request)).code, 'unknown'); assert.equal(f.minimizes.length, 1);
  }
});
test('minimize cannot confirm an old minimized state after the nested validation observes restoration', async () => {
  const f = await playingFixture(); let postEffectWindowReads = 0;
  f.beforeWindow = async () => {
    if (f.minimizes.length && ++postEffectWindowReads === 2) f.window.state = 'normal';
  };
  const request = f.request(3, 'minimizeWindow');
  const result = await f.run(request);
  assert.equal(result.code, 'unknown'); assert.equal(result.minimized, undefined);
  assert.equal(f.minimizes.length, 1); assert.equal(f.window.state, 'normal');
  assert.equal((await f.run(request)).code, 'unknown'); assert.equal(f.minimizes.length, 1);
});

test('minimize waits for asynchronous macOS state confirmation without repeating the update', async () => {
  const f = await playingFixture();
  f.controller = createController(f.chrome, { now: () => f.now, timeoutMs: 500 });
  let transition;
  f.onMinimize = async () => {
    transition = setTimeout(() => { f.window.state = 'minimized'; }, 60);
    return clone(f.window);
  };
  try {
    const result = await f.run(f.request(3, 'minimizeWindow'));
    assert.equal(result.ok, true); assert.equal(result.minimized, true);
    assert.equal(f.minimizes.length, 1); assert.equal(f.focuses.length, 0);
  } finally { clearTimeout(transition); }
});
