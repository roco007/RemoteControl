import type { NfcScan } from '../modules/nfc-reader';
import type { ConnectionConfiguration } from '../networking/ConnectionManager';
import { SystemActionDispatchError } from '../networking/types';
import { executeNfcAction, isReceiverTrigger, type NfcExecutionContext } from './action-execution';
import { NfcBatchGate } from './NfcBatchGate';
import { findTagForSerial, type NfcConfig } from './tag-routing';

export interface BackgroundNfcDependencies {
  load(): Promise<{ tags: NfcConfig; connection: ConnectionConfiguration }>;
  acquire(owner: string, signal: AbortSignal): Promise<() => Promise<void>>;
  prepareConnection(config: ConnectionConfiguration, signal: AbortSignal): Promise<void>;
  context(): NfcExecutionContext;
  complete(scanId: string, message: string, success: boolean): Promise<void>;
  gate: NfcBatchGate;
}
const detail = (error: unknown) => error instanceof Error ? error.message : 'NFC action failed.';
const expired = () => Error('NFC task timed out. Remaining actions were not run; check the Mac before scanning again.');
const deadlines = new WeakMap<AbortSignal, number>();
export function assertNfcTaskActive(signal: AbortSignal) {
  if (signal.aborted || Date.now() >= (deadlines.get(signal) ?? Infinity)) throw expired();
}

/** RN task timeout does not cancel JavaScript. Every awaited boundary is explicitly cancellable. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const abort = () => { if (!finished) { finished = true; reject(expired()); } };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(value => {
      signal.removeEventListener('abort', abort);
      if (finished) { disposeLate?.(value); return; }
      finished = true; resolve(value);
    }, error => {
      signal.removeEventListener('abort', abort);
      if (!finished) { finished = true; reject(error); }
    });
  });
}

function guardedContext(context: NfcExecutionContext, signal: AbortSignal): NfcExecutionContext {
  return {
    ...context,
    client: {
      getSnapshot: () => context.client.getSnapshot(),
      listInstalledApps: () => { assertNfcTaskActive(signal); return abortable(context.client.listInstalledApps(), signal); },
      getReceiverStatus: () => { assertNfcTaskActive(signal); return abortable(context.client.getReceiverStatus(), signal); },
      performSystemAction: (action, id, parameters) => {
        assertNfcTaskActive(signal); return abortable(context.client.performSystemAction(action, id, parameters), signal);
      },
    },
    openUrl: url => { assertNfcTaskActive(signal); return abortable(context.openUrl(url), signal); },
    openApplication: app => { assertNfcTaskActive(signal); return abortable(context.openApplication(app), signal); },
    fetch: async (input, init) => {
      assertNfcTaskActive(signal);
      const abort = new AbortController();
      const cancel = () => abort.abort();
      signal.addEventListener('abort', cancel, { once: true });
      init?.signal?.addEventListener('abort', cancel, { once: true });
      if (signal.aborted || init?.signal?.aborted) cancel();
      try { return await abortable(context.fetch(input, { ...init, signal: abort.signal }), signal); }
      finally { signal.removeEventListener('abort', cancel); init?.signal?.removeEventListener('abort', cancel); }
    },
  };
}

/** Runs without React mounting, through the same client and action adapter used by the NFC screen. */
export class BackgroundNfcTask {
  private seen = new Set<string>();
  private running = new Map<string, AbortController>();
  constructor(private readonly deps: BackgroundNfcDependencies) {}
  cancel(scanId: string) { this.running.get(scanId)?.abort(); }
  async run(value: unknown): Promise<void> {
    const scan = value as Partial<NfcScan> | null;
    if (!scan || typeof scan.scanId !== 'string' || !scan.scanId || scan.scanId.length > 128) return;
    // A repeated callback must not finish/cancel the original still-running task.
    if (this.seen.has(scan.scanId)) return;
    this.seen.add(scan.scanId);
    if (this.seen.size > 128) this.seen.delete(this.seen.values().next().value!);
    let releaseGate: (() => void) | undefined;
    let releaseConnection: (() => Promise<void>) | undefined;
    let message = 'NFC action failed.'; let success = false;
    const abort = new AbortController(); this.running.set(scan.scanId, abort);
    // Cold JS startup also consumes the native service's lifetime. Wall-clock
    // checks prevent a late promise callback from overtaking a delayed JS timer.
    const deadline = Math.min(Date.now() + 70_000, typeof scan.detectedAt === 'number' ? scan.detectedAt + 80_000 : Infinity);
    deadlines.set(abort.signal, deadline);
    const timer = setTimeout(() => abort.abort(), Math.max(0, deadline - Date.now()));
    try {
      if (typeof scan.serialId !== 'string' || !/^(?:[a-f\d]{2}[:-]?)+$/i.test(scan.serialId) ||
          typeof scan.detectedAt !== 'number' || !Number.isFinite(scan.detectedAt) ||
          Date.now() - scan.detectedAt < 0 || Date.now() - scan.detectedAt > 30_000 || scan.source !== 'intent') {
        throw Error('This NFC scan expired or is invalid. Remove the tag and scan again.');
      }
      releaseGate = this.deps.gate.acquire();
      if (!releaseGate) throw Error('An NFC action list is already running.');
      const saved = await abortable(this.deps.load(), abort.signal);
      const tag = findTagForSerial(saved.tags, scan.serialId);
      if (!tag) throw Error('Unknown NFC tag. Add it in Remote Mac before scanning again.');
      const actions = tag.actions.map(action => ({ ...action }));
      if (!actions.length) throw Error('No actions saved for this NFC tag.');
      releaseConnection = await abortable(this.deps.acquire(scan.scanId, abort.signal), abort.signal, release => { void release().catch(() => {}); });
      if (actions.some(action => action.target === 'server' || isReceiverTrigger(action, saved.connection.endpoint?.host, saved.connection.endpoint?.port))) {
        await abortable(this.deps.prepareConnection(saved.connection, abort.signal), abort.signal);
      }
      assertNfcTaskActive(abort.signal);
      const base = this.deps.context(); const snapshot = base.client.getSnapshot();
      const context = guardedContext({ ...base, expectedServerId: snapshot.serverId ?? null,
        legacyHosts: snapshot.verifiedReceiverEndpoint ? [snapshot.verifiedReceiverEndpoint.host] : [],
        unverifiedHosts: saved.connection.endpoint ? [saved.connection.endpoint.host] : [],
      }, abort.signal);
      let completed = 0; let failure = '';
      for (const [index, action] of actions.entries()) {
        assertNfcTaskActive(abort.signal);
        try {
          await abortable(executeNfcAction(action, context, `nfc-background-${scan.scanId}-${index}`), abort.signal);
          ++completed;
        } catch (error) {
          failure = detail(error);
          if (abort.signal.aborted || (error instanceof SystemActionDispatchError && error.delivery === 'unknown')) break;
        }
      }
      success = completed === actions.length;
      message = `${completed} of ${actions.length} NFC actions completed.${failure ? ` ${failure}` : ''}`;
    } catch (error) { message = detail(error); }
    finally {
      clearTimeout(timer); abort.abort(); this.running.delete(scan.scanId);
      try { await releaseConnection?.(); } catch { success = false; message = 'NFC task ended, but the connection could not be released cleanly.'; }
      releaseGate?.();
      // Resolve even on failure. Headless JS must never retry side-effecting actions.
      try { await this.deps.complete(scan.scanId, message, success); } catch { /* The native service also has a deadline. */ }
    }
  }
}
