import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialOverlayTask, type DialOverlayDependencies } from './DialOverlayTask';
import type { ConnectionSnapshot } from '../networking/types';

function fixture() {
  let snapshot: ConnectionSnapshot = { status: 'connected', serverId: 'mac-a', capabilities: ['system_adjust'] };
  const listeners = new Set<() => void>();
  const release = vi.fn(async () => {});
  const client = {
    configurationRevision: 0, getSnapshot: () => snapshot,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    send: vi.fn(() => true),
  };
  const deps: DialOverlayDependencies = {
    client, loadConnection: vi.fn(async () => ({ mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } })),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => () => {}),
    isActionActive: vi.fn(async () => true), setReady: vi.fn(async () => true), complete: vi.fn(async () => {}),
  };
  const task = new DialOverlayTask(deps);
  const input = { operationId: 'dial-one', deadlineAt: Date.now() + 80_000 };
  const event = (extra = {}) => ({ operationId: input.operationId, sequence: 1, createdAt: Date.now(), control: 'volume', steps: 3, ...extra });
  return { task, deps, input, event, client, release,
    change: (next: Partial<ConnectionSnapshot>) => { snapshot = { ...snapshot, ...next }; listeners.forEach(fn => fn()); },
    ready: async () => { await vi.waitFor(() => expect(deps.setReady).toHaveBeenCalledWith(input.operationId, true, expect.any(String))); },
  };
}
afterEach(() => vi.useRealTimers());

describe('floating disc connection and live motion', () => {
  it('rejects native operation IDs containing a trailing newline', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false);
    await f.task.run({ ...f.input, operationId: 'dial-one\n' });
    expect(f.deps.isActionActive).not.toHaveBeenCalled(); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('borrows the existing connection, marks ready, sends fine adjustments, and releases on close', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready();
    await f.task.adjust(f.event());
    expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'system_adjust', control: 'volume', steps: 3 });
    await f.task.adjust(f.event({ sequence: 2, control: 'brightness', steps: -4 }));
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'system_adjust', control: 'brightness', steps: -4 });
    f.task.cancel(f.input.operationId); await run;
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.setReady).toHaveBeenLastCalledWith(f.input.operationId, false, expect.any(String));
  });
  it('never buffers motion while connection setup is pending', async () => {
    const f = fixture(); let connected!: (value: () => void) => void;
    vi.mocked(f.deps.prepareConnection).mockImplementation(() => new Promise(resolve => { connected = resolve; }));
    const run = f.task.run(f.input); await vi.waitFor(() => expect(f.deps.prepareConnection).toHaveBeenCalledOnce());
    await f.task.adjust(f.event()); expect(f.client.send).not.toHaveBeenCalled();
    connected(() => {}); await f.ready(); expect(f.client.send).not.toHaveBeenCalled();
    f.task.cancel(f.input.operationId); await run;
  });
  it('fails closed if native cancellation happened before JS subscribed', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false); await f.task.run(f.input);
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.send).not.toHaveBeenCalled();
  });
  it('cancels before applying saved settings when the Mac changes during acquisition', async () => {
    const f = fixture(); vi.mocked(f.deps.acquire).mockImplementation(async () => { f.client.configurationRevision++; return f.release; });
    await f.task.run(f.input); expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('rejects stale, future, duplicate, wrong-owner and malformed motion', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready();
    for (const change of [{ createdAt: Date.now() - 251 }, { createdAt: Date.now() + 500 }, { operationId: 'other' }, { sequence: 0 }, { steps: 17 }, { steps: -17 }, { steps: 0 }, { steps: 1.2 }, { control: 'other' }]) await f.task.adjust(f.event(change));
    expect(f.client.send).not.toHaveBeenCalled();
    await f.task.adjust(f.event({ sequence: 9 })); await f.task.adjust(f.event({ sequence: 9 })); await f.task.adjust(f.event({ sequence: 8 }));
    expect(f.client.send).toHaveBeenCalledOnce(); f.task.cancel(f.input.operationId); await run;
  });
  it('rechecks event age after the native async guard and never replays delayed motion', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready();
    vi.mocked(f.deps.isActionActive).mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 270)); return true; });
    await f.task.adjust(f.event()); expect(f.client.send).not.toHaveBeenCalled();
    f.task.cancel(f.input.operationId); await run;
  });
  it('drops overlapping events instead of sending a delayed backlog', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready(); let guard!: (value: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { guard = resolve; }));
    const sending = f.task.adjust(f.event()); await f.task.adjust(f.event({ sequence: 2 }));
    guard(true); await sending; expect(f.client.send).toHaveBeenCalledOnce();
    f.task.cancel(f.input.operationId); await run;
  });
  it('does not send if closed while a native guard is pending', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready(); let guard!: (value: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { guard = resolve; }));
    const sending = f.task.adjust(f.event());
    await vi.waitFor(() => expect(guard).toBeTypeOf('function'));
    f.task.cancel(f.input.operationId); guard(true); await sending; await run;
    expect(f.client.send).not.toHaveBeenCalled();
  });
  it.each(['disconnected', 'permission_required', 'authentication_required'] as const)('closes on %s without reconnecting or replaying', async status => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready(); f.change({ status }); await run;
    await f.task.adjust(f.event()); expect(f.client.send).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('stops if another system action starts', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready();
    f.change({ systemAction: { id: 'voice-one', action: 'voice_command', state: 'running', message: 'Executing' } }); await run;
    await f.task.adjust(f.event()); expect(f.client.send).not.toHaveBeenCalled();
  });
  it('rejects unsupported receivers and does not show ready', async () => {
    const f = fixture(); f.change({ capabilities: [] }); await f.task.run(f.input);
    expect(f.deps.setReady).not.toHaveBeenCalledWith(f.input.operationId, true, expect.anything()); expect(f.release).toHaveBeenCalledOnce();
  });
  it('never retries a failed send', async () => {
    const f = fixture(); const run = f.task.run(f.input); await f.ready(); f.client.send.mockReturnValue(false);
    await f.task.adjust(f.event()); await run;
    expect(f.client.send).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, expect.objectContaining({ ok: false }));
  });
  it('releases a lease that resolves after cancellation', async () => {
    const f = fixture(); let acquire!: (release: () => Promise<void>) => void;
    vi.mocked(f.deps.acquire).mockImplementation(() => new Promise(resolve => { acquire = resolve; }));
    const run = f.task.run(f.input); await vi.waitFor(() => expect(f.deps.acquire).toHaveBeenCalledOnce());
    f.task.cancel(f.input.operationId); await run; acquire(f.release);
    await vi.waitFor(() => expect(f.release).toHaveBeenCalledOnce()); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
  });
  it('uses a cleanup reserve before native deadline and rejects redelivery', async () => {
    vi.useFakeTimers(); const f = fixture(); const run = f.task.run(f.input);
    await vi.advanceTimersByTimeAsync(1); await f.task.run(f.input);
    expect(f.deps.acquire).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(70_000); await run;
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, expect.objectContaining({ message: expect.stringMatching(/ended|expired/i) }));
  });
});
