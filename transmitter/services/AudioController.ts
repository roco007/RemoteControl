import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ConnectionSnapshot } from '../networking/types';
import type { AudioAction } from '../../shared/protocol';
export type { AudioAction } from '../../shared/protocol';

export type AudioClient = Pick<ConnectionManager, 'getSnapshot' | 'performSystemAction'>;
export interface AudioState { busy: boolean; volume?: number; muted?: boolean; message: string; error: string }
let nextOperation = 0;
const sessionKey = (connection: ConnectionSnapshot) => connection.status === 'connected' ? `${connection.serverId ?? ''}/${connection.transport ?? ''}` : '';

/** UI state only. Delivery, deduplication and uncertain outcomes belong to the shared client. */
export class AudioController {
  private state: AudioState = { busy: false, message: '', error: '' };
  private session: string;
  private generation = 0;

  constructor(private client: AudioClient, private changed: () => void) { this.session = sessionKey(client.getSnapshot()); }
  getSnapshot = (): AudioState => this.state;
  private update(patch: Partial<AudioState>) { this.state = { ...this.state, ...patch }; this.changed(); }

  connectionChanged = (): void => {
    const next = sessionKey(this.client.getSnapshot());
    if (next === this.session) return;
    this.session = next;
    this.reset();
  };
  reset = (): void => {
    ++this.generation;
    this.update({ busy: false, volume: undefined, muted: undefined, message: '', error: '' });
  };
  invalidateLevels = (): void => { this.update({ volume: undefined, muted: undefined }); };
  run = (action: AudioAction): Promise<void> => this.execute(action);
  playPause = (): Promise<void> => this.execute('voice_command');

  private async execute(action: AudioAction | 'voice_command'): Promise<void> {
    if (this.state.busy) return;
    const connection = this.client.getSnapshot();
    if (connection.status !== 'connected') { this.update({ error: 'Connect to your Mac to use sound controls.' }); return; }
    if (!connection.capabilities?.includes(action === 'voice_command' ? 'voice_commands' : 'audio_state')) {
      this.update({ error: 'Update the Mac receiver to use these sound controls.' }); return;
    }
    if (connection.systemAction) {
      this.update({ error: connection.systemAction.state === 'unknown' ? 'Another action has an unknown outcome. Resolve it before sending sound controls.' : 'Another action is in progress. Try again when it finishes.' }); return;
    }
    const generation = ++this.generation;
    const session = sessionKey(connection);
    this.update({ busy: true, message: '', error: '' });
    try {
      const reply = await this.client.performSystemAction(action, `sound-${Date.now()}-${++nextOperation}`,
        action === 'voice_command' ? { intent: 'MEDIA_PLAY_PAUSE' } : undefined);
      if (generation !== this.generation || session !== sessionKey(this.client.getSnapshot())) return;
      if (!reply.ok) { this.update({ volume: undefined, muted: undefined, error: reply.message || 'The Mac could not complete the sound action.' }); return; }
      if (reply.volume !== undefined && reply.muted !== undefined) this.update({ volume: reply.volume, muted: reply.muted });
      this.update({ message: reply.message || (action === 'voice_command' ? 'Play / pause sent.' : 'Mac sound updated.') });
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({ volume: undefined, muted: undefined, error: error instanceof Error ? error.message : 'The sound action could not be confirmed.' });
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }
}
