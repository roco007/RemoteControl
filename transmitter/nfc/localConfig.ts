import AsyncStorage from '@react-native-async-storage/async-storage';
import { configFromDraft, draftFromConfig } from './mapping-editor';
import { parseNfcConfig, type NfcConfig } from './tag-routing';

export interface NfcServerProfile {
  id: number;
  serverName: string;
  ipAddress: string;
  [field: string]: unknown;
}
export type NfcServerProfileInput = Omit<NfcServerProfile, 'id'> & { id?: number; serverName: string; ipAddress: string };
export interface LocalNfcDocument {
  schemaVersion: 1;
  tags: NfcConfig;
  servers: NfcServerProfile[];
  [field: string]: unknown;
}
export interface LocalNfcSnapshot {
  document: LocalNfcDocument;
  loaded: boolean;
  recovered: boolean;
  error: string | null;
}
export interface JsonStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

export const NFC_CONFIG_KEY = 'remote-mac.nfc.v1';
export const NFC_CORRUPT_BACKUP_KEY = `${NFC_CONFIG_KEY}.corrupt-backup`;
const MAX_JSON_LENGTH = 2 * 1024 * 1024;

class FutureNfcSchemaError extends Error {
  constructor() { super('This NFC configuration was saved by a newer app. Update the app before editing it.'); }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function defaults(): LocalNfcDocument { return { schemaVersion: 1, tags: {}, servers: [] }; }
function validIp(value: string): boolean {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) return value.split('.').every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  if (!value.includes(':') || /[\[\]\/\s%]/.test(value)) return false;
  try { return new URL(`http://[${value}]/`).hostname.startsWith('['); } catch { return false; }
}
function normalizeProfile(input: NfcServerProfileInput, id: number): NfcServerProfile {
  const serverName = typeof input.serverName === 'string' ? input.serverName.trim() : '';
  const ipAddress = typeof input.ipAddress === 'string' ? input.ipAddress.trim() : '';
  if (!serverName || serverName.length > 255) throw Error('Enter a server name between 1 and 255 characters.');
  if (!validIp(ipAddress)) throw Error('Enter an IPv4 or IPv6 IP address without a protocol or port.');
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) throw Error('The server profile has an invalid ID.');
  return { ...input, id, serverName, ipAddress };
}

/** Parse complete local documents or legacy serial-keyed nfcPort exports. */
export function parseLocalNfcDocument(input: unknown): LocalNfcDocument {
  if (input === undefined || input === null) return defaults();
  if (!object(input)) throw Error('NFC settings must be a JSON object.');
  if (typeof input.schemaVersion === 'number' && input.schemaVersion > 1) throw new FutureNfcSchemaError();
  if ('schemaVersion' in input && input.schemaVersion !== 1) throw Error('The NFC configuration version is invalid.');
  const versioned = input.schemaVersion === 1;
  const rawTags = versioned ? input.tags ?? {} : input;
  const parsed = parseNfcConfig(rawTags);
  // Reuse editor validation for serial uniqueness and complete bytes at every persistence boundary.
  // Keep original action representation here; route migration belongs to explicit editing/import.
  configFromDraft(draftFromConfig(parsed, () => 'validation'));
  const rows = versioned ? input.servers ?? [] : [];
  if (!Array.isArray(rows)) throw Error('Saved NFC servers must be an array.');
  const ids = new Set<number>();
  const servers = rows.map(row => {
    if (!object(row)) throw Error('A saved server profile is invalid.');
    const server = normalizeProfile(row as NfcServerProfileInput, row.id as number);
    if (ids.has(server.id)) throw Error('Saved server IDs must be unique.');
    ids.add(server.id);
    return server;
  }).sort((a, b) => a.id - b.id);
  return { ...(versioned ? input : {}), schemaVersion: 1, tags: parsed, servers };
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
export function serializeLocalNfcDocument(document: LocalNfcDocument): string {
  const json = JSON.stringify(stable(document));
  if (json.length > MAX_JSON_LENGTH) throw Error('NFC settings must be 2 MiB or smaller.');
  return json;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function immutable(document: LocalNfcDocument): LocalNfcDocument {
  return freeze(JSON.parse(serializeLocalNfcDocument(document)) as LocalNfcDocument);
}

/** Single local JSON owner. Reads and writes share one queue; publication follows durable storage. */
export class LocalNfcConfigStore {
  private queue: Promise<unknown> = Promise.resolve();
  private snapshot: LocalNfcSnapshot = { document: immutable(defaults()), loaded: false, recovered: false, error: null };
  private listeners = new Set<() => void>();
  constructor(private readonly storage: JsonStorage) {}

  getSnapshot = (): LocalNfcSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<LocalNfcSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) { try { listener(); } catch { /* View errors cannot turn a completed write into a failed write. */ } }
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.queue.then(work);
    this.queue = pending.catch(() => undefined);
    return pending.catch(error => {
      this.publish({ error: error instanceof Error ? error.message : 'Could not read or save local NFC settings.' });
      throw error;
    });
  }
  private async read(): Promise<LocalNfcDocument> {
    if (this.snapshot.loaded) return this.snapshot.document;
    const raw = await this.storage.getItem(NFC_CONFIG_KEY);
    let next: LocalNfcDocument;
    let recovered = false;
    if (raw === null) next = defaults();
    else {
      try {
        if (raw.length > MAX_JSON_LENGTH) throw Error('NFC settings are too large.');
        next = parseLocalNfcDocument(JSON.parse(raw));
      } catch (error) {
        if (error instanceof FutureNfcSchemaError) throw error;
        // Never overwrite damaged bytes unless their backup was persisted first.
        await this.storage.setItem(NFC_CORRUPT_BACKUP_KEY, raw);
        next = defaults();
        await this.storage.setItem(NFC_CONFIG_KEY, serializeLocalNfcDocument(next));
        recovered = true;
      }
    }
    this.publish({ document: immutable(next), loaded: true, recovered, error: null });
    return this.snapshot.document;
  }
  load = (): Promise<LocalNfcDocument> => this.enqueue(() => this.read());
  /** Fresh persisted snapshot for read-only surfaces; never repairs bytes or publishes editor state. */
  loadReadOnly = (): Promise<LocalNfcDocument> => {
    const pending = this.queue.then(async () => {
      const raw = await this.storage.getItem(NFC_CONFIG_KEY);
      if (raw !== null && raw.length > MAX_JSON_LENGTH) throw Error('NFC settings are too large.');
      return immutable(parseLocalNfcDocument(raw === null ? undefined : JSON.parse(raw)));
    });
    this.queue = pending.catch(() => undefined);
    return pending;
  };
  private async write(document: LocalNfcDocument): Promise<LocalNfcDocument> {
    const next = immutable(parseLocalNfcDocument(document));
    await this.storage.setItem(NFC_CONFIG_KEY, serializeLocalNfcDocument(next));
    this.publish({ document: next, loaded: true, recovered: false, error: null });
    return next;
  }
  save = (document: LocalNfcDocument): Promise<LocalNfcDocument> => {
    // Snapshot input before waiting so a caller cannot change the pending write.
    const next = JSON.parse(serializeLocalNfcDocument(document)) as LocalNfcDocument;
    return this.enqueue(async () => { await this.read(); return this.write(next); });
  };
  saveTags = (tags: NfcConfig): Promise<LocalNfcDocument> => {
    const next = JSON.parse(JSON.stringify(tags)) as NfcConfig;
    return this.enqueue(async () => this.write({ ...await this.read(), tags: next }));
  };
  upsertServer = (input: NfcServerProfileInput): Promise<NfcServerProfile> => {
    const copy = { ...input };
    return this.enqueue(async () => {
      const current = await this.read();
      const id = copy.id ?? Math.max(0, ...current.servers.map(server => server.id)) + 1;
      if (copy.id !== undefined && !current.servers.some(server => server.id === id)) throw Error('This server profile no longer exists. Add it again.');
      const server = normalizeProfile({ ...current.servers.find(row => row.id === id), ...copy }, id);
      const next = await this.write({ ...current, servers: [...current.servers.filter(row => row.id !== id), server] });
      return next.servers.find(row => row.id === id)!;
    });
  };
  deleteServer = (id: number): Promise<LocalNfcDocument> => this.enqueue(async () => {
    const current = await this.read();
    return this.write({ ...current, servers: current.servers.filter(row => row.id !== id) });
  });
}

export const localNfcConfig = new LocalNfcConfigStore(AsyncStorage);
