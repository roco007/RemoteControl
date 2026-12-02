import { afterEach, expect, it, vi } from 'vitest';
import { waitForReceiver } from './receiverReady';
import type { ConnectionStatus } from '../networking/types';
afterEach(() => vi.useRealTimers());
it('waits for the existing manager then removes its listener without opening a connection', async () => {
  let status: ConnectionStatus = 'connecting';
  const listeners = new Set<() => void>();
  const client = { getSnapshot: () => ({ status }), subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const promise = waitForReceiver(client); expect(listeners.size).toBe(1);
  status = 'connected'; listeners.forEach(listener => listener()); await promise; expect(listeners.size).toBe(0);
});
it('bounds a disconnected wait without sending or replaying commands', async () => {
  vi.useFakeTimers(); const remove = vi.fn();
  const promise = expect(waitForReceiver({ getSnapshot: () => ({ status: 'disconnected' }), subscribe: () => remove })).rejects.toThrow(/not ready/i);
  await vi.advanceTimersByTimeAsync(12_000); await promise; expect(remove).toHaveBeenCalledOnce();
});
it('releases the subscription and timer when the background task ends', async () => {
  vi.useFakeTimers(); const remove = vi.fn(); const abort = new AbortController();
  const result = expect(waitForReceiver({ getSnapshot: () => ({ status: 'connecting' }), subscribe: () => remove }, 55_000, abort.signal)).rejects.toThrow(/task ended/i);
  abort.abort(); await result;
  expect(remove).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
