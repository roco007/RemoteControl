import { gestureBridge } from '../modules/gesture-service';
import { bleBridge } from '../modules/bluetooth-transport';
import { sharedConnection } from './sharedConnection';
import { acquireBackgroundConnectionLease } from './BackgroundConnectionLease';

/** Existing shared manager only; this adapter creates no transport or receiver. */
export const acquireSharedBackgroundConnection = (owner: string, signal: AbortSignal, assertActive?: () => void) =>
  acquireBackgroundConnectionLease({ client: sharedConnection.client, runtime: sharedConnection,
    gesture: gestureBridge, bluetooth: bleBridge }, owner, signal, assertActive);
