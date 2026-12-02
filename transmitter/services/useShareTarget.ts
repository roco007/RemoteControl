import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { shareTargetBridge } from '../modules/share-target';
import { handleSharedUrl, type ShareResult, type ShareClient } from './shareTarget';

export type ShareToast =
  | { status: 'sending'; message: string }
  | { status: 'done'; message: string }
  | { status: 'error'; message: string }
  | null;

/**
 * Drains the pending Android share intent (ACTION_SEND) on mount and whenever
 * the app returns to the foreground from a share sheet tap.  Calls
 * handleSharedUrl with the existing RemoteClient and returns transient toast
 * state so the caller can render user-facing feedback.
 */
export function useShareTarget(
  client: ShareClient,
  onDisconnected?: () => void,
  ready = true,
): { toast: ShareToast; dismissToast: () => void } {
  const [toast, setToast] = useState<ShareToast>(null);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  const scheduleAutoDismiss = useCallback((delay = 3000) => {
    clearTimeout(dismissTimer.current);
    dismissTimer.current = setTimeout(() => {
      if (alive.current) setToast(null);
    }, delay);
  }, []);

  const dismissToast = useCallback(() => {
    clearTimeout(dismissTimer.current);
    setToast(null);
  }, []);

  const processShare = useCallback(async () => {
    if (!ready || !shareTargetBridge) return;
    let payload: { url: string; callerPackage?: string | null } | null;
    try {
      payload = await shareTargetBridge.getInitialSharedUrl();
    } catch {
      return; // Bridge unavailable — not an Android build.
    }
    if (!payload?.url) return;

    if (!alive.current) return;
    clearTimeout(dismissTimer.current);
    setToast({ status: 'sending', message: 'Opening on Mac…' });

    const id = `share-${Date.now()}`;
    let result: ShareResult;
    try {
      result = await handleSharedUrl(payload.url, client, id);
    } catch {
      result = { status: 'error', message: 'Unexpected error.' };
    }

    if (!alive.current) return;

    switch (result.status) {
      case 'sent':
        setToast({ status: 'done', message: 'Opened on Mac' });
        scheduleAutoDismiss(2500);
        break;
      case 'disconnected':
        setToast({ status: 'error', message: "Couldn't open on Mac — Mac is not connected." });
        scheduleAutoDismiss(5000);
        onDisconnected?.();
        break;
      case 'invalid_url':
        setToast({ status: 'error', message: 'Shared text does not contain a valid URL.' });
        scheduleAutoDismiss(3500);
        break;
      case 'error':
        setToast({ status: 'error', message: result.message || 'Could not open URL on Mac.' });
        scheduleAutoDismiss(4000);
        break;
    }
  }, [client, onDisconnected, scheduleAutoDismiss, ready]);

  // Keep the listener current without rerunning the drain on every UI render.
  const processShareRef = useRef(processShare);
  processShareRef.current = processShare;

  // Drain on cold-start and on foreground resume from share sheet.
  useEffect(() => {
    alive.current = true;
    if (ready) void processShareRef.current();

    const handleAppState = (next: AppStateStatus) => {
      if (next === 'active') void processShareRef.current();
    };
    const sub = AppState.addEventListener('change', handleAppState);
    // New intents can arrive while already active, or after the resume event.
    const shared = shareTargetBridge?.addListener('onSharedUrl', () => { void processShareRef.current(); });

    return () => {
      alive.current = false;
      clearTimeout(dismissTimer.current);
      sub.remove();
      shared?.remove();
    };
  }, [ready]);

  return { toast, dismissToast };
}

