import { requireOptionalNativeModule } from 'expo-modules-core';

export interface SharedUrlPayload {
  url: string;
  callerPackage?: string | null;
}

export interface ShareTargetBridge {
  /** Returns the shared URL from the launch/new intent, or null if none. Clears state after reading. */
  getInitialSharedUrl(): Promise<SharedUrlPayload | null>;
  addListener(event: 'onSharedUrl', listener: () => void): { remove(): void };
}

/** Native module; null on non-Android or when the native build is unavailable. */
export const shareTargetBridge =
  requireOptionalNativeModule<ShareTargetBridge>('ShareTarget') ?? null;

