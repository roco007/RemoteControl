import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { envelope, type ClientMessage, type ServerPayload } from '../../shared/protocol';
import { ConnectionManager } from './ConnectionManager';
import type { Transport, TransportTarget } from './Transport';
import type { CredentialStore } from './types';

const serverId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const deviceId = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const endpoint = { host: '192.168.0.105', port: 9876 };
const bluetooth = { id: 'ble-mac', name: 'My Mac', serverId };
class Link implements Transport {
  connected = false; bufferedAmount = 0;
  onMessage?: (raw: unknown) => void;
  onConnectionStateChange?: (state: 'connected' | 'disconnected' | 'error', message?: string) => void;
  sent: ClientMessage[] = [];
  constructor(readonly kind: 'wifi' | 'bluetooth') {}
  connect() { this.connected = true; this.onConnectionStateChange?.('connected'); }
  disconnect() { this.connected = false; }
  send(raw: string) { if (!this.connected) throw Error('closed'); this.sent.push(JSON.parse(raw)); }
  receive(payload: ServerPayload, seq = 0) { this.onMessage?.(JSON.stringify(envelope(payload, seq))); }
  lose() { this.connected = false; this.onConnectionStateChange?.('disconnected'); }
}
async function tick() { for (let n = 0; n < 12; n++) await Promise.resolve(); }
function setup(mode: 'automatic' | 'wifi' | 'bluetooth' = 'automatic') {
  const links: Link[] = [];
  const credentials: CredentialStore = { getIdentity: async () => ({ deviceId, deviceName: 'Phone' }), getToken: async () => 'a'.repeat(64), setToken: async () => {}, removeToken: async () => {} };
  const manager = new ConnectionManager({ credentials, random: () => 0.5, transportFactory: (target: TransportTarget) => { const link = new Link(target.kind); links.push(link); return link; } });
  manager.configure({ mode, endpoint, bluetooth });
  return { manager, links };
}
async function hello(link: Link, id = serverId) { link.receive({ type: 'connection', state: 'hello', serverId: id, name: 'My Mac', permission: true, capabilities: [] }); await tick(); }
async function ready(link: Link) { await hello(link); link.receive({ type: 'authentication_result', ok: true, serverId, permission: true }); await tick(); }
async function readyForNfc(link: Link) {
  link.receive({ type: 'connection', state: 'hello', serverId, name: 'My Mac', permission: true, capabilities: ['system_actions', 'action_completion', 'open_app', 'open_url', 'unlock', 'nfc_actions', 'receiver_status'] });
  await tick();
  link.receive({ type: 'authentication_result', ok: true, serverId, permission: true });
  await tick();
}
function replyToReceiverStatus(link: Link) {
  const request = link.sent.filter(message => message.type === 'receiver_status').at(-1)!;
  expect(request).toBeDefined();
  link.receive({ type: 'receiver_status_result', id: request.id, serverSessionId: serverId, platform: 'darwin', uptimeSeconds: 5, permission: true, requestDeduplication: true }, request.seq);
}
function completeNfcAction(link: Link, id: string) {
  const request = link.sent.filter(message => (message.type === 'system_action' || message.type === 'system_action_status') && message.id === id).at(-1)!;
  expect(request).toBeDefined();
  if (request.type !== 'system_action' && request.type !== 'system_action_status') throw Error('Expected correlated action request');
  link.receive({ type: 'system_action_result', id, action: request.action, ok: true }, request.seq);
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('releases the previous receiver before applying a different destination', async () => {
  const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
  manager.configure({ mode: 'automatic', endpoint: { host: 'different-mac.local', port: 9876 }, bluetooth });
  expect(links[0]!.connected).toBe(false);
  expect(manager.getSnapshot().status).toBe('disconnected');
  expect(manager.send({ type: 'mouse_click', button: 'left', count: 1 })).toBe(false);
  await expect(manager.performSystemAction('unlock', 'nfc-changed-destination')).rejects.toMatchObject({ delivery: 'not_sent' });
  await vi.advanceTimersByTimeAsync(30_000); expect(links).toHaveLength(1);
  manager.dispose();
});
it('associates a host with Bluetooth only after authenticated Wi-Fi from that same receiver', async () => {
  const cold = setup('bluetooth'); await cold.manager.connect(); await ready(cold.links[0]!);
  expect(cold.manager.getSnapshot().verifiedReceiverEndpoint).toBeUndefined(); cold.manager.dispose();
  const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
  expect(manager.getSnapshot().verifiedReceiverEndpoint).toMatchObject(endpoint);
  links[0]!.lose(); await vi.advanceTimersByTimeAsync(500); await ready(links[1]!);
  expect(manager.getSnapshot()).toMatchObject({ transport: 'bluetooth', verifiedReceiverEndpoint: endpoint }); manager.dispose();
});

describe('transport selection and failover', () => {
  it('prefers healthy Wi-Fi and sends each physical input once', async () => {
    const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'wifi' });
    manager.send({ type: 'mouse_move', dx: 12, dy: -4 });
    expect(links).toHaveLength(1); expect(links[0]!.sent.filter(m => m.type === 'mouse_move')).toHaveLength(1);
    manager.dispose();
  });
  it('closes lost Wi-Fi before failing over and never replays queued input', async () => {
    const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
    links[0]!.lose(); expect(manager.send({ type: 'mouse_click', button: 'left', count: 1 })).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(links[1]!.kind).toBe('bluetooth'); expect(links[0]!.connected).toBe(false);
    await ready(links[1]!); expect(manager.getSnapshot().transport).toBe('bluetooth');
    expect(links[1]!.sent.some(m => m.type === 'mouse_click')).toBe(false); manager.dispose();
  });
  it('falls back when Wi-Fi is unavailable on startup', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await ready(links[1]!);
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'bluetooth' }); manager.dispose();
  });
  it('shows disconnection and backs off when neither transport is available', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); links[1]!.lose();
    expect(manager.getSnapshot().status).toBe('reconnecting');
    expect(manager.send({ type: 'mouse_move', dx: 1, dy: 0 })).toBe(false);
    await vi.advanceTimersByTimeAsync(999); expect(links).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); expect(links[2]!.kind).toBe('wifi'); manager.dispose();
  });
  it('tries Wi-Fi first when the backup disconnects', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await ready(links[1]!); links[1]!.lose();
    await vi.advanceTimersByTimeAsync(500); expect(links[2]!.kind).toBe('wifi'); await ready(links[2]!);
    expect(manager.getSnapshot().transport).toBe('wifi'); manager.dispose();
  });
  it('probes Wi-Fi without authenticating and releases Bluetooth before switching', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await ready(links[1]!);
    await vi.advanceTimersByTimeAsync(15_000); const probe = links[2]!;
    expect(probe.kind).toBe('wifi'); expect(probe.sent).toHaveLength(0);
    await hello(probe);
    expect(links[1]!.connected).toBe(false); expect(links[1]!.sent.at(-1)?.type).toBe('release_all');
    expect(probe.sent).toHaveLength(0); expect(probe.connected).toBe(false);
    await tick(); const replacement = links[3]!; expect(replacement.kind).toBe('wifi'); await ready(replacement);
    expect(manager.getSnapshot().transport).toBe('wifi'); manager.dispose();
  });
  it.each(['wifi', 'bluetooth'] as const)('manual %s never tries the other transport', async mode => {
    const { manager, links } = setup(mode); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); expect(links.map(l => l.kind)).toEqual([mode, mode]); manager.dispose();
  });
  it('stops retries/probes in background and resumes with preferred Wi-Fi', async () => {
    const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
    manager.setActive(false); await vi.advanceTimersByTimeAsync(60_000); expect(links).toHaveLength(1);
    manager.setActive(true); await tick(); expect(links[1]!.kind).toBe('wifi'); manager.dispose();
  });
  it('never sends a saved token to a different Bluetooth receiver identity', async () => {
    const { manager, links } = setup('bluetooth'); await manager.connect(); await hello(links[0]!, deviceId);
    expect(links[0]!.sent).toHaveLength(0); expect(manager.getSnapshot().status).toBe('error');
    await vi.advanceTimersByTimeAsync(60_000); expect(links).toHaveLength(1); manager.dispose();
  });
  it('disconnect cancels retry and late probe callbacks', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose(); manager.disconnect();
    await vi.advanceTimersByTimeAsync(60_000); expect(links).toHaveLength(1); expect(manager.getSnapshot().status).toBe('disconnected'); manager.dispose();
  });
  it('waits for asynchronous Bluetooth shutdown before opening replacement Wi-Fi', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await ready(links[1]!);
    let close!: () => void;
    links[1]!.disconnect = () => new Promise<void>(resolve => { close = () => { links[1]!.connected = false; resolve(); }; });
    await vi.advanceTimersByTimeAsync(15_000); await hello(links[2]!);
    expect(links).toHaveLength(3); close(); await tick(); expect(links[3]!.kind).toBe('wifi'); manager.dispose();
  });
  it('keeps retrying the chosen fallback while stale receiver ownership expires', async () => {
    const { manager, links } = setup(); await manager.connect(); await ready(links[0]!); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await hello(links[1]!);
    links[1]!.receive({ type: 'connection', state: 'busy', serverId, name: 'My Mac', permission: true, capabilities: [] });
    await vi.advanceTimersByTimeAsync(1000); expect(links[2]!.kind).toBe('bluetooth'); manager.dispose();
  });
  it('pins automatic Wi-Fi startup to the saved associated Bluetooth Mac', async () => {
    const { manager, links } = setup(); await manager.connect(); await hello(links[0]!, deviceId);
    expect(links[0]!.sent).toHaveLength(0); expect(manager.getSnapshot().status).toBe('error'); manager.dispose();
  });
  it('allows explicit selection of a different Mac without an old pong restoring the pin', async () => {
    const { manager, links } = setup(); await manager.connect(); await ready(links[0]!);
    manager.configure({ mode: 'bluetooth', endpoint, bluetooth: { id: 'other-mac', name: 'Other Mac', serverId: deviceId } });
    links[0]!.receive({ type: 'connection', state: 'ready', serverId, name: 'Old Mac', permission: true, capabilities: [] });
    await manager.connect(); await hello(links[1]!, deviceId);
    expect(links[1]!.sent[0]?.type).toBe('authentication'); manager.dispose();
  });

});

describe('NFC uses the shared connection manager', () => {
  it('runs NFC health and actions over the existing healthy Wi-Fi session', async () => {
    const { manager, links } = setup();
    await manager.connect(); await readyForNfc(links[0]!);
    const status = manager.getReceiverStatus();
    replyToReceiverStatus(links[0]!);
    await expect(status).resolves.toMatchObject({ permission: true, requestDeduplication: true });
    const action = manager.performSystemAction('open_url', 'nfc-wifi-0', { url: 'https://example.com' });
    completeNfcAction(links[0]!, 'nfc-wifi-0');
    await expect(action).resolves.toMatchObject({ id: 'nfc-wifi-0', ok: true });
    expect(links).toHaveLength(1);
    expect(links[0]!.sent.filter(message => message.type === 'receiver_status')).toHaveLength(1);
    expect(links[0]!.sent.filter(message => message.type === 'system_action')).toHaveLength(1);
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'wifi', systemAction: undefined });
    manager.dispose();
  });

  it('uses Bluetooth fallback for NFC and returns NFC traffic to Wi-Fi after recovery', async () => {
    const { manager, links } = setup();
    await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); await readyForNfc(links[1]!);
    const fallbackStatus = manager.getReceiverStatus();
    replyToReceiverStatus(links[1]!); await fallbackStatus;
    const fallbackAction = manager.performSystemAction('unlock', 'nfc-bluetooth-0');
    completeNfcAction(links[1]!, 'nfc-bluetooth-0'); await fallbackAction;
    expect(manager.getSnapshot().transport).toBe('bluetooth');
    expect(links[0]!.sent.some(message => message.type === 'system_action' || message.type === 'receiver_status')).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    const probe = links[2]!;
    await hello(probe); await tick();
    expect(probe.sent).toHaveLength(0);
    expect(probe.connected).toBe(false);
    expect(links[1]!.connected).toBe(false);
    expect(links[1]!.sent.at(-1)?.type).toBe('release_all');
    const recovered = links[3]!;
    await readyForNfc(recovered);
    const recoveredStatus = manager.getReceiverStatus();
    replyToReceiverStatus(recovered); await recoveredStatus;
    const recoveredAction = manager.performSystemAction('open_app', 'nfc-recovered-0', { appId: '/Applications/Calculator.app' });
    completeNfcAction(recovered, 'nfc-recovered-0'); await recoveredAction;
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'wifi' });
    expect(links.filter(link => link.connected)).toEqual([recovered]);
    expect(links.flatMap(link => link.sent).filter(message => message.type === 'system_action').map(message => message.id)).toEqual(['nfc-bluetooth-0', 'nfc-recovered-0']);
    expect(links[1]!.sent.filter(message => message.type === 'receiver_status')).toHaveLength(1);
    expect(recovered.sent.filter(message => message.type === 'receiver_status')).toHaveLength(1);
    manager.dispose();
  });

  it('reconciles a lost NFC acknowledgement over Bluetooth without replaying the action', async () => {
    const { manager, links } = setup();
    await manager.connect(); await readyForNfc(links[0]!);
    const action = manager.performSystemAction('unlock', 'nfc-uncertain-0');
    expect(links[0]!.sent.filter(message => message.type === 'system_action')).toHaveLength(1);
    links[0]!.lose();
    expect(manager.getSnapshot().systemAction).toMatchObject({ id: 'nfc-uncertain-0', state: 'unknown' });
    await expect(manager.performSystemAction('unlock', 'nfc-cannot-overlap')).rejects.toMatchObject({ delivery: 'not_sent' });
    await vi.advanceTimersByTimeAsync(500); await readyForNfc(links[1]!);
    const queries = links[1]!.sent.filter(message => message.type === 'system_action_status');
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatchObject({ id: 'nfc-uncertain-0', action: 'unlock' });
    expect(links[1]!.sent.some(message => message.type === 'system_action')).toBe(false);
    const status = manager.getReceiverStatus();
    replyToReceiverStatus(links[1]!); await status;
    completeNfcAction(links[1]!, 'nfc-uncertain-0');
    await expect(action).resolves.toMatchObject({ id: 'nfc-uncertain-0', action: 'unlock', ok: true });
    expect(links.flatMap(link => link.sent).filter(message => message.type === 'system_action')).toHaveLength(1);
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'bluetooth', systemAction: undefined });
    manager.dispose();
  });

  it('rejects new NFC work when both transports are unavailable and never queues it for reconnect', async () => {
    const { manager, links } = setup();
    await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); links[1]!.lose();
    await expect(manager.getReceiverStatus()).rejects.toThrow('Connect to your Mac');
    await expect(manager.performSystemAction('unlock', 'nfc-offline-0')).rejects.toMatchObject({ delivery: 'not_sent' });
    await vi.advanceTimersByTimeAsync(1000); await readyForNfc(links[2]!);
    expect(links.flatMap(link => link.sent).some(message => message.type === 'system_action' || message.type === 'receiver_status')).toBe(false);
    manager.dispose();
  });
});

describe('voice uses the shared connection manager', () => {
  async function readyForVoice(link: Link) {
    link.receive({ type: 'connection', state: 'hello', serverId, name: 'My Mac', permission: true, capabilities: ['system_actions', 'action_completion', 'voice_commands', 'audio_state'] });
    await tick(); link.receive({ type: 'authentication_result', ok: true, serverId, permission: true }); await tick();
  }
  it('sends through Wi-Fi, reconciles over Bluetooth, and returns to Wi-Fi with one active session', async () => {
    const { manager, links } = setup(); await manager.connect(); await readyForVoice(links[0]!);
    const action = manager.performSystemAction('voice_command', 'voice-wifi', { intent: 'OPEN_APP', appName: 'Chrome' });
    expect(links[0]!.sent.at(-1)).toMatchObject({ type: 'system_action', action: 'voice_command', intent: 'OPEN_APP', appName: 'Chrome' });
    links[0]!.lose();
    expect(manager.getSnapshot().systemAction).toMatchObject({ id: 'voice-wifi', state: 'unknown' });
    await vi.advanceTimersByTimeAsync(500); await readyForVoice(links[1]!);
    expect(links[0]!.connected).toBe(false);
    expect(links[1]!.sent.at(-1)).toMatchObject({ type: 'system_action_status', id: 'voice-wifi' });
    expect(links[1]!.sent.some(message => message.type === 'system_action')).toBe(false);
    completeNfcAction(links[1]!, 'voice-wifi');
    await expect(action).resolves.toMatchObject({ action: 'voice_command', ok: true });

    const bluetoothAction = manager.performSystemAction('voice_command', 'voice-bluetooth', { intent: 'KEYBOARD_SHORTCUT', direction: 'left' });
    completeNfcAction(links[1]!, 'voice-bluetooth'); await bluetoothAction;
    expect(manager.getSnapshot().transport).toBe('bluetooth');
    await vi.advanceTimersByTimeAsync(15_000); await hello(links[2]!); await tick();
    const recovered = links[3]!; await readyForVoice(recovered);
    const restored = manager.performSystemAction('voice_command', 'voice-recovered', { intent: 'MEDIA_PLAY_PAUSE' });
    completeNfcAction(recovered, 'voice-recovered'); await restored;
    expect(manager.getSnapshot()).toMatchObject({ status: 'connected', transport: 'wifi' });
    expect(links.filter(link => link.connected)).toEqual([recovered]);
    expect(links.flatMap(link => link.sent).filter(message => message.type === 'system_action').map(message => message.id)).toEqual(['voice-wifi', 'voice-bluetooth', 'voice-recovered']);
    manager.dispose();
  });
  it('does not queue voice while both links are down or replay it after reconnection', async () => {
    const { manager, links } = setup(); await manager.connect(); links[0]!.lose();
    await vi.advanceTimersByTimeAsync(500); links[1]!.lose();
    await expect(manager.performSystemAction('voice_command', 'voice-offline', { intent: 'LOCK' })).rejects.toMatchObject({ delivery: 'not_sent' });
    await vi.advanceTimersByTimeAsync(1000); await readyForVoice(links[2]!);
    expect(links.flatMap(link => link.sent).some(message => message.type === 'system_action')).toBe(false);
    manager.dispose();
  });
  it('keeps an uncertain voice command blocked when receiver restart loses its outcome', async () => {
    const { manager, links } = setup(); await manager.connect(); await readyForVoice(links[0]!);
    const action = manager.performSystemAction('voice_command', 'before-restart', { intent: 'MEDIA_PLAY_PAUSE' }).catch(error => error);
    links[0]!.lose(); await vi.advanceTimersByTimeAsync(500); await readyForVoice(links[1]!);
    const query = links[1]!.sent.at(-1)!;
    links[1]!.receive({ type: 'system_action_result', action: 'voice_command', id: 'before-restart', ok: false, state: 'unknown' }, query.seq);
    expect(manager.getSnapshot().systemAction?.state).toBe('unknown');
    await expect(manager.performSystemAction('voice_command', 'after-restart', { intent: 'MEDIA_PLAY_PAUSE' })).rejects.toMatchObject({ delivery: 'not_sent' });
    expect(links.flatMap(link => link.sent).filter(message => message.type === 'system_action')).toHaveLength(1);
    manager.dispose(); await expect(action).resolves.toMatchObject({ delivery: 'unknown' });
  });
});
