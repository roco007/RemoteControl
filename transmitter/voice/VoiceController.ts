import { isMessage, isYouTubeNavigationIntent, PROTOCOL, type VoiceCommandRequest } from '../../shared/protocol';
import type { ConnectionManager } from '../networking/ConnectionManager';
import { interpretCommand, type CommandChoice } from './CommandInterpreter';
import type { SpeechRecognizer } from './SpeechRecognizer';

export type VoiceState = 'idle' | 'listening' | 'processing' | 'recognized' | 'executing' | 'success' | 'failed' | 'disconnected';
export interface VoiceSnapshot {
  state: VoiceState; transcript: string; action?: string; message: string; choices?: CommandChoice[];
}
interface Options {
  client: Pick<ConnectionManager, 'getSnapshot' | 'listInstalledApps' | 'performSystemAction' | 'resumeSystemActions'>;
  speech: SpeechRecognizer;
  makeId(): string;
}
export function validateVoiceCommand(command: unknown): command is VoiceCommandRequest {
  if (!command || typeof command !== 'object' || Array.isArray(command) ||
      Object.keys(command).some(key => !['intent', 'appName', 'query', 'direction', 'ordinal', 'control', 'value'].includes(key))) return false;
  return isMessage({ ...command, v: PROTOCOL.version, type: 'system_action', seq: 0, timestamp: 0,
    action: 'voice_command', id: 'voice-validation' });
}

/** Interprets locally and uses the one shared ConnectionManager for every execution. */
export class VoiceController {
  private snapshot: VoiceSnapshot = { state: 'idle', transcript: '', message: 'Tap the microphone or type a command.' };
  private listeners = new Set<() => void>();
  private generation = 0;
  private disposed = false;
  private targetServerId?: string;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private options: Options) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(update: Partial<VoiceSnapshot>) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...update }; this.listeners.forEach(listener => listener());
  }
  private get busy() { return ['listening', 'processing', 'executing'].includes(this.snapshot.state); }
  private current(generation: number) { return !this.disposed && generation === this.generation; }
  private cancelSpeech() {
    clearTimeout(this.timer); this.timer = undefined;
    return this.options.speech.cancel().catch(() => {});
  }
  async listen() {
    if (this.disposed || this.busy) return;
    const generation = ++this.generation;
    const serverId = this.options.client.getSnapshot().serverId;
    this.publish({ state: 'listening', transcript: '', action: undefined, choices: undefined, message: 'Listening…' });
    const fail = (message: string) => {
      if (!this.current(generation) || this.snapshot.state !== 'listening') return;
      ++this.generation; void this.cancelSpeech(); this.publish({ state: 'failed', message });
    };
    this.timer = setTimeout(() => fail('Listening timed out. Tap the microphone to try again.'), 30_000);
    try {
      await this.options.speech.start({
        error: fail,
        result: result => {
          if (!this.current(generation) || this.snapshot.state !== 'listening') return;
          this.publish({ transcript: result.text.slice(0, 320) });
          if (!result.final) return;
          if (result.confidence !== undefined && result.confidence >= 0 && result.confidence < 0.6) {
            fail("I couldn't hear that clearly. Please try again or type the command."); return;
          }
          this.publish({ state: 'processing', message: 'Understanding command…' });
          void this.cancelSpeech().then(() => this.process(result.text, generation, serverId));
        },
      });
    } catch (error) { fail(error instanceof Error ? error.message : 'Speech recognition could not start.'); }
  }
  async submit(text: string) {
    if (this.disposed || this.busy) return;
    const generation = ++this.generation;
    return this.process(text, generation, this.options.client.getSnapshot().serverId);
  }
  private async process(text: string, generation: number, serverId?: string) {
    if (!this.current(generation)) return;
    this.targetServerId = serverId;
    this.publish({ state: 'processing', transcript: text.slice(0, 320), action: undefined, choices: undefined, message: 'Understanding command…' });
    let apps: string[] = [];
    const connection = this.options.client.getSnapshot();
    // Only a bare, potentially ambiguous app request needs the installed catalog.
    const initial = interpretCommand(text);
    if (initial.kind === 'clarification' && connection.status === 'connected' && connection.capabilities?.includes('app_catalog')) {
      try { apps = (await this.options.client.listInstalledApps()).map(app => app.name); }
      catch { /* The user can explicitly choose an app if catalog loading fails. */ }
    }
    if (!this.current(generation)) return;
    const result = interpretCommand(text, apps);
    if (result.kind === 'response') {
      this.publish({ state: 'failed', message: result.message }); return;
    }
    if (result.kind === 'clarification') {
      this.publish({ state: 'recognized', choices: result.choices, message: result.message }); return;
    }
    this.publish({ state: 'recognized', action: result.label, message: 'Command recognized.' });
    await this.execute(result, generation, serverId);
  }
  async choose(index: number) {
    if (this.disposed || this.busy || !Number.isInteger(index)) return;
    const choice = this.snapshot.choices?.[index];
    if (!choice) return;
    const generation = ++this.generation;
    this.publish({ action: choice.label, choices: undefined });
    await this.execute(choice, generation, this.targetServerId);
  }
  private async execute(choice: CommandChoice, generation: number, serverId?: string) {
    if (!this.current(generation)) return;
    if (!validateVoiceCommand(choice.command)) { this.publish({ state: 'failed', message: 'That command is not supported.' }); return; }
    const connection = this.options.client.getSnapshot();
    if (connection.status !== 'connected' || (serverId && connection.serverId !== serverId)) {
      this.publish({ state: 'disconnected', message: 'Connection unavailable or changed. Connect to your Mac, then repeat the command.' }); return;
    }
    if (!connection.capabilities?.includes('voice_commands')) {
      this.publish({ state: 'failed', message: 'Update the Mac receiver to support Voice Control.' }); return;
    }
    if (isYouTubeNavigationIntent(choice.command.intent) && !connection.capabilities.includes('youtube_navigation')) {
      this.publish({ state: 'failed', message: 'Update the Mac receiver to support YouTube playback and result navigation.' }); return;
    }
    this.publish({ state: 'executing', message: 'Waiting for the Mac…' });
    try {
      const result = await this.options.client.performSystemAction('voice_command', this.options.makeId(), choice.command);
      if (!this.current(generation)) return;
      this.publish({ state: result.ok ? 'success' : 'failed', message: result.message ?? (result.ok ? 'Command executed.' : 'The Mac could not execute that command.') });
    } catch (error) {
      if (this.current(generation)) this.publish({ state: 'failed', message: error instanceof Error ? error.message : 'Command failed. Check the Mac before trying again.' });
    }
  }
  pause() {
    if (this.snapshot.state !== 'listening' && this.snapshot.state !== 'processing') return;
    ++this.generation; void this.cancelSpeech(); this.publish({ state: 'idle', message: 'Listening canceled. Tap to start again.' });
  }
  /** Explicit recovery only: release the shared unknown action, never send it again. */
  abandonPending(id: string): boolean {
    if (this.disposed) return false;
    const pending = this.options.client.getSnapshot().systemAction;
    if (!pending || pending.id !== id || pending.action !== 'voice_command' || pending.state !== 'unknown' || !id.startsWith('voice-')) return false;
    if (!this.options.client.resumeSystemActions(id)) return false;
    ++this.generation;
    void this.cancelSpeech();
    this.publish({ state: 'failed', choices: undefined, message: 'The previous outcome remains unknown. The uncertain command was cleared without repeating it.' });
    return true;
  }
  dispose() {
    this.disposed = true; ++this.generation; void this.cancelSpeech(); this.listeners.clear();
  }
}
