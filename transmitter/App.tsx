import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { Trackpad } from './components/Trackpad';
import { RemoteKeyboard } from './components/RemoteKeyboard';
import { SettingsScreen } from './screens/SettingsScreen';
import { getAppTheme, ThemeProvider, type AppTheme } from './components/theme';
import type { ThemeId } from './components/themes';
import { sharedConnection } from './services/sharedConnection';
import { bleBridge } from './modules/bluetooth-transport';
import type { ConnectionSnapshot } from './networking/types';
import type { BluetoothPeer } from './networking/Transport';
import { connectionConfiguration, defaultSettings, loadSettings, saveSettings, type Settings } from './services/settings';
import { InputEngine } from './services/InputEngine';
import { KeyboardController } from './services/KeyboardController';
import { GestureInterpreter } from './gestures/GestureInterpreter';
import { ShakeActionPanel } from './components/ShakeActionPanel';
import { useShakeActions } from './services/useShakeActions';
import { gestureSteps, gesturesForMode, type GestureKey } from './services/gestureSettings';
import { GestureSettings } from './components/GestureSettings';
import { useNativeGestures } from './services/useNativeGestures';
import { backgroundGesturesEligible } from './services/gestureAvailability';
import { gestureBridge, type GestureEvent } from './modules/gesture-service';
import { GestureActionController, gestureTransportActive, canRunFallbackGesture } from './services/GestureActionController';
import { SoundLightPanel } from './components/SoundLightPanel';
import { GestureCalibration } from './components/GestureCalibration';
import { useGestureCalibration } from './services/useGestureCalibration';
import { NfcScreen } from './nfc/NfcScreen';
import { HomeScreen } from './screens/HomeScreen';
import { VoiceControlPanel } from './components/VoiceControlPanel';
import { availableControls, availableMode, type ControllerMode } from './services/homeWidgets';
import type { HomeWidgets } from './services/settings';
import { useShareTarget } from './services/useShareTarget';

const labels: Record<ConnectionSnapshot['status'], string> = {
  connected: 'Connected', connecting: 'Connecting…', disconnected: 'Not connected', reconnecting: 'Reconnecting…', authentication_required: 'Pairing required', permission_required: 'Permission required', error: 'Connection lost',
};
function AwakeWhileConnected() { useKeepAwake(); return null; }

function Controller() {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const t = getAppTheme(settings.themeId);
  const s = useMemo(() => createStyles(t), [t]);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const [mode, setMode] = useState<ControllerMode>('home');
  const returnMode = useRef<ControllerMode>('home');
  if (mode !== 'settings') returnMode.current = mode;
  const modeTabs = [{ id: 'home' as const, label: 'Home', icon: '⌂' }, ...availableControls(settings.homeWidgets), { id: 'settings' as const, label: 'Settings', icon: '⚙' }];
  const [settingsSection, setSettingsSection] = useState<'appearance' | 'connection' | 'pairing'>('appearance');
  const showSettings = mode === 'settings';
  const [showGestures, setShowGestures] = useState(false);
  const [initialGesture, setInitialGesture] = useState<GestureKey | null>(null);
  const [cardNotice, setCardNotice] = useState('');
  const [triggeringCard, setTriggeringCard] = useState(false);
  const cardRequestPending = useRef(false);
  const [calibrationPaused, setCalibrationPaused] = useState(false);
  const calibrationPausedRef = useRef(false);
  const [softwareKeyboardVisible, setSoftwareKeyboardVisible] = useState(() => Keyboard.isVisible());
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState('');
  const { width, height } = useWindowDimensions();
  const compact = height < 540 && width > height;
  const dense = height < 740;
  const composing = mode === 'keyboard' && softwareKeyboardVisible && !showSettings && !showGestures && !calibrationPaused;
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setSoftwareKeyboardVisible(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setSoftwareKeyboardVisible(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const haptic = useCallback(() => {
    if (settingsRef.current.haptics && Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => {});
  }, []);
  const client = sharedConnection.client;
  useEffect(() => sharedConnection.mountForeground(), [client]);
  useEffect(() => {
    // A background task may finish pairing while this Activity is still loading
    // settings. Never merge a learned peer into the temporary default settings.
    if (!loaded) return;
    const applyPeer = async (peer: BluetoothPeer) => {
      const current = settingsRef.current;
      if (current.bluetooth?.id !== peer.id) return;
      if (current.bluetooth.name === peer.name && current.bluetooth.serverId === peer.serverId) return;
      const next = { ...current, bluetooth: peer };
      settingsRef.current = next; setSettings(next);
      await saveSettings(next).catch(() => setStorageError('Bluetooth selection could not be saved.'));
    };
    const unsubscribe = sharedConnection.subscribeBluetoothPaired(applyPeer);
    const learned = client.getSnapshot().bluetooth;
    if (learned) void applyPeer(learned);
    return unsubscribe;
  }, [client, loaded]);
  const input = useMemo(() => new InputEngine(payload => client.send(payload)), [client]);
  const keyboard = useMemo(() => new KeyboardController(payload => input.send(payload)), [input]);
  const interpreter = useMemo(() => new GestureInterpreter(input, () => settingsRef.current, haptic), [input, haptic]);
  const [, setActionVersion] = useState(0);
  const actionAlive = useRef(true);
  const gestureActions = useMemo(() => new GestureActionController(client, gestureBridge, () => { if (actionAlive.current) setActionVersion(value => value + 1); }, () => { input.clear(); keyboard.reset(); interpreter.reset(); }, Platform.OS === 'web' ? undefined : url => Linking.openURL(url)), [client, input, keyboard, interpreter]);
  const appActive = useRef(AppState.currentState === 'active');
  const controlsPaused = useRef(false); controlsPaused.current = showSettings || showGestures;
  const nextAction = useRef(0);
  const actionState = gestureActions.getSnapshot();
  const calibration = useGestureCalibration(blocked => {
    calibrationPausedRef.current = blocked;
    setCalibrationPaused(blocked);
    if (blocked) { input.clear(); keyboard.reset(); interpreter.reset(); }
  });
  const [connection, setConnection] = useState<ConnectionSnapshot>(client.getSnapshot());
  const connected = connection.status === 'connected';
  const supportsShake = connection.capabilities?.includes('system_actions') === true && connection.capabilities.includes('action_completion');
  const fallbackReady = gesturesForMode(settings.gestureMode, settings.gestureOrders).some(gesture => canRunFallbackGesture(gestureSteps(gesture, settings.gestureMappings), connection, Platform.OS !== 'web'));
  const performGesture = (gesture: GestureKey, event?: GestureEvent) => {
      const current = client.getSnapshot();
      const steps = gestureSteps(gesture, settingsRef.current.gestureMappings);
      const continuing = !!event && (event.batchIndex ?? 0) > 0;
      const allowed = (continuing || (appActive.current && !calibrationPausedRef.current && !controlsPaused.current && settingsRef.current.shakeActions)) && (event ? current.status === 'connected' && current.capabilities?.includes('action_completion') === true : canRunFallbackGesture(steps, current, Platform.OS !== 'web')) && (continuing || steps.length > 0);
      if (!event && !allowed) return false;
      const sent = event ? gestureActions.dispatchNative(event, allowed) : gestureActions.dispatchFallbackSequence(steps, `js-${Date.now()}-${++nextAction.current}`, gesture);
      if (!sent) return false;
      haptic(); return true;
  };
  const shake = useShakeActions({
    enabled: !actionState.pending && !calibrationPaused && !gestureBridge && settings.shakeActions && settings.gestureMode === 'count' && fallbackReady && !showSettings && !showGestures,
    // Restart even if a very fast completion batches pending=true/false into a
    // single render, leaving the enabled prop unchanged after the imperative stop.
    session: `${connection.serverId ?? ''}/${connection.transport ?? ''}/${actionState.completedOperations}`,
    isBlocked: () => gestureActions.getSnapshot().pending || calibrationPausedRef.current || controlsPaused.current || !appActive.current,
    onShake: count => performGesture(count === 1 ? 'single' : count === 2 ? 'double' : 'triple'),
  });
  const nativeGestures = useNativeGestures({ settings, getSettings: () => settingsRef.current, loaded, connection, paused: showSettings || showGestures || calibrationPaused,
    onGesture: event => performGesture(event.gesture, event),
    onNativeStatus: (status, recovery) => {
      if (!gestureActions.receiveNative(status, recovery)) return;
      if (status.actionPending || status.batchPending) setCardNotice('');
      appActive.current = status.appActive;
      sharedConnection.setForegroundActive(gestureTransportActive(status.appActive, status));
    },
    onNativeLifecycle: event => {
      if (!gestureActions.acceptRevision(event)) return;
      appActive.current = event.active;
      if (!event.active) { input.clear(); keyboard.reset(); interpreter.reset(); }
      sharedConnection.setForegroundActive(gestureTransportActive(event.active, event));
    },
    onNativeControl: control => {
    const previous = settingsRef.current;
    const enabled = control.enabled ?? previous.shakeActions;
    if (previous.shakeActions === enabled && previous.backgroundGestures === control.background) return;
    setCardNotice('');
    const next = { ...previous, shakeActions: enabled, backgroundGestures: control.background };
    settingsRef.current = next; setSettings(next);
    void saveSettings(next).catch(() => setStorageError('Gesture setting could not be saved.'));
  } });
  const backgroundReady = settings.backgroundGestures && backgroundGesturesEligible(settings);
  const shakeStatus = triggeringCard ? 'Starting action list…' : actionState.pending ? actionState.message || 'Action in progress…' : calibrationPaused ? 'Gesture actions paused for calibration' : !settings.shakeActions ? 'Gesture actions are off' : cardNotice || nativeGestures.error || nativeGestures.status?.batchSummary || actionState.message || (Platform.OS === 'web' ? 'Available in the phone app' : nativeGestures.status?.listening && !connected ? 'Listening · phone actions available offline' : !connected && (nativeGestures.available || !fallbackReady) ? 'Connect to your Mac to use gestures' : !supportsShake && (nativeGestures.available || !fallbackReady) ? 'Update the Mac receiver to support action completion' : nativeGestures.available ? nativeGestures.status?.listening ? backgroundReady ? nativeGestures.notificationDenied ? 'Listening · allow notifications' : 'Listening · background enabled' : settings.backgroundGestures ? 'Listening · background needs Wi-Fi' : 'Listening while this app is open' : nativeGestures.status?.message || 'Starting motion sensor…' : settings.gestureMode === 'directional' ? 'Directional mode needs the Android app' : shake.motionStatus === 'permission_required' ? 'Allow Motion access in phone settings' : shake.motionStatus === 'unavailable' ? 'Motion sensor unavailable on this device' : shake.motionStatus === 'checking' ? 'Checking motion sensor…' : 'Listening while this app is open');
  useEffect(() => client.subscribe(() => { const next = client.getSnapshot(); gestureActions.connectionChanged(next); setConnection(next); }), [client, gestureActions]);
  useEffect(() => setCardNotice(''), [connection.status]);
  useEffect(() => { if (!gestureBridge) sharedConnection.setForegroundActive(appActive.current || actionState.pending); }, [client, actionState.pending]);
  useEffect(() => {
    let alive = true;
    void loadSettings().then(async saved => {
      if (!alive) return;
      if (Platform.OS === 'ios') saved.gestureMode = 'count';
      settingsRef.current = saved; setSettings(saved); setLoaded(true); sharedConnection.initializeForeground(connectionConfiguration(saved));
      // Read native ownership before opening a foreground socket after a remount.
      await nativeGestures.refreshStatus();
      if (alive && (saved.host || saved.bluetooth)) void sharedConnection.connectForeground();
    }).catch(() => { if (alive) setStorageError('Could not restore the connection safely. Reopen the app to try again.'); });
    return () => { alive = false; };
  }, [client]);
  useEffect(() => {
    if (!connected) { input.clear(); keyboard.reset(); interpreter.reset(); }
    if (connection.status === 'authentication_required' || connection.status === 'permission_required') { setSettingsSection('pairing'); setMode('settings'); }
  }, [connected, connection.status, input, keyboard, interpreter]);
  useEffect(() => {
    const setActive = (active: boolean) => {
      appActive.current = active;
      if (!active) { input.clear(); keyboard.reset(); interpreter.reset(); }
      sharedConnection.setForegroundActive(active || gestureActions.getSnapshot().pending);
    };
    // Native lifecycle distinguishes real backgrounding from system pairing dialogs.
    // RN Android's background event also fires on Activity.onPause during a dialog.
    const lifecycleBridge = gestureBridge ?? bleBridge;
    const nativeLifecycle = !gestureBridge ? bleBridge?.addListener('onAppState', event => setActive(event.active)) : undefined;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') { input.clear(); keyboard.reset(); interpreter.reset(); }
      if (!lifecycleBridge && state !== 'inactive') setActive(state === 'active');
    });
    const onBlur = () => { keyboard.reset(); interpreter.reset(); };
    if (Platform.OS === 'web') globalThis.addEventListener?.('blur', onBlur);
    actionAlive.current = true;
    return () => { actionAlive.current = false; subscription.remove(); nativeLifecycle?.remove(); if (Platform.OS === 'web') globalThis.removeEventListener?.('blur', onBlur); keyboard.reset(); input.dispose(); };
  }, [client, input, keyboard, interpreter, gestureActions]);
  const changeSettings = (next: Settings) => {
    setCardNotice('');
    const masterChanged = next.shakeActions !== settingsRef.current.shakeActions;
    const backgroundChanged = next.backgroundGestures !== settingsRef.current.backgroundGestures;
    nativeGestures.settingsChanged();
    settingsRef.current = next; setSettings(next); client.configure(connectionConfiguration(next));
    if (masterChanged) nativeGestures.setEnabled(next.shakeActions);
    if (backgroundChanged) nativeGestures.setBackgroundEnabled(next.backgroundGestures);
    void saveSettings(next).catch(() => setStorageError('Settings could not be saved on this device.'));
  };
  const changeTheme = (themeId: ThemeId) => {
    if (!loaded || themeId === settingsRef.current.themeId) return;
    const next = { ...settingsRef.current, themeId };
    settingsRef.current = next;
    setSettings(next);
    // Appearance changes must not reconfigure transport or restart motion capture.
    void saveSettings(next).catch(() => setStorageError('Your theme could not be saved on this device.'));
  };
  const changeWidgets = (homeWidgets: HomeWidgets) => {
    if (!loaded) return;
    const next = { ...settingsRef.current, homeWidgets: { ...homeWidgets } };
    settingsRef.current = next; setSettings(next);
    returnMode.current = availableMode(returnMode.current, homeWidgets);
    setMode(current => availableMode(current, homeWidgets));
    // Widget visibility does not change connections, scanner ownership or gesture settings.
    void saveSettings(next).catch(() => setStorageError('Your Home widgets could not be saved on this device.'));
  };
  const openCalibration = () => { calibration.open(); Keyboard.dismiss(); if (showSettings) setMode('gestures'); setShowGestures(false); setInitialGesture(null); };
  const openGestureSettings = (gesture?: GestureKey) => {
    controlsPaused.current = true;
    setInitialGesture(gesture ?? null);
    setShowGestures(true);
  };
  const runGestureCard = async (gesture: GestureKey) => {
    // Re-read the master switch so a queued press cannot execute after OFF.
    if (!settingsRef.current.shakeActions) { openGestureSettings(gesture); return; }
    if (cardRequestPending.current || gestureActions.getSnapshot().pending || controlsPaused.current || calibrationPausedRef.current || !appActive.current) return;
    if (!gestureSteps(gesture, settingsRef.current.gestureMappings).length) {
      setCardNotice('No actions saved for this gesture. Use Configure to add actions.');
      return;
    }
    setCardNotice('');
    if (!gestureBridge) {
      if (!performGesture(gesture)) setCardNotice('Connect to your Mac to run these actions.');
      return;
    }
    cardRequestPending.current = true;
    setTriggeringCard(true);
    try {
      const result = await nativeGestures.triggerGesture(gesture);
      if (result.accepted) haptic();
      else if (actionAlive.current) setCardNotice(result.message);
    } catch {
      // Read status after an uncertain bridge reply; never retry the action.
      await nativeGestures.refreshStatus().catch(() => {});
      if (actionAlive.current) setCardNotice('Could not confirm the action request. Check gesture status before trying again.');
    } finally {
      cardRequestPending.current = false;
      if (actionAlive.current) setTriggeringCard(false);
    }
  };
  // Share-target: drain ACTION_SEND on mount and on foreground resume.
  const { toast: shareToast, dismissToast: dismissShareToast } = useShareTarget(
    client,
    // If the Mac is disconnected, nudge the user toward the connection settings.
    () => { setSettingsSection('connection'); },
    loaded,
  );

  useEffect(() => {
    if (Platform.OS !== 'android' || !showSettings || showGestures || calibrationPaused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      Keyboard.dismiss(); input.clear(); keyboard.reset(); interpreter.reset();
      setMode(returnMode.current);
      return true;
    });
    return () => subscription.remove();
  }, [showSettings, showGestures, calibrationPaused, input, keyboard, interpreter]);
  const openSettings = () => { controlsPaused.current = true; Keyboard.dismiss(); input.clear(); keyboard.reset(); interpreter.reset(); setSettingsSection('connection'); setMode('settings'); };
  const changeMode = (next: ControllerMode) => { controlsPaused.current = next === 'settings' || showGestures; Keyboard.dismiss(); input.clear(); keyboard.reset(); interpreter.reset(); if (next === 'settings') setSettingsSection('appearance'); setMode(next); haptic(); };

  return <ThemeProvider value={t}><KeyboardAvoidingView style={s.safe} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
    <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left', 'right']}>
    <StatusBar style={t.dark ? 'light' : 'dark'} />{connected && <AwakeWhileConnected />}
    <View style={[s.app, width < 380 && { paddingHorizontal: 14 }, compact && s.compactApp, width > 760 && { maxWidth: 880 }]}>
      {!composing && <View style={[s.header, dense && { paddingTop: 8, paddingBottom: 8 }]}>
        <View style={s.brand}><View style={[s.logo, t.id === 'og' && s.ogLogo]}><Text style={s.logoGlyph}>↖</Text></View><View><Text style={[s.brandName, t.id === 'og' && s.ogBrandName]}>remote<Text style={s.brandLight}> mac</Text></Text>{!dense && !t.minimal && <Text style={s.brandTag}>A LITTLE CLOSER.</Text>}</View></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Open connection and settings" onPress={openSettings} style={s.settingsButton}><Text style={s.settingsGlyph}>☷</Text></Pressable>
      </View>}
      {!composing && <View style={[s.statusRow, dense && { marginBottom: 10 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Connection: ${labels[connection.status]}`} onPress={openSettings} style={s.statusChip}><View style={[s.statusDot, { backgroundColor: connected ? t.accent : connection.status === 'disconnected' ? t.dim : t.warning }]} /><Text style={[s.statusLabel, connected && { color: t.accent }]}>{connected ? connection.serverName || 'Connected' : labels[connection.status]}</Text><Text style={s.chevron}>⌄</Text></Pressable>
        <Text style={s.latency}>{connected && connection.latencyMs !== undefined ? `${connection.latencyMs} ms / ${connection.transport === 'bluetooth' ? 'BLUETOOTH' : 'WI-FI'}` : connected ? `Connected via ${connection.transport === 'bluetooth' ? 'Bluetooth' : 'Wi-Fi'}` : 'LOCAL CONTROL'}</Text>
      </View>}
      {storageError !== '' && <Pressable onPress={() => setStorageError('')}><Text style={s.error}>{storageError}</Text></Pressable>}
      {(connection.status === 'error' || connection.status === 'reconnecting') && <Pressable accessibilityRole="button" onPress={openSettings} style={s.errorBanner}><Text style={s.error}>{connection.message || 'Connection lost. Tap to reconnect.'}</Text></Pressable>}
      <View style={s.workArea}>
        <SettingsScreen visible={showSettings && !calibration.visible} initialSection={settingsSection} onClose={() => changeMode(returnMode.current)} settings={settings} onSettings={changeSettings} onThemeChange={changeTheme} onWidgetsChange={changeWidgets} themeSelectionEnabled={loaded} client={client} connection={connection} onDisconnect={() => { nativeGestures.stop(); changeSettings({ ...settingsRef.current, shakeActions: false }); client.disconnect(); }} />
        <View style={{ flex: 1, display: mode === 'nfc' ? 'flex' : 'none' }}>
          <NfcScreen client={client} connection={connection} settings={settings} onConnect={openSettings} paused={!loaded || showSettings || showGestures || calibrationPaused} />
        </View>
        {mode === 'home' && <HomeScreen widgets={settings.homeWidgets} onOpen={changeMode} onConfigure={() => changeMode('settings')} client={client} connection={connection} paused={!loaded || showSettings || showGestures || calibrationPaused} send={input.send} onConnect={openSettings} haptic={haptic} />}
        {mode === 'voice' && <VoiceControlPanel client={client} active={loaded && !showSettings && !showGestures && !calibrationPaused} onConnect={openSettings} />}
        {mode === 'mouse' && <Trackpad interpreter={interpreter} input={input} keyboard={keyboard} connected={connected} onConnect={openSettings} compact={dense} hideArtwork={compact} />}
        {mode === 'keyboard' && <RemoteKeyboard keyboard={keyboard} connected={connected} haptic={haptic} compact={dense} composing={composing} />}
        {mode === 'sound-light' && <SoundLightPanel client={client} connected={connected} supported={connection.capabilities?.includes('system_adjust') === true} session={`${connection.serverId ?? ''}/${connection.transport ?? ''}`} paused={showSettings || showGestures || calibrationPaused} send={input.send} onConnect={openSettings} haptic={haptic} />}
        {mode === 'gestures' && <ScrollView contentContainerStyle={s.gestureContent} showsVerticalScrollIndicator={false}>
          <Text style={s.gestureEyebrow}>03 / GESTURES</Text>
          {!compact && <View style={s.gestureHero}><Text style={s.gestureTitle}>A Flick. A Shortcut.</Text><Text style={s.gestureDescription}>Your motion shortcuts stay ready across every tab.</Text></View>}
          <ShakeActionPanel activeGesture={actionState.pending && actionState.state === 'running' ? actionState.activeGesture : null} enabled={settings.shakeActions} onToggle={enabled => changeSettings({ ...settingsRef.current, shakeActions: enabled })} onConfigure={openGestureSettings} onRun={gesture => { void runGestureCard(gesture); }} busy={triggeringCard || actionState.pending} onCalibrate={openCalibration} calibrated={calibration.calibratedAt !== null} calibrationSummary={calibration.summary} status={shakeStatus} onResume={actionState.pending && actionState.state === 'unknown' ? () => { void gestureActions.resume(); } : undefined} resuming={actionState.resuming} listening={!actionState.pending && !calibrationPaused && settings.shakeActions && (nativeGestures.available ? nativeGestures.status?.listening === true : fallbackReady && shake.motionStatus === 'ready')} count={nativeGestures.status?.count ?? shake.count} lastCount={nativeGestures.status?.lastCount ?? shake.lastCount} lastGesture={nativeGestures.status?.lastGesture ?? (shake.lastCount === 1 ? 'single' : shake.lastCount === 2 ? 'double' : shake.lastCount === 3 ? 'triple' : '')} mode={settings.gestureMode} mappings={settings.gestureMappings} orders={settings.gestureOrders} compact={false} dense={dense} />
        </ScrollView>}
      </View>
      {!composing && <View style={[s.footer, dense && { paddingTop: 10, paddingBottom: 4 }]}><ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.tabs, t.id === 'og' && s.ogTabs]} contentContainerStyle={s.tabContent}>{modeTabs.map(tab => <Pressable key={tab.id} accessibilityRole="tab" accessibilityLabel={`${tab.label} mode`} accessibilityState={{ selected: mode === tab.id }} aria-selected={mode === tab.id} onPress={() => changeMode(tab.id)} style={[s.tab, mode === tab.id && s.tabSelected]}>
        <View style={s.tabIconFrame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {tab.id === 'nfc' ? <View style={[s.nfcIconOuter, { borderColor: mode === tab.id ? (t.minimal ? t.text : t.onAccent) : t.muted }]}>
            <View style={[s.nfcIconInner, { backgroundColor: mode === tab.id ? (t.minimal ? t.text : t.onAccent) : t.muted }]} />
          </View> : <Text style={[s.tabIcon, mode === tab.id && s.tabTextSelected]}>{tab.icon}</Text>}
        </View>
        <Text style={[s.tabText, t.id === 'og' && s.ogTabText, mode === tab.id && s.tabTextSelected]}>{tab.label}</Text>
      </Pressable>)}</ScrollView>{!dense && !t.minimal && <Text style={s.footerText}>LESS REACHING. MORE DOING.</Text>}</View>}
    </View>
    <GestureSettings initialGesture={initialGesture} serverCatalogKey={connection.serverId ?? settings.host} loadServerApps={client.listInstalledApps} visible={showGestures && !calibration.visible} onClose={() => { setShowGestures(false); setInitialGesture(null); }} settings={settings} onSettings={changeSettings} onCalibrate={openCalibration} calibrated={calibration.calibratedAt !== null} calibrationSummary={calibration.summary} />
    <GestureCalibration visible={calibration.visible} available={calibration.available} status={calibration.status} busy={calibration.busy} error={calibration.error} onStart={calibration.start} onResume={calibration.resume} onCapture={calibration.capture} onSave={calibration.save} onCancel={calibration.cancel} onRefresh={calibration.refresh} />
    {shareToast && Platform.OS === 'android' && (
      <Pressable
        accessibilityRole="alert"
        accessibilityLabel={shareToast.message}
        onPress={dismissShareToast}
        style={[s.shareToast, shareToast.status === 'error' && s.shareToastError]}
      >
        <Text style={s.shareToastText}>{shareToast.message}</Text>
        {shareToast.status === 'error' && (
          <Text style={s.shareToastDismiss}>Tap to dismiss</Text>
        )}
      </Pressable>
    )}
    </SafeAreaView>
  </KeyboardAvoidingView></ThemeProvider>;
}

export default function App() { return <GestureHandlerRootView style={{ flex: 1 }}><SafeAreaProvider><Controller /></SafeAreaProvider></GestureHandlerRootView>; }
const createStyles = (t: AppTheme) => StyleSheet.create({
  ogLogo: { borderRadius: 12, transform: [{ rotate: '-6deg' }] }, ogBrandName: { fontWeight: '700' }, ogTabs: { borderRadius: 18 }, ogTabText: { fontWeight: '600' },
  tabIconFrame: { height: 26, justifyContent: 'center', alignItems: 'center' },
  nfcIconOuter: { width: 20, height: 20, borderWidth: 1.5, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  nfcIconInner: { width: 12, height: 12, borderRadius: 6 },
  gestureContent: { flexGrow: 1, paddingVertical: 5, gap: 15 }, gestureEyebrow: { color: t.dim, fontFamily: t.mono, fontSize: 10, letterSpacing: 1.1 }, gestureHero: { paddingVertical: 15, gap: 8 }, gestureTitle: { color: t.text, fontSize: 21, letterSpacing: -0.5 }, gestureDescription: { color: t.muted, fontSize: 12 },
  safe: { flex: 1, backgroundColor: t.bg }, app: { flex: 1, paddingHorizontal: 22, width: '100%', maxWidth: 580, alignSelf: 'center' }, compactApp: { paddingHorizontal: 25 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 20, paddingBottom: 22 }, brand: { flexDirection: 'row', alignItems: 'center', gap: t.minimal ? 5 : 11 },
  logo: { width: 35, height: 39, borderRadius: t.id === 'ceramic' ? 20 : t.controlRadius, backgroundColor: t.minimal ? 'transparent' : t.accent, justifyContent: 'center', alignItems: 'center', borderBottomWidth: t.id === 'mechanical' ? 3 : 0, borderBottomColor: t.border },
  logoGlyph: { color: t.minimal ? t.text : t.onAccent, fontSize: 28 },
  brandName: { color: t.text, fontSize: 22, letterSpacing: -0.7, fontWeight: t.minimal ? '400' : '600', fontFamily: t.id === 'ceramic' ? (Platform.OS === 'ios' ? 'Georgia' : 'serif') : t.id === 'mechanical' ? t.mono : undefined },
  brandLight: { fontWeight: '300', color: t.id === 'jarvis' ? t.secondaryAccent : t.text }, brandTag: { color: t.dim, fontFamily: t.mono, fontSize: 7, letterSpacing: 1.8, marginTop: 3 },
  settingsButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderWidth: t.minimal ? 0 : 1, borderColor: t.border, borderRadius: t.controlRadius }, settingsGlyph: { color: t.muted, fontSize: 23, transform: [{ rotate: '90deg' }] },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 20 }, statusChip: { flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: '65%' }, statusDot: { width: 6, height: 6, borderRadius: 3 }, statusLabel: { color: t.muted, fontSize: 11, flexShrink: 1 }, chevron: { color: t.dim, fontSize: 13 }, latency: { color: t.dim, fontFamily: t.mono, fontSize: 7, letterSpacing: 0.6 }, workArea: { flex: 1, minHeight: 0 },
  footer: { alignItems: 'center', paddingTop: 16, paddingBottom: 12, gap: 12 },
  tabs: { flexGrow: 0, backgroundColor: t.minimal ? 'transparent' : t.surface, borderWidth: t.minimal ? 0 : 1, borderTopWidth: 1, borderColor: t.border, borderRadius: t.minimal ? 0 : t.radius, width: '100%' },
  tabContent: { flexGrow: 1, flexDirection: 'row', padding: 4 },
  tab: { flexGrow: 1, minWidth: 72, minHeight: 60, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center', gap: 2, borderRadius: t.minimal ? 0 : t.controlRadius, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabSelected: { backgroundColor: t.minimal ? 'transparent' : t.accent, borderBottomColor: t.minimal ? t.accent : 'transparent' },
  tabIcon: { color: t.muted, fontSize: 20 }, tabText: { color: t.muted, fontSize: 9, lineHeight: 12, fontWeight: '500', textAlign: 'center' }, tabTextSelected: { color: t.minimal ? t.text : t.onAccent },
  footerText: { color: t.dim, fontSize: 7, fontFamily: t.mono, letterSpacing: 1.7 }, error: { color: t.error, fontSize: 11, lineHeight: 17 }, errorBanner: { borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, padding: 10, marginBottom: 10 },
  shareToast: { position: 'absolute', bottom: 80, alignSelf: 'center', maxWidth: 320, backgroundColor: t.surface, borderWidth: 1, borderColor: t.accent, borderRadius: t.radius, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center', gap: 4, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 6 },
  shareToastError: { borderColor: t.error },
  shareToastText: { color: t.text, fontSize: 13, textAlign: 'center' },
  shareToastDismiss: { color: t.dim, fontSize: 10 },
});
