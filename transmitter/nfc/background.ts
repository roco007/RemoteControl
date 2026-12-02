import { AppRegistry, Platform } from 'react-native';
import { nfcReader } from '../modules/nfc-reader';
import { connectionConfiguration, loadSettings } from '../services/settings';
import { sharedConnection } from '../services/sharedConnection';
import { acquireSharedBackgroundConnection } from '../services/backgroundConnection';
import { BackgroundNfcTask, assertNfcTaskActive } from './BackgroundNfcTask';
import { nfcBatchGate } from './NfcBatchGate';
import { localNfcConfig } from './localConfig';
import { waitForReceiver } from './receiverReady';

const client = sharedConnection.client;
const task = new BackgroundNfcTask({
  gate: nfcBatchGate,
  load: async () => {
    const [document, settings] = await Promise.all([localNfcConfig.load(), loadSettings()]);
    return { tags: document.tags, connection: connectionConfiguration(settings) };
  },
  acquire: (owner, signal) => acquireSharedBackgroundConnection(owner, signal, () => assertNfcTaskActive(signal)),
  prepareConnection: async (config, signal) => {
    assertNfcTaskActive(signal);
    client.configure(config);
    const status = client.getSnapshot().status;
    if (!['connected', 'connecting', 'reconnecting', 'permission_required', 'authentication_required'].includes(status)) await client.connect();
    assertNfcTaskActive(signal);
    if (client.getSnapshot().status === 'error') throw Error(client.getSnapshot().message || 'Check the saved Mac connection in Remote Mac.');
    // Automatic mode needs time for the first Wi-Fi attempt and saved BLE peer.
    await waitForReceiver(client, 55_000, signal);
    assertNfcTaskActive(signal);
    if (client.getSnapshot().status === 'authentication_required') throw Error('Pair with your Mac in Remote Mac once before using background NFC.');
  },
  context: () => ({
    client,
    // Android does not reliably permit launching phone activities from a service.
    // This must never silently redirect a Mac action into the phone browser.
    openUrl: async () => { throw Error('This action opens a phone app. Run it from the NFC section.'); },
    openApplication: async () => { throw Error('This action opens a phone app. Run it from the NFC section.'); },
    fetch: (input, init) => fetch(input, init),
  }),
  complete: async (scanId, message, success) => { await nfcReader?.completeBackgroundTask?.(scanId, message, success); },
});

if (Platform.OS === 'android') {
  nfcReader?.addListener('onBackgroundTaskEnded', event => task.cancel(event.scanId));
  AppRegistry.registerHeadlessTask('RemoteMacNfc', () => data => task.run(data));
}
