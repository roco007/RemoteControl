import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { LockScreenNfcTask, type LockScreenNfcDependencies } from './LockScreenNfcTask';
import { NfcBatchGate } from './NfcBatchGate';
import { SystemActionDispatchError, type ConnectionSnapshot } from '../networking/types';
import type { NfcAction } from './tag-routing';

const macAction: NfcAction = { actionType: 'open_url', target: 'server', val: 'https://example.com/private?token=secret' };
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
async function settle() { for (let i = 0; i < 40; i++) await Promise.resolve(); }
function fixture(actions: NfcAction[] = [macAction]) {
  let revision = 0; let nextId = 0;
  const saved = { document: { schemaVersion: 1 as const, tags: { AABB: { name: 'Desk', actions } }, servers: [] },
    connection: { mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } } };
  const snapshot: ConnectionSnapshot = { status: 'connected', transport: 'wifi', serverId: 'mac-one',
    endpoint: { host: 'mac.local', port: 9876 }, verifiedReceiverEndpoint: { host: 'mac.local', port: 9876 } };
  const release = vi.fn(async () => {});
  const client: LockScreenNfcDependencies['client'] = { get configurationRevision() { return revision; }, getSnapshot: () => snapshot,
    performSystemAction: vi.fn(async (action, id) => ({ action, id, ok: true })), listInstalledApps: vi.fn(async () => []), getReceiverStatus: vi.fn() };
  const deps: LockScreenNfcDependencies = { loadSaved: vi.fn(async () => structuredClone(saved)), client, gate: new NfcBatchGate(),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => () => {}), fetch: vi.fn(async () => ({ ok: true, body: null }) as Response),
    isActionActive: vi.fn(async () => true), publishCatalog: vi.fn(async () => true), progress: vi.fn(async () => true), complete: vi.fn(async () => {}),
    makeId: () => `opaque-${++nextId}` };
  const task = new LockScreenNfcTask(deps);
  const payload = (kind: 'catalog' | 'run', operationId: string) => ({ kind, operationId, createdAt: Date.now(), deadlineAt: Date.now() + (kind === 'catalog' ? 15_000 : 90_000) });
  const catalog = async (id = 'catalog-one') => { await task.run(payload('catalog', id)); return vi.mocked(deps.publishCatalog).mock.lastCall![2]; };
  const run = (selectionId: string, operationId = 'run-one', catalogId = 'catalog-one') => task.run({ ...payload('run', operationId), catalogId, selectionId });
  return { task, deps, client, saved, snapshot, release, catalog, run, payload, changeRevision: () => { revision++; } };
}
afterEach(() => vi.useRealTimers());
describe('lock-screen saved NFC execution', () => {
  it('publishes opaque sanitized routines and action names without connection or action values', async () => {
    const f = fixture([macAction, { actionType: 'open_application', val: 'secret-phone-package' }, { actionType: 'trigger', val: 'https://secret.test/token' }]);
    f.saved.document.tags.AABB.name = 'Desk\n\u0000' + '😀'.repeat(130);
    const rows = await f.catalog();
    expect(Array.from(rows[0]!.name).length).toBe(120); expect(rows[0]!.name).not.toMatch(/[\n\u0000]/);
    expect(rows[0]).toMatchObject({ runnable: true, unavailableReason: expect.stringContaining('1 action'), actions: [
      { target: 'server', name: 'Open website on Mac', runnable: true },
      { target: 'client', runnable: false, unavailableReason: expect.stringContaining('Unlock your phone') },
      { target: 'client', name: 'HTTP trigger', runnable: true }] });
    expect(JSON.stringify(rows)).not.toMatch(/AABB|secret|mac.local|https:/); expect(f.deps.acquire).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith('catalog-one', expect.objectContaining({ ok: true }));
  });
  it('executes a routine and an individual saved action using the existing correlated Mac adapter', async () => {
    const f = fixture([macAction, { ...macAction, val: 'https://second.test' }]); const rows = await f.catalog();
    await f.run(rows[0]!.id); await f.run(rows[0]!.actions[1]!.id, 'run-two');
    expect(f.client.performSystemAction).toHaveBeenCalledTimes(3);
    expect(f.client.performSystemAction).toHaveBeenLastCalledWith('open_url', expect.stringMatching(/^nfc-lock-/), { url: 'https://second.test/' });
    expect(f.release).toHaveBeenCalledTimes(2); expect(f.deps.loadSaved).toHaveBeenCalledTimes(3);
  });
  it('retains the catalog after its normal native task-ended notification', async () => {
    const f = fixture(); const rows = await f.catalog(); f.task.cancel('catalog-one');
    await f.run(rows[0]!.id); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('continues past blocked phone launches in a mixed routine and reports partial failure', async () => {
    const f = fixture([{ actionType: 'open_url', val: 'https://phone.test' }, macAction]); const rows = await f.catalog();
    await f.run(rows[0]!.id); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', { ok: false, message: expect.stringContaining('1 of 2') });
    await f.run(rows[0]!.actions[0]!.id, 'phone-only');
    expect(f.deps.complete).toHaveBeenLastCalledWith('phone-only', { ok: false, message: expect.stringContaining('Unlock your phone') });
    expect(f.deps.acquire).toHaveBeenCalledOnce();
  });
  it.each(['mapping', 'connection'])('rejects a changed saved %s before acquiring or sending', async what => {
    const f = fixture(); const rows = await f.catalog();
    if (what === 'mapping') f.saved.document.tags.AABB.actions[0]!.val = 'https://changed.test'; else f.saved.connection.endpoint.host = 'other.local';
    await f.run(rows[0]!.id); expect(f.deps.acquire).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('changed') }));
  });
  it('rejects unknown selections, missing catalogs, expired catalogs and evicted catalogs', async () => {
    vi.useFakeTimers(); const f = fixture(); const rows = await f.catalog();
    await f.run('unknown'); await f.run(rows[0]!.id, 'missing', 'missing');
    await vi.advanceTimersByTimeAsync(300_001); await f.run(rows[0]!.id, 'expired');
    for (let i = 0; i < 5; i++) await f.catalog(`catalog-${i}`);
    await f.run(rows[0]!.id, 'evicted', 'catalog-0'); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('rejects cold queued native-inactive and canceled operations without even reading saved data', async () => {
    const f = fixture(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false);
    await f.task.run(f.payload('catalog', 'inactive')); f.task.cancel('canceled'); await f.task.run(f.payload('catalog', 'canceled'));
    expect(f.deps.loadSaved).not.toHaveBeenCalled(); expect(f.deps.publishCatalog).not.toHaveBeenCalled();
  });
  it('does not publish after cancellation during a persisted read', async () => {
    const f = fixture(); const read = deferred<Awaited<ReturnType<LockScreenNfcDependencies['loadSaved']>>>();
    vi.mocked(f.deps.loadSaved).mockReturnValue(read.promise); const pending = f.task.run(f.payload('catalog', 'catalog-one'));
    await settle(); f.task.cancel('catalog-one'); await pending; read.resolve(f.saved); await settle();
    expect(f.deps.publishCatalog).not.toHaveBeenCalled();
  });
  it('keeps raw corrupt-storage error text out of the locked panel', async () => {
    const f = fixture(); vi.mocked(f.deps.loadSaved).mockRejectedValue(Error('Unexpected token in https://private.test?token=secret'));
    await f.task.run(f.payload('catalog', 'bad-storage'));
    expect(f.deps.complete).toHaveBeenLastCalledWith('bad-storage', expect.objectContaining({ ok: false, message: expect.stringContaining('Saved NFC settings') }));
    expect(JSON.stringify(vi.mocked(f.deps.complete).mock.calls)).not.toContain('secret');
  });
  it('does not reconfigure or send if the foreground selects another Mac while acquiring', async () => {
    const f = fixture(); const rows = await f.catalog(); const grant = deferred<() => Promise<void>>();
    vi.mocked(f.deps.acquire).mockReturnValue(grant.promise); const pending = f.run(rows[0]!.id); await settle();
    f.changeRevision(); grant.resolve(f.release); await pending;
    expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('rejects a foreground target change between catalog display and Run', async () => {
    const f = fixture(); const rows = await f.catalog(); f.changeRevision();
    await f.run(rows[0]!.id); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('cancels while a native liveness response is pending without dispatching its late result', async () => {
    const f = fixture(); const rows = await f.catalog(); const active = deferred<boolean>();
    vi.mocked(f.deps.isActionActive).mockReturnValue(active.promise); const pending = f.run(rows[0]!.id); await settle();
    f.task.cancel('run-one'); await pending; active.resolve(true); await settle();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('cancels while preparing without admitting an action when connection readiness arrives late', async () => {
    const f = fixture(); const rows = await f.catalog(); const ready = deferred<() => void>();
    vi.mocked(f.deps.prepareConnection).mockReturnValue(ready.promise); const pending = f.run(rows[0]!.id); await settle();
    f.task.cancel('run-one'); await pending; ready.resolve(() => {}); await settle();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('releases a late acquisition after cancellation without starting a connection', async () => {
    const f = fixture(); const rows = await f.catalog(); const grant = deferred<() => Promise<void>>();
    vi.mocked(f.deps.acquire).mockReturnValue(grant.promise); const pending = f.run(rows[0]!.id); await settle();
    f.task.cancel('run-one'); await pending; grant.resolve(f.release); await settle();
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
  });
  it('stops after the shared receiver identity changes during the read-only app lookup', async () => {
    const f = fixture([{ actionType: 'open_application', target: 'server', val: 'Music' }]); const rows = await f.catalog();
    vi.mocked(f.client.listInstalledApps).mockImplementation(async () => { f.snapshot.serverId = 'other'; return [{ id: '/Applications/Music.app', name: 'Music' }]; });
    await f.run(rows[0]!.id); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('stops after unknown delivery while ordinary definite failures continue in saved order', async () => {
    const f = fixture([macAction, macAction, macAction]); const rows = await f.catalog();
    vi.mocked(f.client.performSystemAction).mockRejectedValueOnce(new SystemActionDispatchError('not_sent', 'Not sent.'))
      .mockRejectedValueOnce(new SystemActionDispatchError('unknown', 'Unknown.'));
    await f.run(rows[0]!.id); expect(f.client.performSystemAction).toHaveBeenCalledTimes(2);
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('unknown') }));
  });
  it('sends saved HTTP triggers without a Mac connection and stops on network delivery uncertainty', async () => {
    const f = fixture([{ actionType: 'trigger', val: 'https://trigger.test/?token=secret' }, macAction]); const rows = await f.catalog();
    vi.mocked(f.deps.fetch).mockRejectedValue(Error('private https://trigger.test/?token=secret'));
    await f.run(rows[0]!.actions[0]!.id); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('unknown') }));
    expect(JSON.stringify(vi.mocked(f.deps.complete).mock.lastCall)).not.toContain('secret');
    await f.run(rows[0]!.id, 'run-two'); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('continues after a known HTTP failure and does not replay the failed trigger', async () => {
    const f = fixture([{ actionType: 'trigger', val: 'https://trigger.test' }, macAction]); const rows = await f.catalog();
    vi.mocked(f.deps.fetch).mockResolvedValue({ ok: false, status: 503, body: null } as Response);
    await f.run(rows[0]!.id); expect(f.deps.fetch).toHaveBeenCalledOnce(); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('1 of 2') }));
  });
  it('aborts a dispatched HTTP request on cancellation and never advances after its late completion', async () => {
    const f = fixture([{ actionType: 'trigger', val: 'https://trigger.test' }, macAction]); const rows = await f.catalog();
    const response = deferred<Response>(); const started = deferred<void>();
    vi.mocked(f.deps.fetch).mockImplementation(() => { started.resolve(); return response.promise; });
    const pending = f.run(rows[0]!.id); await started.promise;
    expect(f.deps.fetch).toHaveBeenCalledOnce(); const signal = vi.mocked(f.deps.fetch).mock.lastCall![1]!.signal!;
    f.task.cancel('run-one'); await pending; expect(signal.aborted).toBe(true);
    response.resolve({ ok: true, body: null } as Response); await settle();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('unknown') }));
  });
  it('stops a canceled Mac dispatch and releases the batch gate without replaying a late completion', async () => {
    const f = fixture([macAction, macAction]); const rows = await f.catalog();
    const response = deferred<Awaited<ReturnType<typeof f.client.performSystemAction>>>(); const started = deferred<void>();
    vi.mocked(f.client.performSystemAction).mockImplementation(() => { started.resolve(); return response.promise; });
    const pending = f.run(rows[0]!.id); await started.promise; f.task.cancel('run-one'); await pending;
    response.resolve({ id: 'late', action: 'open_url', ok: true }); await settle();
    expect(f.client.performSystemAction).toHaveBeenCalledOnce(); const release = f.deps.gate.acquire(); expect(release).toBeTypeOf('function'); release?.();
  });
  it('shares the existing batch gate and never replays an operation ID', async () => {
    const f = fixture(); const rows = await f.catalog(); const releaseGate = f.deps.gate.acquire()!;
    await f.run(rows[0]!.id); releaseGate(); await f.run(rows[0]!.id); expect(f.deps.acquire).not.toHaveBeenCalled();
    await f.run(rows[0]!.id, 'fresh'); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('honors the absolute deadline even if JS timers were suspended', async () => {
    vi.useFakeTimers(); const f = fixture(); const rows = await f.catalog();
    vi.mocked(f.deps.progress).mockImplementation(async () => { vi.setSystemTime(Date.now() + 90_001); return true; });
    await f.run(rows[0]!.id); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it.each([{ kind: 'bad' }, { deadlineAt: Infinity }, { createdAt: Date.now() + 2_000 }, { selectionId: 'extra' }, { action: macAction }])('rejects malformed task data %j', async patch => {
    const f = fixture(); await f.task.run({ ...f.payload('catalog', 'invalid'), ...patch }); expect(f.deps.loadSaved).not.toHaveBeenCalled();
  });
  it('rejects oversized catalogs without publishing a partial list', async () => {
    const f = fixture(Array.from({ length: 501 }, () => macAction)); await f.task.run(f.payload('catalog', 'too-large'));
    expect(f.deps.publishCatalog).not.toHaveBeenCalled(); expect(f.deps.complete).toHaveBeenLastCalledWith('too-large', expect.objectContaining({ ok: false }));
  });
});
