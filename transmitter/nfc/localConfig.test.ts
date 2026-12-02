import { describe, expect, it, vi } from 'vitest';
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { LocalNfcConfigStore, NFC_CONFIG_KEY, NFC_CORRUPT_BACKUP_KEY, parseLocalNfcDocument, serializeLocalNfcDocument } from './localConfig';

function memoryStorage(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [[NFC_CONFIG_KEY, initial]]);
  return { values, getItem: vi.fn(async (key: string) => values.get(key) ?? null), setItem: vi.fn(async (key: string, value: string) => { values.set(key, value); }) };
}
const tags = { 'AA:01': { name: 'Desk', actions: [{ actionType: 'open_url' as const, val: 'https://example.com' }] } };

describe('local NFC configuration', () => {
  it('reads current persisted mappings without changing the published editor snapshot', async () => {
    const storage = memoryStorage(JSON.stringify(tags)); const store = new LocalNfcConfigStore(storage);
    await store.load(); const snapshot = store.getSnapshot();
    storage.values.set(NFC_CONFIG_KEY, JSON.stringify({ BB02: { name: 'Updated', actions: [] } }));
    const read = await store.loadReadOnly();
    expect(read.tags.BB02?.name).toBe('Updated'); expect(Object.isFrozen(read.tags)).toBe(true);
    expect(store.getSnapshot()).toBe(snapshot); expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('does not repair, back up, or publish corrupt settings during a locked read', async () => {
    const storage = memoryStorage('{broken'); const store = new LocalNfcConfigStore(storage);
    const before = store.getSnapshot(); await expect(store.loadReadOnly()).rejects.toThrow();
    expect(storage.setItem).not.toHaveBeenCalled(); expect(store.getSnapshot()).toBe(before);
    expect(storage.values.get(NFC_CONFIG_KEY)).toBe('{broken');
  });
  it('serializes read-only snapshots after already queued saves', async () => {
    const storage = memoryStorage(); const store = new LocalNfcConfigStore(storage);
    const saved = store.saveTags(tags); const read = store.loadReadOnly();
    await saved; expect((await read).tags).toEqual(tags);
  });
  it('starts offline with defaults and persists tags across store instances', async () => {
    const storage = memoryStorage();
    const store = new LocalNfcConfigStore(storage);
    expect(await store.load()).toMatchObject({ schemaVersion: 1, tags: {}, servers: [] });
    await store.saveTags(tags);
    expect((await new LocalNfcConfigStore(storage).load()).tags).toEqual(tags);
  });
  it('serializes concurrent tag and server writes without losing either change', async () => {
    const storage = memoryStorage();
    const store = new LocalNfcConfigStore(storage);
    await Promise.all([store.saveTags(tags), store.upsertServer({ serverName: 'Desk', ipAddress: '192.168.1.5' }), store.upsertServer({ serverName: 'Laptop', ipAddress: '::1' })]);
    const loaded = await new LocalNfcConfigStore(storage).load();
    expect(loaded.tags).toEqual(tags);
    expect(loaded.servers.map(server => server.id)).toEqual([1, 2]);
    expect(loaded.servers.map(server => server.serverName)).toEqual(['Desk', 'Laptop']);
  });
  it('backs up invalid JSON before recovering with defaults', async () => {
    const storage = memoryStorage('{broken');
    const store = new LocalNfcConfigStore(storage);
    expect((await store.load()).tags).toEqual({});
    expect(storage.values.get(NFC_CORRUPT_BACKUP_KEY)).toBe('{broken');
    expect(store.getSnapshot().recovered).toBe(true);
    expect(JSON.parse(storage.values.get(NFC_CONFIG_KEY)!)).toMatchObject({ schemaVersion: 1 });
  });
  it('never erases corrupt data when backup fails, and later writes recover from storage errors', async () => {
    const storage = memoryStorage('{broken');
    storage.setItem.mockRejectedValueOnce(Error('disk full'));
    const store = new LocalNfcConfigStore(storage);
    await expect(store.load()).rejects.toThrow('disk full');
    expect(storage.values.get(NFC_CONFIG_KEY)).toBe('{broken');
    await store.saveTags(tags);
    expect(store.getSnapshot().document.tags).toEqual(tags);
  });
  it('keeps the previous published document when a write fails', async () => {
    const storage = memoryStorage(); const store = new LocalNfcConfigStore(storage);
    await store.load(); storage.setItem.mockRejectedValueOnce(Error('write failed'));
    await expect(store.saveTags(tags)).rejects.toThrow('write failed');
    expect(store.getSnapshot().document.tags).toEqual({});
    await store.saveTags(tags);
    expect(store.getSnapshot().document.tags).toEqual(tags);
  });
  it('migrates bare legacy mappings and fills missing fields without deleting extensions', () => {
    expect(parseLocalNfcDocument(tags).tags).toEqual(tags);
    expect(parseLocalNfcDocument({ schemaVersion: 1, future: { nested: true } })).toEqual({ schemaVersion: 1, tags: {}, servers: [], future: { nested: true } });
  });
  it('preserves future schema versions instead of resetting them', async () => {
    const raw = '{"schemaVersion":2,"tags":{}}'; const storage = memoryStorage(raw);
    await expect(new LocalNfcConfigStore(storage).load()).rejects.toThrow('newer');
    expect(storage.values.get(NFC_CONFIG_KEY)).toBe(raw);
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('uses deterministic JSON and protects its published state from caller mutation', async () => {
    const a = parseLocalNfcDocument({ schemaVersion: 1, extra: { z: 1, a: 2 } });
    const b = parseLocalNfcDocument({ extra: { a: 2, z: 1 }, schemaVersion: 1 });
    expect(serializeLocalNfcDocument(a)).toBe(serializeLocalNfcDocument(b));
    const store = new LocalNfcConfigStore(memoryStorage());
    const result = await store.saveTags(tags);
    expect(() => { result.tags['AA:01']!.name = 'Changed'; }).toThrow();
    expect(store.getSnapshot().document.tags['AA:01']?.name).toBe('Desk');
  });
  it('updates/deletes local server IDs and rejects invalid IP values', async () => {
    const store = new LocalNfcConfigStore(memoryStorage());
    const row = await store.upsertServer({ serverName: 'Mac', ipAddress: '10.0.0.1', future: { color: 'green' } });
    await store.upsertServer({ id: row.id, serverName: 'Renamed', ipAddress: row.ipAddress });
    expect(store.getSnapshot().document.servers).toHaveLength(1);
    expect(store.getSnapshot().document.servers[0]).toMatchObject({ future: { color: 'green' } });
    await expect(store.upsertServer({ serverName: 'Bad', ipAddress: 'https://example.com:3001' })).rejects.toThrow('IP');
    await store.deleteServer(row.id);
    expect(store.getSnapshot().document.servers).toEqual([]);
  });
});
