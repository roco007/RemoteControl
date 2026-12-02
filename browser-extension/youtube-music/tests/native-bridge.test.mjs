import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeBridge, attachLifecycle } from '../native-bridge.mjs';
const id = '7df2af8c-579b-43c9-bcd3-fd097a419741';
const request = { kind: 'request', id, operation: 'inspect', expiresAt: Date.now() + 10_000 };
const tick = () => new Promise(resolve => setImmediate(resolve));
function event() { const listeners = []; return { addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args)) }; }
function fixture(saved = {}) {
  const f = { ports: [], timers: [], calls: [], saved, handler: null };
  f.chrome = { runtime: { id: 'extension-id', getURL: path => `chrome-extension://extension-id/${path}`,
    onStartup: event(), onInstalled: event(), onMessage: event(),
    connectNative: host => { assert.equal(host, 'com.remotemac.youtube_music');
      const port = { onMessage: event(), onDisconnect: event(), sent: [], disconnected: false,
        postMessage(message) { this.sent.push(message); }, disconnect() { this.disconnected = true; this.onDisconnect.emit(); } };
      f.ports.push(port); return port;
    } }, action: { onClicked: event() }, storage: { local: {
      get: async key => ({ [key]: saved[key] }), set: async value => Object.assign(saved, value),
    } } };
  f.controller = { handle: async (message, active) => {
    f.calls.push({ message, active });
    if (f.handler) return f.handler(message, active);
    return { kind: 'reply', id: message.id, ok: true, tabCount: 0 };
  } };
  f.options = { randomUUID: () => id, retryDelays: [1, 2], handshakeMs: 3,
    setTimer: (fn, ms) => { const timer = { fn, ms }; f.timers.push(timer); return timer; },
    clearTimer: timer => { f.timers = f.timers.filter(item => item !== timer); } };
  f.bridge = createNativeBridge(f.chrome, f.controller, f.options);
  f.ready = () => f.ports.at(-1).onMessage.emit({ kind: 'ready', version: 1 });
  f.fire = async () => { const timer = f.timers.shift(); assert.ok(timer); timer.fn(); await tick(); };
  return f;
}
test('connect sends only the versioned hello with a stable saved instance ID', async () => {
  const f = fixture(); await f.bridge.connect();
  assert.deepEqual(f.ports[0]?.sent, [{ kind: 'hello', version: 1, instanceID: id }]);
  f.ready(); assert.equal(f.bridge.status().state, 'connected');
  f.bridge.stop(); const again = fixture(f.saved); await again.bridge.connect();
  assert.deepEqual(again.ports[0]?.sent, [{ kind: 'hello', version: 1, instanceID: id }]);
});
test('request before the ready handshake is rejected without admission', async () => {
  const f = fixture(); await f.bridge.connect(); f.ports[0].onMessage.emit(request); await tick();
  assert.equal(f.calls.length, 0); assert.equal(f.ports[0].sent.at(-1).code, 'not_ready');
});
test('transport rejections echo only valid explicit services and preserve the legacy Music shape', async () => {
  for (const service of [undefined, 'music', 'youtube', 'other']) for (const ready of [false, true]) {
    const f = fixture(); f.handler = async () => { throw Error('Controller unavailable'); };
    await f.bridge.connect(); if (ready) f.ready();
    f.ports[0].onMessage.emit({ ...request, ...(service === undefined ? {} : { service }) }); await tick();
    const result = f.ports[0].sent.at(-1);
    assert.equal(result.ok, false); assert.equal(result.code, ready ? 'unavailable' : 'not_ready');
    assert.equal(result.service, ['music', 'youtube'].includes(service) ? service : undefined);
  }
});
test('ready native requests are passed to the controller and answered once', async () => {
  const f = fixture(); await f.bridge.connect(); f.ready(); f.ports[0].onMessage.emit(request); await tick();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].active(), true);
  assert.deepEqual(f.ports[0].sent.at(-1), { kind: 'reply', id, ok: true, tabCount: 0 });
});
test('disconnect invalidates ongoing work and reconnect sends no old requests or replies', async () => {
  const f = fixture(); let finish;
  f.handler = () => new Promise(resolve => { finish = resolve; });
  await f.bridge.connect(); f.ready(); const first = f.ports[0]; first.onMessage.emit(request); await tick();
  first.disconnect(); assert.equal(f.calls[0].active(), false);
  finish({ kind: 'reply', id, ok: true, tabCount: 0 }); await tick();
  assert.equal(first.sent.length, 1); await f.fire();
  assert.equal(f.ports.length, 2); assert.deepEqual(f.ports[1].sent, [{ kind: 'hello', version: 1, instanceID: id }]);
  assert.equal(f.calls.length, 1);
});
test('failed reconnect uses bounded backoff and stops until explicitly requested', async () => {
  const f = fixture(); await f.bridge.connect(); f.ports.at(-1).disconnect();
  await f.fire(); f.ports.at(-1).disconnect(); await f.fire(); f.ports.at(-1).disconnect();
  assert.equal(f.ports.length, 3); assert.equal(f.timers.length, 0);
  await f.bridge.connect(true); assert.equal(f.ports.length, 4);
});
test('missing ready handshake is bounded and cancels the port', async () => {
  const f = fixture(); await f.bridge.connect(); await f.fire();
  assert.equal(f.ports[0].disconnected, true); assert.equal(f.calls.length, 0);
  assert.equal(f.bridge.status().state, 'disconnected');
});
test('repeated connect calls do not create another native port', async () => {
  const f = fixture(); await Promise.all([f.bridge.connect(), f.bridge.connect()]); f.ready();
  await f.bridge.connect(true); assert.equal(f.ports.length, 1);
});
test('storage failure cannot invent a temporary identity or expose details', async () => {
  const f = fixture(); f.chrome.storage.local.get = async () => { throw Error('/private/secret'); };
  await f.bridge.connect(); assert.equal(f.ports.length, 0);
  assert.equal(f.bridge.status().state, 'disconnected'); assert.equal(JSON.stringify(f.bridge.status()).includes('/private'), false);
});
test('popup can reconnect but cannot submit native navigation requests', async () => {
  const f = fixture(); attachLifecycle(f.chrome, f.bridge);
  f.chrome.runtime.onStartup.emit(); await tick(); assert.equal(f.ports.length, 1);
  const sender = { id: 'extension-id', url: 'chrome-extension://extension-id/popup.html' };
  let response;
  f.chrome.runtime.onMessage.emit({ kind: 'remote-music-status' }, sender, value => { response = value; }); await tick();
  assert.equal(response?.state, 'connecting');
  f.chrome.runtime.onMessage.emit(request, sender, () => {});
  f.chrome.runtime.onMessage.emit({ kind: 'remote-music-connect' }, { id: 'other', url: sender.url }, () => {});
  await tick(); assert.equal(f.calls.length, 0); assert.equal(f.ports.length, 1);
});
