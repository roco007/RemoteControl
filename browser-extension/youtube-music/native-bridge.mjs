import { validID } from './controller.mjs';
const HOST = 'com.remotemac.youtube_music';
const INSTANCE_KEY = 'remoteMacMusicInstanceID';
const offlineMessage = 'Open Remote Mac and check the native helper setup, then reconnect.';

/** Reconnects the transport only. Requests and input effects are never replayed. */
export function createNativeBridge(chrome, controller, {
  randomUUID = () => crypto.randomUUID(), retryDelays = [1000, 2000, 5000, 10000, 30000], handshakeMs = 3000,
  setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  let port = null, ready = false, generation = 0, stopped = false;
  let retryTimer, handshakeTimer, connecting, identity;
  let retries = 0;
  let status = { state: 'disconnected', message: offlineMessage };
  const snapshot = () => ({ ...status });
  const clearHandshake = () => { clearTimer(handshakeTimer); handshakeTimer = undefined; };
  async function instanceID() {
    identity ??= chrome.storage.local.get(INSTANCE_KEY).then(async saved => {
      if (saved[INSTANCE_KEY] !== undefined) {
        if (!validID(saved[INSTANCE_KEY])) throw new Error('Invalid instance identity');
        return saved[INSTANCE_KEY];
      }
      const value = randomUUID();
      if (!validID(value)) throw new Error('Invalid instance identity');
      await chrome.storage.local.set({ [INSTANCE_KEY]: value });
      return value;
    });
    try { return await identity; } catch (error) { identity = undefined; throw error; }
  }
  function retry() {
    if (stopped || retryTimer || retries >= retryDelays.length) return;
    retryTimer = setTimer(() => { retryTimer = undefined; void connect(); }, retryDelays[retries++]);
  }
  function lost(current, epoch) {
    // Reading lastError consumes Chrome's diagnostic; never echo OS paths or
    // other native error text into the popup or protocol.
    void chrome.runtime.lastError;
    if (port !== current || generation !== epoch) return;
    generation += 1; port = null; ready = false; clearHandshake();
    status = { state: 'disconnected', message: offlineMessage };
    retry();
  }
  function disconnect(current, epoch) {
    lost(current, epoch);
    try { current.disconnect(); } catch { /* already closed */ }
  }
  function post(current, epoch, message) {
    if (port !== current || generation !== epoch || stopped) return;
    try { current.postMessage(message); } catch { disconnect(current, epoch); }
  }
  const rejected = (request, code) => ({ kind: 'reply', id: request.id, ok: false, code,
    ...(['music', 'youtube'].includes(request.service) ? { service: request.service } : {}) });
  function message(current, epoch, data) {
    if (port !== current || generation !== epoch || stopped || !data || typeof data !== 'object' || Array.isArray(data)) return;
    try { if (JSON.stringify(data).length > 16_384) return; } catch { return; }
    if (data.kind === 'ready') {
      if (data.version !== 1 || Object.keys(data).some(key => !['kind', 'version'].includes(key))) {
        disconnect(current, epoch); return;
      }
      ready = true; retries = 0; clearHandshake();
      status = { state: 'connected', message: 'Connected to Remote Mac. YouTube and Music commands reuse their installed app tabs.' };
      return;
    }
    if (data.kind !== 'request' || !validID(data.id)) return;
    if (!ready) { post(current, epoch, rejected(data, 'not_ready')); return; }
    const active = () => !stopped && ready && port === current && generation === epoch;
    void controller.handle(data, active).then(result => {
      if (result && active()) post(current, epoch, result);
    }).catch(() => {
      if (active()) post(current, epoch, rejected(data, 'unavailable'));
    });
  }
  async function connect(resetBackoff = false) {
    if (stopped) return snapshot();
    if (resetBackoff) { retries = 0; clearTimer(retryTimer); retryTimer = undefined; }
    if (port) return snapshot();
    if (connecting) return connecting;
    status = { state: 'connecting', message: 'Connecting to Remote Mac…' };
    connecting = (async () => {
      try {
        const id = await instanceID();
        if (stopped) return snapshot();
        const epoch = ++generation;
        const current = chrome.runtime.connectNative(HOST);
        port = current; ready = false;
        current.onMessage.addListener(data => message(current, epoch, data));
        current.onDisconnect.addListener(() => lost(current, epoch));
        handshakeTimer = setTimer(() => {
          if (port === current && generation === epoch && !ready) disconnect(current, epoch);
        }, handshakeMs);
        post(current, epoch, { kind: 'hello', version: 1, instanceID: id });
      } catch {
        status = { state: 'disconnected', message: offlineMessage };
        retry();
      }
      return snapshot();
    })().finally(() => { connecting = undefined; });
    return connecting;
  }
  return {
    connect, status: snapshot,
    stop() {
      stopped = true; generation += 1; ready = false;
      clearTimer(retryTimer); retryTimer = undefined; clearHandshake();
      const current = port; port = null;
      try { current?.disconnect(); } catch { /* already closed */ }
      status = { state: 'disconnected', message: offlineMessage };
    },
  };
}

export function attachLifecycle(chrome, bridge) {
  const reconnect = () => { void bridge.connect(true); };
  chrome.runtime.onStartup.addListener(reconnect);
  chrome.runtime.onInstalled.addListener(reconnect);
  chrome.action.onClicked.addListener(reconnect);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html') ||
        !message || typeof message !== 'object' || Array.isArray(message) || Object.keys(message).length !== 1) return false;
    if (message.kind === 'remote-music-status') { respond(bridge.status()); return false; }
    if (message.kind === 'remote-music-connect') {
      void bridge.connect(true).then(respond); return true;
    }
    return false;
  });
}
