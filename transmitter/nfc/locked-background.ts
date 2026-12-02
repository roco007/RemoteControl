import { AppRegistry, Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { controlWidgetsBridge } from '../modules/control-widgets';
import { sharedConnection } from '../services/sharedConnection';
import { acquireSharedBackgroundConnection } from '../services/backgroundConnection';
import { connectionConfiguration, loadSettings } from '../services/settings';
import { localNfcConfig } from './localConfig';
import { nfcBatchGate } from './NfcBatchGate';
import { waitForReceiver } from './receiverReady';
import { assertLockScreenNfcActive, LockScreenNfcTask } from './LockScreenNfcTask';

const client = sharedConnection.client;
const task = new LockScreenNfcTask({
  loadSaved: async () => {
    // Both reads are non-mutating. In particular, do not use the editor's recovery load().
    const [document, settings] = await Promise.all([localNfcConfig.loadReadOnly(), loadSettings()]);
    return { document, connection: connectionConfiguration(settings) };
  },
  client, gate: nfcBatchGate, makeId: randomUUID,
  acquire: (owner, signal) => acquireSharedBackgroundConnection(owner, signal, () => assertLockScreenNfcActive(signal)),
  prepareConnection: async (configuration, signal) => {
    assertLockScreenNfcActive(signal); client.configure(configuration);
    const revision = client.configurationRevision;
    const assertTarget = () => {
      assertLockScreenNfcActive(signal);
      if (client.configurationRevision !== revision) throw Error('The selected Mac changed. Reopen the NFC panel.');
    };
    if (!['connected', 'connecting', 'reconnecting', 'permission_required', 'authentication_required'].includes(client.getSnapshot().status)) await client.connect();
    assertTarget();
    if (client.getSnapshot().status === 'error') throw Error(client.getSnapshot().message || 'Check the saved connection in Remote Mac.');
    await waitForReceiver(client, 45_000, signal); assertTarget(); return assertTarget;
  },
  fetch: (input, init) => fetch(input, init),
  isActionActive: async id => Boolean(controlWidgetsBridge?.publishLockScreenNfcCatalog && controlWidgetsBridge?.setLockScreenNfcProgress)
    && await controlWidgetsBridge?.isActionActive?.(id) === true,
  publishCatalog: async (id, catalogId, rows) => await controlWidgetsBridge?.publishLockScreenNfcCatalog?.(id, catalogId, rows) === true,
  progress: async (id, message) => await controlWidgetsBridge?.setLockScreenNfcProgress?.(id, message) === true,
  complete: async (id, outcome) => { await controlWidgetsBridge?.completeAction(id, outcome); },
});
if (Platform.OS === 'android') {
  controlWidgetsBridge?.addListener('onWidgetTaskEnded', event => task.cancel(event.operationId));
  AppRegistry.registerHeadlessTask('RemoteMacLockScreenNfc', () => data => task.run(data));
}
