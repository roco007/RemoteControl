import type { ConnectionConfiguration, ConnectionManager } from '../networking/ConnectionManager';
import type { ControlWidgetOutcome } from '../modules/control-widgets';

export interface DialOverlayDependencies {
  client: Pick<ConnectionManager, 'configurationRevision' | 'getSnapshot' | 'subscribe' | 'send'>;
  loadConnection(): Promise<ConnectionConfiguration>;
  acquire(owner: string, signal: AbortSignal): Promise<() => Promise<void>>;
  prepareConnection(configuration: ConnectionConfiguration, signal: AbortSignal): Promise<() => void>;
  isActionActive(operationId: string): Promise<boolean>;
  setReady(operationId: string, ready: boolean, message: string): Promise<boolean>;
  complete(operationId: string, outcome: ControlWidgetOutcome): Promise<void>;
}
const deadlines = new WeakMap<AbortSignal, number>();
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(value);
export function assertDialTaskActive(signal: AbortSignal): void {
  if (signal.aborted || Date.now() >= (deadlines.get(signal) ?? 0)) throw Error('Disc session ended. Touch the disc to reconnect.');
}
async function abortable<T>(work: () => Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => Promise<void>): Promise<T> {
  assertDialTaskActive(signal);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const abort = () => { if (!settled) { settled = true; cleanup(); reject(Error('Disc session ended.')); } };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { assertDialTaskActive(signal); return work(); }).then(value => {
      if (settled || signal.aborted || Date.now() >= (deadlines.get(signal) ?? 0)) {
        if (disposeLate) void disposeLate(value).catch(() => {});
        if (!settled) { settled = true; cleanup(); reject(Error('Disc session ended.')); }
        return;
      }
      settled = true; cleanup(); resolve(value);
    }, error => { if (!settled) { settled = true; cleanup(); reject(error); } });
  });
}
async function bounded(work: () => Promise<unknown>, milliseconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Disc cleanup timed out.')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}
interface Session {
  id: string; abort: AbortController; ready: boolean; sending: boolean; sequence: number;
  assertTarget?: () => void; serverId?: string; outcome: ControlWidgetOutcome;
}

/** The native disc borrows the existing connection. Motion is transient input, never a replayable action.
 * Native code owns the floating window; this task only owns a bounded connection lease. */
export class DialOverlayTask {
  private session?: Session;
  private seen = new Map<string, number>();
  constructor(private deps: DialOverlayDependencies) {}
  cancel(id: string): void {
    if (!validId(id)) return;
    this.seen.set(id, Date.now() + 90_000);
    if (this.session?.id === id) this.stop(this.session, true, 'Disc disconnected.');
  }
  private stop(session: Session, ok: boolean, message: string): void {
    if (session.abort.signal.aborted) return;
    session.ready = false; session.outcome = { ok, message }; session.abort.abort();
  }
  private assertConnection(session: Session): void {
    assertDialTaskActive(session.abort.signal); session.assertTarget?.();
    const snapshot = this.deps.client.getSnapshot();
    if (snapshot.status !== 'connected' || (session.serverId && snapshot.serverId !== session.serverId)) throw Error('The Mac connection changed. Touch the disc to reconnect.');
    if (snapshot.systemAction) throw Error('Another remote action started. Touch the disc after it finishes.');
    if (!snapshot.capabilities?.includes('system_adjust')) throw Error('Update the Mac receiver to use the spinning disc.');
  }
  async run(data: unknown): Promise<void> {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const input = data as Record<string, unknown>;
    if (!validId(input.operationId)) return;
    const id = input.operationId; const now = Date.now();
    const report = (outcome: ControlWidgetOutcome) => bounded(() => this.deps.complete(id, outcome), 1_000).catch(() => {});
    for (const [key, expiry] of this.seen) if (expiry <= now) this.seen.delete(key);
    if (this.seen.has(id)) return;
    if (this.seen.size >= 256) { await report({ ok: false, message: 'Too many recent controls. Wait a moment before touching the disc again.' }); return; }
    this.seen.set(id, now + 90_000);
    if (typeof input.deadlineAt !== 'number' || !Number.isFinite(input.deadlineAt) || input.deadlineAt > now + 85_000 || input.deadlineAt <= now + 12_000) {
      await report({ ok: false, message: 'Disc session expired before it could start. Tap the widget again.' }); return;
    }
    if (this.session) { await report({ ok: false, message: 'A disc session is already running.' }); return; }
    const abort = new AbortController(); const signal = abort.signal;
    const session: Session = { id, abort, ready: false, sending: false, sequence: 0, outcome: { ok: true, message: 'Disc disconnected.' } };
    this.session = session;
    const initialRevision = this.deps.client.configurationRevision;
    const deadline = Math.min(now + 68_000, input.deadlineAt - 12_000); deadlines.set(signal, deadline);
    const timer = setTimeout(() => this.stop(session, true, 'Disc session ended. Touch the disc to reconnect.'), deadline - now);
    let release: (() => Promise<void>) | undefined; let unsubscribe: (() => void) | undefined;
    try {
      if (!await abortable(() => this.deps.isActionActive(id), signal)) throw Error('Disc session ended.');
      const configuration = await abortable(() => this.deps.loadConnection(), signal);
      release = await abortable(() => this.deps.acquire(id, signal), signal, lateRelease => lateRelease());
      session.assertTarget = await abortable(() => {
        if (this.deps.client.configurationRevision !== initialRevision) throw Error('The selected Mac changed. Touch the disc to reconnect.');
        return this.deps.prepareConnection(configuration, signal);
      }, signal);
      session.serverId = this.deps.client.getSnapshot().serverId;
      this.assertConnection(session);
      if (!session.serverId) throw Error('The paired Mac could not be identified.');
      if (!await abortable(() => this.deps.isActionActive(id), signal)) throw Error('Disc session ended.');
      this.assertConnection(session);
      unsubscribe = this.deps.client.subscribe(() => {
        if (!session.ready) return;
        try { this.assertConnection(session); }
        catch (error) { this.stop(session, false, error instanceof Error ? error.message : 'The Mac connection changed.'); }
      });
      const ready = await abortable(() => this.deps.setReady(id, true, 'Connected. Spin to adjust; tap the center to switch.'), signal);
      this.assertConnection(session);
      if (!ready) throw Error('Disc session ended before it was ready.');
      session.ready = true;
      await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); });
    } catch (error) {
      if (!signal.aborted) this.stop(session, false, error instanceof Error ? error.message : 'Could not connect the disc.');
    } finally {
      clearTimeout(timer); session.ready = false; abort.abort(); unsubscribe?.();
      await bounded(() => this.deps.setReady(id, false, session.outcome.message), 1_000).catch(() => {});
      if (release) await bounded(release, 8_000).catch(() => {});
      if (this.session === session) this.session = undefined;
      await report(session.outcome);
    }
  }
  async adjust(data: unknown): Promise<void> {
    const session = this.session;
    if (!session?.ready || !data || typeof data !== 'object' || Array.isArray(data)) return;
    const value = data as Record<string, unknown>;
    const fresh = () => typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) && Date.now() - value.createdAt >= -50 && Date.now() - value.createdAt <= 250;
    if (value.operationId !== session.id || !Number.isSafeInteger(value.sequence) || (value.sequence as number) <= session.sequence ||
        (value.control !== 'volume' && value.control !== 'brightness') || !Number.isInteger(value.steps) || Math.abs(value.steps as number) > 16 || value.steps === 0 || !fresh()) return;
    session.sequence = value.sequence as number;
    // Never build a queue of old motion while waiting for a native ownership check.
    if (session.sending) return;
    session.sending = true;
    try {
      const active = await abortable(() => this.deps.isActionActive(session.id), session.abort.signal);
      this.assertConnection(session);
      if (!active) { this.stop(session, true, 'Disc disconnected.'); return; }
      if (this.session !== session || !session.ready || !fresh()) return;
      if (!this.deps.client.send({ type: 'system_adjust', control: value.control, steps: value.steps as number }))
        this.stop(session, false, 'The adjustment could not be sent. Touch the disc to reconnect.');
    } catch (error) {
      if (!session.abort.signal.aborted) this.stop(session, false, error instanceof Error ? error.message : 'The disc connection ended.');
    } finally { session.sending = false; }
  }
}
