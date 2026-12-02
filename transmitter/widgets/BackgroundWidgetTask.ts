import type { ConnectionConfiguration, ConnectionManager } from '../networking/ConnectionManager';
import type { ControlWidgetAction, ControlWidgetOutcome } from '../modules/control-widgets';
import { SystemActionDispatchError } from '../networking/types';
import { interpretCommand, type Interpretation } from '../voice/CommandInterpreter';
import { validateVoiceCommand } from '../voice/VoiceController';
import { isYouTubeNavigationIntent } from '../../shared/protocol';
export interface BackgroundWidgetDependencies {
  loadConnection(): Promise<ConnectionConfiguration>;
  acquire(owner: string, signal: AbortSignal): Promise<() => Promise<void>>;
  /** Returns an assertion bound to the prepared target; a foreground settings change invalidates the tap. */
  prepareConnection(configuration: ConnectionConfiguration, signal: AbortSignal): Promise<() => void>;
  client: Pick<ConnectionManager, 'configurationRevision' | 'getSnapshot' | 'performSystemAction' | 'send' | 'listInstalledApps'>;
  isActionActive(operationId: string): Promise<boolean>;
  /** A locked panel must still own its exact visible native host; generic widget liveness is insufficient. */
  isLockScreenVoiceActionActive?(operationId: string, hostId: string): Promise<boolean>;
  complete(operationId: string, outcome: ControlWidgetOutcome): Promise<void>;
}
const audioActions = { volume_up: 'audio_volume_up', volume_down: 'audio_volume_down', mute: 'audio_mute_toggle', refresh: 'audio_status' } as const;
const actions = new Set<ControlWidgetAction>(['volume_up', 'volume_down', 'mute', 'play_pause', 'refresh', 'brightness_up', 'brightness_down']);
const safeId = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 48 && !/[^-_a-zA-Z0-9]/.test(value);
const deadlines = new WeakMap<AbortSignal, number>();
const ended = () => Error('The widget action ended or timed out.');

/** Check the clock as well as the timer: Android can suspend the JS thread. */
export function assertWidgetTaskActive(signal: AbortSignal): void {
  if (signal.aborted || Date.now() >= (deadlines.get(signal) ?? Infinity)) throw ended();
}

async function abortable<T>(work: () => Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => Promise<void>): Promise<T> {
  assertWidgetTaskActive(signal);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const abort = () => { if (!settled) { settled = true; cleanup(); reject(ended()); } };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { assertWidgetTaskActive(signal); return work(); }).then(value => {
      if (settled || signal.aborted || Date.now() >= (deadlines.get(signal) ?? Infinity)) {
        if (disposeLate) void disposeLate(value).catch(() => {});
        if (!settled) { settled = true; cleanup(); reject(ended()); }
        return;
      }
      settled = true; cleanup(); resolve(value);
    }, error => { if (!settled) { settled = true; cleanup(); reject(error); } });
  });
}

async function bounded(work: () => Promise<unknown>, timeout: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(ended()), timeout); })]); }
  finally { clearTimeout(timer); }
}

/** One bounded launcher tap. The shared manager owns authentication, failover, and unknown-result recovery. */
export class BackgroundWidgetTask {
  private seen = new Map<string, number>();
  private running = new Map<string, AbortController>();
  constructor(private deps: BackgroundWidgetDependencies) {}
  runVoice(data: unknown): Promise<void> { return this.runOperation(data, 'widgetVoice'); }
  runLockScreenVoice(data: unknown): Promise<void> { return this.runOperation(data, 'lockScreenVoice'); }
  run(data: unknown): Promise<void> { return this.runOperation(data, 'sound'); }
  cancel(operationId: string): void {
    if (!safeId(operationId)) return;
    this.running.get(operationId)?.abort();
    // A native deadline event can arrive before the headless callback itself.
    this.seen.set(operationId, Date.now() + 90_000);
  }
  private report(operationId: string, outcome: ControlWidgetOutcome): Promise<void> {
    // Native may already have expired. Resolve the JS task; never ask RN to retry.
    return bounded(() => this.deps.complete(operationId, outcome), 1_000).catch(() => {});
  }
  private async runOperation(data: unknown, source: 'sound' | 'widgetVoice' | 'lockScreenVoice'): Promise<void> {
    const voice = source !== 'sound';
    const lockScreenVoice = source === 'lockScreenVoice';
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const input = data as Record<string, unknown>;
    if (!safeId(input.operationId)) return;
    const operationId = input.operationId;
    const now = Date.now();
    for (const [id, expiry] of this.seen) if (expiry <= now && !this.running.has(id)) this.seen.delete(id);
    if (this.seen.has(operationId)) return;
    if (this.seen.size >= 256) { await this.report(operationId, { ok: false, message: 'Too many widget actions. Wait a minute before trying again.' }); return; }
    this.seen.set(operationId, now + 90_000);
    const ownerValid = lockScreenVoice
      ? safeId(input.hostId) && Object.keys(input).every(key => ['operationId', 'hostId', 'transcript', 'confidence', 'deadlineAt'].includes(key))
      : !('hostId' in input) && !('source' in input) &&
        Number.isInteger(input.widgetId) && (input.widgetId as number) > 0 && (input.widgetId as number) <= 2_147_483_647;
    if (!ownerValid ||
        (voice ? typeof input.transcript !== 'string' || input.transcript.length > 320 : !actions.has(input.action as ControlWidgetAction)) ||
        typeof input.deadlineAt !== 'number' || !Number.isFinite(input.deadlineAt) || (lockScreenVoice && !Number.isSafeInteger(input.deadlineAt)) ||
        input.deadlineAt > now + (voice ? 95_000 : 65_000)) {
      await this.report(operationId, { ok: false, message: lockScreenVoice
        ? 'This lock-screen voice request is invalid or expired. Reopen Voice controls.'
        : 'Invalid widget action. Remove and add this widget again.' }); return;
    }
    const deadline = Math.min(now + 50_000, input.deadlineAt - 10_000);
    if (deadline <= now) { await this.report(operationId, { ok: false, message: 'The widget action timed out before it could start.' }); return; }
    if (this.running.size) { await this.report(operationId, { ok: false, message: 'Another widget action is still running. Wait for it to finish.' }); return; }
    let interpretation: Interpretation | undefined;
    if (voice) {
      if (input.confidence !== undefined && (typeof input.confidence !== 'number' || !Number.isFinite(input.confidence) || input.confidence < 0.6 || input.confidence > 1)) {
        await this.report(operationId, { ok: false, message: "I couldn't hear that clearly. Tap the voice icon and say the command again." }); return;
      }
      interpretation = interpretCommand(input.transcript as string);
      if (interpretation.kind === 'response') { await this.report(operationId, { ok: false, message: interpretation.message }); return; }
    }
    const action = input.action as ControlWidgetAction;
    const abort = new AbortController(); const signal = abort.signal;
    deadlines.set(signal, deadline); this.running.set(operationId, abort);
    const timer = setTimeout(() => abort.abort(), deadline - now);
    let release: (() => Promise<void>) | undefined;
    let submitted = false;
    let outcome: ControlWidgetOutcome = { ok: false, message: 'The widget action did not finish.' };
    const initialRevision = this.deps.client.configurationRevision;
    const assertNativeActive = async () => {
      const active = await abortable(async () => lockScreenVoice
        ? await this.deps.isLockScreenVoiceActionActive?.(operationId, input.hostId as string) === true
        : await this.deps.isActionActive(operationId), signal);
      assertWidgetTaskActive(signal);
      if (active !== true) throw ended();
    };
    try {
      // Native cancellation may precede the JS listener during a cold start.
      await assertNativeActive();
      const config = await abortable(() => this.deps.loadConnection(), signal);
      if (lockScreenVoice) await assertNativeActive();
      release = await abortable(() => this.deps.acquire(operationId, signal), signal, lateRelease => lateRelease());
      if (lockScreenVoice) await assertNativeActive();
      const assertTarget = await abortable(() => {
        if (this.deps.client.configurationRevision !== initialRevision) throw Error('The Mac connection changed. This widget action was canceled.');
        return this.deps.prepareConnection(config, signal);
      }, signal);
      await assertNativeActive();
      assertWidgetTaskActive(signal);
      assertTarget();
      const snapshot = this.deps.client.getSnapshot();
      if (snapshot.status === 'authentication_required') throw Error('Open Remote Mac and pair with your Mac before using this widget.');
      if (snapshot.status === 'permission_required') throw Error('Allow Accessibility access for the Mac receiver, then try again.');
      if (snapshot.status !== 'connected') throw Error('The Mac is not connected. Check the saved connection in Remote Mac.');
      if (snapshot.systemAction) throw Error(snapshot.systemAction.state === 'unknown'
        ? 'Another action has an unknown outcome. Open Remote Mac to resolve it before using this widget.'
        : 'Another action is in progress. Try again when it finishes.');
      const brightness = !voice && (action === 'brightness_up' || action === 'brightness_down');
      const capability = voice || action === 'play_pause' ? 'voice_commands' : brightness ? 'system_adjust' : 'audio_state';
      if (!snapshot.capabilities?.includes(capability)) throw Error('Update the Mac receiver to use this widget control.');
      assertWidgetTaskActive(signal);
      assertTarget();
      if (voice && interpretation) {
        if (interpretation.kind === 'clarification' && snapshot.capabilities?.includes('app_catalog')) {
          try {
            const apps = await abortable(() => this.deps.client.listInstalledApps(), signal);
            interpretation = interpretCommand(input.transcript as string, apps.map(app => app.name));
          } catch { /* Ambiguous speech remains ambiguous if a read-only catalog lookup fails. */ }
          await assertNativeActive();
        }
        assertWidgetTaskActive(signal); assertTarget();
        if (interpretation.kind !== 'command') throw Error('Please say "open app", "play song", or "open video", followed by its name.');
        if (!validateVoiceCommand(interpretation.command)) throw Error('That voice command is not supported. Please rephrase it.');
        const command = interpretation.command;
        if (isYouTubeNavigationIntent(command.intent) && !this.deps.client.getSnapshot().capabilities?.includes('youtube_navigation')) {
          throw Error('Update the Mac receiver to support YouTube playback and result navigation.');
        }
        const reply = await abortable(async () => {
          await assertNativeActive();
          assertWidgetTaskActive(signal);
          assertTarget();
          const current = this.deps.client.getSnapshot();
          if (current.status !== 'connected' || current.serverId !== snapshot.serverId) throw Error('The Mac connection changed. This voice command was canceled.');
          submitted = true;
          return this.deps.client.performSystemAction('voice_command', `voice-widget-${operationId}`, command);
        }, signal);
        outcome = { ok: reply.ok, message: reply.message || (reply.ok ? 'Command executed.' : 'The Mac could not execute that command.') };
      } else if (action === 'brightness_up' || action === 'brightness_down') {
        await assertNativeActive();
        assertWidgetTaskActive(signal); assertTarget();
        submitted = true;
        const sent = this.deps.client.send({ type: 'system_adjust', control: 'brightness', steps: action === 'brightness_up' ? 4 : -4 });
        outcome = sent ? { ok: true, message: 'Brightness shortcut sent. Brightness level is unavailable.' }
          : { ok: false, message: 'Brightness could not be confirmed. Check your Mac before trying again.' };
      } else {
        const requestId = `sound-widget-${operationId}`;
        const reply = await abortable(async () => {
          await assertNativeActive();
          assertWidgetTaskActive(signal);
          assertTarget();
          submitted = true;
          return this.deps.client.performSystemAction(action === 'play_pause' ? 'voice_command' : audioActions[action], requestId,
            action === 'play_pause' ? { intent: 'MEDIA_PLAY_PAUSE' } : undefined);
        }, signal);
        outcome = { ok: reply.ok, message: reply.message || (reply.ok ? action === 'play_pause' ? 'Play / pause sent.' : 'Mac sound updated.' : 'The Mac could not complete this action.') };
        if (action !== 'play_pause' && typeof reply.volume === 'number' && Number.isFinite(reply.volume) && reply.volume >= 0 && reply.volume <= 100 && typeof reply.muted === 'boolean') {
          outcome.volume = reply.volume; outcome.muted = reply.muted;
        }
      }
    } catch (error) {
      const unknown = submitted && !(error instanceof SystemActionDispatchError && error.delivery === 'not_sent');
      outcome = { ok: false, message: unknown
        ? 'The action outcome is unknown. Open Remote Mac to check it before trying again.'
        : error instanceof Error ? error.message : 'The widget action could not be completed.' };
    } finally {
      clearTimeout(timer); abort.abort();
      try { if (release) await bounded(release, 8_000); }
      catch { outcome.message += ' Connection cleanup is delayed.'; }
      this.running.delete(operationId);
      await this.report(operationId, outcome);
    }
  }
}
