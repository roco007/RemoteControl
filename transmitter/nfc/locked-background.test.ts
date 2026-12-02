import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionSnapshot } from '../networking/types';
import type { LockScreenNfcRow } from '../modules/control-widgets';

const f = vi.hoisted(() => {
  const snapshot: ConnectionSnapshot = { status: 'disconnected', serverId: 'mac-one', transport: 'wifi', verifiedReceiverEndpoint: { host: 'mac.local', port: 9876 } };
  const configuration = { mode: 'automatic', endpoint: { host: 'mac.local', port: 9876 }, bluetooth: { id: 'paired-peer', name: 'Mac' } };
  const settings = { saved: true }; let sequence = 0;
  const client = { configurationRevision: 0, configure: vi.fn(), getSnapshot: () => snapshot,
    connect: vi.fn(async () => { snapshot.status = 'connected'; }), subscribe: vi.fn(() => () => {}),
    listInstalledApps: vi.fn(async () => []), getReceiverStatus: vi.fn(), performSystemAction: vi.fn(async (action: string, id: string) => ({ action, id, ok: true })) };
  const listeners: Record<string, (data: { operationId: string }) => void> = {};
  return { snapshot, configuration, settings, client, listeners, register: vi.fn(),
    readOnly: vi.fn(async () => ({ schemaVersion: 1, tags: { AABB: { name: 'Desk', actions: [{ actionType: 'open_url', target: 'server', val: 'https://example.com' }] } }, servers: [] })),
    recoveryLoad: vi.fn(), loadSettings: vi.fn(async () => settings), connectionConfiguration: vi.fn(() => configuration),
    acquire: vi.fn(), release: vi.fn(async () => {}), active: vi.fn(async () => true), complete: vi.fn(async () => true),
    publish: vi.fn(async (_id: string, _catalogId: string, _rows: LockScreenNfcRow[]) => true), progress: vi.fn(async () => true), makeId: () => `generated-${++sequence}` };
});
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppRegistry: { registerHeadlessTask: f.register } }));
vi.mock('expo-crypto', () => ({ randomUUID: f.makeId }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./localConfig', async importOriginal => ({ ...await importOriginal<typeof import('./localConfig')>(), localNfcConfig: { load: f.recoveryLoad, loadReadOnly: f.readOnly } }));
vi.mock('../services/settings', () => ({ loadSettings: f.loadSettings, connectionConfiguration: f.connectionConfiguration }));
vi.mock('../services/sharedConnection', () => ({ sharedConnection: { client: f.client } }));
vi.mock('../services/backgroundConnection', () => ({ acquireSharedBackgroundConnection: f.acquire }));
vi.mock('../modules/control-widgets', () => ({ controlWidgetsBridge: { isActionActive: f.active, completeAction: f.complete,
  publishLockScreenNfcCatalog: f.publish, setLockScreenNfcProgress: f.progress,
  addListener: (name: string, handler: (value: { operationId: string }) => void) => { f.listeners[name] = handler; } } }));

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); f.client.configurationRevision = 0; f.snapshot.status = 'disconnected';
  f.active.mockResolvedValue(true); f.acquire.mockImplementation(async (_id, _signal, assertActive) => { assertActive(); return f.release; });
  f.client.connect.mockImplementation(async () => { f.snapshot.status = 'connected'; });
});
const payload = (kind: 'catalog' | 'run', operationId: string) => ({ kind, operationId, createdAt: Date.now(), deadlineAt: Date.now() + (kind === 'catalog' ? 15_000 : 90_000) });
async function open() {
  await import('./locked-background');
  expect(f.register).toHaveBeenCalledWith('RemoteMacLockScreenNfc', expect.any(Function));
  const run = f.register.mock.calls[0]![1]() as (data: unknown) => Promise<void>;
  await run(payload('catalog', 'catalog-one'));
  const rows = f.publish.mock.lastCall![2] as unknown as { id: string }[];
  return { run, request: { ...payload('run', 'run-one'), catalogId: 'catalog-one', selectionId: rows[0]!.id } };
}
describe('locked NFC native adapter', () => {
  it('registers a read-only catalog and uses the saved configuration on the one shared manager for Run', async () => {
    const { run, request } = await open(); expect(f.acquire).not.toHaveBeenCalled();
    f.listeners.onWidgetTaskEnded!({ operationId: 'catalog-one' }); await run(request);
    expect(f.readOnly).toHaveBeenCalledTimes(2); expect(f.recoveryLoad).not.toHaveBeenCalled();
    expect(f.connectionConfiguration).toHaveBeenCalledWith(f.settings); expect(f.client.configure).toHaveBeenCalledWith(f.configuration);
    expect(f.acquire).toHaveBeenCalledWith('run-one', expect.any(AbortSignal), expect.any(Function));
    expect(f.client.performSystemAction).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: true }));
  });
  it('forwards exact native cancellation and blocks dispatch after late connection readiness', async () => {
    const { run, request } = await open(); let connected!: () => void;
    f.client.connect.mockImplementation(() => new Promise(resolve => { connected = () => { f.snapshot.status = 'connected'; resolve(); }; }));
    const pending = run(request); await vi.waitFor(() => expect(f.client.connect).toHaveBeenCalledOnce());
    f.listeners.onWidgetTaskEnded!({ operationId: 'run-one' }); await pending; connected(); await Promise.resolve();
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('does not follow a different Mac selected while waiting for connection readiness', async () => {
    const { run, request } = await open();
    f.client.connect.mockImplementation(async () => { f.client.configurationRevision++; f.snapshot.status = 'connected'; });
    await run(request); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.complete).toHaveBeenLastCalledWith('run-one', expect.objectContaining({ ok: false, message: expect.stringContaining('changed') }));
  });
  it('fails closed against an older native bridge without the NFC methods', async () => {
    const module = await import('../modules/control-widgets'); const bridge = module.controlWidgetsBridge!;
    const publish = bridge.publishLockScreenNfcCatalog; delete bridge.publishLockScreenNfcCatalog;
    try {
      await import('./locked-background'); const run = f.register.mock.calls[0]![1]() as (data: unknown) => Promise<void>;
      await run(payload('catalog', 'old-native')); expect(f.readOnly).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled();
    } finally { bridge.publishLockScreenNfcCatalog = publish; }
  });
});
