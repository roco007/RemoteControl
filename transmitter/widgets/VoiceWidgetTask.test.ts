import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackgroundWidgetTask, type BackgroundWidgetDependencies } from './BackgroundWidgetTask';
import type { ConnectionSnapshot } from '../networking/types';
import { SystemActionDispatchError } from '../networking/types';

function fixture(text = 'Open Chrome') {
  let snapshot: ConnectionSnapshot = { status: 'connected', serverId: 'mac', capabilities: ['voice_commands', 'app_catalog', 'audio_state', 'youtube_navigation'] };
  const release = vi.fn(async () => {});
  const assertTarget = vi.fn(() => {});
  const client = {
    configurationRevision: 0,
    getSnapshot: () => snapshot, send: vi.fn(() => true),
    listInstalledApps: vi.fn(async () => [{ id: 'chrome', name: 'Google Chrome' }, { id: 'new-app', name: 'My New App' }]),
    performSystemAction: vi.fn<BackgroundWidgetDependencies['client']['performSystemAction']>(async (action, id) => ({ action, id, ok: true, message: 'Command executed.' })),
  };
  const deps: BackgroundWidgetDependencies = {
    loadConnection: vi.fn(async () => ({ mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } })),
    acquire: vi.fn(async () => release), prepareConnection: vi.fn(async () => assertTarget), client, complete: vi.fn(async () => {}),
    isActionActive: vi.fn(async () => true),
    isLockScreenVoiceActionActive: vi.fn(async () => true),
  };
  const input = { operationId: '3a895c82-abcd-4265-88bc-c0e980cb1ad1', widgetId: 8, transcript: text, confidence: 0.9, deadlineAt: Date.now() + 90_000 };
  return { deps, release, assertTarget, client, input, task: new BackgroundWidgetTask(deps), connection: (value: Partial<ConnectionSnapshot>) => { snapshot = { ...snapshot, ...value }; } };
}
afterEach(() => vi.useRealTimers());
describe('voice launcher execution without a React screen', () => {
  it.each([
    ['Open Chrome', { intent: 'OPEN_APP', appName: 'Chrome' }],
    ['Open My New App', { intent: 'OPEN_APP', appName: 'My New App' }],
    ['Launch Spotify', { intent: 'OPEN_APP', appName: 'Spotify' }],
    ['Open Interstellar trailer', { intent: 'PLAY_YOUTUBE_VIDEO', query: 'Interstellar trailer' }],
    ['Play Blinding Lights', { intent: 'PLAY_YOUTUBE_MUSIC', query: 'Blinding Lights' }],
    ['Search video Interstellar trailer', { intent: 'OPEN_YOUTUBE_VIDEO', query: 'Interstellar trailer' }],
    ['Search Blinding Lights on YouTube Music', { intent: 'OPEN_YOUTUBE_MUSIC', query: 'Blinding Lights' }],
    ['Scroll down', { intent: 'MEDIA_SCROLL', direction: 'down' }],
    ['Play the second video present on screen', { intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: 2 }],
    ['Slide left', { intent: 'KEYBOARD_SHORTCUT', direction: 'left' }],
    ['Go right', { intent: 'KEYBOARD_SHORTCUT', direction: 'right' }],
    ['Move up', { intent: 'KEYBOARD_SHORTCUT', direction: 'up' }],
    ['Slide down', { intent: 'KEYBOARD_SHORTCUT', direction: 'down' }],
    ['Play', { intent: 'MUSIC_PLAYER_CONTROL', control: 'play' }],
    ['Pause', { intent: 'MUSIC_PLAYER_CONTROL', control: 'pause' }],
    ['Next song', { intent: 'MUSIC_PLAYER_CONTROL', control: 'next' }],
    ['Previous song', { intent: 'MUSIC_PLAYER_CONTROL', control: 'previous' }],
    ['Next video', { intent: 'YOUTUBE_PLAYER_CONTROL', control: 'next' }],
    ['Previous video', { intent: 'YOUTUBE_PLAYER_CONTROL', control: 'previous' }],
    ['Set music volume to 30 percent', { intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value: 30 }],
    ['Lock my Mac', { intent: 'LOCK' }],
    ['Unlock my Mac', { intent: 'UNLOCK' }],
  ])('maps %s to one strictly structured receiver intent', async (text, command) => {
    const f = fixture(text); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', `voice-widget-${f.input.operationId}`, command);
    expect(f.client.send).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.acquire).toHaveBeenCalledWith(f.input.operationId, expect.any(AbortSignal));
    expect(f.deps.complete).toHaveBeenCalledExactlyOnceWith(f.input.operationId, { ok: true, message: 'Command executed.' });
  });
  it('uses the current read-only Mac catalog only when an app name needs disambiguation', async () => {
    const f = fixture(); await f.task.runVoice(f.input); expect(f.client.listInstalledApps).toHaveBeenCalledOnce();
    const explicit = fixture('Open app A Newly Installed App'); await explicit.task.runVoice(explicit.input);
    expect(explicit.client.listInstalledApps).not.toHaveBeenCalled();
    expect(explicit.client.performSystemAction).toHaveBeenCalledWith('voice_command', expect.any(String), { intent: 'OPEN_APP', appName: 'A Newly Installed App' });
  });
  it.each(['Open Blinding Lights', 'Open Code'])('asks the user to rephrase ambiguous text instead of choosing a default: %s', async text => {
    const f = fixture(text); f.client.listInstalledApps.mockResolvedValue([{ id: 'one', name: 'Visual Studio Code' }, { id: 'two', name: 'Code Editor' }]);
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/say.*app.*song.*video/i) });
  });
  it.each(['Run rm -rf /', 'Open Chrome then lock Mac', 'Do not lock Mac', 'Open $(whoami)', 'Open Chrome; shutdown', ''])('never executes rejected speech: %s', async text => {
    const f = fixture(text); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.deps.acquire).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.any(String) });
  });
  it.each([0, 0.2, 0.59, -1, 1.1, NaN])('rejects low or malformed confidence %s before connecting', async confidence => {
    const f = fixture(); await f.task.runVoice({ ...f.input, confidence });
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/clearly|confidence/i) });
  });
  it('accepts platforms that omit confidence without fabricating a confidence value', async () => {
    const f = fixture('Lock'); await f.task.runVoice({ ...f.input, confidence: undefined }); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('uses the same 0.6 confidence threshold as foreground voice control', async () => {
    const f = fixture('Lock'); await f.task.runVoice({ ...f.input, confidence: 0.6 }); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it.each(['disconnected', 'authentication_required', 'permission_required'] as const)('reports %s and releases without executing', async status => {
    const f = fixture('Lock'); f.connection({ status }); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.any(String) });
  });
  it('cannot bypass an earlier unknown command', async () => {
    const f = fixture('Lock'); f.connection({ systemAction: { id: 'prior', action: 'voice_command', state: 'unknown', message: 'Unconfirmed' } });
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it.each(['Play Blinding Lights', 'Scroll down', 'Play second video', 'Next video', 'Previous video'])('fails before dispatching new media command %s to an older receiver', async text => {
    const f = fixture(text); f.connection({ capabilities: ['voice_commands', 'app_catalog'] }); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/update.*YouTube/i) });
  });
  it.each(['Play', 'Pause', 'Next song', 'Previous song', 'Volume up'])('requires Music control capability for widget command %s', async text => {
    const f = fixture(text); f.connection({ capabilities: ['voice_commands'] }); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/update.*YouTube/i) });
  });
  it('does not guess when the installed app catalog is unavailable', async () => {
    const f = fixture(); f.client.listInstalledApps.mockRejectedValue(Error('Catalog unavailable'));
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/say.*app.*song.*video/i) });
  });
  it('cancels a catalog lookup and never sends its late interpretation', async () => {
    vi.useFakeTimers(); const f = fixture(); let loaded!: () => void;
    f.client.listInstalledApps.mockImplementation(() => new Promise(resolve => { loaded = () => resolve([{ id: 'chrome', name: 'Google Chrome' }]); }));
    const run = f.task.runVoice(f.input); await vi.advanceTimersByTimeAsync(0); f.task.cancel(f.input.operationId); await run;
    loaded(); await vi.advanceTimersByTimeAsync(0); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('checks target identity again after catalog loading before dispatch', async () => {
    const f = fixture(); f.client.listInstalledApps.mockImplementation(async () => { f.assertTarget.mockImplementation(() => { throw Error('The Mac connection changed.'); }); return [{ id: 'chrome', name: 'Google Chrome' }]; });
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: 'The Mac connection changed.' });
  });
  it('deduplicates voice operations and shares admission with Sound widget tasks', async () => {
    const f = fixture('Lock'); await f.task.runVoice(f.input); await f.task.runVoice(f.input);
    await f.task.run({ ...f.input, action: 'mute', deadlineAt: Date.now() + 60_000 }); expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('preserves uncertain receiver completion and never automatically repeats it', async () => {
    const f = fixture('Lock'); f.client.performSystemAction.mockRejectedValue(new SystemActionDispatchError('unknown', 'Disconnected'));
    await f.task.runVoice(f.input); await f.task.runVoice(f.input);
    expect(f.client.performSystemAction).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/unknown.*Remote Mac/i) });
  });
  it('includes recognition and cold startup in the absolute task deadline', async () => {
    vi.useFakeTimers(); const f = fixture('Lock'); vi.mocked(f.deps.loadConnection).mockReturnValue(new Promise(() => {}));
    const run = f.task.runVoice({ ...f.input, deadlineAt: Date.now() + 15_000 }); await vi.advanceTimersByTimeAsync(5001); await run;
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.deps.complete).toHaveBeenCalledOnce();
  });
  it('stops an unresponsive receiver after 50 seconds and reports unknown delivery', async () => {
    vi.useFakeTimers(); const f = fixture('Lock'); f.client.performSystemAction.mockReturnValue(new Promise(() => {}));
    const run = f.task.runVoice(f.input); await vi.advanceTimersByTimeAsync(50_001); await run;
    expect(f.release).toHaveBeenCalledOnce(); expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: expect.stringMatching(/unknown/i) });
  });
  it('preserves an authoritative Mac refusal instead of claiming the command ran', async () => {
    const f = fixture('Open app Code'); f.client.performSystemAction.mockImplementation(async (action, id) => ({ action, id, ok: false, message: 'Several installed apps match. Use the full app name.' }));
    await f.task.runVoice(f.input);
    expect(f.deps.complete).toHaveBeenCalledWith(f.input.operationId, { ok: false, message: 'Several installed apps match. Use the full app name.' });
    expect(f.client.performSystemAction).toHaveBeenCalledOnce();
  });
  it('rejects overlong or non-string transcripts and expired recognition results', async () => {
    for (const patch of [{ transcript: 'x'.repeat(321) }, { transcript: { intent: 'LOCK' } }, { deadlineAt: Date.now() - 1 }]) {
      const f = fixture('Lock'); await f.task.runVoice({ ...f.input, ...patch });
      expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.deps.complete).toHaveBeenCalledOnce();
    }
  });
  it('does not execute after native cancellation during the read-only app lookup', async () => {
    const f = fixture(); f.client.listInstalledApps.mockImplementation(async () => {
      vi.mocked(f.deps.isActionActive).mockResolvedValue(false); return [{ id: 'chrome', name: 'Google Chrome' }];
    });
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('checks native cancellation immediately before a recognized voice command is dispatched', async () => {
    const f = fixture('Lock'); vi.mocked(f.deps.isActionActive).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    await f.task.runVoice(f.input); expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
});

describe('Voice owned by the visible locked control panel', () => {
  function hosted(text = 'Lock my Mac') {
    const f = fixture(text);
    const { widgetId: _widgetId, ...payload } = f.input;
    return { ...f, payload: { ...payload, hostId: 'lock-screen-host' } };
  }
  it('accepts a host-bound transcript without a launcher widget and reuses the structured executor', async () => {
    const f = hosted(); vi.mocked(f.deps.isActionActive).mockResolvedValue(false);
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.isLockScreenVoiceActionActive).toHaveBeenCalledWith(f.payload.operationId, f.payload.hostId);
    expect(f.deps.isActionActive).not.toHaveBeenCalled();
    expect(f.client.performSystemAction).toHaveBeenCalledExactlyOnceWith('voice_command', `voice-widget-${f.payload.operationId}`, { intent: 'LOCK' });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it.each([{ widgetId: 7 }, { source: 'lockScreen' }, { hostId: undefined }, { hostId: '' }, { hostId: 'other/host' }, { command: 'LOCK' }])(
    'rejects mixed, missing or unknown hosted payload fields %j before connecting', async patch => {
      const f = hosted(); await f.task.runLockScreenVoice({ ...f.payload, ...patch });
      expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
      expect(f.deps.complete).toHaveBeenCalledOnce();
    });
  it('fails closed when an older native module only supplies generic widget liveness', async () => {
    const f = hosted(); delete f.deps.isLockScreenVoiceActionActive;
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.loadConnection).not.toHaveBeenCalled(); expect(f.deps.acquire).not.toHaveBeenCalled();
  });
  it('rejects an inactive host even when the generic widget operation is active', async () => {
    const f = hosted(); vi.mocked(f.deps.isLockScreenVoiceActionActive!).mockResolvedValue(false);
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('does not acquire a connection after the host closes during the saved-settings read', async () => {
    const f = hosted(); vi.mocked(f.deps.loadConnection).mockImplementation(async () => {
      vi.mocked(f.deps.isLockScreenVoiceActionActive!).mockResolvedValue(false);
      return { mode: 'automatic' as const, endpoint: { host: 'mac.local', port: 9876 } };
    });
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.deps.prepareConnection).not.toHaveBeenCalled();
  });
  it('releases a granted lease without configuring the Mac after its host closes during handoff', async () => {
    const f = hosted(); vi.mocked(f.deps.acquire).mockImplementation(async () => {
      vi.mocked(f.deps.isLockScreenVoiceActionActive!).mockResolvedValue(false); return f.release;
    });
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.prepareConnection).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('checks exact host ownership again after a read-only catalog lookup', async () => {
    const f = hosted('Open Chrome');
    f.client.listInstalledApps.mockImplementation(async () => {
      vi.mocked(f.deps.isLockScreenVoiceActionActive!).mockResolvedValue(false);
      return [{ id: 'chrome', name: 'Google Chrome' }];
    });
    await f.task.runLockScreenVoice(f.payload);
    expect(f.client.performSystemAction).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
  });
  it('rejects a queued hosted transcript canceled before its headless callback', async () => {
    const f = hosted(); f.task.cancel(f.payload.operationId);
    await f.task.runLockScreenVoice(f.payload);
    expect(f.deps.loadConnection).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('never admits a hosted transcript through the legacy launcher entry', async () => {
    const f = hosted(); await f.task.runVoice(f.payload);
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
  });
  it('cannot coerce a host-owned transcript through the launcher guard by adding a widget ID', async () => {
    const f = hosted(); await f.task.runVoice({ ...f.payload, widgetId: 1 });
    expect(f.deps.acquire).not.toHaveBeenCalled(); expect(f.client.performSystemAction).not.toHaveBeenCalled();
    expect(f.deps.isActionActive).not.toHaveBeenCalled();
  });
});
