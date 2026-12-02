import { AppRegistry, Platform } from 'react-native';
import { controlWidgetsBridge } from '../modules/control-widgets';
import { waitForReceiver } from '../nfc/receiverReady';
import { acquireSharedBackgroundConnection } from '../services/backgroundConnection';
import { connectionConfiguration, loadSettings } from '../services/settings';
import { sharedConnection } from '../services/sharedConnection';
import { assertWidgetTaskActive, BackgroundWidgetTask } from './BackgroundWidgetTask';
import { assertDialTaskActive, DialOverlayTask } from './DialOverlayTask';
import { assertMouseTaskActive, MouseWidgetTask } from './MouseWidgetTask';

const client = sharedConnection.client;
const task = new BackgroundWidgetTask({
  loadConnection: async () => connectionConfiguration(await loadSettings()),
  acquire: (owner, signal) => acquireSharedBackgroundConnection(owner, signal, () => assertWidgetTaskActive(signal)),
  prepareConnection: async (config, signal) => {
    assertWidgetTaskActive(signal);
    client.configure(config);
    const revision = client.configurationRevision;
    const assertTarget = () => {
      assertWidgetTaskActive(signal);
      if (client.configurationRevision !== revision) throw Error('The Mac connection changed. This widget action was canceled.');
    };
    const status = client.getSnapshot().status;
    if (!['connected', 'connecting', 'reconnecting', 'permission_required', 'authentication_required'].includes(status)) await client.connect();
    assertTarget();
    if (client.getSnapshot().status === 'error') throw Error(client.getSnapshot().message || 'Check the saved Mac connection in Remote Mac.');
    // The existing manager can fall back from Wi-Fi to the saved BLE peer.
    await waitForReceiver(client, 45_000, signal);
    assertTarget();
    return assertTarget;
  },
  client,
  isActionActive: async operationId => await controlWidgetsBridge?.isActionActive?.(operationId) === true,
  isLockScreenVoiceActionActive: async (operationId, hostId) => await controlWidgetsBridge?.isLockScreenVoiceActionActive?.(operationId, hostId) === true,
  complete: async (operationId, outcome) => { await controlWidgetsBridge?.completeAction(operationId, outcome); },
});

const dial = new DialOverlayTask({
  client,
  loadConnection: async () => connectionConfiguration(await loadSettings()),
  acquire: (owner, signal) => acquireSharedBackgroundConnection(owner, signal, () => assertDialTaskActive(signal)),
  prepareConnection: async (config, signal) => {
    assertDialTaskActive(signal);
    client.configure(config);
    const revision = client.configurationRevision;
    const assertTarget = () => {
      assertDialTaskActive(signal);
      if (client.configurationRevision !== revision) throw Error('The selected Mac changed. Touch the disc to reconnect.');
    };
    const status = client.getSnapshot().status;
    if (!['connected', 'connecting', 'reconnecting', 'permission_required', 'authentication_required'].includes(status)) await client.connect();
    assertTarget();
    if (client.getSnapshot().status === 'error') throw Error(client.getSnapshot().message || 'Check the saved Mac connection in Remote Mac.');
    await waitForReceiver(client, 45_000, signal);
    assertTarget();
    return assertTarget;
  },
  isActionActive: async id => await controlWidgetsBridge?.isActionActive?.(id) === true,
  setReady: async (id, ready, message) => await controlWidgetsBridge?.setDialReady?.(id, ready, message) === true,
  complete: async (id, outcome) => { await controlWidgetsBridge?.completeAction(id, outcome); },
});

const mouse = new MouseWidgetTask({
  client,
  loadSetup: async () => {
    const settings = await loadSettings();
    return { connection: connectionConfiguration(settings), pointerSensitivity: settings.pointerSensitivity,
      scrollSensitivity: settings.scrollSensitivity, naturalScroll: settings.naturalScroll, tapToClick: settings.tapToClick };
  },
  acquire: (owner, signal) => acquireSharedBackgroundConnection(owner, signal, () => assertMouseTaskActive(signal)),
  prepareConnection: async (configuration, signal) => {
    assertMouseTaskActive(signal);
    client.configure(configuration);
    const revision = client.configurationRevision;
    const assertTarget = () => {
      assertMouseTaskActive(signal);
      if (client.configurationRevision !== revision) throw Error('The selected Mac changed. Touch the pad to reconnect.');
    };
    const status = client.getSnapshot().status;
    if (!['connected', 'connecting', 'reconnecting', 'permission_required', 'authentication_required'].includes(status)) await client.connect();
    assertTarget();
    if (client.getSnapshot().status === 'error') throw Error(client.getSnapshot().message || 'Check the saved Mac connection in Remote Mac.');
    await waitForReceiver(client, 45_000, signal);
    assertTarget();
    return assertTarget;
  },
  isActionActive: async id => await controlWidgetsBridge?.isActionActive?.(id) === true,
  setReady: async (id, ready, message) => await controlWidgetsBridge?.setMouseReady?.(id, ready, message) === true,
  complete: async (id, outcome) => { await controlWidgetsBridge?.completeAction(id, outcome); },
});

if (Platform.OS === 'android') {
  controlWidgetsBridge?.addListener('onWidgetTaskEnded', event => { task.cancel(event.operationId); dial.cancel(event.operationId); mouse.cancel(event.operationId); });
  controlWidgetsBridge?.addListener('onDialAdjustment', event => { void dial.adjust(event); });
  controlWidgetsBridge?.addListener('onMouseInput', event => { void mouse.input(event); });
  AppRegistry.registerHeadlessTask('RemoteMacControlWidgetAction', () => data => task.run(data));
  AppRegistry.registerHeadlessTask('RemoteMacVoiceWidgetAction', () => data => task.runVoice(data));
  AppRegistry.registerHeadlessTask('RemoteMacLockScreenVoiceAction', () => data => task.runLockScreenVoice(data));
  AppRegistry.registerHeadlessTask('RemoteMacDialOverlaySession', () => data => dial.run(data));
  AppRegistry.registerHeadlessTask('RemoteMacMouseOverlaySession', () => data => mouse.run(data));
}
