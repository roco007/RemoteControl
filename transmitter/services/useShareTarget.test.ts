/**
 * useShareTarget integration tests.
 *
 * The hook itself is a thin React wrapper around handleSharedUrl and
 * shareTargetBridge.  Rather than spinning up a React renderer (which is
 * not part of the existing test toolchain), we verify the pure-logic
 * helpers through their own tests (shareTarget.test.ts) and exercise the
 * hook's core orchestration here by calling the internal helpers directly
 * via the same mocked collaborators the hook uses.
 *
 * This follows the existing project convention of testing behaviour through
 * standalone functions rather than through React rendering infrastructure.
 */

import { describe, expect, it, vi } from 'vitest';
import { handleSharedUrl, extractUrlFromSharedText, detectUrlSource } from './shareTarget';

// ---------------------------------------------------------------------------
// End-to-end orchestration through the two pure helpers the hook delegates to
// ---------------------------------------------------------------------------

function makeClient(status: string, performResult: 'resolve' | 'reject' = 'resolve') {
  return {
    getSnapshot: () => ({ status }),
    performSystemAction: vi.fn(async () => {
      if (performResult === 'reject') throw new Error('Connection lost');
    }),
  };
}

describe('useShareTarget orchestration (via handleSharedUrl + helpers)', () => {
  it('sends a YouTube URL and returns sent', async () => {
    const client = makeClient('connected');
    const result = await handleSharedUrl('https://youtu.be/abc', client, 'share-1');
    expect(result).toEqual({ status: 'sent' });
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'share-1', { url: 'https://youtu.be/abc', source: 'youtube' },
    );
  });

  it('sends a YouTube Music URL with youtube_music source', async () => {
    const client = makeClient('connected');
    await handleSharedUrl('https://music.youtube.com/watch?v=abc', client, 'share-2');
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'share-2', { url: 'https://music.youtube.com/watch?v=abc', source: 'youtube_music' },
    );
  });

  it('extracts URL from Chrome-style share text before classifying', async () => {
    const client = makeClient('connected');
    const shareText = 'Rick Astley - Never Gonna Give You Up - https://youtu.be/dQw4w9WgXcQ';
    const result = await handleSharedUrl(shareText, client, 'share-3');
    expect(result).toEqual({ status: 'sent' });
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'share-3', { url: 'https://youtu.be/dQw4w9WgXcQ', source: 'youtube' },
    );
  });

  it('returns disconnected and does not send when client is not connected', async () => {
    const client = makeClient('disconnected');
    const result = await handleSharedUrl('https://example.com', client, 'share-4');
    expect(result).toEqual({ status: 'disconnected' });
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });

  it('returns invalid_url for plain text with no URL', async () => {
    const client = makeClient('connected');
    const result = await handleSharedUrl('no link here', client, 'share-5');
    expect(result).toEqual({ status: 'invalid_url' });
  });

  it('returns disconnected when performSystemAction throws a connection error', async () => {
    const client = makeClient('connected', 'reject');
    const result = await handleSharedUrl('https://example.com', client, 'share-6');
    expect(result).toEqual({ status: 'disconnected' });
  });

  it('classifies a generic https URL as browser source', async () => {
    const client = makeClient('connected');
    await handleSharedUrl('https://github.com/owner/repo', client, 'share-7');
    expect(client.performSystemAction).toHaveBeenCalledWith(
      'open_url', 'share-7', { url: 'https://github.com/owner/repo', source: 'browser' },
    );
  });

  it('handles all supported YouTube URL formats', () => {
    expect(detectUrlSource('https://youtube.com/watch?v=abc')).toBe('youtube');
    expect(detectUrlSource('https://youtube.com/shorts/abc')).toBe('youtube');
    expect(detectUrlSource('https://m.youtube.com/watch?v=abc')).toBe('youtube');
    expect(detectUrlSource('https://youtu.be/abc')).toBe('youtube');
    expect(detectUrlSource('https://music.youtube.com/watch?v=abc')).toBe('youtube_music');
    expect(detectUrlSource('https://music.youtube.com/playlist?list=PL123')).toBe('youtube_music');
  });

  it('handles whitespace-padded URLs from share sheets', () => {
    expect(extractUrlFromSharedText('  https://youtu.be/abc  ')).toBe('https://youtu.be/abc');
  });

  it('returns null for empty string or non-URL text', () => {
    expect(extractUrlFromSharedText('')).toBeNull();
    expect(extractUrlFromSharedText('hello from YouTube')).toBeNull();
  });
});
