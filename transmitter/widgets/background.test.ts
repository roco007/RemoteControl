import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionSnapshot } from '../networking/types';

const f = vi.hoisted(() => {
  const snapshot: ConnectionSnapshot = { status: 'disconnected', capabilities: ['audio_state', 'voice_commands', 'system_adjust'] };
  const listeners = new Set<() => void>();
  const settings = { saved: true, pointerSensitivity: 1, scrollSensitivity: 1, naturalScroll: true, tapToClick: true };
  const config = { mode: 'automatic', endpoint: { host: 'my-mac.local', port: 9876 }, bluetooth: { id: 'paired-mac' } };
  const nativeListeners: Record<string, (event: { operationId: string; [key: string]: unknown }) => void> = {};
  const client = {
    configurationRevision: 0,
    configure: vi.fn(), getSnapshot: () => snapshot, connect: vi.fn(async () => { snapshot.status = 'connected'; }),
    listInstalledApps: vi.fn(async () => []),
    subscribe: vi.fn((callback: () => void) => { listeners.add(callback); return () => listeners.delete(callback); }),
    disconnect: vi.fn(),
    performSystemAction: vi.fn(async (action: string, id: string) => ({ action, id, ok: true, volume: 25, muted: true })), send: vi.fn(() => true),
  };
  return { snapshot, settings, config, nativeListeners, client,
    register: vi.fn(), release: vi.fn(async () => {}), acquire: vi.fn(), load: vi.fn(async () => settings), configuration: vi.fn(() => config), complete: vi.fn(async () => true), active: vi.fn(async () => true), hostActive: vi.fn(async () => true), ready: vi.fn(async () => true), mouseReady: vi.fn(async () => true) };
});
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppRegistry: { registerHeadlessTask: f.register } }));
vi.mock('../modules/control-widgets', () => ({ controlWidgetsBridge: { completeAction: f.complete, isActionActive: f.active, isLockScreenVoiceActionActive: f.hostActive, setDialReady: f.ready, setMouseReady: f.mouseReady, addListener: (event: string, listener: (value: { operationId: string }) => void) => { f.nativeListeners[event] = listener; } } }));
vi.mock('../services/settings', () => ({ loadSettings: f.load, connectionConfiguration: f.configuration }));
vi.mock('../services/sharedConnection', () => ({ sharedConnection: { client: f.client } }));
vi.mock('../services/backgroundConnection', () => ({ acquireSharedBackgroundConnection: f.acquire }));

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); f.snapshot.status = 'disconnected';
  f.snapshot.serverId = 'test-mac'; f.client.configurationRevision = 0;
  f.acquire.mockImplementation(async (_owner, _signal, assertActive) => { assertActive(); return f.release; });
  f.client.connect.mockImplementation(async () => { f.snapshot.status = 'connected'; });
  f.active.mockResolvedValue(true);
  f.hostActive.mockResolvedValue(true);
});
describe('Android launcher background adapter', () => {
  it('registers lock-screen voice with exact-host admission and the existing executor', async () => {
    f.active.mockResolvedValue(false); await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacLockScreenVoiceAction')!;
    await registration[1]()({ operationId: 'locked-voice', hostId: 'visible-host', transcript: 'Lock my Mac', deadlineAt: Date.now() + 90_000 });
    expect(f.hostActive).toHaveBeenCalledWith('locked-voice', 'visible-host'); expect(f.active).not.toHaveBeenCalled();
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', 'voice-widget-locked-voice', { intent: 'LOCK' });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('never connects a locked transcript whose host ended before headless startup', async () => {
    await import('./background');
    f.nativeListeners.onWidgetTaskEnded!({ operationId: 'ended-locked-voice' });
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacLockScreenVoiceAction')!;
    await registration[1]()({ operationId: 'ended-locked-voice', hostId: 'old-host', transcript: 'Lock my Mac', deadlineAt: Date.now() + 90_000 });
    expect(f.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('cancels locked Voice on native host end and ignores the later connection response', async () => {
    let connected!: () => void;
    f.client.connect.mockImplementation(() => new Promise(resolve => { connected = () => { f.snapshot.status = 'connected'; resolve(); }; }));
    await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacLockScreenVoiceAction')!;
    const running = registration[1]()({ operationId: 'closing-locked-voice', hostId: 'closing-host', transcript: 'Lock my Mac', deadlineAt: Date.now() + 90_000 });
    await vi.waitFor(() => expect(f.client.connect).toHaveBeenCalledOnce());
    f.nativeListeners.onWidgetTaskEnded!({ operationId: 'closing-locked-voice' }); await running;
    connected(); await Promise.resolve();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('fails closed for locked Voice when native has only the generic widget-active method', async () => {
    const module = await import('../modules/control-widgets');
    const bridge = module.controlWidgetsBridge!;
    const original = bridge.isLockScreenVoiceActionActive; delete bridge.isLockScreenVoiceActionActive;
    try {
      await import('./background');
      const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacLockScreenVoiceAction')!;
      await registration[1]()({ operationId: 'old-native-locked-voice', hostId: 'host', transcript: 'Lock my Mac', deadlineAt: Date.now() + 90_000 });
      expect(f.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    } finally { bridge.isLockScreenVoiceActionActive = original; }
  });
  it('routes the Mouse widget through the shared connection and releases its held button on native end', async () => {
    await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacMouseOverlaySession');
    expect(registration).toBeDefined();
    const running = registration![1]()({ operationId: 'mouse-session', deadlineAt: Date.now() + 80_000 });
    await vi.waitFor(() => expect(f.mouseReady).toHaveBeenCalledWith('mouse-session', true, expect.any(String)));
    f.nativeListeners.onMouseInput!({ operationId: 'mouse-session', sequence: 1, createdAt: Date.now(), kind: 'down', button: 'left', pressId: 1 });
    await vi.waitFor(() => expect(f.client.send).toHaveBeenCalledWith({ type: 'mouse_down', button: 'left' }));
    f.nativeListeners.onMouseInput!({ operationId: 'mouse-session', sequence: 2, createdAt: Date.now(), kind: 'move', dx: 8, dy: -2 });
    await vi.waitFor(() => expect(f.client.send).toHaveBeenCalledWith({ type: 'mouse_move', dx: 8, dy: -2 }));
    f.nativeListeners.onWidgetTaskEnded!({ operationId: 'mouse-session' });
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'release_all' }); await running;
    expect(f.client.configure).toHaveBeenCalledWith(f.config);
    expect(f.acquire).toHaveBeenCalledWith('mouse-session', expect.any(AbortSignal), expect.any(Function));
    expect(f.release).toHaveBeenCalledOnce(); expect(f.complete).toHaveBeenCalledWith('mouse-session', expect.any(Object));
    expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('connects the native disc session to live adjustments and exact-owner cleanup', async () => {
    await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacDialOverlaySession')!;
    const running = registration[1]()({ operationId: 'disc-session', deadlineAt: Date.now() + 80_000 });
    await vi.waitFor(() => expect(f.ready).toHaveBeenCalledWith('disc-session', true, expect.any(String)));
    f.nativeListeners.onDialAdjustment!({ operationId: 'disc-session', sequence: 1, createdAt: Date.now(), control: 'brightness', steps: -3 });
    await vi.waitFor(() => expect(f.client.send).toHaveBeenCalledWith({ type: 'system_adjust', control: 'brightness', steps: -3 }));
    f.nativeListeners.onWidgetTaskEnded!({ operationId: 'disc-session' }); await running;
    expect(f.acquire).toHaveBeenCalledWith('disc-session', expect.any(AbortSignal), expect.any(Function));
    expect(f.release).toHaveBeenCalledOnce(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('loads the saved Wi-Fi/BLE configuration and uses the one existing client', async () => {
    await import('./background');
    expect(f.register).toHaveBeenCalledWith('RemoteMacControlWidgetAction', expect.any(Function));
    const run = f.register.mock.calls[0]![1]() as (input: unknown) => Promise<void>;
    await run({ operationId: 'launcher-tap', widgetId: 2, action: 'refresh', deadlineAt: Date.now() + 60_000 });
    expect(f.configuration).toHaveBeenCalledWith(f.settings); expect(f.client.configure).toHaveBeenCalledWith(f.config);
    expect(f.client.connect).toHaveBeenCalledOnce(); expect(f.acquire).toHaveBeenCalledWith('launcher-tap', expect.any(AbortSignal), expect.any(Function));
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('audio_status', 'sound-widget-launcher-tap', undefined);
    expect(f.complete).toHaveBeenCalledWith('launcher-tap', { ok: true, message: 'Mac sound updated.', volume: 25, muted: true });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('adopts an existing foreground session without reconnecting it', async () => {
    f.snapshot.status = 'connected'; await import('./background');
    const run = f.register.mock.calls[0]![1]() as (input: unknown) => Promise<void>;
    await run({ operationId: 'foreground-tap', widgetId: 2, action: 'volume_up', deadlineAt: Date.now() + 60_000 });
    expect(f.client.connect).not.toHaveBeenCalled(); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('forwards native expiration and prevents dispatch after a late connection reply', async () => {
    let connected!: () => void;
    f.client.connect.mockImplementation(() => new Promise(resolve => { connected = () => { f.snapshot.status = 'connected'; resolve(); }; }));
    await import('./background'); const run = f.register.mock.calls[0]![1]() as (input: unknown) => Promise<void>;
    const running = run({ operationId: 'expired-tap', widgetId: 2, action: 'volume_up', deadlineAt: Date.now() + 60_000 });
    await vi.waitFor(() => expect(f.client.connect).toHaveBeenCalledOnce());
    f.nativeListeners.onWidgetTaskEnded!({ operationId: 'expired-tap' }); await running; connected(); await Promise.resolve();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.complete).toHaveBeenCalledWith('expired-tap', { ok: false, message: expect.stringMatching(/ended|timed out/i) });
  });
  it('does not send an earlier widget tap to a different Mac selected while connecting', async () => {
    let connected!: () => void;
    f.client.connect.mockImplementation(() => new Promise(resolve => { connected = () => { f.client.configurationRevision += 1; f.snapshot.status = 'connected'; resolve(); }; }));
    await import('./background'); const run = f.register.mock.calls[0]![1]() as (input: unknown) => Promise<void>;
    const running = run({ operationId: 'old-target-tap', widgetId: 2, action: 'volume_up', deadlineAt: Date.now() + 60_000 });
    await vi.waitFor(() => expect(f.client.connect).toHaveBeenCalledOnce()); connected(); await running;
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.complete).toHaveBeenCalledWith('old-target-tap', { ok: false, message: expect.stringMatching(/connection.*changed/i) });
  });
  it('executes a native voice transcript through the registered headless task and existing client', async () => {
    await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacVoiceWidgetAction')!;
    const run = registration[1]() as (input: unknown) => Promise<void>;
    await run({ operationId: 'voice-icon-tap', widgetId: 3, transcript: 'Slide left', confidence: 0.9, deadlineAt: Date.now() + 90_000 });
    expect(f.client.configure).toHaveBeenCalledWith(f.config);
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', 'voice-widget-voice-icon-tap', { intent: 'KEYBOARD_SHORTCUT', direction: 'left' });
    expect(f.complete).toHaveBeenCalledWith('voice-icon-tap', { ok: true, message: 'Command executed.' });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('checks native operation identity before acquiring or opening the saved connection', async () => {
    f.active.mockResolvedValue(false); await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacVoiceWidgetAction')!;
    await registration[1]()({ operationId: 'canceled-voice-tap', widgetId: 3, transcript: 'Lock', deadlineAt: Date.now() + 90_000 });
    expect(f.active).toHaveBeenCalledWith('canceled-voice-tap'); expect(f.acquire).not.toHaveBeenCalled(); expect(f.client.configure).not.toHaveBeenCalled();
  });
  it('does not restore an old saved Mac when foreground selection changes during native handoff', async () => {
    f.acquire.mockImplementation(async () => { f.client.configurationRevision += 1; return f.release; }); await import('./background');
    const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacVoiceWidgetAction')!;
    await registration[1]()({ operationId: 'changed-before-connect', widgetId: 3, transcript: 'Lock', deadlineAt: Date.now() + 90_000 });
    expect(f.client.configure).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('fails closed if the installed native module lacks the operation-liveness API', async () => {
    const module = await import('../modules/control-widgets');
    const bridge = module.controlWidgetsBridge! as { isActionActive?: (id: string) => Promise<boolean> };
    const active = bridge.isActionActive; delete bridge.isActionActive;
    try {
      await import('./background');
      const registration = f.register.mock.calls.find(call => call[0] === 'RemoteMacVoiceWidgetAction')!;
      await registration[1]()({ operationId: 'old-native-module', widgetId: 3, transcript: 'Lock', deadlineAt: Date.now() + 90_000 });
      expect(f.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    } finally { bridge.isActionActive = active; }
  });
});
