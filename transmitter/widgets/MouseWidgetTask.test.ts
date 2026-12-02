import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientPayload } from '../../shared/protocol';
import type { ConnectionSnapshot } from '../networking/types';
import { MouseWidgetTask, type MouseWidgetDependencies } from './MouseWidgetTask';

const pending: Array<{ task: MouseWidgetTask; id: string; runs: Promise<void>[] }> = [];
async function settle() { for (let i = 0; i < 50; i++) await Promise.resolve(); }
function fixture() {
  let snapshot: ConnectionSnapshot = { status: 'connected', serverId: 'mac-a', transport: 'wifi' };
  const subscriptions = new Set<() => void>();
  const release = vi.fn(async () => {});
  const client = { configurationRevision: 0, getSnapshot: () => snapshot,
    subscribe: (fn: () => void) => { subscriptions.add(fn); return () => subscriptions.delete(fn); },
    send: vi.fn((_payload: ClientPayload) => true), disconnect: vi.fn(),
  };
  const setup = { connection: { mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } },
    pointerSensitivity: 1.5, scrollSensitivity: 2, naturalScroll: false, tapToClick: true };
  const deps: MouseWidgetDependencies = { client, loadSetup: vi.fn(async () => setup),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => () => {}),
    isActionActive: vi.fn(async () => true), setReady: vi.fn(async () => true), complete: vi.fn(async () => {}),
  };
  const task = new MouseWidgetTask(deps);
  const input = { operationId: 'mouse-one', deadlineAt: Date.now() + 80_000 };
  const holder = { task, id: input.operationId, runs: [] as Promise<void>[] }; pending.push(holder);
  let sequence = 0;
  const event = (action: object) => ({ operationId: input.operationId, sequence: ++sequence, createdAt: Date.now(), ...action });
  const run = () => { const result = task.run(input); holder.runs.push(result); return result; };
  return { task, client, deps, release, setup, input, event, run,
    ready: async () => { const running = run(); await settle(); expect(deps.setReady).toHaveBeenCalledWith(input.operationId, true, expect.any(String)); return { running }; },
    change: (value: Partial<ConnectionSnapshot>) => { snapshot = { ...snapshot, ...value }; subscriptions.forEach(fn => fn()); },
  };
}
afterEach(async () => { for (const f of pending.splice(0)) { f.task.cancel(f.id); await Promise.all(f.runs); } vi.useRealTimers(); });

describe('Mouse widget live input and held-button cleanup', () => {
  it('uses saved sensitivities for movement and natural-scroll direction for scrolling', async () => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'move', dx: 8, dy: -4 }));
    await f.task.input(f.event({ kind: 'scroll', dx: 3, dy: 7 }));
    expect(f.client.send.mock.calls).toEqual([[{ type: 'mouse_move', dx: 12, dy: -6 }], [{ type: 'mouse_scroll', dx: -6, dy: -14 }]]);
    expect(f.deps.acquire).toHaveBeenCalledWith('mouse-one', expect.any(AbortSignal));
  });
  it('sends pad tap, explicit double click and paired hold-to-drag input', async () => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'click', button: 'left', count: 1 }));
    await f.task.input(f.event({ kind: 'click', button: 'left', count: 2 }));
    await f.task.input(f.event({ kind: 'down', button: 'right', pressId: 4 }));
    await f.task.input(f.event({ kind: 'move', dx: 2, dy: 0 }));
    await f.task.input(f.event({ kind: 'up', button: 'right', pressId: 4 }));
    expect(f.client.send.mock.calls).toEqual([
      [{ type: 'mouse_click', button: 'left', count: 1 }], [{ type: 'mouse_click', button: 'left', count: 2 }],
      [{ type: 'mouse_down', button: 'right' }], [{ type: 'mouse_move', dx: 3, dy: 0 }], [{ type: 'mouse_up', button: 'right' }],
    ]);
  });
  it('honors tap-to-click without disabling explicit click buttons or double click', async () => {
    const f = fixture(); f.setup.tapToClick = false; await f.ready();
    await f.task.input(f.event({ kind: 'click', button: 'left', count: 1 }));
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1 }));
    await f.task.input(f.event({ kind: 'click', button: 'left', count: 2 }));
    expect(f.client.send.mock.calls).toEqual([[{ type: 'mouse_down', button: 'left' }], [{ type: 'mouse_up', button: 'left' }], [{ type: 'mouse_click', button: 'left', count: 2 }]]);
  });
  it('navigation releases held mouse buttons and uses the existing Control-arrow sequence', async () => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    await f.task.input(f.event({ kind: 'navigate', direction: 'up' }));
    expect(f.client.send.mock.calls.slice(1)).toEqual([
      [{ type: 'release_all' }], [{ type: 'keyboard_down', key: 'control', modifiers: ['control'], repeat: false }],
      [{ type: 'keyboard_down', key: 'up', modifiers: ['control'], repeat: false }],
      [{ type: 'keyboard_up', key: 'up', modifiers: ['control'] }], [{ type: 'release_all' }],
    ]);
  });
  it.each(['left', 'right', 'up', 'down'])('plain %s arrow clears prior input and sends only an unmodified key pair', async direction => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'arrow', direction }));
    expect(f.client.send.mock.calls).toEqual([
      [{ type: 'release_all' }],
      [{ type: 'keyboard_down', key: direction, modifiers: [], repeat: false }],
      [{ type: 'keyboard_up', key: direction, modifiers: [] }],
      [{ type: 'release_all' }],
    ]);
  });
  it('plain arrows remain separate from the existing Control-arrow controls', async () => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'navigate', direction: 'left' }));
    expect(f.client.send).toHaveBeenCalledWith({ type: 'keyboard_down', key: 'left', modifiers: ['control'], repeat: false });
    f.client.send.mockClear();
    await f.task.input(f.event({ kind: 'arrow', direction: 'right' }));
    expect(f.client.send.mock.calls.filter(([payload]) => payload.type === 'keyboard_down')).toEqual([
      [{ type: 'keyboard_down', key: 'right', modifiers: [], repeat: false }],
    ]);
  });
  it('does not send a plain arrow if clearing prior input fails', async () => {
    const f = fixture(); const { running } = await f.ready(); f.client.send.mockReturnValue(false);
    await f.task.input(f.event({ kind: 'arrow', direction: 'down' }));
    expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'release_all' });
    await running;
    expect(f.deps.complete).toHaveBeenCalledWith('mouse-one', expect.objectContaining({ ok: false }));
  });
  it.each(['keyboard_down', 'keyboard_up'])('cleans up a plain arrow after a failed %s without replaying it', async failed => {
    const f = fixture(); await f.ready();
    f.client.send.mockImplementation(payload => payload.type !== failed);
    await f.task.input(f.event({ kind: 'arrow', direction: 'up' }));
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'release_all' });
    expect(f.client.send.mock.calls.filter(([payload]) => payload.type === 'keyboard_down')).toEqual([
      [{ type: 'keyboard_down', key: 'up', modifiers: [], repeat: false }],
    ]);
  });
  it('discards a plain arrow canceled while awaiting native admission', async () => {
    const f = fixture(); await f.ready(); let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const arrow = f.task.input(f.event({ kind: 'arrow', direction: 'left' })); await settle();
    expect(admit).toBeTypeOf('function');
    await f.task.input(f.event({ kind: 'cancel' })); admit(true); await arrow;
    expect(f.client.send).not.toHaveBeenCalled();
  });
  it('releases held input synchronously on cancellation before asynchronous lease cleanup', async () => {
    const f = fixture(); const { running } = await f.ready();
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    f.task.cancel('mouse-one');
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'release_all' });
    expect(f.release).not.toHaveBeenCalled(); await running;
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledWith('mouse-one', expect.any(Object));
  });
  it('a complete quick press during admission becomes one balanced click, never a late held DOWN', async () => {
    const f = fixture(); await f.ready(); let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const down = f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await settle();
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1 }));
    admit(true); await down; expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'mouse_click', button: 'left', count: 1 });
  });
  it('a canceled or stale completed press cannot turn into a delayed click', async () => {
    for (const canceled of [true, false]) {
      const f = fixture(); await f.ready(); let admit!: (active: boolean) => void;
      vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
      const down = f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await settle();
      await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1, createdAt: Date.now() - (canceled ? 0 : 500) }));
      if (canceled) await f.task.input(f.event({ kind: 'cancel' }));
      admit(true); await down; expect(f.client.send).not.toHaveBeenCalled();
    }
  });
  it('a stale matching UP releases the held button without waiting on the native guard', async () => {
    const f = fixture(); await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(() => {}));
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1, createdAt: Date.now() - 5_000 }));
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'mouse_up', button: 'left' });
  });
  it('an unmatched release cannot end a different press, and duplicate DOWN is never replayed', async () => {
    const f = fixture(); await f.ready();
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 2 }));
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 2 }));
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1 }));
    expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'mouse_down', button: 'left' });
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 2 }));
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'mouse_up', button: 'left' });
  });
  it('cancel during an awaiting motion guard prevents late movement and releases a hold', async () => {
    const f = fixture(); await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const moving = f.task.input(f.event({ kind: 'move', dx: 1, dy: 2 })); await settle();
    await f.task.input(f.event({ kind: 'cancel' })); admit(true); await moving;
    expect(f.client.send.mock.calls).toEqual([[{ type: 'mouse_down', button: 'left' }], [{ type: 'release_all' }]]);
  });
  it('drops overlapping motion and movement while a button press is awaiting admission', async () => {
    const f = fixture(); await f.ready(); let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const down = f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await settle();
    await f.task.input(f.event({ kind: 'move', dx: 99, dy: 99 })); admit(true); await down;
    const first = f.task.input(f.event({ kind: 'move', dx: 2, dy: 1 })); await settle();
    await f.task.input(f.event({ kind: 'move', dx: 100, dy: 100 })); admit(true); await first;
    expect(f.client.send.mock.calls).toEqual([[{ type: 'mouse_down', button: 'left' }], [{ type: 'mouse_move', dx: 3, dy: 1.5 }]]);
  });
  it.each(['click', 'move'] as const)('drops an older %s admission when a new held press starts', async kind => {
    const f = fixture(); await f.ready(); const guards: Array<(active: boolean) => void> = [];
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { guards.push(resolve); }));
    const earlier = f.task.input(f.event(kind === 'click' ? { kind, button: 'left', count: 1 } : { kind, dx: 8, dy: 4 }));
    await settle();
    const down = f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await settle();
    guards[1]!(true); await down; guards[0]!(true); await earlier;
    expect(f.client.send).toHaveBeenCalledExactlyOnceWith({ type: 'mouse_down', button: 'left' });
  });
  it('releasing Left does not discard an independently pending Right press', async () => {
    const f = fixture(); await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const right = f.task.input(f.event({ kind: 'down', button: 'right', pressId: 2 })); await settle();
    await f.task.input(f.event({ kind: 'up', button: 'left', pressId: 1 })); admit(true); await right;
    expect(f.client.send.mock.calls).toEqual([[{ type: 'mouse_down', button: 'left' }], [{ type: 'mouse_up', button: 'left' }], [{ type: 'mouse_down', button: 'right' }]]);
  });
  it('rejects malformed, stale, duplicate, future and foreign positive input', async () => {
    const f = fixture(); await f.ready();
    for (const action of [
      { kind: 'move', dx: NaN, dy: 1 }, { kind: 'move', dx: 161, dy: 1 }, { kind: 'navigate', direction: 'delete' },
      { kind: 'arrow', direction: 'delete' }, { kind: 'arrow', direction: 'left', modifiers: ['control'] },
      { kind: 'arrow', direction: 'left', createdAt: Date.now() - 251 },
      { kind: 'click', button: 'left', count: 3 }, { kind: 'down', button: 'left', pressId: 0 },
      { kind: 'move', dx: 1, dy: 1, command: 'bad' }, { kind: 'move', dx: 1, dy: 1, createdAt: Date.now() - 251 },
      { kind: 'move', dx: 1, dy: 1, createdAt: Date.now() + 500 }, { kind: 'click', button: 'left', count: 1, operationId: 'foreign' },
    ]) await f.task.input(f.event(action));
    expect(f.client.send).not.toHaveBeenCalled();
    const click = f.event({ kind: 'click', button: 'left', count: 1 }); await f.task.input(click); await f.task.input(click);
    expect(f.client.send).toHaveBeenCalledOnce();
  });
  it('checks freshness and native cancellation again after awaited admission', async () => {
    const f = fixture(); await f.ready(); let admit!: (active: boolean) => void;
    vi.mocked(f.deps.isActionActive).mockImplementation(() => new Promise(resolve => { admit = resolve; }));
    const moving = f.task.input(f.event({ kind: 'move', dx: 1, dy: 2 })); await settle();
    const original = Date.now; vi.spyOn(Date, 'now').mockImplementation(() => original() + 500);
    admit(true); await moving; vi.restoreAllMocks(); expect(f.client.send).not.toHaveBeenCalled();
    vi.mocked(f.deps.isActionActive).mockResolvedValue(false);
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); expect(f.client.send).not.toHaveBeenCalled();
  });
  it('does not buffer clicks or motion before connection readiness', async () => {
    const f = fixture(); let connect!: (value: () => void) => void;
    vi.mocked(f.deps.prepareConnection).mockImplementation(() => new Promise(resolve => { connect = resolve; }));
    f.run(); await settle(); await f.task.input(f.event({ kind: 'click', button: 'left', count: 1 }));
    connect(() => {}); await settle(); expect(f.client.send).not.toHaveBeenCalled();
  });
  it('closes on disconnect without applying old releases or movement to a replacement Mac', async () => {
    const f = fixture(); const { running } = await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    f.client.configurationRevision++; f.change({ serverId: 'mac-b' }); await running;
    await f.task.input(f.event({ kind: 'move', dx: 20, dy: 20 }));
    expect(f.client.send).toHaveBeenCalledOnce(); expect(f.client.disconnect).not.toHaveBeenCalled();
  });
  it('never resumes a held button after a Wi-Fi/Bluetooth handoff to the same Mac', async () => {
    const f = fixture(); const { running } = await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    f.change({ status: 'reconnecting' }); f.change({ status: 'connected', transport: 'bluetooth' }); await running;
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 2 }));
    expect(f.client.send).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('disconnects the same target if releasing a possibly held button fails', async () => {
    const f = fixture(); await f.ready(); await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 }));
    f.client.send.mockReturnValue(false); f.task.cancel('mouse-one'); expect(f.client.disconnect).toHaveBeenCalledOnce();
  });
  it('never retries a failed positive send and releases potentially partial input', async () => {
    const f = fixture(); const { running } = await f.ready(); f.client.send.mockReturnValue(false);
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await running;
    expect(f.client.send.mock.calls.filter(call => call[0].type === 'mouse_down')).toHaveLength(1);
    expect(f.client.disconnect).toHaveBeenCalledOnce();
  });
  it('cleans up partially sent navigation modifiers on failure', async () => {
    const f = fixture(); await f.ready(); f.client.send.mockImplementation(payload => payload.type !== 'keyboard_down');
    await f.task.input(f.event({ kind: 'navigate', direction: 'right' }));
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'release_all' });
    expect(f.client.send.mock.calls.filter(call => call[0].type === 'keyboard_down')).toHaveLength(1);
  });
  it('requires exact native ownership and never restores an old target during acquisition', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false); await f.run();
    expect(f.deps.acquire).not.toHaveBeenCalled();
    const g = fixture(); vi.mocked(g.deps.acquire).mockImplementation(async () => { g.client.configurationRevision++; return g.release; });
    await g.run(); expect(g.deps.prepareConnection).not.toHaveBeenCalled(); expect(g.release).toHaveBeenCalledOnce();
  });
  it('releases a late lease acquisition without starting input after cancellation', async () => {
    const f = fixture(); let acquire!: (release: () => Promise<void>) => void;
    vi.mocked(f.deps.acquire).mockImplementation(() => new Promise(resolve => { acquire = resolve; }));
    const running = f.run(); await settle(); f.task.cancel('mouse-one'); await running; acquire(f.release); await settle();
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
  });
  it('ends before the native deadline, releases held input, and rejects task redelivery', async () => {
    vi.useFakeTimers(); const f = fixture(); const { running } = await f.ready();
    await f.task.input(f.event({ kind: 'down', button: 'left', pressId: 1 })); await f.task.run(f.input);
    expect(f.deps.acquire).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(68_000); await running;
    expect(f.client.send).toHaveBeenLastCalledWith({ type: 'release_all' }); expect(f.release).toHaveBeenCalledOnce();
  });
});
