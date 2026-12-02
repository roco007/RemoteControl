import { describe, expect, it, vi } from 'vitest';
import type { ConnectionSnapshot } from '../networking/types';
import type { SpeechCallbacks } from './SpeechRecognizer';
import { validateVoiceCommand, VoiceController } from './VoiceController';

function setup() {
  let snapshot: ConnectionSnapshot = { status: 'connected', serverId: 'mac-a', capabilities: ['voice_commands', 'app_catalog', 'youtube_navigation'] };
  let callbacks: SpeechCallbacks | undefined;
  const speech = { available: true, start: vi.fn(async (value: SpeechCallbacks) => { callbacks = value; }), cancel: vi.fn(async () => {}) };
  const client = {
    getSnapshot: () => snapshot,
    listInstalledApps: vi.fn(async () => [{ id: 'chrome', name: 'Google Chrome' }]),
    performSystemAction: vi.fn(async () => ({ id: 'voice-id', action: 'voice_command' as const, ok: true, message: 'Shortcut sent.' })),
    resumeSystemActions: vi.fn((id: string) => {
      if (snapshot.systemAction?.id !== id || snapshot.systemAction.state !== 'unknown') return false;
      snapshot = { ...snapshot, systemAction: undefined }; return true;
    }),
  };
  const controller = new VoiceController({ client, speech, makeId: () => 'voice-id' });
  return { controller, client, speech, getCallbacks: () => callbacks!, disconnect: () => { snapshot = { status: 'disconnected' }; }, switchMac: () => { snapshot = { ...snapshot, serverId: 'mac-b' }; }, setCapabilities: (capabilities: string[]) => { snapshot = { ...snapshot, capabilities }; }, setPending: (pending: ConnectionSnapshot['systemAction']) => { snapshot = { ...snapshot, systemAction: pending }; } };
}
describe('voice execution lifecycle', () => {
  it('does not allow an untrusted command to override the voice protocol envelope', () => {
    expect(validateVoiceCommand({ intent: 'LOCK' })).toBe(true);
    expect(validateVoiceCommand({ action: 'run_command', command: 'echo example' } as never)).toBe(false);
    expect(validateVoiceCommand({ intent: 'LOCK', action: 'lock' } as never)).toBe(false);
    expect(validateVoiceCommand({ intent: 'LOCK', id: 'injected-id' } as never)).toBe(false);
    expect(validateVoiceCommand({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: 2 })).toBe(true);
    expect(validateVoiceCommand({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: '2' })).toBe(false);
    expect(validateVoiceCommand({ intent: 'MUSIC_PLAYER_CONTROL', control: 'pause' })).toBe(true);
    expect(validateVoiceCommand({ intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value: 30 })).toBe(true);
    expect(validateVoiceCommand({ intent: 'MUSIC_PLAYER_CONTROL', control: 'next', value: 30 })).toBe(false);
    expect(validateVoiceCommand({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'next' })).toBe(true);
    expect(validateVoiceCommand({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'previous' })).toBe(true);
    expect(validateVoiceCommand({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'pause' })).toBe(false);
    expect(validateVoiceCommand({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'next', value: 30 })).toBe(false);
  });
  it.each([['Next video', 'next'], ['Previous video', 'previous']])('dispatches %s as one YouTube control', async (text, control) => {
    const { controller, client } = setup();
    await controller.submit(text);
    expect(client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', 'voice-id', { intent: 'YOUTUBE_PLAYER_CONTROL', control });
    expect(controller.getSnapshot().state).toBe('success');
  });
  it.each(['Next video', 'Previous video'])('gates %s on YouTube navigation support before dispatch', async text => {
    const { controller, client, setCapabilities } = setup(); setCapabilities(['voice_commands']);
    await controller.submit(text);
    expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ state: 'failed', message: expect.stringMatching(/update.*YouTube/i) });
  });
  it.each(['Play', 'Pause', 'Next song', 'Previous song', 'Set music volume to 30 percent'])('requires Music controls support before dispatching %s', async text => {
    const { controller, client, setCapabilities } = setup(); setCapabilities(['voice_commands']);
    await controller.submit(text); expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ state: 'failed', message: expect.stringMatching(/update.*YouTube/i) });
  });
  it('dispatches Music volume as a typed player value and preserves receiver confirmation', async () => {
    const { controller, client } = setup();
    await controller.submit('Set music volume to 30 percent');
    expect(client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', 'voice-id', { intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value: 30 });
    expect(controller.getSnapshot().state).toBe('success');
  });
  it.each(['Play Blinding Lights', 'Scroll down', 'Play second video present on screen'])('gates new media command %s before the action API on older receivers', async text => {
    const { controller, client, setCapabilities } = setup(); setCapabilities(['voice_commands', 'app_catalog']);
    await controller.submit(text); expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ state: 'failed', message: expect.stringMatching(/update.*YouTube/i) });
  });
  it('still supports explicit media search on a receiver without navigation support', async () => {
    const { controller, client, setCapabilities } = setup(); setCapabilities(['voice_commands', 'app_catalog']);
    await controller.submit('Search Blinding Lights on YouTube Music');
    expect(client.performSystemAction).toHaveBeenCalledWith('voice_command', 'voice-id', { intent: 'OPEN_YOUTUBE_MUSIC', query: 'Blinding Lights' });
  });
  it('sends structured commands through the shared action API and shows receiver completion', async () => {
    const { controller, client } = setup();
    await controller.submit('Open Chrome');
    expect(client.performSystemAction).toHaveBeenCalledWith('voice_command', 'voice-id', { intent: 'OPEN_APP', appName: 'Chrome' });
    expect(controller.getSnapshot()).toMatchObject({ state: 'success', transcript: 'Open Chrome', message: 'Shortcut sent.' });
  });
  it('retains the recognized command while disconnected without queueing/replaying it', async () => {
    const { controller, client, disconnect } = setup(); disconnect();
    await controller.submit('Slide left');
    expect(controller.getSnapshot()).toMatchObject({ state: 'disconnected', transcript: 'Slide left', action: 'Control + left' });
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('sends unlock-only intent without credentials or a legacy toggle', async () => {
    const { controller, client } = setup(); await controller.submit('Unlock Mac');
    expect(client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', 'voice-id', { intent: 'UNLOCK' });
    expect(controller.getSnapshot().state).toBe('success');
  });
  it('waits for a clarification choice then executes only that listed choice', async () => {
    const { controller, client } = setup(); await controller.submit('Open Blinding Lights');
    expect(client.performSystemAction).not.toHaveBeenCalled();
    await controller.choose(2);
    expect(client.performSystemAction).toHaveBeenCalledWith('voice_command', 'voice-id', { intent: 'PLAY_YOUTUBE_MUSIC', query: 'Blinding Lights' });
  });
  it('ignores late recognition callbacks after cancellation', async () => {
    const { controller, client, getCallbacks } = setup(); await controller.listen();
    const old = getCallbacks(); controller.pause(); old.result({ text: 'Lock', final: true });
    await Promise.resolve();
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('does not execute a final result if background cancellation occurs during native cleanup', async () => {
    const { controller, client, speech, getCallbacks } = setup();
    await controller.listen();
    let finishCleanup!: () => void;
    speech.cancel.mockImplementationOnce(() => new Promise<void>(resolve => { finishCleanup = resolve; }));
    getCallbacks().result({ text: 'Lock', final: true });
    expect(controller.getSnapshot().state).toBe('processing');
    controller.pause(); finishCleanup();
    await Promise.resolve(); await Promise.resolve();
    expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot().state).toBe('idle');
  });
  it('partial and low-confidence results never execute', async () => {
    const { controller, client, getCallbacks } = setup(); await controller.listen();
    getCallbacks().result({ text: 'Lock', final: false });
    expect(client.performSystemAction).not.toHaveBeenCalled();
    getCallbacks().result({ text: 'Lock', final: true, confidence: 0.2 });
    await Promise.resolve();
    expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot().message).toContain('hear');
  });
  it('prevents a command from following an asynchronous catalog lookup to a different Mac', async () => {
    const { controller, client, switchMac } = setup();
    let resolve!: (apps: { id: string; name: string }[]) => void;
    client.listInstalledApps.mockImplementation(() => new Promise(done => { resolve = done; }));
    const pending = controller.submit('Open Chrome'); switchMac(); resolve([{ id: 'chrome', name: 'Google Chrome' }]); await pending;
    expect(client.performSystemAction).not.toHaveBeenCalled();
    expect(controller.getSnapshot().state).toBe('disconnected');
  });
  it('does not dispatch twice while an execution is pending', async () => {
    const { controller, client } = setup();
    let resolve!: (result: { id: string; action: 'voice_command'; ok: boolean; message: string }) => void;
    client.performSystemAction.mockImplementation(() => new Promise(done => { resolve = done; }));
    const first = controller.submit('Pause'); await controller.submit('Pause');
    expect(client.performSystemAction).toHaveBeenCalledTimes(1);
    resolve({ id: 'voice-id', action: 'voice_command', ok: true, message: 'Sent.' }); await first;
  });
  it('shows permission and dispatch errors without claiming success', async () => {
    const { controller, client, speech } = setup();
    speech.start.mockRejectedValueOnce(Error('Microphone permission denied.'));
    await controller.listen(); expect(controller.getSnapshot()).toMatchObject({ state: 'failed', message: 'Microphone permission denied.' });
    client.performSystemAction.mockRejectedValueOnce(Error('Completion unknown. Check the Mac before retrying.'));
    await controller.submit('Pause');
    expect(controller.getSnapshot()).toMatchObject({ state: 'failed', message: 'Completion unknown. Check the Mac before retrying.' });
    expect(client.performSystemAction).toHaveBeenCalledTimes(1);
  });
  it('clears an uncertain voice operation without replaying it or accepting a late success', async () => {
    const { controller, client, setPending } = setup();
    let resolve!: (result: { id: string; action: 'voice_command'; ok: boolean; message: string }) => void;
    client.performSystemAction.mockImplementation(() => new Promise(done => { resolve = done; }));
    const request = controller.submit('Pause');
    setPending({ id: 'voice-id', action: 'voice_command', state: 'unknown', message: 'Receiver restarted.' });
    expect(controller.abandonPending('voice-id')).toBe(true);
    expect(controller.getSnapshot().state).toBe('failed');
    expect(controller.getSnapshot().message).toMatch(/unknown|uncertain/i);
    expect(client.performSystemAction).toHaveBeenCalledTimes(1);
    resolve({ id: 'voice-id', action: 'voice_command', ok: true, message: 'Late reply.' }); await request;
    expect(controller.getSnapshot().state).toBe('failed');
  });
  it('can clear a voice operation after remount but never a running, stale or other feature operation', () => {
    const { controller, client, setPending } = setup();
    setPending({ id: 'voice-previous', action: 'voice_command', state: 'unknown', message: 'Unconfirmed.' });
    expect(controller.abandonPending('voice-previous')).toBe(true);
    for (const pending of [
      { id: 'voice-running', action: 'voice_command' as const, state: 'running' as const, message: 'Running.' },
      { id: 'sound-1', action: 'voice_command' as const, state: 'unknown' as const, message: 'Unconfirmed playback.' },
      { id: 'nfc-1', action: 'open_url' as const, state: 'unknown' as const, message: 'Unconfirmed.' },
    ]) { setPending(pending); expect(controller.abandonPending(pending.id)).toBe(false); }
    setPending({ id: 'voice-current', action: 'voice_command', state: 'unknown', message: 'Unconfirmed.' });
    expect(controller.abandonPending('voice-old')).toBe(false);
    expect(client.resumeSystemActions).toHaveBeenCalledTimes(1);
  });
});
