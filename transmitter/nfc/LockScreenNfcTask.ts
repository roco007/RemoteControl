import type { ConnectionConfiguration, ConnectionManager } from '../networking/ConnectionManager';
import type { ControlWidgetOutcome, LockScreenNfcRow } from '../modules/control-widgets';
import { SystemActionDispatchError } from '../networking/types';
import { executeNfcAction, isReceiverTrigger, type NfcExecutionContext } from './action-execution';
import { parseLocalNfcDocument, serializeLocalNfcDocument, type LocalNfcDocument } from './localConfig';
import type { NfcAction } from './tag-routing';
import type { NfcBatchGate } from './NfcBatchGate';

export interface LockScreenNfcDependencies {
  loadSaved(): Promise<{ document: LocalNfcDocument; connection: ConnectionConfiguration }>;
  client: NfcExecutionContext['client'] & Pick<ConnectionManager, 'configurationRevision'>;
  gate: NfcBatchGate;
  acquire(owner: string, signal: AbortSignal): Promise<() => Promise<void>>;
  prepareConnection(configuration: ConnectionConfiguration, signal: AbortSignal): Promise<() => void>;
  fetch: typeof globalThis.fetch;
  makeId(): string;
  isActionActive(operationId: string): Promise<boolean>;
  publishCatalog(operationId: string, catalogId: string, rows: LockScreenNfcRow[]): Promise<boolean>;
  progress(operationId: string, message: string): Promise<boolean>;
  complete(operationId: string, outcome: ControlWidgetOutcome): Promise<void>;
}
interface Catalog { expires: number; fingerprint: string; revision: number; selections: Map<string, NfcAction[]> }
type Task = { operationId: string; createdAt: number; deadlineAt: number } &
  ({ kind: 'catalog' } | { kind: 'run'; catalogId: string; selectionId: string });
const phoneMessage = 'Unlock your phone and open Remote Mac to run this phone action.';
const ended = () => Error('The NFC panel closed or this operation timed out. Remaining actions were not run.');
const safeId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 180 && !/[^a-zA-Z0-9_-]/.test(value);
const deadlines = new WeakMap<AbortSignal, number>();
export function assertLockScreenNfcActive(signal: AbortSignal): void {
  if (signal.aborted || Date.now() >= (deadlines.get(signal) ?? Infinity)) throw ended();
}
async function abortable<T>(work: () => Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => Promise<void>): Promise<T> {
  assertLockScreenNfcActive(signal);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const abort = () => { if (!settled) { settled = true; cleanup(); reject(ended()); } };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { assertLockScreenNfcActive(signal); return work(); }).then(value => {
      if (settled || signal.aborted || Date.now() >= (deadlines.get(signal) ?? Infinity)) {
        if (disposeLate) void disposeLate(value).catch(() => {});
        if (!settled) { settled = true; cleanup(); reject(ended()); }
      } else { settled = true; cleanup(); resolve(value); }
    }, error => { if (!settled) { settled = true; cleanup(); reject(error); } });
  });
}
async function bounded(work: () => Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(ended()), ms); })]); }
  finally { clearTimeout(timer); }
}
function parse(data: Record<string, unknown>): Task | undefined {
  const now = Date.now(); const limit = data.kind === 'catalog' ? 15_000 : 90_000;
  if (!safeId(data.operationId) || (data.kind !== 'catalog' && data.kind !== 'run') ||
      typeof data.createdAt !== 'number' || !Number.isSafeInteger(data.createdAt) || data.createdAt > now + 1_000 ||
      typeof data.deadlineAt !== 'number' || !Number.isSafeInteger(data.deadlineAt) || data.deadlineAt <= now ||
      data.deadlineAt <= data.createdAt || data.deadlineAt - data.createdAt > limit || now - data.createdAt > limit) return;
  const keys = ['operationId', 'createdAt', 'deadlineAt', 'kind', ...(data.kind === 'run' ? ['catalogId', 'selectionId'] : [])];
  if (Object.keys(data).some(key => !keys.includes(key))) return;
  if (data.kind === 'run' && (!safeId(data.catalogId) || !safeId(data.selectionId))) return;
  return data as Task;
}
function canonical(value: unknown): string {
  const stable = (item: unknown): unknown => Array.isArray(item) ? item.map(stable) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, stable((item as Record<string, unknown>)[key])])) : item;
  return JSON.stringify(stable(value));
}
function fingerprint(document: LocalNfcDocument, connection: ConnectionConfiguration): string {
  return serializeLocalNfcDocument(document) + '\n' + canonical(connection);
}
function label(value: string, fallback: string): string {
  return Array.from(value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim() || fallback).slice(0, 120).join('');
}
function phoneAction(action: NfcAction): boolean {
  return action.target !== 'server' && (action.actionType === 'open_application' || action.actionType === 'open_url');
}
function actionName(action: NfcAction): string {
  const generic = action.actionType === 'trigger' ? 'HTTP trigger' : action.actionType === 'command' ? 'Mac command'
    : action.actionType === 'open_url' ? action.target === 'server' ? 'Open website on Mac' : 'Open website on phone'
    : action.target === 'server' ? 'Open app on Mac' : 'Open app on phone';
  return label(action.displayName ?? '', generic);
}

/** Explicit manual Runs of saved NFC mappings. Native supplies opaque selections, never action data. */
export class LockScreenNfcTask {
  private catalogs = new Map<string, Catalog>();
  private seen = new Map<string, number>();
  private running = new Map<string, AbortController>();
  constructor(private deps: LockScreenNfcDependencies) {}
  cancel(operationId: string): void {
    if (!safeId(operationId)) return;
    this.running.get(operationId)?.abort();
    if (this.seen.size < 512 || this.seen.has(operationId)) this.seen.set(operationId, Date.now() + 300_000);
    // Successful catalog completion also emits ended. Native retains its exact
    // host/catalog binding; keep this bounded snapshot for the later explicit Run.
  }
  private report(id: string, outcome: ControlWidgetOutcome): Promise<void> {
    return bounded(() => this.deps.complete(id, outcome), 1_000).catch(() => {});
  }
  async run(data: unknown): Promise<void> {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const input = data as Record<string, unknown>;
    if (!safeId(input.operationId)) return;
    const id = input.operationId; const now = Date.now();
    for (const [key, expiry] of this.seen) if (expiry <= now && !this.running.has(key)) this.seen.delete(key);
    for (const [key, catalog] of this.catalogs) if (catalog.expires <= now) this.catalogs.delete(key);
    if (this.seen.has(id)) return;
    if (this.seen.size >= 512) { await this.report(id, { ok: false, message: 'Too many NFC requests. Wait a few minutes and reopen the panel.' }); return; }
    this.seen.set(id, now + 300_000);
    const task = parse(input);
    if (!task) { await this.report(id, { ok: false, message: 'This NFC request is invalid or expired. Reopen the NFC panel.' }); return; }
    const abort = new AbortController(); const signal = abort.signal;
    deadlines.set(signal, task.deadlineAt); this.running.set(id, abort);
    const timer = setTimeout(() => abort.abort(), task.deadlineAt - now);
    const initialRevision = this.deps.client.configurationRevision;
    let releaseGate: (() => void) | undefined; let release: (() => Promise<void>) | undefined;
    let pendingEffect = false;
    let outcome: ControlWidgetOutcome = { ok: false, message: 'The NFC operation did not finish.' };
    const active = async () => {
      const accepted = await abortable(() => this.deps.isActionActive(id), signal);
      assertLockScreenNfcActive(signal);
      if (!accepted) { abort.abort(); throw ended(); }
    };
    const unchanged = () => {
      assertLockScreenNfcActive(signal);
      if (this.deps.client.configurationRevision !== initialRevision) throw Error('The selected Mac changed. Reopen the NFC panel.');
    };
    try {
      await active();
      if (task.kind === 'run') {
        releaseGate = this.deps.gate.acquire();
        if (!releaseGate) throw Error('An NFC action list is already running. Wait for it to finish.');
      }
      const saved = await abortable(() => this.deps.loadSaved(), signal).catch(() => {
        assertLockScreenNfcActive(signal);
        throw Error('Saved NFC settings could not be read. Unlock your phone and open Remote Mac to check them.');
      });
      await active();
      let document: LocalNfcDocument;
      try { document = parseLocalNfcDocument(saved.document); }
      catch { throw Error('Saved NFC settings are invalid. Unlock your phone and open Remote Mac to check them.'); }
      const currentFingerprint = fingerprint(document, saved.connection);
      unchanged();
      if (task.kind === 'catalog') {
        const tags = Object.values(document.tags);
        if (tags.length > 100 || tags.reduce((n, tag) => n + tag.actions.length, 0) > 500) throw Error('This mapping is too large for the locked panel. Open Remote Mac to run it.');
        const selections = new Map<string, NfcAction[]>();
        const selection = (actions: NfcAction[]) => {
          const key = this.deps.makeId();
          if (!safeId(key) || selections.has(key)) throw Error('Could not create the NFC list. Reopen the panel.');
          selections.set(key, JSON.parse(JSON.stringify(actions)) as NfcAction[]); return key;
        };
        const rows: LockScreenNfcRow[] = tags.map(tag => {
          const count = tag.actions.filter(phoneAction).length;
          const runnable = tag.actions.some(action => !phoneAction(action));
          return { id: selection(tag.actions), name: label(tag.name, 'Saved routine'), runnable,
            ...(!tag.actions.length ? { unavailableReason: 'This routine has no saved actions.' }
              : count ? { unavailableReason: `${count} ${count === 1 ? 'action requires' : 'actions require'} an unlocked phone.` } : {}),
            actions: tag.actions.map(action => ({ id: selection([action]), name: actionName(action), target: action.target === 'server' ? 'server' : 'client',
              runnable: !phoneAction(action), ...(phoneAction(action) ? { unavailableReason: phoneMessage } : {}) })) };
        });
        await active(); unchanged();
        const published = await abortable(() => this.deps.publishCatalog(id, id, rows), signal);
        await active(); unchanged();
        if (!published) throw ended();
        while (this.catalogs.size >= 4) this.catalogs.delete(this.catalogs.keys().next().value!);
        this.catalogs.set(id, { expires: Date.now() + 300_000, fingerprint: currentFingerprint, revision: initialRevision, selections });
        outcome = { ok: true, message: rows.length ? 'Saved NFC routines ready.' : 'No saved NFC routines. Add them in Remote Mac.' };
      } else {
        const catalog = this.catalogs.get(task.catalogId);
        if (!catalog || catalog.expires <= Date.now()) throw Error('This NFC list expired. Reopen the panel to refresh it.');
        if (catalog.fingerprint !== currentFingerprint || catalog.revision !== initialRevision) throw Error('Saved NFC actions or the selected Mac changed. Reopen the panel.');
        const actions = catalog.selections.get(task.selectionId);
        if (!actions) throw Error('This saved selection is unavailable. Reopen the NFC panel.');
        if (!actions.length) throw Error('This routine has no saved actions.');
        if (actions.every(phoneAction)) throw Error(phoneMessage);
        await active(); unchanged();
        release = await abortable(() => this.deps.acquire(id, signal), signal, late => late());
        await active(); unchanged();
        const before = this.deps.client.getSnapshot();
        const receiverNeeded = actions.some(action => action.target === 'server' || isReceiverTrigger(action, saved.connection.endpoint?.host, saved.connection.endpoint?.port)
          || isReceiverTrigger(action, before.verifiedReceiverEndpoint?.host, before.verifiedReceiverEndpoint?.port));
        let assertTarget = unchanged;
        if (receiverNeeded) {
          assertTarget = await abortable(() => { unchanged(); return this.deps.prepareConnection(saved.connection, signal); }, signal);
          await active(); assertTarget();
          catalog.revision = this.deps.client.configurationRevision;
        }
        const prepared = this.deps.client.getSnapshot();
        if (receiverNeeded && prepared.status !== 'connected') throw Error('Connect and pair with the intended Mac in Remote Mac first.');
        if (prepared.systemAction) throw Error(prepared.systemAction.state === 'unknown'
          ? 'An earlier action has an unknown outcome. Open Remote Mac to check it first.' : 'Another Mac action is running. Try again when it finishes.');
        const checkTarget = () => {
          assertLockScreenNfcActive(signal); assertTarget();
          const current = this.deps.client.getSnapshot();
          if (receiverNeeded && (current.status !== 'connected' || current.serverId !== prepared.serverId || current.transport !== prepared.transport)) {
            throw new SystemActionDispatchError('not_sent', 'The Mac connection changed. Remaining actions were not run.');
          }
        };
        const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
          await active(); checkTarget();
          const value = await abortable(() => { checkTarget(); return work(); }, signal);
          await active(); checkTarget(); return value;
        };
        const context: NfcExecutionContext = {
          client: {
            getSnapshot: () => { checkTarget(); return this.deps.client.getSnapshot(); },
            listInstalledApps: () => guarded(() => this.deps.client.listInstalledApps()),
            getReceiverStatus: () => guarded(() => this.deps.client.getReceiverStatus()),
            performSystemAction: (action, requestId, parameters) => guarded(async () => {
              pendingEffect = true;
              try {
                const result = await this.deps.client.performSystemAction(action, requestId, parameters); pendingEffect = false; return result;
              } catch (error) {
                if (error instanceof SystemActionDispatchError && error.delivery === 'not_sent') { pendingEffect = false; throw error; }
                throw new SystemActionDispatchError('unknown', 'The action outcome is unknown. Open Remote Mac to check it before running more actions.');
              }
            }),
          },
          expectedServerId: prepared.serverId ?? null,
          legacyHosts: prepared.verifiedReceiverEndpoint ? [prepared.verifiedReceiverEndpoint.host] : [],
          unverifiedHosts: saved.connection.endpoint ? [saved.connection.endpoint.host] : [],
          openUrl: async () => { throw Error(phoneMessage); }, openApplication: async () => { throw Error(phoneMessage); },
          fetch: (input, init) => guarded(async () => {
            const http = new AbortController();
            let dispatched = false;
            const cancel = () => http.abort();
            signal.addEventListener('abort', cancel, { once: true }); init?.signal?.addEventListener('abort', cancel, { once: true });
            try {
              if (signal.aborted || init?.signal?.aborted) throw ended();
              pendingEffect = true; dispatched = true;
              const response = await this.deps.fetch(input, { ...init, signal: http.signal }); pendingEffect = false; return response;
            } catch {
              if (!dispatched) throw new SystemActionDispatchError('not_sent', 'The HTTP trigger was canceled before it was sent.');
              throw new SystemActionDispatchError('unknown', 'The HTTP trigger outcome is unknown. Check its result before running more actions.');
            } finally { signal.removeEventListener('abort', cancel); init?.signal?.removeEventListener('abort', cancel); }
          }),
        };
        let succeeded = 0; let failure = '';
        for (let index = 0; index < actions.length; index++) {
          await active(); checkTarget();
          if (!await abortable(() => this.deps.progress(id, `Running action ${index + 1} of ${actions.length}…`), signal)) throw ended();
          await active(); checkTarget();
          try {
            const requestId = this.deps.makeId();
            if (!safeId(requestId) || requestId.length > 64) throw Error('Could not identify this action. Reopen the NFC panel.');
            await abortable(() => executeNfcAction(actions[index]!, context, `nfc-lock-${requestId}`), signal);
            succeeded++;
          } catch (error) {
            if (pendingEffect || (error instanceof SystemActionDispatchError && error.delivery === 'unknown')) throw error;
            assertLockScreenNfcActive(signal); checkTarget();
            failure = error instanceof Error ? error.message : 'A saved action failed.';
          }
        }
        outcome = { ok: succeeded === actions.length, message: `${succeeded} of ${actions.length} actions completed.${failure ? ` ${failure}` : ''}` };
      }
    } catch (error) {
      outcome = { ok: false, message: pendingEffect ? 'An action outcome is unknown. Open Remote Mac to check it before running more actions.'
        : error instanceof Error ? error.message : 'The NFC operation failed. Open Remote Mac to check the saved mapping.' };
    } finally {
      clearTimeout(timer); abort.abort();
      try { if (release) await bounded(release, 8_000); }
      catch { outcome.message += ' Connection cleanup is delayed.'; }
      releaseGate?.(); this.running.delete(id);
      await this.report(id, outcome);
    }
  }
}
