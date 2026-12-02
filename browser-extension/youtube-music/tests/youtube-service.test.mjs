import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, validWatchURL } from '../controller.mjs';

const id = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const origin = { music: 'https://music.youtube.com', youtube: 'https://www.youtube.com' };
const clone = value => structuredClone(value);
function fixture(saved = {}) {
  const f = { now: 1000, active: true, saved, effects: [], forbidden: [], queries: [], scripts: [], beforeScript: null, uncertain: false };
  f.tabs = { music: { id: 17, windowId: 8, url: `${origin.music}/watch?v=TQqBjSAK52s`, status: 'complete', incognito: false },
    youtube: { id: 27, windowId: 9, url: `${origin.youtube}/watch?v=JJ0lwY_QWQw`, status: 'complete', incognito: false } };
  f.documents = { music: 'A1100000000040008000000000000900', youtube: 'B1100000000040008000000000000900' };
  f.pages = Object.fromEntries(Object.keys(origin).map(service => [service, { ok: true, url: f.tabs[service].url,
    videoID: new URL(f.tabs[service].url).searchParams.get('v'), playerState: 1, mediaPlaying: true, positionSeconds: 1 }]));
  const serviceFor = tabID => Object.keys(f.tabs).find(service => f.tabs[service]?.id === tabID);
  const forbidden = name => async () => { f.forbidden.push(name); throw Error('Forbidden focus or tab/window change'); };
  f.chrome = {
    tabs: {
      query: async options => { f.queries.push(options); return clone(Object.values(f.tabs).filter(tab => tab && tab.url.startsWith(options.url.slice(0, -1)))); },
      get: async tabID => { const service = serviceFor(tabID); if (!service) throw Error(`No tab with id: ${tabID}.`); return clone(f.tabs[service]); },
      update: forbidden('tabs.update'), create: forbidden('tabs.create'), remove: forbidden('tabs.remove'),
    },
    windows: { get: async windowID => ({ id: windowID, type: 'app', incognito: false, state: 'minimized' }),
      update: forbidden('windows.update'), create: forbidden('windows.create'), remove: forbidden('windows.remove') },
    storage: { session: { get: async key => ({ [key]: clone(saved[key]) }), set: async values => Object.assign(saved, clone(values)) } },
    scripting: { executeScript: async options => {
      const service = serviceFor(options.target.tabId); f.scripts.push({ service, options }); await f.beforeScript?.(service, options);
      if (!service || (options.target.documentIds && !options.target.documentIds.includes(f.documents[service]))) throw Error('No matching document');
      const effect = ['navigateMusicPage', 'navigateYouTubePage'].includes(options.func.name);
      if (effect) { f.effects.push({ service, options }); if (f.uncertain) throw Error('Uncertain dispatch'); }
      return [{ frameId: 0, documentId: f.documents[service], result: effect ? { ok: true } : clone(f.pages[service]) }];
    } },
  };
  f.controller = createController(f.chrome, { now: () => f.now, timeoutMs: 80 });
  f.request = (service = 'youtube', n = 1, operation = 'navigateBackground', changes = {}) => ({ kind: 'request', id: id(n), service,
    operation, expiresAt: f.now + 3000, ...(operation === 'navigateBackground' ? { expectedURL: f.tabs[service].url,
      expectedTabID: f.tabs[service].id, expectedWindowID: f.tabs[service].windowId, url: `${origin[service]}/watch?v=-u-nzTDFiSQ` }
      : operation === 'playbackStatus' ? { navigationID: id(1) } : {}), ...changes });
  f.run = request => f.controller.handle(request ?? f.request(), () => f.active);
  f.playing = (service, videoID, playlistID) => {
    const url = `${origin[service]}/watch?v=${videoID}${playlistID ? `&list=${playlistID}` : ''}`;
    f.tabs[service].url = url; f.pages[service] = { ok: true, url, videoID, ...(playlistID ? { playlistID } : {}),
      playerState: 1, mediaPlaying: true, positionSeconds: 2 };
  };
  return f;
}

test('watch URL validation is explicit-service scoped and never infers YouTube from a Music request', () => {
  for (const service of Object.keys(origin)) {
    assert.equal(validWatchURL(`${origin[service]}/watch?v=-u-nzTDFiSQ`, service), true);
    assert.equal(validWatchURL(`${origin[service]}/watch?list=PL_only`, service), true);
    assert.equal(validWatchURL(`${origin[service]}/watch?v=-u-nzTDFiSQ`, service === 'music' ? 'youtube' : 'music'), false);
  }
  assert.equal(validWatchURL(`${origin.youtube}/watch?v=-u-nzTDFiSQ`), false);
  assert.equal(validWatchURL(`${origin.youtube}/watch?v=-u-nzTDFiSQ`, 'other'), false);
});
test('explicit service selects only its own app and echoes service while legacy Music stays compatible', async () => {
  const f = fixture();
  for (const [index, service] of Object.keys(origin).entries()) {
    const result = await f.run(f.request(service, index + 1, 'inspect'));
    assert.equal(result.ok, true); assert.equal(result.service, service); assert.equal(result.tabID, f.tabs[service].id);
    assert.deepEqual(f.queries[index], { windowType: 'app', url: `${origin[service]}/*` });
  }
  const legacy = f.request('music', 3, 'inspect'); delete legacy.service;
  const result = await f.run(legacy); assert.equal(result.ok, true); assert.equal(result.tabID, 17); assert.equal('service' in result, false);
});
test('service, URL and exact app tab must agree before any page effect', async () => {
  for (const changes of [{ service: 'other' }, { service: null }, { service: 'music' },
    { expectedURL: `${origin.music}/watch?v=JJ0lwY_QWQw` }, { url: `${origin.music}/watch?v=-u-nzTDFiSQ` },
    { expectedTabID: 17, expectedWindowID: 8 }]) {
    const f = fixture(), request = f.request('youtube', 1, 'navigateBackground', changes), result = await f.run(request);
    assert.equal(result.ok, false); assert.equal(f.effects.length, 0); assert.deepEqual(f.forbidden, []);
    if (['music', 'youtube'].includes(request.service)) assert.equal(result.service, request.service);
  }
});
test('YouTube video and playlist playback reuse their own app without touching Music or focusing anything', async () => {
  const f = fixture(); const musicURL = f.tabs.music.url;
  for (const [index, target] of [
    { videoID: '-u-nzTDFiSQ' }, { videoID: 'JJ0lwY_QWQw', playlistID: 'PL_one' },
    { videoID: 'TQqBjSAK52s', playlistID: 'PL_two' }, { videoID: '-u-nzTDFiSQ' },
  ].entries()) {
    const n = index * 3 + 1, url = `${origin.youtube}/watch?v=${target.videoID}${target.playlistID ? `&list=${target.playlistID}` : ''}`;
    const accepted = await f.run(f.request('youtube', n, 'navigateBackground', { url }));
    assert.equal(accepted.ok, true); assert.equal(accepted.service, 'youtube'); assert.equal(accepted.tabID, 27); assert.equal(accepted.windowID, 9);
    assert.equal(accepted.documentID, f.documents.youtube);
    f.playing('youtube', target.videoID, target.playlistID);
    for (let sample = 1; sample <= 2; sample++) {
      f.pages.youtube.positionSeconds = sample;
      const proof = await f.run(f.request('youtube', n + sample, 'playbackStatus', { navigationID: id(n) }));
      assert.equal(proof.ready, true); assert.equal(proof.playing, true); assert.equal(proof.service, 'youtube');
      assert.equal(proof.documentID, f.documents.youtube); assert.equal(proof.positionSeconds, sample);
    }
  }
  assert.equal(f.effects.length, 4); assert.ok(f.effects.every(effect => effect.service === 'youtube' && effect.options.func.name === 'navigateYouTubePage'));
  assert.equal(f.tabs.music.url, musicURL); assert.deepEqual(f.forbidden, []);
});
test('YouTube playlist proof requires actual player identity rather than a matching URL or a different playlist', async () => {
  const f = fixture(), url = `${origin.youtube}/watch?v=-u-nzTDFiSQ&list=PL_target`;
  assert.equal((await f.run(f.request('youtube', 1, 'navigateBackground', { url }))).ok, true);
  f.tabs.youtube.url = f.pages.youtube.url = url; f.pages.youtube.videoID = '-u-nzTDFiSQ';
  for (const [index, playlistID] of [undefined, 'PL_other', 'PL_target'].entries()) {
    f.pages.youtube.playlistID = playlistID;
    const proof = await f.run(f.request('youtube', index + 2, 'playbackStatus'));
    assert.equal(proof.ready, playlistID === 'PL_target'); assert.equal(proof.playing, playlistID === 'PL_target');
  }
  assert.equal(f.effects.length, 1);
});
test('YouTube video-plus-playlist proof requires both requested identities', async () => {
  const f = fixture(), url = `${origin.youtube}/watch?v=-u-nzTDFiSQ&list=PL_target`;
  assert.equal((await f.run(f.request('youtube', 1, 'navigateBackground', { url }))).ok, true);
  f.playing('youtube', '-u-nzTDFiSQ', 'PL_other');
  assert.equal((await f.run(f.request('youtube', 2, 'playbackStatus'))).ready, false);
  f.pages.youtube.playlistID = 'PL_target';
  assert.equal((await f.run(f.request('youtube', 3, 'playbackStatus'))).ready, true);
});
test('bindings, durable admission and uncertain effect barriers remain isolated between services', async () => {
  const f = fixture(), youtubeRequest = f.request(); f.uncertain = true;
  assert.equal((await f.run(youtubeRequest)).code, 'unknown');
  f.uncertain = false;
  assert.equal((await f.run(f.request('music', 1))).ok, true);
  assert.equal((await f.run(f.request('youtube', 2))).code, 'pending_navigation');
  const restarted = createController(f.chrome, { now: () => f.now });
  assert.equal((await restarted.handle(youtubeRequest)).code, 'unknown');
  assert.equal(f.effects.length, 2); assert.deepEqual(f.effects.map(effect => effect.service), ['youtube', 'music']);
  assert.ok(f.saved.remoteMacMusicSessionV1); assert.ok(f.saved.remoteMacYouTubeSessionV1);
  const crossProof = await f.run(f.request('music', 3, 'playbackStatus', { navigationID: id(2) }));
  assert.equal(crossProof.code, 'stale_binding'); assert.deepEqual(f.forbidden, []);
});
test('YouTube cannot invoke Music controls or the legacy foreground navigation route', async () => {
  for (const operation of ['playerControl', 'controlStatus', 'navigate']) {
    const f = fixture(); const extra = operation === 'playerControl' ? { control: 'pause', expectedTabID: 27, expectedWindowID: 9, expectedURL: f.tabs.youtube.url }
      : operation === 'controlStatus' ? { controlID: id(1) } : { expectedURL: f.tabs.youtube.url, url: `${origin.youtube}/watch?v=-u-nzTDFiSQ` };
    const result = await f.run(f.request('youtube', 1, operation, extra));
    assert.equal(result.ok, false); assert.equal(result.service, 'youtube'); assert.equal(f.effects.length, 0); assert.deepEqual(f.forbidden, []);
  }
});
test('YouTube cancellation and document replacement prevent dispatch or invalidate proof without following another document', async () => {
  for (const mode of ['cancel', 'document']) {
    const f = fixture(); f.beforeScript = async (service, options) => {
      if (service !== 'youtube') return;
      if (mode === 'cancel') f.active = false;
      if (mode === 'document' && options.func.name === 'navigateYouTubePage') f.documents.youtube = 'C1100000000040008000000000000900';
    };
    assert.equal((await f.run()).ok, false); assert.equal(f.effects.length, 0);
  }
  const f = fixture(); await f.run(); f.documents.youtube = 'C1100000000040008000000000000900';
  assert.equal((await f.run(f.request('youtube', 2, 'playbackStatus'))).ok, false); assert.equal(f.effects.length, 1);
});
test('accepted YouTube navigation can report transient loading only after probing its original document', async () => {
  for (const phase of ['before', 'after', 'settles']) {
    const f = fixture(); assert.equal((await f.run()).ok, true);
    const pendingURL = `${origin.youtube}/watch?v=-u-nzTDFiSQ`;
    if (phase !== 'after') { f.tabs.youtube.status = 'loading'; f.tabs.youtube.pendingUrl = pendingURL; f.pages.youtube = { ok: false }; }
    f.beforeScript = async (service, options) => {
      if (service !== 'youtube' || options.func.name !== 'readYouTubePage') return;
      if (phase === 'after') { f.tabs.youtube.status = 'loading'; f.tabs.youtube.pendingUrl = pendingURL; }
      if (phase === 'settles') { f.tabs.youtube.status = 'complete'; delete f.tabs.youtube.pendingUrl; }
    };
    const proof = await f.run(f.request('youtube', 2, 'playbackStatus'));
    assert.equal(proof.ok, true, phase); assert.equal(proof.ready, false); assert.equal(proof.playing, false);
    assert.equal(proof.documentID, f.documents.youtube); assert.equal(proof.tabID, 27); assert.equal(proof.windowID, 9);
    assert.equal(proof.videoID, undefined); assert.equal(proof.positionSeconds, undefined);
    assert.deepEqual(f.scripts.at(-1).options.target.documentIds, [f.documents.youtube]);
    assert.equal(f.saved.remoteMacYouTubeSessionV1.playback.confirmed, false);
    f.beforeScript = null; f.tabs.youtube.status = 'complete'; delete f.tabs.youtube.pendingUrl; f.playing('youtube', '-u-nzTDFiSQ');
    const confirmed = await f.run(f.request('youtube', 3, 'playbackStatus'));
    assert.equal(confirmed.ready, true); assert.equal(confirmed.playing, true); assert.equal(f.effects.length, 1); assert.deepEqual(f.forbidden, []);
  }
});
test('loading cannot conceal a different destination, document or unaccepted navigation', async () => {
  for (const mode of ['origin', 'video', 'playlist', 'document', 'uncertain', 'window', 'freshPending', 'currentURL', 'freshURL']) {
    const f = fixture(), target = `${origin.youtube}/watch?v=-u-nzTDFiSQ&list=PL_target`;
    f.uncertain = mode === 'uncertain'; await f.run(f.request('youtube', 1, 'navigateBackground', { url: target })); f.uncertain = false;
    f.tabs.youtube.status = 'loading'; f.tabs.youtube.pendingUrl = target; f.pages.youtube = { ok: false };
    if (mode === 'origin') f.tabs.youtube.pendingUrl = target.replace('www.youtube.com', 'music.youtube.com');
    if (mode === 'video') f.tabs.youtube.pendingUrl = target.replace('-u-nzTDFiSQ', 'JJ0lwY_QWQw');
    if (mode === 'playlist') f.tabs.youtube.pendingUrl = target.replace('PL_target', 'PL_other');
    if (mode === 'document') f.documents.youtube = 'C1100000000040008000000000000900';
    if (mode === 'window') f.tabs.youtube.windowId = 99;
    if (mode === 'currentURL') { f.tabs.youtube.url = `${origin.youtube}/results?search_query=manual`; delete f.tabs.youtube.pendingUrl; }
    if (mode === 'freshPending') f.beforeScript = async () => { f.tabs.youtube.pendingUrl = `${origin.youtube}/watch?v=JJ0lwY_QWQw`; };
    if (mode === 'freshURL') f.beforeScript = async () => { f.tabs.youtube.status = 'complete'; delete f.tabs.youtube.pendingUrl;
      f.tabs.youtube.url = `${origin.youtube}/results?search_query=manual`; };
    const result = await f.run(f.request('youtube', 2, 'playbackStatus'));
    assert.equal(result.ok, false, mode); assert.equal(result.ready, undefined); assert.equal(f.effects.length, 1); assert.deepEqual(f.forbidden, []);
  }
});


test('new YouTube list-only navigation fails before any page read or effect while Music remains supported', async () => {
  const f = fixture();
  const rejected = await f.run(f.request('youtube', 1, 'navigateBackground', { url: `${origin.youtube}/watch?list=PL_only` }));
  assert.equal(rejected.ok, false); assert.equal(rejected.code, 'invalid_request'); assert.equal(rejected.service, 'youtube');
  assert.equal(f.scripts.length, 0); assert.equal(f.effects.length, 0); assert.deepEqual(f.forbidden, []);
  const accepted = await f.run(f.request('music', 2, 'navigateBackground', { url: `${origin.music}/watch?list=PL_only` }));
  assert.equal(accepted.ok, true); assert.equal(f.effects.length, 1); assert.equal(f.effects[0].service, 'music');
});
test('prior YouTube list-only session records remain loadable for a new concrete video and playlist request', async () => {
  const saved = { remoteMacYouTubeSessionV1: { version: 1, binding: { tabID: 27, windowID: 9, pending: null }, ledger: [],
    playback: { id: id(10), tabID: 27, windowID: 9, documentID: 'B1100000000040008000000000000900',
      url: `${origin.youtube}/watch?list=PL_old`, until: 300000, accepted: true, confirmed: true } } };
  const f = fixture(saved);
  assert.equal((await f.run(f.request('youtube', 1, 'navigateBackground', { url: `${origin.youtube}/watch?v=-u-nzTDFiSQ&list=PL_new` }))).ok, true);
  assert.equal(f.effects.length, 1); assert.deepEqual(f.forbidden, []);
});
