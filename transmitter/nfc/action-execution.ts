import type { InstalledApplication, ReceiverStatus, SystemAction } from '../../shared/protocol';
import { normalizeOpenUrl } from '../../shared/openUrl';
import type { SystemActionParameters } from '../networking/RemoteClient';
import type { ConnectionSnapshot, SystemActionCompletion } from '../networking/types';
import { SystemActionDispatchError } from '../networking/types';
import { normalizeCommandPath, triggerUrl, type NfcAction } from './tag-routing';
import { isYouTubeMediaUrl } from './youtubeMediaUrl';

export interface NfcExecutionContext {
  client: {
    getSnapshot(): ConnectionSnapshot;
    listInstalledApps(): Promise<InstalledApplication[]>;
    getReceiverStatus(): Promise<ReceiverStatus>;
    performSystemAction(action: SystemAction, id: string, parameters?: SystemActionParameters): Promise<SystemActionCompletion>;
  };
  openUrl(url: string): Promise<unknown>;
  openApplication(app: string): Promise<void>;
  fetch: typeof globalThis.fetch;
  /** Imported profile hosts identify old launcher URLs; they never select a new transport. */
  legacyHosts?: readonly string[];
  /** Captured once when the user/scan starts the batch; null means no receiver was paired then. */
  expectedServerId?: string | null;
  unverifiedHosts?: readonly string[];
}

function assertReceiver(context: NfcExecutionContext) {
  if (context.expectedServerId !== undefined && (!context.expectedServerId || context.client.getSnapshot().serverId !== context.expectedServerId)) {
    throw new SystemActionDispatchError('not_sent', 'The Mac connection changed during this NFC action list. No command was sent. Connect to the intended Mac and run it again.');
  }
}
async function perform(context: NfcExecutionContext, action: SystemAction, id: string, parameters?: SystemActionParameters) {
  assertReceiver(context);
  const result = await context.client.performSystemAction(action, id, parameters);
  if (!result.ok) throw Error(result.message || 'The Mac could not complete this NFC action.');
}
async function openMacApplication(value: string, context: NfcExecutionContext, id: string) {
  let appId = value.trim();
  if (!appId.startsWith('/')) {
    const apps = await context.client.listInstalledApps();
    const name = appId.toLocaleLowerCase().replace(/\.app$/, '');
    const matches = apps.filter(app => app.id === appId || app.name.toLocaleLowerCase() === name || app.id.split('/').at(-1)?.replace(/\.app$/i, '').toLocaleLowerCase() === name);
    if (matches.length !== 1) throw Error(matches.length ? 'Several Mac apps have this name. Select the exact app from the picker.' : 'This app was not found on the connected Mac. Choose it from the Mac app picker.');
    appId = matches[0]!.id;
  }
  await perform(context, 'open_app', id, { appId });
}
async function openMacUrl(value: string, context: NfcExecutionContext, id: string, youtubeOnly = false) {
  const url = normalizeOpenUrl(value);
  if (!url) throw Error('Mac URL actions require a valid HTTP or HTTPS URL.');
  if (youtubeOnly && !isYouTubeMediaUrl(url)) throw Error('Play actions require a valid HTTPS YouTube video or playlist URL.');
  await perform(context, 'open_url', id, { url });
}
async function command(path: string, context: NfcExecutionContext, id: string) {
  assertReceiver(context);
  const normalized = normalizeCommandPath(path);
  if (normalized === 'unlock') return perform(context, 'unlock', id);
  if (normalized === 'health' || normalized === 'unlock/status') {
    const status = await context.client.getReceiverStatus();
    if (normalized === 'unlock/status' && !status.permission) throw Error('Enable Accessibility for Remote Mac Control on the Mac.');
    return;
  }
  if (normalized.startsWith('open/')) return openMacApplication(normalized.slice(5), context, id);
  if (normalized === 'apps') { await context.client.listInstalledApps(); return; }
  throw Error('Unsupported receiver command. Use unlock, unlock/status, health, apps, or Open App / Open URL.');
}
function hostname(address: string): string | undefined {
  try {
    const bare = !address.includes('://') && !address.startsWith('[') && address.split(':').length > 2 ? `[${address}]` : address;
    return new URL(bare.includes('://') ? bare : `http://${bare}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch { return undefined; }
}
function selectedHosts(context: NfcExecutionContext) {
  const snapshot = context.client.getSnapshot();
  const endpoint = snapshot.endpoint ?? snapshot.verifiedReceiverEndpoint;
  const hosts = endpoint ? [endpoint.host] : context.legacyHosts ?? [];
  return hosts.map(hostname);
}
export function isReceiverTrigger(action: NfcAction, host: string | undefined, port = 9876): boolean {
  if (action.actionType !== 'trigger' || !host) return false;
  try { const url = new URL(action.val); return hostname(url.origin) === hostname(host) && (url.port === '3001' || url.port === String(port)); } catch { return false; }
}
/** Adapt known old launcher routes; arbitrary phone triggers remain HTTP-only. */
async function companionTrigger(url: URL, context: NfcExecutionContext, id: string): Promise<boolean> {
  const hosts = context.expectedServerId === undefined ? selectedHosts(context) : (context.legacyHosts ?? []).map(hostname);
  const matches = hosts.includes(hostname(url.origin));
  const unverified = (context.unverifiedHosts ?? []).map(hostname).includes(hostname(url.origin));
  if (!matches && !unverified) return false;
  // RemoteControl uses a different wire protocol on 9876. Never HTTP-fetch that port.
  if (url.port !== '3001' && url.port !== String(context.client.getSnapshot().endpoint?.port ?? 9876)) return false;
  if (!matches) throw Error('This imported Mac address is not verified for the Bluetooth receiver. Connect over Wi-Fi once or edit the action to use the connected Mac.');
  assertReceiver(context);
  if (url.username || url.password || url.hash) throw Error('Legacy receiver URLs must not contain credentials or fragments.');
  const app = /^\/open\/([^/]+)$/.exec(url.pathname);
  if (app && !url.search) { await openMacApplication(decodeURIComponent(app[1]!), context, id); return true; }
  if (url.pathname === '/open-url' || url.pathname === '/play') {
    const params = [...url.searchParams];
    if (params.length !== 1 || params[0]?.[0] !== 'url') throw Error('Receiver URL action requires one url parameter.');
    await openMacUrl(params[0][1], context, id, url.pathname === '/play'); return true;
  }
  if (url.search) throw Error('This receiver command does not accept query parameters.');
  await command(url.pathname, context, id); return true;
}

export async function executeNfcAction(action: NfcAction, context: NfcExecutionContext, id: string): Promise<void> {
  if (action.target === 'server') {
    assertReceiver(context);
    if (action.serverBaseUrl) {
      const savedHost = hostname(action.serverBaseUrl);
      if (!savedHost || !selectedHosts(context).includes(savedHost)) throw Error('This action was saved for a different Mac. Edit it and choose Use connected Mac, or connect to that Mac in connection settings.');
    }
    if (action.actionType === 'open_application') return openMacApplication(action.val, context, id);
    if (action.actionType === 'open_url') return openMacUrl(action.val, context, id);
    if (action.actionType === 'command') return command(action.val, context, id);
    throw Error('Server actions require Open App, Open URL, or Commands.');
  }
  if (action.actionType === 'command') throw Error('Commands require a server target.');
  if (action.actionType === 'open_url') { await context.openUrl(action.val); return; }
  if (action.actionType === 'open_application') { await context.openApplication(action.val); return; }
  const url = triggerUrl(action.val);
  if (await companionTrigger(new URL(url), context, id)) return;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  try {
    const response = await context.fetch(url, { method: 'GET', signal: abort.signal });
    await response.body?.cancel();
    if (!response.ok) throw Error(`Trigger request failed (HTTP ${response.status}).`);
  } finally { clearTimeout(timer); }
}
