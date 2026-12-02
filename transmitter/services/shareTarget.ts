import { normalizeOpenUrl } from '../../shared/openUrl';
import type { OpenUrlSource } from '../../shared/protocol';

/** Classify the URL origin so the receiver can apply its routing heuristics. */
export function detectUrlSource(url: string): OpenUrlSource {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'music.youtube.com') return 'youtube_music';
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return 'youtube';
  } catch {
    // malformed URL — fall through to 'browser'
  }
  return 'browser';
}

/**
 * Extract a valid HTTP/HTTPS URL from arbitrary share text.
 *
 * YouTube and YouTube Music share the raw URL as `EXTRA_TEXT`.
 * Chrome appends a title: "Page Title - https://…".  We try the whole text
 * first (fast path), then scan for the first URL-shaped token.
 */
export function extractUrlFromSharedText(text: string): string | null {
  // Fast path: the whole trimmed string is a valid URL (YouTube, YouTube Music).
  const direct = normalizeOpenUrl(text.trim());
  if (direct) return direct;
  // Fallback: Chrome shares "Title - URL" — extract the first http(s) token.
  const match = /https?:\/\/\S+/.exec(text);
  if (match) return normalizeOpenUrl(match[0]) ?? null;
  return null;
}

export type ShareResult =
  | { status: 'sent' }
  | { status: 'disconnected' }
  | { status: 'invalid_url' }
  | { status: 'error'; message: string };

export interface ShareClient {
  getSnapshot(): { status: string; systemAction?: unknown };
  subscribe?(listener: () => void): () => void;
  performSystemAction(action: string, id: string, params: Record<string, unknown>): Promise<unknown>;
}

/** Wait for foreground recovery without opening a competing transport or replaying an action. */
export function waitForShareConnection(client: ShareClient, timeoutMs: number): Promise<boolean> {
  if (client.getSnapshot().status === 'connected' && !client.getSnapshot().systemAction) return Promise.resolve(true);
  if (!client.subscribe) return Promise.resolve(false);
  return new Promise(resolve => {
    let unsubscribe = () => {};
    let finished = false;
    const finish = (ready: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(ready);
    };
    const check = () => {
      const status = client.getSnapshot().status;
      if (status === 'connected' && !client.getSnapshot().systemAction) finish(true);
      else if (status === 'authentication_required' || status === 'permission_required') finish(false);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    unsubscribe = client.subscribe!(check);
    // Also cover a state change during subscription registration.
    if (finished) unsubscribe();
    else check();
  });
}

/**
 * Validate, classify, and send a shared URL to the connected Mac.
 *
 * Returns a discriminated union describing the outcome so the caller can
 * display the appropriate user-facing message without catching exceptions.
 */
export async function handleSharedUrl(
  rawText: string,
  client: ShareClient,
  id: string,
  readinessTimeoutMs = 12_000,
): Promise<ShareResult> {
  const url = extractUrlFromSharedText(rawText);
  if (!url) return { status: 'invalid_url' };

  const deadline = Date.now() + readinessTimeoutMs;
  if (!await waitForShareConnection(client, readinessTimeoutMs)) {
    return client.getSnapshot().status === 'connected'
      ? { status: 'error', message: 'Another Mac action is still pending. Finish it before sharing again.' }
      : { status: 'disconnected' };
  }

  const source = detectUrlSource(url);
  try {
    let completion: unknown;
    for (;;) {
      try {
        completion = await client.performSystemAction('open_url', id, { url, source });
        break;
      } catch (error) {
        // A Home widget can start its audio-status query on the same connection
        // notification. Wait only if dispatch explicitly says nothing was sent.
        if (!error || typeof error !== 'object' || !('delivery' in error) || error.delivery !== 'not_sent' ||
            !client.getSnapshot().systemAction || Date.now() >= deadline) throw error;
        if (!await waitForShareConnection(client, deadline - Date.now())) throw error;
      }
    }
    if (completion && typeof completion === 'object' && 'ok' in completion && completion.ok === false) {
      const message = 'message' in completion && typeof completion.message === 'string'
        ? completion.message : 'The Mac could not start playback.';
      return { status: 'error', message };
    }
    return { status: 'sent' };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    // Surface disconnection errors with the right status so the UI can navigate to settings.
    if (client.getSnapshot().status !== 'connected' || /^(Connection lost|Connect to your Mac|Not connected)/i.test(message)) return { status: 'disconnected' };
    return { status: 'error', message };
  }
}

