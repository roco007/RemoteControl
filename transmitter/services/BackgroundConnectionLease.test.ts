import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireBackgroundConnectionLease } from './BackgroundConnectionLease';

function fixture() {
  const events: string[] = [];
  const deps = {
    client: { whenDisconnected: vi.fn(async () => { events.push('disconnected'); }) },
    runtime: { beginBackground: vi.fn(() => { events.push('js-acquire'); return () => { events.push('js-release'); }; }),
      flushPairingPersistence: vi.fn(async () => { events.push('persist'); }) },
    gesture: { acquireBackgroundConnection: vi.fn(async (owner: string) => { events.push(`native-acquire:${owner}`); return true; }),
      releaseBackgroundConnection: vi.fn(async (owner: string) => { events.push(`native-release:${owner}`); }) },
    bluetooth: { setBackgroundExecution: vi.fn(async (owner: string, active: boolean) => { events.push(`ble:${owner}:${active}`); }) },
  };
  return { deps, events, abort: new AbortController() };
}
afterEach(() => vi.useRealTimers());
describe('shared background transport ownership', () => {
  it('takes native, BLE, and JS ownership then releases in reverse order after transport teardown', async () => {
    const { deps, events, abort } = fixture();
    const release = await acquireBackgroundConnectionLease(deps, 'widget-op', abort.signal);
    await release(); await release();
    expect(events).toEqual(['native-acquire:widget-op', 'ble:widget-op:true', 'js-acquire', 'js-release', 'disconnected', 'ble:widget-op:false', 'native-release:widget-op', 'persist']);
  });
  it('never claims the shared JS connection when another native owner is active', async () => {
    const { deps, abort } = fixture(); deps.gesture.acquireBackgroundConnection.mockResolvedValue(false);
    await expect(acquireBackgroundConnectionLease(deps, 'widget-op', abort.signal)).rejects.toThrow(/another.*action/i);
    expect(deps.runtime.beginBackground).not.toHaveBeenCalled();
    expect(deps.bluetooth.setBackgroundExecution).not.toHaveBeenCalled();
    expect(deps.gesture.releaseBackgroundConnection).not.toHaveBeenCalled();
  });
  it('releases a native grant that arrives after cancellation without opening a transport', async () => {
    const { deps, abort } = fixture();
    deps.gesture.acquireBackgroundConnection.mockImplementation(async () => { abort.abort(); return true; });
    await expect(acquireBackgroundConnectionLease(deps, 'late', abort.signal)).rejects.toThrow(/ended|canceled/i);
    expect(deps.runtime.beginBackground).not.toHaveBeenCalled();
    expect(deps.gesture.releaseBackgroundConnection).toHaveBeenCalledExactlyOnceWith('late');
  });
  it('releases native ownership even when BLE teardown fails', async () => {
    const { deps, abort } = fixture();
    deps.bluetooth.setBackgroundExecution.mockImplementation(async (_owner, active) => { if (!active) throw Error('BLE teardown failed'); });
    const release = await acquireBackgroundConnectionLease(deps, 'op', abort.signal);
    await expect(release()).rejects.toThrow('BLE teardown failed');
    expect(deps.gesture.releaseBackgroundConnection).toHaveBeenCalledExactlyOnceWith('op');
  });
  it('does not hold a native lease indefinitely when transport teardown hangs', async () => {
    vi.useFakeTimers();
    const { deps, abort } = fixture(); deps.client.whenDisconnected.mockReturnValue(new Promise(() => {}));
    const release = await acquireBackgroundConnectionLease(deps, 'timeout', abort.signal);
    const failed = release().catch(error => error);
    await vi.advanceTimersByTimeAsync(2001); await expect(failed).resolves.toMatchObject({ message: expect.stringMatching(/cleanup timed out/i) });
    expect(deps.gesture.releaseBackgroundConnection).toHaveBeenCalledExactlyOnceWith('timeout');
  });
});
