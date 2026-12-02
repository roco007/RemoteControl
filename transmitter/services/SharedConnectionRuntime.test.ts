import { describe, expect, it, vi } from 'vitest';
import { SharedConnectionRuntime } from './SharedConnectionRuntime';

function setup() {
  const client = { setActive: vi.fn(), disconnect: vi.fn(), configure: vi.fn(), connect: vi.fn(async () => {}) };
  return { client, runtime: new SharedConnectionRuntime(client) };
}
const config = { mode: 'automatic' as const, endpoint: { host: 'desk.local', port: 9876 } };

describe('shared foreground and headless connection ownership', () => {
  it('starts inactive and activates only after the foreground has mounted and requested ownership', () => {
    const { client, runtime } = setup();
    expect(client.setActive).toHaveBeenLastCalledWith(false);
    runtime.setForegroundActive(true);
    expect(client.setActive).toHaveBeenLastCalledWith(false);
    const release = runtime.mountForeground();
    expect(client.setActive).toHaveBeenLastCalledWith(true);
    release();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.setActive).toHaveBeenLastCalledWith(false);
  });
  it('keeps one client active when a background task outlives foreground lifecycle/unmount', () => {
    const { client, runtime } = setup();
    const unmount = runtime.mountForeground(); runtime.setForegroundActive(true);
    const release = runtime.beginBackground();
    runtime.setForegroundActive(false); unmount();
    expect(runtime.isBackgroundActive).toBe(true);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.setActive).toHaveBeenLastCalledWith(true);
    release();
    expect(runtime.isBackgroundActive).toBe(false);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.setActive).toHaveBeenLastCalledWith(false);
  });
  it('rejects concurrent background jobs and makes release idempotent', () => {
    const { client, runtime } = setup();
    const release = runtime.beginBackground();
    expect(() => runtime.beginBackground()).toThrow('already');
    release(); release();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    const nextRelease = runtime.beginBackground(); nextRelease();
    expect(client.disconnect).toHaveBeenCalledTimes(2);
  });
  it('does not reset or reconnect an active headless session when the app mounts', async () => {
    const { client, runtime } = setup();
    const release = runtime.beginBackground();
    const unmount = runtime.mountForeground(); runtime.setForegroundActive(true);
    expect(runtime.initializeForeground(config)).toBe(false);
    await runtime.connectForeground();
    expect(client.configure).not.toHaveBeenCalled(); expect(client.connect).not.toHaveBeenCalled();
    release();
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.setActive).toHaveBeenLastCalledWith(true);
    unmount(); expect(client.disconnect).toHaveBeenCalledTimes(1);
  });
  it('preserves normal foreground startup and stops only when its last owner leaves', async () => {
    const { client, runtime } = setup();
    const first = runtime.mountForeground(); const second = runtime.mountForeground(); runtime.setForegroundActive(true);
    expect(runtime.initializeForeground(config)).toBe(true); await runtime.connectForeground();
    expect(client.configure).toHaveBeenCalledWith(config); expect(client.connect).toHaveBeenCalledTimes(1);
    first(); first(); expect(client.disconnect).not.toHaveBeenCalled();
    second(); expect(client.disconnect).toHaveBeenCalledTimes(1);
    runtime.mountForeground();
    expect(client.setActive).toHaveBeenLastCalledWith(false);
  });
  it('restores an inactive mounted app after a task and preserves its later foreground request', () => {
    const { client, runtime } = setup();
    const unmount = runtime.mountForeground(); runtime.setForegroundActive(true);
    const release = runtime.beginBackground(); runtime.setForegroundActive(false);
    expect(client.setActive).toHaveBeenLastCalledWith(true);
    release();
    expect(client.setActive).toHaveBeenLastCalledWith(false);
    runtime.setForegroundActive(true);
    expect(client.setActive).toHaveBeenLastCalledWith(true);
    unmount();
  });
  it('ignores an old release after a replacement task has acquired ownership', () => {
    const { client, runtime } = setup();
    const oldRelease = runtime.beginBackground(); oldRelease();
    const release = runtime.beginBackground();
    oldRelease();
    expect(runtime.isBackgroundActive).toBe(true);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    release();
    expect(client.disconnect).toHaveBeenCalledTimes(2);
  });
});
