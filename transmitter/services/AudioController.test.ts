import { describe, expect, it } from 'vitest';
import type { ConnectionSnapshot, SystemActionCompletion } from '../networking/types';
import { SystemActionDispatchError } from '../networking/types';
import { AudioController, type AudioClient } from './AudioController';

function setup() {
  let connection: ConnectionSnapshot = { status: 'connected', serverId: 'mac-a', transport: 'wifi', capabilities: ['audio_state', 'voice_commands', 'action_completion'] };
  const calls: { action: string; id: string; parameters?: unknown }[] = [];
  const pending: { resolve: (value: SystemActionCompletion) => void; reject: (error: Error) => void }[] = [];
  const client: AudioClient = {
    getSnapshot: () => connection,
    performSystemAction: (action, id, parameters) => {
      calls.push({ action, id, parameters });
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  };
  const controller = new AudioController(client, () => {});
  const finish = (value: Partial<SystemActionCompletion> = {}) => {
    const call = calls[calls.length - 1]!;
    pending.shift()!.resolve({ id: call.id, action: call.action as SystemActionCompletion['action'], ok: true, volume: 42, muted: false, ...value });
  };
  return { controller, calls, pending, finish, connect(next: ConnectionSnapshot) { connection = next; controller.connectionChanged(); } };
}

describe('audio controls over the shared action path', () => {
  it('shows only the volume and mute state confirmed by the receiver', async () => {
    const { controller, calls, finish } = setup();
    const request = controller.run('audio_volume_up');
    expect(controller.getSnapshot().busy).toBe(true);
    expect(controller.getSnapshot().volume).toBeUndefined();
    expect(calls.map(call => call.action)).toEqual(['audio_volume_up']);
    finish({ volume: 67, muted: true });
    await request;
    expect(controller.getSnapshot()).toMatchObject({ busy: false, volume: 67, muted: true, error: '' });
  });

  it('blocks overlapping input and does not automatically replay an uncertain action', async () => {
    const { controller, calls, pending } = setup();
    const request = controller.run('audio_mute_toggle');
    await controller.run('audio_mute_toggle');
    expect(calls).toHaveLength(1);
    pending.shift()!.reject(new SystemActionDispatchError('unknown', 'Completion is unknown.'));
    await request;
    expect(controller.getSnapshot().error).toMatch(/unknown/i);
    expect(controller.getSnapshot().volume).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it('clears stale volume and ignores a reply from the previous Mac/session', async () => {
    const { controller, finish, connect } = setup();
    const initial = controller.run('audio_status'); finish(); await initial;
    const changing = controller.run('audio_volume_down');
    connect({ status: 'connected', serverId: 'mac-b', transport: 'bluetooth', capabilities: ['audio_state'] });
    expect(controller.getSnapshot().volume).toBeUndefined();
    finish({ volume: 99 }); await changing;
    expect(controller.getSnapshot().volume).toBeUndefined();
  });

  it.each([
    { status: 'disconnected' as const },
    { status: 'connected' as const, capabilities: [] },
    { status: 'connected' as const, capabilities: ['audio_state'], systemAction: { id: 'nfc-1', action: 'open_url' as const, state: 'unknown' as const, message: 'Action outcome unknown.' } },
  ])('does not send while unavailable or another shared action is pending: %j', async connection => {
    const { controller, calls, connect } = setup(); connect(connection);
    await controller.run('audio_volume_up');
    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().error).not.toBe('');
  });

  it('sends play/pause as the allowlisted voice media action', async () => {
    const { controller, calls, finish } = setup();
    const request = controller.playPause();
    expect(calls[0]).toMatchObject({ action: 'voice_command', parameters: { intent: 'MEDIA_PLAY_PAUSE' } });
    finish({ volume: undefined, muted: undefined }); await request;
    expect(controller.getSnapshot().busy).toBe(false);
  });

  it('reports receiver failures without replacing known volume with invented values', async () => {
    const { controller, finish } = setup();
    const initial = controller.run('audio_status'); finish(); await initial;
    const request = controller.run('audio_mute_toggle'); finish({ ok: false, message: 'Output device does not support volume.', volume: undefined, muted: undefined }); await request;
    expect(controller.getSnapshot()).toMatchObject({ volume: undefined, muted: undefined, error: 'Output device does not support volume.' });
  });
});
