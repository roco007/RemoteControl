import { isOpenUrl } from '../../shared/openUrl';

/** Preserve testServer's /play contract before adapting it to the general open_url action. */
export function isYouTubeMediaUrl(value: unknown): value is string {
  if (!isOpenUrl(value)) return false;
  try {
    const source = new URL(value);
    if (source.protocol !== 'https:' || source.username || source.password || source.port ||
        !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(source.hostname)) return false;
    for (const key of ['v', 'list', 't', 'start', 'index']) {
      if (source.searchParams.getAll(key).length > 1) return false;
    }
    let video = source.searchParams.get('v');
    const playlist = source.searchParams.get('list');
    if (source.hostname === 'youtu.be') {
      const short = /^\/([A-Za-z0-9_-]+)\/?$/.exec(source.pathname);
      if (!short) return false;
      video = short[1]!;
    } else if (source.pathname !== '/watch' && source.pathname !== '/playlist') {
      const short = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]+)\/?$/.exec(source.pathname);
      if (!short) return false;
      video = short[1]!;
    }
    if ((!video && !playlist) || (video !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(video)) ||
        (playlist !== null && !/^[A-Za-z0-9_-]{1,256}$/.test(playlist))) return false;
    for (const key of ['t', 'start', 'index']) {
      const parameter = source.searchParams.get(key);
      if (parameter === null) continue;
      if (!parameter || parameter.length > 32 ||
          !(key === 't' ? /^(?:\d+|(?:\d+h)?(?:\d+m)?(?:\d+s)?)$/ : /^\d+$/).test(parameter)) return false;
    }
    return true;
  } catch { return false; }
}
