import { ConnectionManager } from '../networking/ConnectionManager';
import type { BluetoothPeer } from '../networking/Transport';
import { bleBridge } from '../modules/bluetooth-transport';
import { credentials } from './credentials';
import { loadSettings, saveSettings } from './settings';
import { SharedConnectionRuntime } from './SharedConnectionRuntime';

type PairingListener = (peer: BluetoothPeer) => void | Promise<void>;
const pairingListeners = new Set<PairingListener>();
let pairingPersistence: Promise<void> = Promise.resolve();

const client = new ConnectionManager({
  credentials,
  bluetooth: bleBridge,
  onBluetoothPaired: peer => {
    const learned = { ...peer };
    const listeners = [...pairingListeners];
    // Foreground subscribers merge into their current settings ref. Without a UI,
    // merge only into the matching saved peer so an older task cannot replace a new selection.
    const writes = listeners.map(listener => {
      try { return Promise.resolve(listener(learned)); }
      catch (error) { return Promise.reject(error); }
    });
    // Observe rejections immediately even if a previous write is still pending.
    const observedWrites = Promise.allSettled(writes);
    const previous = pairingPersistence.catch(() => undefined);
    pairingPersistence = previous.then(async () => {
      if (writes.length) {
        const results = await observedWrites;
        const failure = results.find(result => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
        return;
      }
      const saved = await loadSettings();
      if (saved.bluetooth?.id === learned.id && client.getSnapshot().bluetooth?.id === learned.id) {
        await saveSettings({ ...saved, bluetooth: learned });
      }
    });
    // Keep persistence failures observable via flushPairingPersistence without an
    // unhandled rejection while a normal foreground connection is being paired.
    void pairingPersistence.catch(() => {});
  },
});

/** Exactly one JS ConnectionManager for the visible controls and Android Headless JS. */
export const sharedConnection = Object.assign(new SharedConnectionRuntime(client), {
  subscribeBluetoothPaired(listener: PairingListener): () => void {
    pairingListeners.add(listener);
    return () => { pairingListeners.delete(listener); };
  },
  flushPairingPersistence(): Promise<void> { return pairingPersistence; },
});
