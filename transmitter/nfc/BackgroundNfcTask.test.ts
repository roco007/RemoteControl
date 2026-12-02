import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackgroundNfcTask, type BackgroundNfcDependencies } from './BackgroundNfcTask';
import { NfcBatchGate } from './NfcBatchGate';
import { SystemActionDispatchError } from '../networking/types';
import type { NfcAction } from './tag-routing';
import type { InstalledApplication } from '../../shared/protocol';

function fixture(actions: NfcAction[] = [{ actionType: 'open_url', target: 'server', val: 'https://www.youtube.com/' }]) {
  const release = vi.fn(async () => {});
  const performSystemAction = vi.fn<ReturnType<BackgroundNfcDependencies['context']>['client']['performSystemAction']>(async (action, id) => ({ id, action, ok: true, message: 'Opened.' }));
  const context = {
    client: { getSnapshot: () => ({ status: 'connected' as const, serverId: 'mac-1', verifiedReceiverEndpoint: { host: 'mac.local', port: 9876 } }),
      listInstalledApps: vi.fn(async (): Promise<InstalledApplication[]> => []), getReceiverStatus: vi.fn(), performSystemAction },
    openUrl: vi.fn(), openApplication: vi.fn(), fetch: vi.fn(),
  };
  const deps: BackgroundNfcDependencies = {
    load: vi.fn(async () => ({ tags: { AABB: { name: 'YouTube', actions } }, connection: { mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } } })),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => {}),
    context: () => context as ReturnType<BackgroundNfcDependencies['context']>, complete: vi.fn(async () => {}), gate: new NfcBatchGate(),
  };
  const scan = { serialId: 'AA:BB', scanId: 'physical-scan-1', detectedAt: Date.now(), source: 'intent' };
  return { deps, scan, release, performSystemAction, context, task: new BackgroundNfcTask(deps) };
}
afterEach(() => vi.useRealTimers());
describe('Android background NFC execution', () => {
  it('opens YouTube through the shared Mac client without opening any phone URL', async () => {
    const f = fixture(); await f.task.run(f.scan);
    expect(f.deps.acquire).toHaveBeenCalledWith(f.scan.scanId, expect.any(AbortSignal));
    expect(f.deps.prepareConnection).toHaveBeenCalledOnce();
    expect(f.performSystemAction).toHaveBeenCalledWith('open_url', expect.stringContaining(f.scan.scanId), { url: 'https://www.youtube.com/' });
    expect(f.context.openUrl).not.toHaveBeenCalled();
    expect(f.context.openApplication).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, expect.stringContaining('1 of 1'), true);
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('does not replay a delivered scan and ignores stale or malformed scans', async () => {
    const f = fixture(); await f.task.run(f.scan); await f.task.run(f.scan);
    await f.task.run({ ...f.scan, scanId: 'stale', detectedAt: Date.now() - 30_001 });
    await f.task.run({ ...f.scan, scanId: 'bad', serialId: 'not-a-tag' });
    expect(f.performSystemAction).toHaveBeenCalledOnce();
  });
  it('shares admission with the foreground NFC controller', async () => {
    const f = fixture(); const release = f.deps.gate.acquire()!;
    await f.task.run(f.scan); expect(f.deps.acquire).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, expect.stringContaining('already running'), false); release();
  });
  it('does not acquire a connection for an unknown tag', async () => {
    const f = fixture(); await f.task.run({ ...f.scan, serialId: 'CCDD' });
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.performSystemAction).not.toHaveBeenCalled();
  });
  it('continues after a definitive action failure but stops after unknown delivery', async () => {
    const action = { actionType: 'open_url' as const, target: 'server' as const, val: 'https://www.youtube.com/' };
    const f = fixture([action, action, action]);
    f.performSystemAction.mockRejectedValueOnce(new SystemActionDispatchError('not_sent', 'not sent'))
      .mockRejectedValueOnce(new SystemActionDispatchError('unknown', 'delivery unknown'));
    await f.task.run(f.scan);
    expect(f.performSystemAction).toHaveBeenCalledTimes(2);
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, expect.stringContaining('delivery unknown'), false);
  });
  it('cancels expired work before a late catalog response can launch an app', async () => {
    vi.useFakeTimers();
    const f = fixture([{ actionType: 'open_application', target: 'server', val: 'YouTube' }]);
    let respond!: (value: InstalledApplication[]) => void;
    f.context.client.listInstalledApps.mockImplementation(() => new Promise(resolve => { respond = resolve; }));
    const run = f.task.run(f.scan); await vi.advanceTimersByTimeAsync(70_001); await run;
    respond([{ id: '/Applications/YouTube.app', name: 'YouTube' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, expect.stringContaining('timed out'), false);
  });
  it('resolves failures so React Native finishes the task instead of retrying it', async () => {
    const f = fixture(); vi.mocked(f.deps.acquire).mockRejectedValue(Error('Gesture action is still running.'));
    await expect(f.task.run(f.scan)).resolves.toBeUndefined();
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, 'Gesture action is still running.', false);
  });
  it('checks absolute expiry even when a native reply runs before the delayed JS timer', async () => {
    vi.useFakeTimers();
    const f = fixture([{ actionType: 'open_application', target: 'server', val: 'YouTube' }]);
    let respond!: (value: InstalledApplication[]) => void;
    f.context.client.listInstalledApps.mockImplementation(() => new Promise(resolve => { respond = resolve; }));
    const run = f.task.run(f.scan); await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 80_001);
    respond([{ id: '/Applications/YouTube.app', name: 'YouTube' }]); await run;
    expect(f.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.scan.scanId, expect.stringContaining('timed out'), false);
  });
  it('releases a late native lease without dispatching after task cancellation', async () => {
    vi.useFakeTimers(); const f = fixture();
    let grant!: (release: () => Promise<void>) => void;
    vi.mocked(f.deps.acquire).mockImplementation(() => new Promise(resolve => { grant = resolve; }));
    const run = f.task.run(f.scan); await vi.advanceTimersByTimeAsync(70_001); await run;
    grant(f.release); await vi.advanceTimersByTimeAsync(0);
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
    expect(f.performSystemAction).not.toHaveBeenCalled();
  });
});
