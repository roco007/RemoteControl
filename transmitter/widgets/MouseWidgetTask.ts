import { PROTOCOL, type ClientPayload } from '../../shared/protocol';
import type { ConnectionConfiguration, ConnectionManager } from '../networking/ConnectionManager';
import type { ControlWidgetOutcome, MouseInputEvent } from '../modules/control-widgets';

export interface MouseWidgetSetup {
  connection: ConnectionConfiguration;
  pointerSensitivity: number; scrollSensitivity: number; naturalScroll: boolean; tapToClick: boolean;
}
export interface MouseWidgetDependencies {
  client: Pick<ConnectionManager, 'configurationRevision' | 'getSnapshot' | 'subscribe' | 'send' | 'disconnect'>;
  loadSetup(): Promise<MouseWidgetSetup>;
  acquire(owner: string, signal: AbortSignal): Promise<() => Promise<void>>;
  prepareConnection(config: ConnectionConfiguration, signal: AbortSignal): Promise<() => void>;
  isActionActive(id: string): Promise<boolean>;
  setReady(id: string, ready: boolean, message: string): Promise<boolean>;
  complete(id: string, outcome: ControlWidgetOutcome): Promise<void>;
}
const deadlines = new WeakMap<AbortSignal, number>();
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id);
const button = (value: unknown): value is 'left' | 'right' => value === 'left' || value === 'right';
const positiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const fresh = (time: number) => Date.now() - time >= -50 && Date.now() - time <= 250;
const sensitivity = (value: number) => Number.isFinite(value) && value >= 0.2 && value <= 3 ? value : 1;
const clamp = (value: number) => Math.max(-PROTOCOL.maxDelta, Math.min(PROTOCOL.maxDelta, value));
export function assertMouseTaskActive(signal: AbortSignal): void {
  if (signal.aborted || Date.now() >= (deadlines.get(signal) ?? 0)) throw Error('Mouse session ended. Touch the pad to reconnect.');
}
async function abortable<T>(work: () => Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => Promise<void>): Promise<T> {
  assertMouseTaskActive(signal);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; signal.removeEventListener('abort', abort); reject(Error('Mouse session ended.')); } };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { assertMouseTaskActive(signal); return work(); }).then(value => {
      signal.removeEventListener('abort', abort);
      if (settled || signal.aborted || Date.now() >= (deadlines.get(signal) ?? 0)) {
        if (disposeLate) void disposeLate(value).catch(() => {});
        if (!settled) { settled = true; reject(Error('Mouse session ended.')); }
        return;
      }
      settled = true; resolve(value);
    }, error => { signal.removeEventListener('abort', abort); if (!settled) { settled = true; reject(error); } });
  });
}
async function bounded(work: () => Promise<unknown>, milliseconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Mouse cleanup timed out.')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}
function parseEvent(data: unknown): MouseInputEvent | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const v = data as Record<string, unknown>;
  if (!validId(v.operationId) || !positiveInteger(v.sequence) || typeof v.createdAt !== 'number' || !Number.isFinite(v.createdAt)) return;
  let keys: string[];
  switch (v.kind) {
    case 'move': case 'scroll':
      if (typeof v.dx !== 'number' || typeof v.dy !== 'number' || ![v.dx, v.dy].every(Number.isFinite) || Math.abs(v.dx) > 160 || Math.abs(v.dy) > 160) return;
      keys = ['dx', 'dy']; break;
    case 'click':
      if (!button(v.button) || (v.count !== 1 && v.count !== 2)) return;
      keys = ['button', 'count']; break;
    case 'down': case 'up':
      if (!button(v.button) || !positiveInteger(v.pressId)) return;
      keys = ['button', 'pressId']; break;
    case 'navigate': case 'arrow':
      if (!['left', 'right', 'up', 'down'].includes(v.direction as string)) return;
      keys = ['direction']; break;
    case 'cancel': keys = []; break;
    default: return;
  }
  if (Object.keys(v).some(key => !['operationId', 'sequence', 'createdAt', 'kind', ...keys].includes(key))) return;
  return v as MouseInputEvent;
}
type MouseButton = 'left' | 'right';
interface Session {
  id: string; abort: AbortController; ready: boolean; sequence: number; epoch: number; downRevision: number; busy: boolean;
  pending: Map<MouseButton, { id: number; releasedAt?: number }>; held: Map<MouseButton, number>; lastPress: Map<MouseButton, number>;
  needsRelease: boolean; stopping: boolean; connectionBroken: boolean;
  revision?: number; serverId?: string; transport?: string; assertTarget?: () => void; setup?: MouseWidgetSetup;
  outcome: ControlWidgetOutcome;
}

/** Native input borrows the shared connection. Releases outrank all awaited positive input. */
export class MouseWidgetTask {
  private session?: Session;
  private seen = new Map<string, number>();
  constructor(private deps: MouseWidgetDependencies) {}

  private sameConnection(session: Session): boolean {
    const snapshot = this.deps.client.getSnapshot();
    return !session.connectionBroken && session.revision === this.deps.client.configurationRevision &&
      !!session.serverId && snapshot.serverId === session.serverId && snapshot.transport === session.transport &&
      (snapshot.status === 'connected' || snapshot.status === 'permission_required');
  }
  /** Only release this session's socket. A replacement target must never receive old cleanup. */
  private releaseInput(session: Session, force = false): void {
    session.epoch++; session.pending.clear(); session.held.clear();
    const needed = session.needsRelease || force; session.needsRelease = false;
    if (!needed || !this.sameConnection(session)) return;
    let released = false;
    try { released = this.deps.client.send({ type: 'release_all' }); } catch { /* Close the same connection below. */ }
    if (!released && this.sameConnection(session)) this.deps.client.disconnect();
  }
  private stop(session: Session, ok: boolean, message: string): void {
    if (session.stopping || session.abort.signal.aborted) return;
    session.stopping = true; session.ready = false; session.outcome = { ok, message };
    this.releaseInput(session); session.abort.abort();
  }
  cancel(id: string): void {
    if (!validId(id)) return;
    this.seen.set(id, Date.now() + 90_000);
    if (this.session?.id === id) this.stop(this.session, true, 'Mouse disconnected.');
  }
  private assertConnection(session: Session): void {
    assertMouseTaskActive(session.abort.signal); session.assertTarget?.();
    if (!this.sameConnection(session) || this.deps.client.getSnapshot().status !== 'connected') throw Error('The Mac connection changed. Touch the pad to reconnect.');
    if (this.deps.client.getSnapshot().systemAction) throw Error('Another remote action started. Touch the pad after it finishes.');
  }
  private send(session: Session, payload: ClientPayload): boolean {
    this.assertConnection(session);
    // Track even a partially failed write: only successful cleanup or disconnection can clear it.
    if (payload.type === 'mouse_down' || payload.type === 'keyboard_down') session.needsRelease = true;
    let accepted = false;
    try { accepted = this.deps.client.send(payload); } catch { /* No replay after an uncertain write. */ }
    if (!accepted) this.stop(session, false, 'Input could not be sent. Touch the pad to reconnect.');
    return accepted;
  }

  async run(data: unknown): Promise<void> {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const v = data as Record<string, unknown>;
    if (!validId(v.operationId)) return;
    const id = v.operationId; const now = Date.now();
    const report = (outcome: ControlWidgetOutcome) => bounded(() => this.deps.complete(id, outcome), 1_000).catch(() => {});
    for (const [key, expiry] of this.seen) if (expiry <= now) this.seen.delete(key);
    if (this.seen.has(id)) return;
    if (this.seen.size >= 256) { await report({ ok: false, message: 'Too many recent controls. Wait before touching the pad again.' }); return; }
    this.seen.set(id, now + 90_000);
    if (typeof v.deadlineAt !== 'number' || !Number.isFinite(v.deadlineAt) || v.deadlineAt > now + 85_000 || v.deadlineAt <= now + 12_000) {
      await report({ ok: false, message: 'Mouse session expired before startup. Touch the pad again.' }); return;
    }
    if (this.session) { await report({ ok: false, message: 'A mouse session is already finishing. Touch the pad again.' }); return; }
    const abort = new AbortController(); const signal = abort.signal;
    const session: Session = { id, abort, ready: false, sequence: 0, epoch: 0, downRevision: 0, busy: false,
      pending: new Map(), held: new Map(), lastPress: new Map(), needsRelease: false, stopping: false, connectionBroken: false,
      outcome: { ok: true, message: 'Mouse disconnected.' } };
    this.session = session;
    const initialRevision = this.deps.client.configurationRevision;
    const deadline = Math.min(now + 68_000, v.deadlineAt - 12_000); deadlines.set(signal, deadline);
    const timer = setTimeout(() => this.stop(session, true, 'Mouse session ended. Touch the pad to reconnect.'), deadline - now);
    let release: (() => Promise<void>) | undefined; let unsubscribe: (() => void) | undefined;
    try {
      if (!await abortable(() => this.deps.isActionActive(id), signal)) throw Error('Mouse session ended.');
      session.setup = await abortable(() => this.deps.loadSetup(), signal);
      release = await abortable(() => this.deps.acquire(id, signal), signal, lateRelease => lateRelease());
      session.assertTarget = await abortable(() => {
        if (this.deps.client.configurationRevision !== initialRevision) throw Error('The selected Mac changed. Touch the pad to reconnect.');
        return this.deps.prepareConnection(session.setup!.connection, signal);
      }, signal);
      session.revision = this.deps.client.configurationRevision;
      session.serverId = this.deps.client.getSnapshot().serverId;
      session.transport = this.deps.client.getSnapshot().transport;
      this.assertConnection(session);
      unsubscribe = this.deps.client.subscribe(() => {
        if (session.stopping) return;
        const snapshot = this.deps.client.getSnapshot();
        // An observed transport break permanently invalidates this operation, even on the same Mac.
        if (!['connected', 'permission_required'].includes(snapshot.status) || snapshot.transport !== session.transport) session.connectionBroken = true;
        try { this.assertConnection(session); }
        catch (error) { this.stop(session, false, error instanceof Error ? error.message : 'The Mac connection changed.'); }
      });
      if (!await abortable(() => this.deps.isActionActive(id), signal)) throw Error('Mouse session ended.');
      this.assertConnection(session);
      if (!await abortable(() => this.deps.setReady(id, true, 'Touch to move. Tap anywhere to click.'), signal)) throw Error('Mouse session ended before it was ready.');
      this.assertConnection(session); session.ready = true;
      await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); });
    } catch (error) {
      if (!signal.aborted) this.stop(session, false, error instanceof Error ? error.message : 'Could not connect the Mouse widget.');
    } finally {
      clearTimeout(timer); session.ready = false; this.releaseInput(session); abort.abort(); unsubscribe?.();
      await bounded(() => this.deps.setReady(id, false, session.outcome.message), 1_000).catch(() => {});
      if (release) await bounded(release, 6_000).catch(() => {});
      if (this.session === session) this.session = undefined;
      await report(session.outcome);
    }
  }

  async input(data: unknown): Promise<void> {
    const session = this.session; const event = parseEvent(data);
    if (!session || !event || event.operationId !== session.id || event.sequence <= session.sequence) return;
    session.sequence = event.sequence;
    // Cleanup never waits behind movement, connection admission, or event freshness.
    if (event.kind === 'cancel') { this.releaseInput(session); return; }
    if (event.kind === 'up') {
      const pending = session.pending.get(event.button);
      if (pending?.id === event.pressId) {
        if (session.ready && fresh(event.createdAt)) pending.releasedAt = event.createdAt;
        else session.pending.delete(event.button);
      }
      if (session.held.get(event.button) !== event.pressId) return;
      session.downRevision++; session.held.delete(event.button);
      if (!this.sameConnection(session)) { session.needsRelease = false; return; }
      let released = false;
      try { released = this.deps.client.send({ type: 'mouse_up', button: event.button }); } catch { /* Fall through to cleanup. */ }
      if (released) session.needsRelease = session.held.size > 0;
      else this.stop(session, false, 'Could not release the mouse button. Connection closed.');
      return;
    }
    if (!session.ready || session.abort.signal.aborted || !fresh(event.createdAt)) return;
    if (event.kind === 'click' && (session.held.size || session.pending.size ||
      (event.button === 'left' && event.count === 1 && !session.setup?.tapToClick))) return;
    if ((event.kind === 'move' || event.kind === 'scroll') && (session.busy || session.pending.size)) return;
    if ((event.kind === 'click' || event.kind === 'navigate' || event.kind === 'arrow') && session.busy) return;
    if (event.kind === 'down') {
      if (session.pending.has(event.button) || session.held.has(event.button) || event.pressId <= (session.lastPress.get(event.button) ?? 0)) return;
      session.downRevision++; // Earlier motion/click admission cannot become input inside this new drag.
      session.lastPress.set(event.button, event.pressId); session.pending.set(event.button, { id: event.pressId });
    }
    if (event.kind === 'navigate' || event.kind === 'arrow') this.releaseInput(session);
    const epoch = session.epoch; const downRevision = session.downRevision;
    const transient = event.kind !== 'down';
    if (transient) session.busy = true;
    try {
      const active = await abortable(() => this.deps.isActionActive(session.id), session.abort.signal);
      this.assertConnection(session);
      if (!active) { this.stop(session, true, 'Mouse session ended.'); return; }
      if (this.session !== session || !session.ready || epoch !== session.epoch || (transient && downRevision !== session.downRevision) || !fresh(event.createdAt)) return;
      if (event.kind === 'click' && (session.held.size || session.pending.size)) return;
      if (event.kind === 'down') {
        const pending = session.pending.get(event.button);
        if (pending?.id !== event.pressId) return;
        if (pending.releasedAt !== undefined) {
          // A short physical/accessibility press completed during admission: send a balanced click,
          // never an isolated late DOWN. Cancellation/expiry still discards it completely.
          if (fresh(pending.releasedAt)) this.send(session, { type: 'mouse_click', button: event.button, count: 1 });
        } else if (this.send(session, { type: 'mouse_down', button: event.button })) session.held.set(event.button, event.pressId);
      } else if (event.kind === 'move' || event.kind === 'scroll') {
        const setup = session.setup!;
        const scale = event.kind === 'move' ? sensitivity(setup.pointerSensitivity) : sensitivity(setup.scrollSensitivity) * (setup.naturalScroll ? 1 : -1);
        const dx = clamp(event.dx * scale); const dy = clamp(event.dy * scale);
        if (dx || dy) this.send(session, { type: event.kind === 'move' ? 'mouse_move' : 'mouse_scroll', dx, dy });
      } else if (event.kind === 'click') this.send(session, { type: 'mouse_click', button: event.button, count: event.count });
      else if (event.kind === 'navigate' || event.kind === 'arrow') {
        // Clear remotely held keys as well as this task's own holds before a plain arrow.
        // Empty modifiers alone would not clear keys retained by another remote control.
        if (event.kind === 'arrow' && !this.send(session, { type: 'release_all' })) return;
        const keys: ClientPayload[] = event.kind === 'arrow' ? [
          { type: 'keyboard_down', key: event.direction, modifiers: [], repeat: false },
          { type: 'keyboard_up', key: event.direction, modifiers: [] },
        ] : [
          { type: 'keyboard_down', key: 'control', modifiers: ['control'], repeat: false },
          { type: 'keyboard_down', key: event.direction, modifiers: ['control'], repeat: false },
          { type: 'keyboard_up', key: event.direction, modifiers: ['control'] },
        ];
        for (const payload of keys) {
          if (!this.send(session, payload)) break;
        }
        this.releaseInput(session);
      }
    } catch (error) {
      if (!session.abort.signal.aborted) this.stop(session, false, error instanceof Error ? error.message : 'Mouse connection ended.');
    } finally {
      if (event.kind === 'down' && session.pending.get(event.button)?.id === event.pressId) session.pending.delete(event.button);
      if (transient) session.busy = false;
    }
  }
}
