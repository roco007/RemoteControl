import { describe, expect, it, vi } from 'vitest';
import { executeNfcAction, type NfcExecutionContext } from './action-execution';

function setup() {
  const client = {
    performSystemAction: vi.fn(async (action: string, id: string) => ({ id, action, ok: true })),
    listInstalledApps: vi.fn(async () => [{ id: '/Applications/Notes.app', name: 'Notes' }]),
    getReceiverStatus: vi.fn(async () => ({ permission: true })),
    getSnapshot: () => ({ status: 'connected', endpoint: { host: 'mac.local', port: 9876 } }),
  };
  const context = { client, openUrl: vi.fn(async () => {}), openApplication: vi.fn(async () => {}), fetch: vi.fn(async () => ({ ok: true, body: { cancel: vi.fn() } })) };
  return { ...context, context: context as unknown as NfcExecutionContext };
}
describe('NFC action transport adaptation', () => {
  it('resolves legacy friendly Mac app names and uses acknowledged shared commands', async () => {
    const { context, client, fetch } = setup();
    await executeNfcAction({ actionType: 'open_application', target: 'server', val: 'Notes', serverBaseUrl: 'http://mac.local:3001' }, context, 'nfc-1');
    expect(client.performSystemAction).toHaveBeenCalledWith('open_app', 'nfc-1', { appId: '/Applications/Notes.app' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps phone apps distinct and external triggers strictly HTTP-only', async () => {
    const { context, openUrl, openApplication, fetch, client } = setup();
    await executeNfcAction({ actionType: 'open_application', val: 'com.example.app' }, context, 'nfc-1');
    expect(openApplication).toHaveBeenCalledWith('com.example.app');
    await executeNfcAction({ actionType: 'trigger', val: 'https://example.com/hook' }, context, 'nfc-2');
    expect(fetch).toHaveBeenCalledOnce(); expect(openUrl).not.toHaveBeenCalled(); expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('requires explicit rebinding before sending an imported action to a different Mac', async () => {
    const { context, client, fetch } = setup();
    await expect(executeNfcAction({ actionType: 'open_application', target: 'server', val: 'Notes', serverBaseUrl: 'http://different-mac:3001' }, context, 'nfc-1')).rejects.toThrow(/different Mac/i);
    expect(client.performSystemAction).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('maps old companion routes to the current paired connection and never toggles lock for unlock', async () => {
    const { context, client, fetch } = setup();
    await executeNfcAction({ actionType: 'trigger', val: 'http://mac.local:3001/unlock' }, context, 'nfc-1');
    expect(client.performSystemAction).toHaveBeenCalledWith('unlock', 'nfc-1', undefined);
    await executeNfcAction({ actionType: 'command', target: 'server', val: 'health' }, context, 'nfc-2');
    expect(client.getReceiverStatus).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
  it('reports receiver failure and refuses arbitrary command paths', async () => {
    const { context, client } = setup();
    client.performSystemAction.mockResolvedValueOnce({ id: 'nfc-1', action: 'unlock', ok: false });
    await expect(executeNfcAction({ actionType: 'command', target: 'server', val: 'unlock' }, context, 'nfc-1')).rejects.toThrow(/could not complete/i);
    await expect(executeNfcAction({ actionType: 'command', target: 'server', val: 'rm/all' }, context, 'nfc-2')).rejects.toThrow(/unsupported/i);
  });
  it('keeps unsupported play URLs from falling through to a browser or HTTP', async () => {
    const { context, client, fetch } = setup();
    await expect(executeNfcAction({ actionType: 'trigger', val: 'http://mac.local:3001/play?url=https%3A%2F%2Fexample.com' }, context, 'nfc-1')).rejects.toThrow(/YouTube/i);
    expect(fetch).not.toHaveBeenCalled(); expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('recognizes IPv6 companion routes over the selected shared receiver', async () => {
    const { context, client, fetch } = setup();
    context.client.getSnapshot = () => ({ status: 'connected', transport: 'bluetooth' });
    context.legacyHosts = ['fd00::1'];
    await executeNfcAction({ actionType: 'trigger', val: 'http://[fd00::1]:3001/health' }, context, 'nfc-v6');
    expect(client.getReceiverStatus).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });
  it('uses the active Wi-Fi endpoint instead of a newly edited host', async () => {
    const { context, client } = setup(); context.legacyHosts = ['different-mac'];
    await expect(executeNfcAction({ actionType: 'command', target: 'server', val: 'unlock', serverBaseUrl: 'http://different-mac:3001' }, context, 'nfc-stale')).rejects.toThrow(/different Mac/i);
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('pins the receiver across an asynchronous app lookup', async () => {
    const { context, client } = setup();
    let resolve!: (apps: { id: string; name: string }[]) => void;
    let serverId = 'original';
    context.client.getSnapshot = () => ({ status: 'connected', serverId });
    context.expectedServerId = 'original';
    client.listInstalledApps.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
    const request = executeNfcAction({ actionType: 'open_application', target: 'server', val: 'Notes' }, context, 'nfc-pinned');
    serverId = 'replacement'; resolve([{ id: '/Applications/Notes.app', name: 'Notes' }]);
    await expect(request).rejects.toThrow(/changed/i);
    expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('does not fall back to legacy HTTP when the batch changes receivers', async () => {
    const { context, fetch, client } = setup();
    context.expectedServerId = 'original'; context.legacyHosts = ['original-mac'];
    context.client.getSnapshot = () => ({ status: 'connected', serverId: 'replacement', endpoint: { host: 'replacement-mac', port: 9876 } });
    await expect(executeNfcAction({ actionType: 'trigger', val: 'http://original-mac:3001/unlock' }, context, 'nfc-switched')).rejects.toThrow(/changed/i);
    expect(fetch).not.toHaveBeenCalled(); expect(client.performSystemAction).not.toHaveBeenCalled();
  });
  it('never equates an unverified saved Wi-Fi host with a different Bluetooth receiver', async () => {
    const { context, fetch, client } = setup();
    context.expectedServerId = 'mac-b'; context.unverifiedHosts = ['mac-a.local'];
    context.client.getSnapshot = () => ({ status: 'connected', transport: 'bluetooth', serverId: 'mac-b' });
    await expect(executeNfcAction({ actionType: 'command', target: 'server', val: 'unlock', serverBaseUrl: 'http://mac-a.local:3001' }, context, 'nfc-bt')).rejects.toThrow(/different Mac/i);
    await expect(executeNfcAction({ actionType: 'trigger', val: 'http://mac-a.local:3001/unlock' }, context, 'nfc-bt-trigger')).rejects.toThrow(/not verified/i);
    expect(fetch).not.toHaveBeenCalled(); expect(client.performSystemAction).not.toHaveBeenCalled();
  });
});
