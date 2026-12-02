import { describe, expect, it, vi } from 'vitest';
import { detectUrlSource, extractUrlFromSharedText, handleSharedUrl } from './shareTarget';

// ---------------------------------------------------------------------------
// detectUrlSource
// ---------------------------------------------------------------------------
describe('detectUrlSource', () => {
  it.each([
    ['https://www.youtube.com/watch?v=abc', 'youtube'],
    ['https://youtube.com/watch?v=abc', 'youtube'],
    ['https://m.youtube.com/watch?v=abc', 'youtube'],
    ['https://youtu.be/abc', 'youtube'],
    ['https://music.youtube.com/watch?v=abc', 'youtube_music'],
    ['https://example.com/page', 'browser'],
    ['https://github.com', 'browser'],
  ])('classifies %s as %s', (url, expected) => {
    expect(detectUrlSource(url)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// extractUrlFromSharedText
// ---------------------------------------------------------------------------
describe('extractUrlFromSharedText', () => {
  it('extracts a plain YouTube URL', () => {
    expect(extractUrlFromSharedText('https://youtu.be/dQw4w9WgXcQ')).toBe('https://youtu.be/dQw4w9WgXcQ');
  });

  it('extracts a plain YouTube Music URL', () => {
    expect(extractUrlFromSharedText('https://music.youtube.com/watch?v=abc')).toBe('https://music.youtube.com/watch?v=abc');
  });

  it('extracts a URL embedded in Chrome share text (title - url)', () => {
    const result = extractUrlFromSharedText('Rick Astley - Never Gonna Give You Up - https://youtu.be/dQw4w9WgXcQ');
    expect(result).toBe('https://youtu.be/dQw4w9WgXcQ');
  });

  it('extracts a plain HTTPS URL', () => {
    expect(extractUrlFromSharedText('https://example.com/some/path?q=1')).toBe('https://example.com/some/path?q=1');
  });

  it('returns null for plain text with no URL', () => {
    expect(extractUrlFromSharedText('hello world, no link here')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(extractUrlFromSharedText('')).toBeNull();
  });

  it('trims whitespace before attempting direct parse', () => {
    expect(extractUrlFromSharedText('  https://example.com  ')).toBe('https://example.com');
  });
});

// ---------------------------------------------------------------------------
// handleSharedUrl
// ---------------------------------------------------------------------------
function makeClient(status: string, performResult: 'resolve' | 'reject' = 'resolve') {
  return {
    getSnapshot: () => ({ status }),
    performSystemAction: vi.fn(async () => {
      if (performResult === 'reject') throw new Error('Connection lost');
    }),
  };
}

describe('handleSharedUrl', () => {
  it('returns sent when connected and URL is valid', async () => {
    const client = makeClient('connected');
    const result = await handleSharedUrl('https://youtu.be/abc', client, 'id-1');
    expect(result).toEqual({ status: 'sent' });
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'id-1', { url: 'https://youtu.be/abc', source: 'youtube' }
    );
  });

  it('passes youtube_music source for YouTube Music URLs', async () => {
    const client = makeClient('connected');
    await handleSharedUrl('https://music.youtube.com/watch?v=abc', client, 'id-2');
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'id-2', { url: 'https://music.youtube.com/watch?v=abc', source: 'youtube_music' }
    );
  });

  it('passes browser source for non-YouTube URLs', async () => {
    const client = makeClient('connected');
    await handleSharedUrl('https://example.com', client, 'id-3');
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'id-3', { url: 'https://example.com', source: 'browser' }
    );
  });

  it('returns disconnected when client is not connected', async () => {
    const client = makeClient('disconnected');
    const result = await handleSharedUrl('https://example.com', client, 'id-4');
    expect(result).toEqual({ status: 'disconnected' });
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });

  it('returns invalid_url for plain text with no URL', async () => {
    const client = makeClient('connected');
    const result = await handleSharedUrl('no link here', client, 'id-5');
    expect(result).toEqual({ status: 'invalid_url' });
  });

  it('returns disconnected when performSystemAction throws a connection error', async () => {
    const client = makeClient('connected', 'reject');
    const result = await handleSharedUrl('https://example.com', client, 'id-6');
    expect(result).toEqual({ status: 'disconnected' });
  });

  it('extracts URL from Chrome-style "title - url" share text', async () => {
    const client = makeClient('connected');
    const result = await handleSharedUrl('Example Page - https://example.com/page', client, 'id-7');
    expect(result).toEqual({ status: 'sent' });
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'id-7', { url: 'https://example.com/page', source: 'browser' }
    );
  });
});


describe('shared URL foreground recovery', () => {
  function recoveringClient(initial = 'disconnected') {
    let status = initial;
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => ({ status }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      performSystemAction: vi.fn(async () => {}),
      change(next: string) { status = next; listeners.forEach(listener => listener()); },
      listeners,
    };
  }

  it('holds the shared link through resume and sends exactly once after connection completes', async () => {
    const client = recoveringClient();
    const result = handleSharedUrl('https://music.youtube.com/watch?v=abc', client, 'resume');
    expect(client.performSystemAction).not.toHaveBeenCalled();
    client.change('connecting');
    expect(client.performSystemAction).not.toHaveBeenCalled();
    client.change('connected');
    expect(await result).toEqual({ status: 'sent' });
    client.change('connected');
    expect(client.performSystemAction).toHaveBeenCalledExactlyOnceWith('open_url', 'resume', {
      url: 'https://music.youtube.com/watch?v=abc', source: 'youtube_music',
    });
    expect(client.listeners.size).toBe(0);
  });

  it('times out without sending and removes its connection listener', async () => {
    vi.useFakeTimers();
    try {
      const client = recoveringClient();
      const result = handleSharedUrl('https://youtu.be/abc', client, 'timeout', 12000);
      await vi.advanceTimersByTimeAsync(12000);
      expect(await result).toEqual({ status: 'disconnected' });
      client.change('connected');
      expect(client.performSystemAction).not.toHaveBeenCalled();
      expect(client.listeners.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('does not label a receiver playback connection error as a disconnected Mac', async () => {
    const client = recoveringClient('connected');
    client.performSystemAction.mockRejectedValueOnce(new Error('Browser extension connection unavailable'));
    expect(await handleSharedUrl('https://youtu.be/abc', client, 'playback')).toEqual({
      status: 'error', message: 'Browser extension connection unavailable',
    });
  });
});


describe('receiver playback completion', () => {
  it('shows the receiver failure instead of claiming playback succeeded', async () => {
    const client = {
      getSnapshot: () => ({ status: 'connected' }),
      performSystemAction: vi.fn(async () => ({ ok: false, message: 'Could not confirm YouTube playback.' })),
    };
    expect(await handleSharedUrl('https://youtu.be/abc', client, 'failure')).toEqual({
      status: 'error', message: 'Could not confirm YouTube playback.',
    });
  });
});

it('waits for the Home widget audio query before dispatching a share', async () => {
  let systemAction: unknown = { action: 'audio_status' };
  let listener = () => {};
  const client = {
    getSnapshot: () => ({ status: 'connected', systemAction }),
    subscribe: (next: () => void) => { listener = next; return () => {}; },
    performSystemAction: vi.fn(async () => ({ ok: true })),
  };
  const result = handleSharedUrl('https://youtu.be/abc', client, 'after-audio');
  expect(client.performSystemAction).not.toHaveBeenCalled();
  systemAction = undefined;
  listener();
  expect(await result).toEqual({ status: 'sent' });
  expect(client.performSystemAction).toHaveBeenCalledTimes(1);
});

it('waits for an audio query that wins the connection notification race without replaying a sent command', async () => {
  let systemAction: unknown;
  let listener = () => {};
  const client = {
    getSnapshot: () => ({ status: 'connected', systemAction }),
    subscribe: (next: () => void) => { listener = next; return () => {}; },
    performSystemAction: vi.fn(async () => ({ ok: true })),
  };
  client.performSystemAction.mockImplementationOnce(async () => {
    systemAction = { action: 'audio_status' };
    throw Object.assign(new Error('Action in progress'), { delivery: 'not_sent' });
  });
  const result = handleSharedUrl('https://youtu.be/abc', client, 'race');
  await vi.waitFor(() => expect(client.performSystemAction).toHaveBeenCalledTimes(1));
  systemAction = undefined;
  listener();
  expect(await result).toEqual({ status: 'sent' });
  expect(client.performSystemAction).toHaveBeenCalledTimes(2);
});
