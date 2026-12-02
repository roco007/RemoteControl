import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackgroundWidgetTask, type BackgroundWidgetDependencies } from './BackgroundWidgetTask';
import type { ConnectionSnapshot } from '../networking/types';
import { SystemActionDispatchError } from '../networking/types';

function fixture(action = 'volume_up') {
  let snapshot: ConnectionSnapshot = { status: 'connected', serverId: 'mac', capabilities: ['audio_state', 'voice_commands', 'system_adjust'] };
  const release = vi.fn(async () => {});
  const client = {
    configurationRevision: 0,
    getSnapshot: () => snapshot,
    listInstalledApps: vi.fn(async () => []),
    send: vi.fn(() => true),
    performSystemAction: vi.fn<BackgroundWidgetDependencies['client']['performSystemAction']>(async (action, id) => ({ action, id, ok: true, message: 'Done.', volume: 48, muted: false })),
  };
  const deps: BackgroundWidgetDependencies = {
    loadConnection: vi.fn(async () => ({ mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } })),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => () => {}), client,
    isActionActive: vi.fn(async () => true),
    complete: vi.fn(async () => {}),
  };
  const input = { operationId: '9d2452cb-f36a-4780-a3f8-93aa75026df4', widgetId: 7, action, deadlineAt: Date.now() + 60_000 };
  return { deps, client, release, input, task: new BackgroundWidgetTask(deps), connection: (value: Partial<ConnectionSnapshot>) => { snapshot = { ...snapshot, ...value }; } };
}
afterEach(() => vi.useRealTimers());
describe('launcher Sound and Light actions', () => {
  it.each([
    ['volume_up', 'audio_volume_up'], ['volume_down', 'audio_volume_down'], ['mute', 'audio_mute_toggle'], ['refresh', 'audio_status'],
  ])('sends %s once through the correlated audio completion path', async (action, systemAction) => {
    const f = fixture(action); await f.task.run(f.input);
    expect(f.deps.acquire).toHaveBeenCalledWith(f.input.operationId, expect.any(AbortSignal));
    expect(f.deps.prepareConnection).toHaveBeenCalledWith({ mode: 'automatic', endpoint: { host: 'mac.local', port: 9876 } }, expect.any(AbortSignal));
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith(systemAction, `sound-widget-${f.input.operationId}`, undefined);
    expect(f.deps.complete).toHaveBeenCalledExactlyOnceWith(f.input.operationId, { ok: true, message: 'Done.', volume: 48, muted: false });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('uses the safe media intent for play / pause and never invents audio levels', async () => {
    const f = fixture('play_pause'); await f.task.run(f.input);
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', `sound-widget-${f.input.operationId}`, { intent: 'MEDIA_PLAY_PAUSE' });
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: true, message: 'Done.' });
  });
  it.each([['brightness_up', 4], ['brightness_down', -4]])('reports only the sent brightness shortcut for %s', async (action, steps) => {
    const f = fixture(action); await f.task.run(f.input);
    expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'system_adjust', control: 'brightness', steps });
    expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: true, message: expect.stringMatching(/shortcut sent.*level.*unavailable/i) });
  });
  it('does not claim brightness changed when sending failed and never retries', async () => {
    const f = fixture('brightness_up'); f.client.send.mockReturnValue(false); await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/not.*confirmed/i) });
    expect(f.client.send).toHaveBeenCalledOnce();
  });
  it('deduplicates both active and completed native operation ids', async () => {
    const f = fixture(); let finish!: () => void;
    f.client.performSystemAction.mockImplementation((action, id) => new Promise(resolve => { finish = () => resolve({ action, id, ok: true }); }));
    const run = f.task.run(f.input); await vi.waitFor(() => expect(f.client.performSystemAction).toHaveBeenCalledOnce());
    await f.task.run(f.input); expect(f.deps.complete).not.toHaveBeenCalled();
    finish(); await run; await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledOnce(); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it.each([
    { action: 'lock' }, { widgetId: 0 }, { widgetId: 1.5 }, { deadlineAt: 0 }, { deadlineAt: undefined },
  ])('rejects malformed or expired native work before acquiring transport: %j', async patch => {
    const f = fixture(); await f.task.run({ ...f.input, ...patch });
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.any(String) });
  });
  it('rejects an unsafe or overlong request id without sending it to native completion', async () => {
    const f = fixture(); await f.task.run({ ...f.input, operationId: '../bad' }); await f.task.run({ ...f.input, operationId: 'x'.repeat(52) });
    await f.task.run({ ...f.input, operationId: 'trailing-newline\n' });
    expect(f.deps.loadConnection).not.toHaveBeenCalled(); expect(f.deps.complete).not.toHaveBeenCalled();
  });
  it.each(['disconnected', 'permission_required', 'authentication_required'] as const)('reports %s instead of sending', async status => {
    const f = fixture(); f.connection({ status }); await f.task.run(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.any(String) });
  });
  it.each(['running', 'unknown'] as const)('leaves an existing %s action intact', async state => {
    const f = fixture(); f.connection({ systemAction: { id: 'earlier', action: 'lock', state, message: 'pending' } }); await f.task.run(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/another action/i) });
  });
  it('rejects unsupported receiver capabilities', async () => {
    const f = fixture(); f.connection({ capabilities: [] }); await f.task.run(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/update.*receiver/i) });
  });
  it('reports native ownership denial without opening another connection', async () => {
    const f = fixture(); vi.mocked(f.deps.acquire).mockRejectedValue(Error('Another action is using the connection.'));
    await f.task.run(f.input); expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: 'Another action is using the connection.' });
  });
  it('preserves a receiver failure and excludes incomplete or invalid audio readings', async () => {
    const f = fixture(); f.client.performSystemAction.mockResolvedValue({ action: 'audio_volume_up', id: 'reply', ok: false, message: 'Device volume unsupported.', volume: 101, muted: false });
    await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: 'Device volume unsupported.' });
  });
  it('preserves unknown delivery for in-app recovery without replaying the action', async () => {
    const f = fixture(); f.client.performSystemAction.mockRejectedValue(new SystemActionDispatchError('unknown', 'Connection lost.'));
    await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/unknown.*Remote Mac/i) });
    expect(f.client.performSystemAction).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('cancels before dispatch and releases a native ownership grant that arrives late', async () => {
    vi.useFakeTimers(); const f = fixture(); let grant!: (release: () => Promise<void>) => void;
    vi.mocked(f.deps.acquire).mockImplementation(() => new Promise(resolve => { grant = resolve; }));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(0); f.task.cancel(f.input.operationId); await run;
    grant(f.release); await vi.advanceTimersByTimeAsync(0);
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/ended|timed out/i) });
  });
  it('expires an unresponsive action, releases ownership, and ignores its late completion', async () => {
    vi.useFakeTimers(); const f = fixture(); let finish!: () => void;
    f.client.performSystemAction.mockImplementation((action, id) => new Promise(resolve => { finish = () => resolve({ action, id, ok: true, volume: 20, muted: false }); }));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(50_001); await run;
    expect(f.deps.complete).toHaveBeenCalledExactlyOnceWith(f.input.operationId, { ok: false, message: expect.stringMatching(/unknown.*Remote Mac/i) });
    expect(f.release).toHaveBeenCalledOnce(); finish(); await vi.advanceTimersByTimeAsync(0);
    expect(f.deps.complete).toHaveBeenCalledOnce(); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('honors the native absolute deadline when a cold start leaves less than50seconds', async () => {
    vi.useFakeTimers(); const f = fixture(); vi.mocked(f.deps.loadConnection).mockReturnValue(new Promise(() => {}));
    const run = f.task.run({ ...f.input, deadlineAt: Date.now() + 15_000 });
    await vi.advanceTimersByTimeAsync(5_001); await run;
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.deps.complete).toHaveBeenCalledOnce();
  });
  it('checks wall-clock expiry even when JavaScript timers have not resumed', async () => {
    vi.useFakeTimers(); const f = fixture(); let ready!: () => void;
    vi.mocked(f.deps.prepareConnection).mockImplementation(() => new Promise(resolve => { ready = () => resolve(() => {}); }));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(0); vi.setSystemTime(Date.now() + 51_000); ready(); await run;
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('finishes without a React Native retry when completion reporting fails', async () => {
    const f = fixture(); vi.mocked(f.deps.complete).mockRejectedValue(Error('Native expired'));
    await expect(f.task.run(f.input)).resolves.toBeUndefined(); expect(f.client.performSystemAction).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('does not start work after receiving its native expiration event before the callback', async () => {
    const f = fixture(); f.task.cancel(f.input.operationId); await f.task.run(f.input);
    expect(f.deps.loadConnection).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('does not admit a second widget while the first still owns the shared connection', async () => {
    vi.useFakeTimers(); const f = fixture(); vi.mocked(f.deps.loadConnection).mockReturnValue(new Promise(() => {}));
    const first = f.task.run(f.input); await vi.advanceTimersByTimeAsync(0);
    await f.task.run({ ...f.input, operationId: 'second-op' });
    expect(f.deps.loadConnection).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenCalledWith('second-op', { ok: false, message: expect.stringMatching(/still running/i) });
    f.task.cancel(f.input.operationId); await first;
  });
  it('does not acquire after a settings reply arrives following cancellation', async () => {
    vi.useFakeTimers(); const f = fixture(); let loaded!: () => void;
    vi.mocked(f.deps.loadConnection).mockImplementation(() => new Promise(resolve => { loaded = () => resolve({ mode: 'bluetooth', bluetooth: { id: 'peer', name: 'Mac' } }); }));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(0); f.task.cancel(f.input.operationId); await run;
    loaded(); await vi.advanceTimersByTimeAsync(0); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('reports a definitive not-sent error without claiming an unknown result', async () => {
    const f = fixture(); f.client.performSystemAction.mockRejectedValue(new SystemActionDispatchError('not_sent', 'The Mac disconnected before dispatch.'));
    await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: 'The Mac disconnected before dispatch.' });
  });
  it('does not fabricate mute state when a reply has only a volume reading', async () => {
    const f = fixture(); f.client.performSystemAction.mockResolvedValue({ action: 'audio_status', id: 'reply', ok: true, volume: 22 });
    await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: true, message: 'Mac sound updated.' });
  });
  it('still reports a confirmed action after lease cleanup fails', async () => {
    const f = fixture(); f.release.mockRejectedValue(Error('native cleanup delayed')); await f.task.run(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: true, message: expect.stringMatching(/Done.*cleanup/i), volume: 48, muted: false });
  });
  it('bounds completion reporting after releasing transport ownership', async () => {
    vi.useFakeTimers(); const f = fixture(); vi.mocked(f.deps.complete).mockReturnValue(new Promise(() => {}));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(1001); await run;
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledOnce();
  });
  it('does not execute a cold queued operation that native already canceled', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false); await f.task.run(f.input);
    expect(f.deps.loadConnection).not.toHaveBeenCalled(); expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/ended|canceled/i) });
  });
  it('does not send after native becomes inactive during connection preparation', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValueOnce(true).mockResolvedValue(false); await f.task.run(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it.each(['volume_up', 'brightness_up'])('checks native cancellation again immediately before %s dispatch', async action => {
    const f = fixture(action); vi.mocked(f.deps.isActionActive).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    await f.task.run(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.client.send).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('cancels while checking native liveness and ignores a late true response', async () => {
    vi.useFakeTimers(); const f = fixture(); let active!: () => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { active = () => resolve(true); }));
    const run = f.task.run(f.input); await vi.advanceTimersByTimeAsync(0); f.task.cancel(f.input.operationId); await run;
    active(); await vi.advanceTimersByTimeAsync(0); expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('does not apply stale saved configuration after foreground selection changes while acquiring ownership', async () => {
    const f = fixture(); vi.mocked(f.deps.acquire).mockImplementation(async () => { f.client.configurationRevision += 1; return f.release; });
    await f.task.run(f.input);
    expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/connection changed/i) });
  });
});
