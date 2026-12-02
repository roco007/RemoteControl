import type { ConnectionSnapshot } from '../networking/types';
/** Wait for the existing manager's recovery; never creates a connection or retries a command. */
export function waitForReceiver(client: { getSnapshot(): ConnectionSnapshot; subscribe(listener: () => void): () => void }, timeoutMs = 12_000, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(Error('NFC task ended before the Mac connection was ready.'));
  if (['connected', 'permission_required', 'authentication_required'].includes(client.getSnapshot().status)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    const cleanup = () => { clearTimeout(timer); unsubscribe(); signal?.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); reject(Error('NFC task ended before the Mac connection was ready.')); };
    const timer = setTimeout(() => { cleanup(); reject(Error('The shared Mac connection is not ready. Reconnect, then run the remaining actions.')); }, timeoutMs);
    const check = () => {
      if (['connected', 'permission_required', 'authentication_required'].includes(client.getSnapshot().status)) {
        cleanup(); resolve();
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    unsubscribe = client.subscribe(check); check();
  });
}
