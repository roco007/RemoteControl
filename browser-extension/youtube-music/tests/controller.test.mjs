import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, validWatchURL } from '../controller.mjs';

const oldURL = 'https://music.youtube.com/watch?v=TQqBjSAK52s';
const nextURL = 'https://music.youtube.com/watch?v=-u-nzTDFiSQ';
const requestID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const clone = value => structuredClone(value);
function fixture(saved = {}) {
  const f = { now: 1_000, active: true, saved, updates: [], focuses: [], queries: [],
    tab: { id: 17, windowId: 8, url: oldURL, status: 'complete', incognito: false },
    window: { id: 8, type: 'app', incognito: false }, all: null, beforeGet: null, beforeWindow: null,
    onUpdate: null, beforeStore: null };
  f.chrome = {
    tabs: {
      query: async options => { f.queries.push(options); return clone(f.all ?? (f.tab ? [f.tab] : [])); },
      get: async id => { await f.beforeGet?.(); if (!f.tab || f.tab.id !== id) throw Error(`No tab with id: ${id}.`); return clone(f.tab); },
      update: async (id, changes) => { f.updates.push({ id, changes }); if (f.onUpdate) return f.onUpdate(id, changes);
        f.tab.url = changes.url; return clone(f.tab); },
    },
    windows: {
      get: async id => { await f.beforeWindow?.(); if (!f.window || f.window.id !== id) throw Error('Missing'); return clone(f.window); },
      update: async (id, changes) => { f.focuses.push({ id, changes }); return clone(f.window); },
    },
    storage: { session: {
      get: async key => ({ [key]: clone(f.saved[key]) }),
      set: async value => { await f.beforeStore?.(); Object.assign(f.saved, clone(value)); },
    } },
    scripting: { executeScript: async () => [{ frameId: 0, documentId: 'A1100000000040008000000000000900',
      result: { ok: true, url: f.tab.url, mediaPlaying: false } }] },
  };
  f.controller = createController(f.chrome, { now: () => f.now, timeoutMs: 30 });
  f.request = (n = 1, operation = 'navigate', changes = {}) => ({ kind: 'request', id: requestID(n), operation,
    expiresAt: f.now + 10_000, ...(operation === 'navigate' ? { expectedURL: oldURL, url: nextURL } : {}), ...changes });
  f.run = request => f.controller.handle(request ?? f.request(), () => f.active);
  return f;
}

test('allows exact Music watch links, including legacy media query parameters', () => {
  for (const url of [nextURL, `${oldURL}&autoplay=1`, `${oldURL}&list=PL_one-2&t=1h2m3s&start=30&index=2`,
    'https://music.youtube.com/watch?list=PL_only&autoplay=1']) assert.equal(validWatchURL(url), true, url);
});
test('rejects foreign, malformed, duplicate, credentialed, and nonallowlisted targets', () => {
  for (const url of [oldURL + '&x=1', oldURL + '&v=TQqBjSAK52s', oldURL + '#', oldURL + '\n',
    oldURL.replace('https:', 'http:'), oldURL.replace('music.', 'www.'), oldURL.replace('.com/', '.com:443/'),
    oldURL.replace('music.', 'user@music.'), oldURL.replace('/watch?', '/search?'),
    'https://music.youtube.com/watch?v=short', 'https://music.youtube.com/watch?list=',
    oldURL + '&autoplay=0', oldURL + '&t=1 day', oldURL + '&index=-1', oldURL + '&t=1%0A', oldURL + '&list=PL%0A']) assert.equal(validWatchURL(url), false, url);
});
test('inspect queries app windows and reports only the sole Music tab', async () => {
  const f = fixture(); const result = await f.run(f.request(1, 'inspect'));
  assert.deepEqual(f.queries, [{ windowType: 'app', url: 'https://music.youtube.com/*' }]);
  assert.deepEqual(result, { kind: 'reply', id: requestID(1), ok: true, tabCount: 1, tabID: 17, windowID: 8, url: oldURL, loaded: true });
  assert.equal(f.updates.length, 0);
});
test('inspect reports absent or ambiguous Music inventory without choosing a tab', async () => {
  for (const count of [0, 2]) {
    const f = fixture(); f.all = Array.from({ length: count }, (_, index) => ({ ...f.tab, id: 17 + index }));
    const result = await f.run(f.request(1, 'inspect'));
    assert.equal(result.ok, true); assert.equal(result.tabCount, count); assert.equal(result.tabID, undefined);
  }
});
test('navigation updates the existing exact tab once and focuses its app window', async () => {
  const f = fixture(); const result = await f.run();
  assert.deepEqual(f.updates, [{ id: 17, changes: { url: nextURL, active: true } }]);
  assert.deepEqual(f.focuses, [{ id: 8, changes: { focused: true } }]);
  assert.equal(result.ok, true); assert.equal(result.url, nextURL); assert.equal(result.tabID, 17);
});
test('no initial match or two identical app tabs causes no navigation', async () => {
  for (const count of [0, 2]) {
    const f = fixture(); f.all = Array.from({ length: count }, (_, index) => ({ ...f.tab, id: 17 + index }));
    const result = await f.run(); assert.equal(result.ok, false);
    assert.equal(result.code, count ? 'ambiguous' : 'not_found'); assert.equal(f.updates.length, 0);
  }
});
test('a normal Chrome window cannot be used even with a matching URL', async () => {
  const f = fixture(); f.window.type = 'normal'; const result = await f.run();
  assert.equal(result.ok, false); assert.equal(result.code, 'wrong_tab'); assert.equal(f.updates.length, 0);
});
test('pending navigation is not overwritten', async () => {
  const f = fixture(); f.tab.pendingUrl = nextURL; f.tab.status = 'loading'; const result = await f.run();
  assert.equal(result.code, 'pending_navigation'); assert.equal(f.updates.length, 0);
});
test('duplicate IDs replay a saved reply, never the URL effect, across controller restarts', async () => {
  const f = fixture(); const request = f.request(); const first = await f.run(request);
  assert.equal(first.ok, true); assert.deepEqual(await f.run(request), first);
  const restarted = createController(f.chrome, { now: () => f.now });
  assert.deepEqual(await restarted.handle(request), first); assert.equal(f.updates.length, 1);
});
test('reuse of a request ID with a different target is rejected', async () => {
  const f = fixture(); await f.run(); const result = await f.run(f.request(1, 'navigate', { url: oldURL }));
  assert.equal(result.code, 'invalid_request'); assert.equal(f.updates.length, 1);
});
test('subsequent navigation keeps the bound tab even if another Music tab appears', async () => {
  const f = fixture(); await f.run(); f.all = [{ ...f.tab }, { ...f.tab, id: 18, url: oldURL }];
  const result = await f.run(f.request(2, 'navigate', { expectedURL: nextURL, url: oldURL }));
  assert.equal(result.ok, true); assert.deepEqual(f.updates.map(x => x.id), [17, 17]);
});
test('a still-existing bound tab changing URL cannot switch to another matching tab', async () => {
  const f = fixture(); await f.run(); await f.run(f.request(3, 'inspect')); f.tab.url = 'https://music.youtube.com/';
  f.all = [{ ...f.tab }, { ...f.tab, id: 18, url: nextURL }];
  const result = await f.run(f.request(2, 'navigate', { expectedURL: nextURL, url: oldURL }));
  assert.equal(result.code, 'stale_binding'); assert.equal(f.updates.length, 1);
});
test('a closed bound tab can rebind only to one fresh expectedURL match', async () => {
  const f = fixture(); await f.run(); f.tab = { ...f.tab, id: 29, windowId: 30 }; f.window.id = 30;
  const result = await f.run(f.request(2, 'navigate', { expectedURL: nextURL, url: oldURL }));
  assert.equal(result.ok, true); assert.deepEqual(f.updates.map(x => x.id), [17, 29]);
});
test('expired and malformed requests cannot navigate', async () => {
  const f = fixture();
  assert.equal((await f.run(f.request(1, 'navigate', { expiresAt: f.now }))).code, 'expired');
  assert.equal((await f.run(f.request(2, 'navigate', { arbitrary: true }))).code, 'invalid_request');
  assert.equal((await f.run(f.request(3, 'inspect', { url: nextURL }))).code, 'invalid_request');
  assert.equal(f.updates.length, 0);
});
test('disconnect or expiry during an awaited guard prevents later input', async () => {
  for (const mode of ['disconnect', 'expiry']) {
    const f = fixture(); f.beforeWindow = async () => { if (mode === 'disconnect') f.active = false; else f.now += 10_001; };
    assert.equal((await f.run()).ok, false); assert.equal(f.updates.length, 0); assert.equal(f.focuses.length, 0);
  }
});
test('storage failure before durable admission prevents all effects', async () => {
  const f = fixture(); f.beforeStore = async () => { throw Error('Storage blocked'); };
  assert.equal((await f.run()).ok, false); assert.equal(f.updates.length, 0); assert.equal(f.focuses.length, 0);
});
test('an uncertain URL update blocks following navigation until the target is observed', async () => {
  const f = fixture(); f.onUpdate = async () => { throw Error('Uncertain'); };
  assert.equal((await f.run()).code, 'unknown');
  assert.equal((await f.run(f.request(2))).code, 'pending_navigation'); assert.equal(f.updates.length, 1);
  f.tab.url = nextURL; f.onUpdate = null;
  assert.equal((await f.run(f.request(3, 'navigate', { expectedURL: nextURL, url: oldURL }))).ok, true);
  assert.equal(f.updates.length, 2);
});
test('a hung read expires and its late continuation cannot dispatch', async () => {
  const f = fixture(); let release;
  f.beforeWindow = () => new Promise(resolve => { release = resolve; });
  const pending = f.run(); const result = await pending;
  assert.equal(result.code, 'expired'); assert.equal(f.updates.length, 0);
  release(); await new Promise(resolve => setImmediate(resolve)); assert.equal(f.updates.length, 0);
});
test('concurrent requests are serialized and cannot use an obsolete expected URL', async () => {
  const f = fixture(); const results = await Promise.all([f.run(f.request(1)), f.run(f.request(2))]);
  assert.equal(results[0].ok, true); assert.equal(results[1].code, 'stale_binding'); assert.equal(f.updates.length, 1);
});

test('a target change while saving durable admission prevents the URL effect', async () => {
  const f = fixture(); let saves = 0;
  f.beforeStore = async () => { if (++saves === 3) f.tab.url = 'https://music.youtube.com/'; };
  assert.equal((await f.run()).code, 'stale_binding'); assert.equal(f.updates.length, 0);
});
test('an uncertain missing-tab API error does not rebind to another Music tab', async () => {
  const f = fixture(); await f.run(); f.beforeGet = async () => { throw Error('Read unavailable'); };
  f.all = [{ ...f.tab, id: 29 }];
  assert.equal((await f.run(f.request(2, 'navigate', { expectedURL: nextURL, url: oldURL }))).code, 'unavailable');
  assert.equal(f.updates.length, 1);
});
test('the duplicate ledger is bounded without evicting still-live requests', async () => {
  const f = fixture(); f.all = [];
  for (let n = 1; n <= 128; n++) assert.equal((await f.run(f.request(n, 'inspect'))).ok, true);
  assert.equal((await f.run(f.request(129, 'inspect'))).code, 'unavailable');
  assert.equal(f.updates.length, 0);
});
test('a committed normalized watch URL reconciles the same uncertain pending media', async () => {
  const cases = [
    { requested: `${nextURL}&autoplay=1`, actual: `${nextURL}&list=RDAMVM-u-nzTDFiSQ&index=1` },
    { requested: 'https://music.youtube.com/watch?list=PL_only&autoplay=1', actual: `${nextURL}&list=PL_only&index=1` },
  ];
  for (const { requested, actual } of cases) {
    const f = fixture();
    f.onUpdate = async () => { f.tab.url = actual; throw Error('Outcome unknown'); };
    assert.equal((await f.run(f.request(1, 'navigate', { url: requested }))).code, 'unknown');
    f.onUpdate = null;
    assert.equal((await f.run(f.request(2, 'navigate', { expectedURL: actual, url: oldURL }))).ok, true);
    assert.equal(f.updates.length, 2);
  }
});
test('inspect reconciles a normalized video without weakening the exact expectedURL guard', async () => {
  const f = fixture();
  f.onUpdate = async () => { f.tab.url = `${nextURL}&list=RD_radio`; throw Error('Outcome unknown'); };
  await f.run(f.request(1, 'navigate', { url: `${nextURL}&autoplay=1` }));
  f.onUpdate = null;
  assert.equal((await f.run(f.request(2, 'inspect'))).ok, true);
  assert.equal((await f.run(f.request(3, 'navigate', { expectedURL: nextURL, url: oldURL }))).code, 'stale_binding');
  assert.equal(f.updates.length, 1);
});
test('different media, origin, path or duplicate IDs cannot reconcile an uncertain update', async () => {
  for (const actual of [oldURL, nextURL.replace('music.', 'www.'), nextURL.replace('/watch?', '/playlist?'), `${nextURL}&v=TQqBjSAK52s`]) {
    const f = fixture(); f.onUpdate = async () => { throw Error('Outcome unknown'); };
    await f.run(); f.tab.url = actual; f.onUpdate = null;
    const result = await f.run(f.request(2, 'navigate', { expectedURL: actual, url: oldURL }));
    assert.equal(result.ok, false); assert.equal(f.updates.length, 1);
  }
  const f = fixture(); f.onUpdate = async () => { throw Error('Outcome unknown'); };
  await f.run(f.request(1, 'navigate', { url: 'https://music.youtube.com/watch?list=PL_expected' }));
  f.tab.url = `${nextURL}&list=PL_other`; f.onUpdate = null;
  assert.equal((await f.run(f.request(2, 'navigate', { expectedURL: f.tab.url, url: oldURL }))).code, 'pending_navigation');
  assert.equal(f.updates.length, 1);
});
test('an accepted update followed by native search permits a fresh exact-URL navigation', async () => {
  const f = fixture(); assert.equal((await f.run()).ok, true);
  f.tab.url = 'https://music.youtube.com/search?q=new+song';
  const result = await f.run(f.request(2, 'navigate', { expectedURL: f.tab.url, url: oldURL }));
  assert.equal(result.ok, true); assert.equal(f.updates.length, 2);
});
test('manual search cannot clear an uncertain update or bypass a loading page', async () => {
  for (const uncertain of [true, false]) {
    const f = fixture();
    if (uncertain) f.onUpdate = async () => { throw Error('Outcome unknown'); };
    await f.run(); f.onUpdate = null; f.tab.url = 'https://music.youtube.com/search?q=new+song';
    if (!uncertain) f.tab.status = 'loading';
    assert.equal((await f.run(f.request(2, 'navigate', { expectedURL: f.tab.url, url: oldURL }))).code, 'pending_navigation');
    assert.equal(f.updates.length, 1);
  }
});
