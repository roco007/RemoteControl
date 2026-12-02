import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { envelope, type ClientMessage, type ServerPayload } from '../../shared/protocol';
import { RemoteClient } from './RemoteClient';
import type { SocketLike } from './types';

const serverId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
class Socket implements SocketLike {
  readyState = 1; bufferedAmount = 0;
  onopen = null; onclose = null; onerror = null;
  onmessage: SocketLike['onmessage'] = null;
  sent: ClientMessage[] = [];
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState = 3; }
  async receive(payload: ServerPayload) { this.onmessage?.({ data: JSON.stringify(envelope(payload, 1)) }); for (let i = 0; i < 10; ++i) await Promise.resolve(); }
}
async function setup(permission = true, capabilities = ['receiver_status']) {
  const socket = new Socket();
  const client = new RemoteClient({ socketFactory: () => socket, credentials: {
    getIdentity: async () => ({ deviceId: serverId, deviceName: 'Phone' }), getToken: async () => 'a'.repeat(64), setToken: async () => {}, removeToken: async () => {},
  } });
  await client.connect({ host: 'mac.local', port: 9876 });
  await socket.receive({ type: 'connection', state: 'hello', serverId, name: 'Mac', permission, capabilities });
  await socket.receive({ type: 'authentication_result', ok: true, serverId, permission });
  return { client, socket };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
it('correlates authenticated status without requiring Accessibility or a second connection', async () => {
  const { client, socket } = await setup(false);
  const promise = client.getReceiverStatus();
  const request = socket.sent.at(-1)! as { type: string; id: string };
  expect(request.type).toBe('receiver_status');
  expect(client.getReceiverStatus()).toBe(promise);
  const status = { serverSessionId: serverId, platform: 'darwin' as const, uptimeSeconds: 7, permission: false, requestDeduplication: true as const };
  await socket.receive({ type: 'receiver_status_result', id: 'wrong', ...status });
  expect(client.getReceiverStatus()).toBe(promise);
  await socket.receive({ type: 'receiver_status_result', id: request.id, ...status });
  expect(await promise).toEqual(status);
  client.dispose();
});
it('fails read-only status on disconnect instead of replaying stale results', async () => {
  const { client } = await setup();
  const failed = expect(client.getReceiverStatus()).rejects.toThrow(/connection/i);
  client.disconnect(); await failed; client.dispose();
});
it('times out a status query and refuses old receivers', async () => {
  const { client } = await setup();
  const failed = expect(client.getReceiverStatus()).rejects.toThrow(/timed out/i);
  await vi.advanceTimersByTimeAsync(10_000); await failed; client.dispose();
  const old = await setup(true, []);
  await expect(old.client.getReceiverStatus()).rejects.toThrow(/update/i); old.client.dispose();
});
it('does not send unlock to a receiver without unlock-only support', async () => {
  const { client, socket } = await setup(true, ['system_actions', 'action_completion']);
  await expect(client.performSystemAction('unlock', 'nfc-unlock')).rejects.toMatchObject({ delivery: 'not_sent' });
  expect(socket.sent.some(m => m.type === 'system_action')).toBe(false); client.dispose();
});
