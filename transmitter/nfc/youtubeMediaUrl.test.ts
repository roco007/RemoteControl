import { describe, expect, it, vi } from 'vitest';
import { isYouTubeMediaUrl } from './youtubeMediaUrl';
import { executeNfcAction, type NfcExecutionContext } from './action-execution';

describe('legacy /play URL compatibility', () => {
  it.each([
    'https://youtube.com/watch?v=abc_123-XYZ',
    'https://www.youtube.com/watch?v=abc&list=PL_123&index=2&t=1h2m3s',
    'https://m.youtube.com/watch?v=abc&t=90',
    'https://music.youtube.com/watch?v=abc&list=PL123',
    'https://music.youtube.com/playlist?list=PL_123',
    'https://www.youtube.com/playlist?list=PL123&index=0',
    'https://youtu.be/abc-XYZ_123',
    'https://youtu.be/abc/?t=1m&start=20&feature=shared',
    'https://youtube.com/shorts/abc',
    'https://youtube.com/live/abc/',
    'https://youtube.com/embed/abc?list=PL123',
    'https://youtube.com/watch?v=abc&t=0h0m0s',
    'https://youtube.com/watch?v=abc#fragment',
    'HTTPS://WWW.YOUTUBE.COM:443/watch?v=abc',
    'https://youtube.com/watch?v=%61bc',
    'https://youtube.com/path/../watch?v=abc',
    'https://youtube.com/watch?list=PL123',
  ])('accepts media URL %s', url => expect(isYouTubeMediaUrl(url)).toBe(true));

  it.each([
    'https://youtube.com/',
    'https://youtube.com/feed/subscriptions',
    'https://youtu.be/',
    'https://www.youtu.be/abc',
    'https://youtube-nocookie.com/embed/abc',
    'https://www.youtube-nocookie.com/embed/abc',
    'https://youtube.com.evil.example/watch?v=abc',
    'https://example.com/watch?v=abc',
    'http://youtube.com/watch?v=abc',
    'youtube://watch?v=abc',
    'https://user:password@youtube.com/watch?v=abc',
    'https://youtube.com:444/watch?v=abc',
    'https://youtube.com/watch',
    'https://youtube.com/watch/',
    'https://youtube.com/watch?v=',
    'https://youtube.com/watch?v=&list=PL123',
    'https://youtube.com/playlist?list=',
    'https://youtube.com/watch?v=abc&v=other',
    'https://youtube.com/watch?v=abc&list=PL1&list=PL2',
    'https://youtube.com/watch?v=abc&t=1&t=2',
    'https://youtube.com/watch?v=abc&start=1&start=2',
    'https://youtube.com/watch?v=abc&index=1&index=2',
    'https://youtube.com/watch?v=abc+def',
    'https://youtube.com/watch?v=abc%2Fdef',
    'https://youtube.com/watch?v=abc&t=',
    'https://youtube.com/watch?v=abc&t=1.5',
    'https://youtube.com/watch?v=abc&start=-1',
    'https://youtube.com/watch?v=abc&index=1.2',
    'https://youtu.be/abc/extra',
    'https://youtube.com/shorts/abc/extra',
    'https://youtube.com/live/?v=abc',
    `https://youtube.com/watch?v=${'a'.repeat(129)}`,
    `https://youtube.com/watch?list=${'a'.repeat(257)}`,
    `https://youtube.com/watch?v=abc&t=${'1'.repeat(33)}`,
    'https://youtube.com/watch?v=abc\n',
    'https://youtube.com\\watch?v=abc',
    '',
  ])('rejects unsupported or malformed media URL %s', url => expect(isYouTubeMediaUrl(url)).toBe(false));

  it('rejects unsupported /play targets before sending any Mac or HTTP action', async () => {
    const performSystemAction = vi.fn(), fetch = vi.fn();
    const context = {
      client: { getSnapshot: () => ({ endpoint: { host: 'mac.local', port: 9876 } }), performSystemAction }, fetch,
    } as unknown as NfcExecutionContext;
    for (const target of ['https://youtube.com/', 'https://www.youtu.be/abc', 'https://youtube-nocookie.com/embed/abc']) {
      await expect(executeNfcAction({ actionType: 'trigger', val: `http://mac.local:3001/play?url=${encodeURIComponent(target)}` }, context, 'nfc-play')).rejects.toThrow(/YouTube/);
    }
    expect(performSystemAction).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
