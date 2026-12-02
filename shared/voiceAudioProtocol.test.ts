import { describe, expect, it } from 'vitest';
import { parseMessage, isClientMessage } from './protocol';

const wire = (payload: object) => JSON.stringify({ v: 1, seq: 1, timestamp: 1, ...payload });
const voice = (parameters: object) => ({ type: 'system_action', action: 'voice_command', id: 'voice-1', ...parameters });
const audioActions = ['audio_status', 'audio_mute_toggle', 'audio_volume_up', 'audio_volume_down'];

describe('voice command protocol boundary', () => {
  it.each([
    { intent: 'OPEN_APP', appName: 'Visual Studio Code' },
    { intent: 'OPEN_YOUTUBE_VIDEO', query: 'Interstellar trailer' },
    { intent: 'OPEN_YOUTUBE_MUSIC', query: 'Blinding Lights' },
    { intent: 'PLAY_YOUTUBE_VIDEO', query: 'Interstellar trailer' },
    { intent: 'PLAY_YOUTUBE_MUSIC', query: 'Blinding Lights' },
    ...['up', 'down'].map(direction => ({ intent: 'MEDIA_SCROLL', direction })),
    ...[1, 2, 20].map(ordinal => ({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal })),
    ...['left', 'right', 'up', 'down'].map(direction => ({ intent: 'KEYBOARD_SHORTCUT', direction })),
    { intent: 'MEDIA_PLAY_PAUSE' }, { intent: 'LOCK' }, { intent: 'UNLOCK' },
    ...['play', 'pause', 'next', 'previous', 'volume_up', 'volume_down', 'mute', 'unmute'].map(control => ({ intent: 'MUSIC_PLAYER_CONTROL', control })),
    ...[0, 30, 100].map(value => ({ intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value })),
    ...['next', 'previous'].map(control => ({ intent: 'YOUTUBE_PLAYER_CONTROL', control })),
  ])('accepts only structured supported request $intent', parameters => {
    const parsed = parseMessage(wire(voice(parameters)));
    expect(parsed).not.toBeNull();
    expect(parsed && isClientMessage(parsed)).toBe(true);
  });
  it.each([
    {}, { intent: 'UNLOCK', appName: 'Chrome' }, { intent: 'UNLOCK', command: 'secret' }, { intent: 'RUN_COMMAND', command: 'pwd' },
    { intent: 'OPEN_APP' }, { intent: 'OPEN_APP', appName: '' },
    { intent: 'OPEN_APP', appName: '   ' }, { intent: 'OPEN_APP', appName: 'x'.repeat(161) },
    { intent: 'OPEN_APP', appName: 'Chrome\nopen Safari' },
    { intent: 'OPEN_APP', appName: 'Chrome', command: 'pwd' },
    { intent: 'OPEN_APP', appName: 'Chrome', appId: '/Applications/Chrome.app' },
    { intent: 'OPEN_APP', appName: 'Chrome', query: 'other' },
    { intent: 'OPEN_YOUTUBE_VIDEO', query: 'x'.repeat(241) },
    { intent: 'OPEN_YOUTUBE_MUSIC', query: 'song\u0000name' },
    { intent: 'OPEN_YOUTUBE_MUSIC', query: 'song', url: 'https://example.com' },
    { intent: 'KEYBOARD_SHORTCUT', direction: 'delete' },
    { intent: 'KEYBOARD_SHORTCUT', direction: 'left', query: 'extra' },
    { intent: 'KEYBOARD_SHORTCUT', keys: ['command', 'q'] },
    { intent: 'MEDIA_PLAY_PAUSE', direction: 'left' },
    { intent: 'LOCK', appName: 'Chrome' },
    { intent: 'LOCK', id: undefined },
    { intent: 'PLAY_YOUTUBE_VIDEO', query: 'x'.repeat(241) },
    { intent: 'PLAY_YOUTUBE_MUSIC', query: '\u200b' },
    { intent: 'PLAY_YOUTUBE_VIDEO', query: 'song', ordinal: 1 },
    { intent: 'MEDIA_SCROLL', direction: 'left' }, { intent: 'MEDIA_SCROLL', direction: 'down', query: 'extra' },
    ...[0, -1, 21, 1.5, '2', true, null].map(ordinal => ({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal })),
    { intent: 'PLAY_VISIBLE_MEDIA_RESULT' }, { intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: 2, query: 'extra' },
    { intent: 'OPEN_APP', appName: 'Chrome', ordinal: 2 }, { intent: 'KEYBOARD_SHORTCUT', direction: 'up', ordinal: 2 },
    { intent: 'LOCK', ordinal: 2 },
    { intent: 'MUSIC_PLAYER_CONTROL' }, { intent: 'MUSIC_PLAYER_CONTROL', control: 'skip' },
    { intent: 'MUSIC_PLAYER_CONTROL', control: 'play', value: 50 },
    { intent: 'MUSIC_PLAYER_CONTROL', control: 'play', query: 'song' },
    { intent: 'MUSIC_PLAYER_CONTROL', control: 'pause', direction: 'up' },
    { intent: 'MUSIC_PLAYER_CONTROL', control: 'next', ordinal: 2 },
    { intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume' },
    ...[-1, 101, 1.5, '30', null, true].map(value => ({ intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value })),
    { intent: 'YOUTUBE_PLAYER_CONTROL' },
    ...['play', 'pause', 'skip', 'volume_up', 'set_volume', 'NEXT', '', null, true, 1].map(control => ({ intent: 'YOUTUBE_PLAYER_CONTROL', control })),
    ...[{ value: 30 }, { query: 'video' }, { direction: 'right' }, { ordinal: 2 }, { appName: 'YouTube' },
      { url: 'https://www.youtube.com/' }, { command: 'next' }].map(extra => ({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'next', ...extra })),
    { intent: 'LOCK', control: 'play' }, { intent: 'OPEN_YOUTUBE_MUSIC', query: 'Song', value: 50 },
  ])('rejects unsafe or mixed request %#', parameters => {
    expect(parseMessage(wire(voice(parameters)))).toBeNull();
  });
  it('does not allow voice-only fields to alter legacy actions', () => {
    for (const action of ['lock', 'unlock', 'run_command', 'open_app', 'open_url']) {
      expect(parseMessage(wire({ type: 'system_action', action, id: 'mixed', intent: 'LOCK' }))).toBeNull();
      expect(parseMessage(wire({ type: 'system_action', action, id: 'mixed', ordinal: 2 }))).toBeNull();
      expect(parseMessage(wire({ type: 'system_action', action, id: 'mixed', control: 'play' }))).toBeNull();
      expect(parseMessage(wire({ type: 'system_action', action, id: 'mixed', value: 50 }))).toBeNull();
    }
  });
  it.each(['\u0085', '\u200b', '\ufeff', '\u0085\u200b\ufeff\u00a0'])('rejects invisible-only voice text consistently across platforms %#', blank => {
    expect(parseMessage(wire(voice({ intent: 'OPEN_APP', appName: blank })))).toBeNull();
    expect(parseMessage(wire(voice({ intent: 'OPEN_YOUTUBE_VIDEO', query: blank })))).toBeNull();
    expect(parseMessage(wire(voice({ intent: 'OPEN_YOUTUBE_MUSIC', query: blank })))).toBeNull();
  });
  it('preserves meaningful multilingual text without treating Unicode spaces as an empty query', () => {
    const query = '\ufeffनमस्ते\u00a0दुनिया — 世界の音楽 🎵\u200b';
    expect(parseMessage(wire(voice({ intent: 'OPEN_YOUTUBE_MUSIC', query })))).toMatchObject({ query });
  });
});

describe('audio state and control protocol boundary', () => {
  it.each(audioActions)('correlates %s using the existing action protocol', action => {
    expect(parseMessage(wire({ type: 'system_action', action, id: 'audio-1' }))).not.toBeNull();
    const result = parseMessage(wire({ type: 'system_action_result', action, id: 'audio-1', ok: true, volume: 37.5, muted: false }));
    expect(result).not.toBeNull();
    expect(result && isClientMessage(result)).toBe(false);
    expect(parseMessage(wire({ type: 'system_action_status', action, id: 'audio-1' }))).not.toBeNull();
  });
  it('requires audio request IDs and rejects parameters', () => {
    for (const action of audioActions) {
      expect(parseMessage(wire({ type: 'system_action', action }))).toBeNull();
      expect(parseMessage(wire({ type: 'system_action', action, id: 'x', intent: 'LOCK' }))).toBeNull();
      expect(parseMessage(wire({ type: 'system_action', action, id: 'x', command: 'pwd' }))).toBeNull();
    }
  });
  it('accepts unknown completion and failure without fabricating audio state', () => {
    expect(parseMessage(wire({ type: 'system_action_result', action: 'audio_status', id: 'x', ok: false, state: 'unknown' }))).not.toBeNull();
    expect(parseMessage(wire({ type: 'system_action_result', action: 'audio_status', id: 'x', ok: false, message: 'Output device unavailable.' }))).not.toBeNull();
  });
  it.each([
    { volume: -1, muted: false }, { volume: 101, muted: false }, { volume: '50', muted: false },
    { volume: 50, muted: 1 }, { volume: 50 }, { muted: false },
    { volume: null, muted: false }, { volume: 50, muted: false, state: 'unknown', ok: false },
  ])('rejects incomplete, invalid, or nonterminal audio state %#', parameters => {
    expect(parseMessage(wire({ type: 'system_action_result', action: 'audio_status', id: 'x', ok: true, ...parameters }))).toBeNull();
  });
  it('keeps audio state off legacy and voice result messages', () => {
    for (const action of ['open_app', 'lock', 'voice_command']) {
      expect(parseMessage(wire({ type: 'system_action_result', action, id: 'x', ok: true, volume: 50, muted: false }))).toBeNull();
    }
  });
});
