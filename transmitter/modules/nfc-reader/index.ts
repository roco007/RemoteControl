import { requireOptionalNativeModule } from 'expo-modules-core';

export interface NfcScan {
  serialId: string;
  scanId: string;
  source: 'reader' | 'intent';
  detectedAt: number;
}
export interface NfcReaderStatus { supported: boolean; enabled: boolean; scanning: boolean }
type Subscription = { remove(): void };
export interface NfcReaderBridge {
  getStatus(): Promise<NfcReaderStatus>;
  /** Android keeps listening while foreground; iOS opens one system reader session. */
  start(): Promise<void>;
  /** Stops automatic reading and cancels a pending one-shot scan. */
  stop(): Promise<void>;
  /** One result, delivered only through this promise, with a 30 second timeout. */
  scan(): Promise<NfcScan>;
  /** Consumes the latest legacy foreground launch scan once. Cold Android scans use Headless JS. */
  getInitialTag(): Promise<NfcScan | null>;
  /** Finishes the matching Android headless task; a stale scan cannot end another task. */
  completeBackgroundTask(scanId: string, message: string, success: boolean): Promise<boolean>;
  addListener(name: 'onTag', listener: (tag: NfcScan) => void): Subscription;
  addListener(name: 'onError', listener: (error: { message: string }) => void): Subscription;
  addListener(name: 'onBackgroundTaskEnded', listener: (event: { scanId: string }) => void): Subscription;
}

/** Hardware-only bridge: NFC never opens a Wi-Fi or Bluetooth connection. */
export const nfcReader = requireOptionalNativeModule<NfcReaderBridge>('NfcReader');
