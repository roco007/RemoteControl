import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { nfcReader, type NfcScan } from '../modules/nfc-reader';
import { gestureBridge } from '../modules/gesture-service';
import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ConnectionSnapshot } from '../networking/types';
import { executeNfcAction, isReceiverTrigger } from './action-execution';
import { NfcController } from './NfcController';
import { nfcBatchGate } from './NfcBatchGate';
import { openPhoneApplication } from './phoneApplication';
import { waitForReceiver } from './receiverReady';
import { findTagForSerial, type ConfiguredNfcTag, type NfcConfig } from './tag-routing';

interface Options { client: ConnectionManager; connection: ConnectionSnapshot; config: NfcConfig; paused?: boolean; loaded?: boolean; receiverHost?: string }
const detail = (error: unknown) => error instanceof Error ? error.message : 'NFC operation failed.';

/** Mounted once with the app, independently of which control tab is visible. */
export function useNfc(options: Options) {
  const latest = useRef(options); latest.current = options;
  const [scannerStatus, setScannerStatus] = useState('Checking NFC…');
  const [scannerError, setScannerError] = useState<string>();
  const [lastScan, setLastScan] = useState<NfcScan>();
  const seen = useRef(new Set<string>());
  const alive = useRef(true);
  const manual = useRef(false);
  const initialWaiting = useRef(false);
  const currentActive = useRef(AppState.currentState === 'active');
  const waiting = useRef<(() => void) | undefined>(undefined);
  const deferredIntent = useRef<NfcScan | undefined>(undefined);
  const controller = useMemo(() => new NfcController(async (action, id, _index, receiver) => {
    if (receiver?.serverId && (action.target === 'server' || isReceiverTrigger(action, receiver.host))) await waitForReceiver(options.client);
    if (!alive.current) throw Error('The NFC action list was closed. Remaining actions were not run.');
    return executeNfcAction(action, {
    client: options.client,
    openUrl: url => Linking.openURL(url),
    openApplication: value => openPhoneApplication(value, gestureBridge, url => Linking.openURL(url), Platform.OS),
    fetch: (input, init) => fetch(input, init),
    legacyHosts: receiver?.host ? [receiver.host] : [],
    unverifiedHosts: receiver?.unverifiedHost ? [receiver.unverifiedHost] : [],
    expectedServerId: receiver?.serverId,
  }, id); }, () => ({ serverId: options.client.getSnapshot().serverId ?? null,
    host: options.client.getSnapshot().verifiedReceiverEndpoint?.host,
    unverifiedHost: latest.current.receiverHost }), true, nfcBatchGate), [options.client]);
  const [runState, setRunState] = useState(controller.getSnapshot());
  useEffect(() => controller.subscribe(() => setRunState(controller.getSnapshot())), [controller]);
  useEffect(() => { controller.clearCompleted(); }, [controller, options.config]);
  const runTag = async (tag: ConfiguredNfcTag) => { const accepted = await controller.run(tag); if (!accepted && alive.current) setScannerError('An NFC action list is already running, or this tag has no actions.'); };
  const runAction = async (tag: ConfiguredNfcTag, index: number) => { const accepted = await controller.run(tag, index); if (!accepted && alive.current) setScannerError('Another NFC action list is already running.'); };

  useEffect(() => {
    alive.current = true;
    controller.activate();
    return () => { alive.current = false; waiting.current?.(); controller.dispose(); };
  }, [controller]);

  useEffect(() => {
    const reader = nfcReader;
    if (!reader) { setScannerStatus(Platform.OS === 'web' ? 'Tag scanning is available in the phone app.' : 'Install a native build with NFC support.'); return; }
    if (options.loaded === false) { void reader.stop().catch(() => {}); return; }
    let cancelled = false;
    const ready = () => !cancelled && !manual.current && latest.current.loaded !== false && !latest.current.paused && currentActive.current;
    const receive = async (scan: NfcScan) => {
      if (cancelled || seen.current.has(scan.scanId)) return;
      if (Date.now() - scan.detectedAt > 30_000) return;
      if (!currentActive.current && scan.source === 'intent') { deferredIntent.current = scan; return; }
      if (!ready()) { setLastScan(scan); setScannerStatus('Tag detected while actions are paused. Run its saved actions when ready.'); return; }
      seen.current.add(scan.scanId);
      if (seen.current.size > 128) seen.current.delete(seen.current.values().next().value!);
      setLastScan(scan); setScannerError(undefined);
      console.info('[NFC]', { event: 'tag_detected', source: scan.source });
      const tag = findTagForSerial(latest.current.config, scan.serialId);
      if (!tag) { setScannerStatus('Unknown tag. Add it to your local mapping.'); return; }
      // One fresh cold-launch scan may wait for the existing manager to finish its
      // startup. This never reconnects, opens a transport or retries an action.
      if (scan.source === 'intent' && tag.actions.some(action => action.target === 'server' || isReceiverTrigger(action, latest.current.receiverHost)) && options.client.getSnapshot().status !== 'connected') {
        if (initialWaiting.current) return;
        initialWaiting.current = true;
        setScannerStatus('Tag detected. Waiting for the shared Mac connection…');
        await new Promise<void>(resolve => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          let unsubscribe = () => {};
          const finish = () => { clearTimeout(timer); unsubscribe(); waiting.current = undefined; resolve(); };
          unsubscribe = options.client.subscribe(() => {
            if (['connected', 'authentication_required', 'permission_required'].includes(options.client.getSnapshot().status)) finish();
          });
          timer = setTimeout(finish, 12_000); waiting.current = finish;
          if (options.client.getSnapshot().status === 'connected') finish();
        });
        initialWaiting.current = false;
      }
      if (!ready()) return;
      setScannerStatus(`Matched ${tag.name}.`);
      await runTag(tag);
    };
    const tags = reader.addListener('onTag', scan => { void receive(scan).catch(error => { if (!cancelled) setScannerError(detail(error)); }); });
    const errors = reader.addListener('onError', error => { if (!cancelled) setScannerError(error.message); });
    const activate = async () => {
      if (!ready()) { await reader.stop(); return; }
      const status = await reader.getStatus();
      if (cancelled) return;
      setScannerStatus(!status.supported ? 'This device does not support NFC.' : !status.enabled ? 'Enable NFC in phone settings.' : Platform.OS === 'android' ? 'Ready for a tag.' : 'Tap Scan tag to start an NFC session.');
      if (!status.supported || !status.enabled || !ready()) return;
      const initial = deferredIntent.current ?? await reader.getInitialTag();
      deferredIntent.current = undefined;
      if (initial) await receive(initial);
      if (ready() && Platform.OS === 'android') await reader.start();
    };
    const lifecycle = AppState.addEventListener('change', state => {
      currentActive.current = state === 'active';
      if (state === 'active') void activate().catch(error => { if (!cancelled) setScannerError(detail(error)); });
      else void reader.stop().catch(() => {});
    });
    void activate().catch(error => { if (!cancelled) setScannerError(detail(error)); });
    return () => { cancelled = true; waiting.current?.(); tags.remove(); errors.remove(); lifecycle.remove(); void reader.stop().catch(() => {}); };
  }, [options.client, options.paused, options.loaded, controller]);

  const scan = async () => {
    if (!nfcReader) { const error = Error('Tag scanning requires a native phone build with NFC.'); setScannerError(error.message); throw error; }
    if (manual.current) throw Error('An NFC scan is already in progress.');
    manual.current = true; setScannerError(undefined); setScannerStatus('Hold a tag near your phone…');
    try {
      const value = await nfcReader.scan();
      seen.current.add(value.scanId);
      if (alive.current) { setLastScan(value); setScannerStatus('Tag scanned. Select its actions or add it to your mapping.'); }
      return value;
    } catch (error) { if (alive.current) setScannerError(detail(error)); throw error; }
    finally {
      manual.current = false;
      if (alive.current && currentActive.current && !latest.current.paused && Platform.OS === 'android') await nfcReader.start().catch(error => setScannerError(detail(error)));
    }
  };
  const pending = options.connection.systemAction;
  const pendingUnknown = pending?.state === 'unknown' && (pending.id === runState.operationId || pending.id.startsWith('nfc-'));
  return {
    ...runState, scannerStatus, scannerError, lastScan, scan, runTag, runAction, pendingUnknown,
    continueActions: controller.continueActions,
    cancelRemaining: controller.cancelRemaining,
    cancelScan: async () => { await nfcReader?.stop(); },
    resumeUnknown: () => { if (pendingUnknown && pending) options.client.resumeSystemActions(pending.id); },
  };
}
