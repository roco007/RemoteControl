import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { discoveryAvailable, requestLocalNetworkAccess, startDiscovery, stopDiscovery, subscribeDiscovery, type DiscoveredMac } from '../modules/lan-discovery';
import type { ConnectionManager } from '../networking/ConnectionManager';
import { BluetoothConnectionSection } from '../components/BluetoothConnectionSection';
import type { ConnectionSnapshot } from '../networking/types';
import type { HomeWidgets, Settings } from '../services/settings';
import { credentials } from '../services/credentials';
import { ActionButton, SettingStepper } from '../components/Controls';
import { useTheme, useThemedStyles, type AppTheme } from '../components/theme';
import { ThemePicker } from '../components/ThemePicker';
import { PhoneWidgetRemoval } from '../components/PhoneWidgetRemoval';
import type { ThemeId } from '../components/themes';
import { PROTOCOL } from '../../shared/protocol';
import { controlWidgetsBridge, type ControlWidgetKind, type ControlWidgetsStatus } from '../modules/control-widgets';

type FloatingControlOperation = 'permission' | 'showDisc' | 'hideDisc' | 'showMouse' | 'hideMouse';

export function SettingsScreen({ visible, initialSection, onClose, settings, onSettings, onThemeChange, onWidgetsChange, themeSelectionEnabled, client, connection, onDisconnect }: {
  visible: boolean; onClose: () => void; settings: Settings; onSettings: (s: Settings) => void; client: ConnectionManager; connection: ConnectionSnapshot; onDisconnect: () => void;
  onThemeChange: (id: ThemeId) => void; themeSelectionEnabled: boolean;
  onWidgetsChange: (widgets: HomeWidgets) => void;
  initialSection: 'appearance' | 'connection' | 'pairing';
}) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const sectionY = useRef<{ connection: number | null; pairing: number | null }>({ connection: null, pairing: null });
  const pendingSection = useRef<typeof initialSection | null>(null);
  const scrollToRequestedSection = () => {
    const section = pendingSection.current;
    if (!section || !scroll.current) return;
    const y = section === 'appearance' ? 0 : sectionY.current[section];
    if (y === null) return;
    scroll.current.scrollTo({ y, animated: false });
    pendingSection.current = null;
  };
  useEffect(() => {
    if (!visible) return;
    pendingSection.current = initialSection;
    scrollToRequestedSection();
  }, [visible, initialSection]);
  const [host, setHost] = useState(settings.host);
  const [port, setPort] = useState(String(settings.port));
  const [code, setCode] = useState('');
  const [macs, setMacs] = useState<DiscoveredMac[]>([]);
  const [discoveryError, setDiscoveryError] = useState('');
  const [localError, setLocalError] = useState('');
  const [searching, setSearching] = useState(false);
  const [widgetStatus, setWidgetStatus] = useState<ControlWidgetsStatus>();
  const widgetStatusRef = useRef(widgetStatus); widgetStatusRef.current = widgetStatus;
  const widgetsVisible = useRef(visible); widgetsVisible.current = visible;
  const widgetsMounted = useRef(true);
  const [pinningWidget, setPinningWidget] = useState<ControlWidgetKind>();
  const pinningPending = useRef(false);
  const [widgetNotice, setWidgetNotice] = useState('');
  const [requestingVoicePermission, setRequestingVoicePermission] = useState(false);
  const voicePermissionPending = useRef(false);
  const [floatingOperation, setFloatingOperation] = useState<FloatingControlOperation | null>(null);
  const floatingPending = useRef(false);
  const [lockScreenOperation, setLockScreenOperation] = useState<'enable' | 'disable' | 'settings' | null>(null);
  const lockScreenPending = useRef(false);
  const [lockScreenNotice, setLockScreenNotice] = useState('');
  const phoneRemovalPending = useRef(false);
  const [removingPhoneWidgets, setRemovingPhoneWidgets] = useState(false);
  const widgetStatusRevision = useRef(0);
  const widgetLifecycleRevision = useRef(0);
  useEffect(() => {
    widgetsMounted.current = true;
    return () => { widgetsMounted.current = false; widgetStatusRevision.current += 1; };
  }, []);
  const widgetsCanAct = () => widgetsMounted.current && widgetsVisible.current && !pinningPending.current &&
    !floatingPending.current && !lockScreenPending.current && !voicePermissionPending.current && !phoneRemovalPending.current;
  useEffect(() => {
    if (!visible) return;
    widgetLifecycleRevision.current += 1;
    let alive = true;
    const unavailable = { supported: false, pinningSupported: false, voicePermission: false };
    const refresh = () => {
      const current = ++widgetStatusRevision.current;
      if (Platform.OS !== 'android' || !controlWidgetsBridge) setWidgetStatus(unavailable);
      else void controlWidgetsBridge.getStatus().then(status => { if (alive && current === widgetStatusRevision.current) { setWidgetStatus(status); setLockScreenNotice(''); } }).catch(() => {
        if (alive && current === widgetStatusRevision.current) { setWidgetStatus(unavailable); setWidgetNotice('Install the updated Android app to add phone widgets.'); }
      });
    };
    refresh();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { alive = false; widgetStatusRevision.current += 1; widgetLifecycleRevision.current += 1; foreground.remove(); };
  }, [visible]);
  const supportsFloatingMouse = () => !!controlWidgetsBridge?.showFloatingMouse && !!controlWidgetsBridge?.hideFloatingMouse;
  const supportsLockScreenControls = () => !!controlWidgetsBridge?.requestWidgetNotificationPermission && !!controlWidgetsBridge?.setLockScreenControlsEnabled;
  const changeLockScreenControls = async (operation: 'enable' | 'disable' | 'settings') => {
    const bridge = controlWidgetsBridge;
    if (!bridge || !widgetStatusRef.current?.supported || !supportsLockScreenControls() || !widgetsCanAct()) return;
    if (operation === 'settings' && !bridge.openLockScreenNotificationSettings) return;
    if (operation === 'enable' && widgetStatusRef.current.lockScreenControlsEnabled === true) return;
    if (operation === 'disable' && widgetStatusRef.current.lockScreenControlsEnabled !== true) return;
    const lifecycle = widgetLifecycleRevision.current;
    const current = () => widgetsMounted.current && widgetsVisible.current && widgetLifecycleRevision.current === lifecycle &&
      !!widgetStatusRef.current?.supported && supportsLockScreenControls();
    lockScreenPending.current = true; setLockScreenOperation(operation); setLockScreenNotice('');
    widgetStatusRevision.current += 1;
    let notice = '';
    try {
      try {
        if (operation === 'settings') {
          if (!await bridge.openLockScreenNotificationSettings!()) throw Error('Notification settings did not open.');
          notice = 'Choose which Remote Mac notifications appear on your lock screen, then return here.';
        } else {
          const granted = operation === 'disable' || await bridge.requestWidgetNotificationPermission!();
          // A permission dialog can outlive this Settings visit. It must never enable later.
          if (!current()) return;
          if (!granted) notice = 'Notifications are off. Allow Remote Mac in Android notification settings, then enable lock-screen controls here.';
          else if (!await bridge.setLockScreenControlsEnabled!(operation === 'enable')) throw Error('Lock-screen setting was not saved.');
        }
      } catch {
        notice = operation === 'settings' ? 'Could not open notification settings. Open Android notification settings for Remote Mac.'
          : 'Could not update lock-screen controls. Check Android notification settings and try again.';
      }
      if (!current()) return;
      try { await refreshPhoneWidgets(); }
      catch { notice = `${notice ? `${notice} ` : ''}Could not refresh notification status. Reopen Settings to check.`; }
      if (current()) setLockScreenNotice(notice);
    } finally {
      lockScreenPending.current = false;
      if (widgetsMounted.current) setLockScreenOperation(null);
    }
  };
  const changeFloatingControl = async (operation: FloatingControlOperation) => {
    const bridge = controlWidgetsBridge;
    if (!bridge || !widgetStatusRef.current?.supported || !widgetsCanAct()) return;
    const showing = operation === 'showDisc' || operation === 'showMouse';
    const mouse = operation === 'showMouse' || operation === 'hideMouse';
    if (showing && !widgetStatusRef.current.overlayPermission) return;
    if (mouse && !supportsFloatingMouse()) return;
    const perform = { permission: bridge.requestOverlayPermission, showDisc: bridge.showFloatingDisc, hideDisc: bridge.hideFloatingDisc,
      showMouse: bridge.showFloatingMouse, hideMouse: bridge.hideFloatingMouse }[operation];
    if (!perform) return;
    floatingPending.current = true; setFloatingOperation(operation); setWidgetNotice('');
    widgetStatusRevision.current += 1;
    let completed = false;
    try {
      if (!await perform.call(bridge)) throw Error('Floating control request was not completed.');
      completed = true;
      if (widgetsMounted.current && widgetsVisible.current && operation === 'permission') {
        setWidgetNotice('Allow Display over other apps in Android settings, then return and choose a floating control.');
      }
      await refreshPhoneWidgets();
    } catch {
      if (widgetsMounted.current && widgetsVisible.current) setWidgetNotice(completed
        ? 'The request completed, but the floating control state could not be refreshed. Reopen Settings to check.'
        : operation === 'permission' ? 'Could not open overlay permission settings. Enable Display over other apps for Remote Mac in Android settings.'
          : showing ? `Could not show the floating ${mouse ? 'mouse' : 'disc'}. Check Display over other apps permission and try again.`
            : `Could not hide the floating ${mouse ? 'mouse' : 'disc'}. Use its launcher icon or try again.`);
    }
    finally {
      floatingPending.current = false;
      if (widgetsMounted.current) setFloatingOperation(null);
    }
  };
  const enableWidgetVoice = async (source: 'widget' | 'lockScreen' = 'widget') => {
    if (!controlWidgetsBridge || !widgetStatusRef.current?.supported || !widgetsCanAct()) return;
    const notice = source === 'lockScreen' ? setLockScreenNotice : setWidgetNotice;
    voicePermissionPending.current = true; setRequestingVoicePermission(true); notice('');
    try {
      const granted = await controlWidgetsBridge.requestVoicePermission();
      setWidgetStatus(current => current ? { ...current, voicePermission: granted } : current);
      notice(granted ? 'Microphone enabled. Tap Voice when you want to speak.' : 'Microphone permission is off. Enable it for Remote Mac in Android app permissions to use Voice.');
    } catch { notice('Could not request microphone permission. Open Android app permissions for Remote Mac to enable the microphone.'); }
    finally { voicePermissionPending.current = false; setRequestingVoicePermission(false); }
  };
  const addPhoneWidget = async (kind: ControlWidgetKind) => {
    if (!controlWidgetsBridge || !widgetStatusRef.current?.supported || !widgetStatusRef.current.pinningSupported || !widgetsCanAct()) return;
    if (kind === 'mouse' && !supportsFloatingMouse()) return;
    pinningPending.current = true; setPinningWidget(kind); setWidgetNotice('');
    try {
      const requested = await controlWidgetsBridge.requestPin(kind);
      setWidgetNotice(requested ? 'Add request sent to your launcher. Confirm Add on the phone’s Home screen to place the widget.' : 'This launcher did not open an Add prompt. Touch and hold the phone’s Home screen, choose Widgets, then Remote Mac.');
    } catch { setWidgetNotice('The Add prompt could not open. Touch and hold the phone’s Home screen, choose Widgets, then Remote Mac.'); }
    finally { pinningPending.current = false; if (widgetsMounted.current) setPinningWidget(undefined); }
  };
  const refreshPhoneWidgets = async () => {
    if (!controlWidgetsBridge) return;
    const revision = ++widgetStatusRevision.current;
    const status = await controlWidgetsBridge.getStatus();
    if (widgetsMounted.current && widgetsVisible.current && revision === widgetStatusRevision.current) setWidgetStatus(status);
  };
  const setPhoneRemovalBusy = (busy: boolean) => {
    phoneRemovalPending.current = busy;
    widgetStatusRevision.current += 1;
    setRemovingPhoneWidgets(busy);
  };
  useEffect(() => { if (visible) { setHost(settings.host); setPort(String(settings.port)); } }, [visible, settings.host, settings.port]);
  useEffect(() => {
    if (!visible || !discoveryAvailable) return;
    setSearching(true); setDiscoveryError('');
    const unsubscribe = subscribeDiscovery(found => setMacs(found), error => { setDiscoveryError(error); setSearching(false); });
    startDiscovery();
    const timer = setTimeout(() => setSearching(false), 8000);
    return () => { clearTimeout(timer); unsubscribe(); stopDiscovery(); };
  }, [visible]);
  function connect(nextHost = host, nextPort = Number(port)) {
    setLocalError('');
    if (!nextHost.trim() || !Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) { setLocalError('Enter a hostname and a port between 1 and 65535.'); return; }
    onSettings({ ...settings, host: nextHost.trim(), port: nextPort, transportMode: settings.transportMode === 'bluetooth' ? 'wifi' : settings.transportMode });
    void requestLocalNetworkAccess().then(granted => {
      if (granted) return client.connect({ host: nextHost.trim(), port: nextPort });
      setLocalError('Allow local network access in your phone settings to connect.');
    }).catch(() => setLocalError('Could not request local network access. Check your phone settings.'));
  }
  const toggle = (key: 'naturalScroll' | 'tapToClick' | 'twoFingerRightClick' | 'haptics', title: string, description: string) => <View style={s.settingRow} key={key}><View style={s.settingText}><Text style={s.settingTitle}>{title}</Text><Text style={s.description}>{description}</Text></View><Switch accessibilityLabel={title} value={settings[key]} onValueChange={value => onSettings({ ...settings, [key]: value })} trackColor={{ false: t.border, true: t.accentDark }} thumbColor={settings[key] ? t.accent : t.muted} /></View>;
  const busy = connection.status === 'connecting' || connection.status === 'reconnecting';
  const ready = connection.status === 'connected';
  const widgetControlsBusy = !!pinningWidget || floatingOperation !== null || lockScreenOperation !== null || requestingVoicePermission || removingPhoneWidgets;
  const floatingDiscSupported = widgetStatus?.supported && !!controlWidgetsBridge?.showFloatingDisc && !!controlWidgetsBridge?.hideFloatingDisc;
  const floatingMouseSupported = widgetStatus?.supported && supportsFloatingMouse();
  const lockScreenSupported = widgetStatus?.supported && supportsLockScreenControls();
  const lockScreenNfcSupported = !!controlWidgetsBridge?.publishLockScreenNfcCatalog && !!controlWidgetsBridge?.setLockScreenNfcProgress;
  const lockScreenVoiceSupported = widgetStatus?.lockScreenVoiceSupported === true;
  if (!visible) return null;
  return <View style={s.sheet}>
      <View style={s.header}><Text accessibilityRole="header" style={s.title}>Settings</Text><Text style={s.description}>Appearance, connection & controls</Text></View>
      <ScrollView ref={scroll} onContentSizeChange={scrollToRequestedSection} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={s.section}><Text accessibilityRole="header" style={s.sectionTitle}>APPEARANCE</Text><Text style={s.description}>Choose your theme. Your preference is saved on this device.</Text><ThemePicker value={settings.themeId} onChange={onThemeChange} disabled={!themeSelectionEnabled} /></View>
        <View style={s.section}><Text accessibilityRole="header" style={s.sectionTitle}>IN-APP HOME WIDGETS</Text><Text style={s.description}>Add or remove cards on Home and their optional tabs. Removing a card keeps its saved settings.</Text>
          {([
            ['voiceControl', 'Voice Control', 'Speak natural commands to control your Mac.'],
            ['lightsSound', 'Lights / Sound', 'Mac sound, playback and display brightness.'],
            ['nfc', 'NFC', 'Show your tag controls. Hiding this widget keeps saved NFC routines active.'],
          ] as const).map(([key, title, description]) => <View style={s.settingRow} key={key}><View style={s.settingText}><Text style={s.settingTitle}>{title}</Text><Text style={s.description}>{description}</Text></View><Pressable accessibilityRole="button" accessibilityLabel={`${settings.homeWidgets[key] ? 'Remove' : 'Add'} ${title} ${settings.homeWidgets[key] ? 'from' : 'to'} Home`} disabled={!themeSelectionEnabled} onPress={() => onWidgetsChange({ ...settings.homeWidgets, [key]: !settings.homeWidgets[key] })} style={[s.widgetAction, !themeSelectionEnabled && { opacity: 0.4 }]}><Text style={s.link}>{settings.homeWidgets[key] ? 'Remove' : 'Add'}</Text></Pressable></View>)}
        </View>
        <View style={s.section}><Text accessibilityRole="header" style={s.sectionTitle}>PHONE HOME SCREEN</Text><Text style={s.description}>Voice is a 1×1 microphone icon that listens without opening the app. Sound & Light is a 1×1 launcher icon that shows or hides one floating disc. The disc floats over other apps. Spin its ring to adjust your Mac, and tap the center to switch between volume and display brightness.</Text>
          {floatingMouseSupported && <Text style={s.description}>Mouse is a 1×1 launcher icon for a floating touchpad, Mac navigation buttons, a click strip and plain arrow keys. Only one floating control is shown at a time; showing Mouse replaces the disc.</Text>}
          {widgetStatus?.supported && (widgetStatus.voicePermission ? <Text style={s.description}>Microphone enabled. Tap Voice to listen; tap again to stop.</Text> : <ActionButton title={requestingVoicePermission ? 'Requesting microphone permission…' : 'Enable microphone for Voice widget'} disabled={widgetControlsBusy} onPress={() => { void enableWidgetVoice(); }} />)}
          {(floatingDiscSupported || floatingMouseSupported) && !widgetStatus?.overlayPermission && (controlWidgetsBridge?.requestOverlayPermission ? <ActionButton title={floatingOperation === 'permission' ? 'Opening Android settings…' : 'Allow display over other apps'} disabled={widgetControlsBusy} onPress={() => { void changeFloatingControl('permission'); }} /> : <Text style={s.description}>Enable Display over other apps for Remote Mac in Android settings.</Text>)}
          {floatingDiscSupported ? <ActionButton title={floatingOperation === 'showDisc' ? 'Showing floating disc…' : floatingOperation === 'hideDisc' ? 'Hiding floating disc…' : widgetStatus?.floatingDiscVisible ? 'Hide floating disc' : 'Show floating disc'} disabled={widgetControlsBusy || (!widgetStatus?.floatingDiscVisible && !widgetStatus?.overlayPermission)} onPress={() => { void changeFloatingControl(widgetStatus?.floatingDiscVisible ? 'hideDisc' : 'showDisc'); }} /> : widgetStatus?.supported && <Text style={s.description}>Floating disc controls require the updated Android native app.</Text>}
          {floatingMouseSupported && <ActionButton title={floatingOperation === 'showMouse' ? 'Showing floating mouse…' : floatingOperation === 'hideMouse' ? 'Hiding floating mouse…' : widgetStatus?.floatingMouseVisible ? 'Hide floating mouse' : 'Show floating mouse'} disabled={widgetControlsBusy || (!widgetStatus?.floatingMouseVisible && !widgetStatus?.overlayPermission)} onPress={() => { void changeFloatingControl(widgetStatus?.floatingMouseVisible ? 'hideMouse' : 'showMouse'); }} />}
          {widgetStatus?.supported ? <><ActionButton title={pinningWidget === 'voice' ? 'Requesting Voice icon…' : 'Add Voice icon (1×1)'} disabled={widgetControlsBusy || !widgetStatus.pinningSupported} onPress={() => { void addPhoneWidget('voice'); }} /><ActionButton title={pinningWidget === 'soundLight' ? 'Requesting Sound & Light icon…' : 'Add Sound & Light icon (1×1)'} disabled={widgetControlsBusy || !widgetStatus.pinningSupported} onPress={() => { void addPhoneWidget('soundLight'); }} />{!widgetStatus.pinningSupported && <Text style={s.description}>This launcher does not offer an Add prompt. Touch and hold the phone’s Home screen, choose Widgets, then Remote Mac.</Text>}</> : <Text style={s.description}>{widgetStatus ? 'Phone Home screen widgets require the updated Android native app.' : 'Checking phone widget support…'}</Text>}
          {floatingMouseSupported && <ActionButton title={pinningWidget === 'mouse' ? 'Requesting Mouse icon…' : 'Add Mouse icon (1×1)'} disabled={widgetControlsBusy || !widgetStatus?.pinningSupported} onPress={() => { void addPhoneWidget('mouse'); }} />}
          {widgetStatus?.supported && <PhoneWidgetRemoval status={widgetStatus} disabled={!!pinningWidget || floatingOperation !== null || lockScreenOperation !== null || requestingVoicePermission} onBusyChange={setPhoneRemovalBusy} onChanged={refreshPhoneWidgets} />}
          <Text style={s.footnote}>Floating controls use your saved Mac connection. The disc ring shows your motion; it does not show a measured volume or brightness level. Smart lights need a separate integration.</Text>
          {!!widgetNotice && <Text accessibilityLiveRegion="polite" style={s.description}>{widgetNotice}</Text>}
        </View>
        {lockScreenSupported && <View style={s.section}>
          <Text accessibilityRole="header" style={s.settingTitle}>Lock-screen controls</Text>
          <Text style={s.description}>{lockScreenVoiceSupported ? 'Use Voice, Sound/Light, Mouse and saved NFC routines while your phone stays locked.' : lockScreenNfcSupported ? 'Use Sound/Light, Mouse and saved NFC routines while your phone stays locked.' : 'Use Sound/Light and Mouse while your phone stays locked.'}</Text>
          {widgetStatus?.lockScreenReorderingSupported && <Text style={s.description}>Hold and drag a section name along the top of the lock-screen panel to change its order. Your order is saved; the first three sections become notification shortcuts.</Text>}
          {lockScreenVoiceSupported && (widgetStatus?.voicePermission
            ? <Text style={s.description}>Voice listens only after you tap its microphone. Switching sections or closing the panel stops it.</Text>
            : <ActionButton title={requestingVoicePermission ? 'Requesting microphone permission…' : 'Enable microphone for lock-screen Voice'} disabled={widgetControlsBusy} onPress={() => { void enableWidgetVoice('lockScreen'); }} />)}
          <Text style={s.description}>{lockScreenNfcSupported ? 'Run NFC routines or individual actions. Unlock and open the NFC section to edit them.' : 'Update the Android app to add NFC routines to lock-screen controls.'}</Text>
          <Text style={s.description}>{lockScreenNfcSupported ? 'When enabled, anyone using these controls on your locked phone can control your saved Mac and run saved NFC actions.' : 'When enabled, anyone using these controls on your locked phone can control your saved Mac.'}</Text>
          {widgetStatus?.lockScreenControlsEnabled && <Text style={s.description}>{widgetStatus.notificationPermission === false || widgetStatus.lockScreenNotificationReady === false
            ? 'Enabled, but notifications are blocked. Allow Remote Mac in Android notification settings.'
            : widgetStatus.lockScreenNotificationReady === true ? 'Enabled. Lock-screen visibility follows your phone’s notification settings.'
              : 'Enabled. Notification availability is unknown. Open Android notification settings to check.'}</Text>}
          <ActionButton title={lockScreenOperation === 'enable' ? 'Enabling lock-screen controls…' : lockScreenOperation === 'disable' ? 'Disabling lock-screen controls…' : widgetStatus?.lockScreenControlsEnabled ? 'Disable lock-screen controls' : 'Enable lock-screen controls'}
            disabled={widgetControlsBusy} onPress={() => { void changeLockScreenControls(widgetStatus?.lockScreenControlsEnabled ? 'disable' : 'enable'); }} />
          {controlWidgetsBridge?.openLockScreenNotificationSettings ? <ActionButton title={lockScreenOperation === 'settings' ? 'Opening notification settings…' : 'Lock-screen notification settings'} disabled={widgetControlsBusy} onPress={() => { void changeLockScreenControls('settings'); }} />
            : <Text style={s.description}>Choose lock-screen visibility in Android notification settings for Remote Mac.</Text>}
          {!!lockScreenNotice && <Text accessibilityLiveRegion="polite" style={s.description}>{lockScreenNotice}</Text>}
        </View>}
        <View style={s.divider} />
        <View onLayout={event => { sectionY.current.connection = event.nativeEvent.layout.y; scrollToRequestedSection(); }} style={[s.connectionStatus, ready && { borderColor: t.accentDark }]}><View style={[s.dot, { backgroundColor: ready ? t.accent : t.warning }]} /><View style={{ flex: 1 }}><Text style={s.statusTitle}>{connection.serverName || 'Your Mac connection'}</Text><Text style={s.description}>{connection.message || (ready ? 'Connected and ready to control' : 'Start the receiver on your Mac, then connect below.')}</Text></View></View>
        <BluetoothConnectionSection visible={visible} client={client} connection={connection} settings={settings} onSettings={onSettings} />
        <View style={s.section}><View style={s.sectionHeader}><Text style={s.sectionTitle}>WI-FI · NEARBY MACS</Text>{discoveryAvailable && <Pressable accessibilityRole="button" onPress={() => { setSearching(true); setDiscoveryError(''); stopDiscovery(); startDiscovery(); setTimeout(() => setSearching(false), 8000); }}><Text style={s.link}>Search again ↻</Text></Pressable>}</View>
          {!discoveryAvailable ? <View style={s.discoveryEmpty}><Text style={s.discoveryIcon}>⌁</Text><Text style={s.emptyTitle}>{Platform.OS === 'web' ? 'Discovery lives on your phone' : 'Discovery needs a development build'}</Text><Text style={s.emptyDescription}>Use the manual connection below in {Platform.OS === 'web' ? 'this browser preview' : 'Expo Go'}. Install a development build for automatic Bonjour discovery.</Text></View> : macs.length ? macs.map(mac => <View key={mac.id} style={s.macRow}><Text style={s.macIcon}>▱</Text><View style={{ flex: 1 }}><Text style={s.settingTitle}>{mac.name}</Text><Text style={s.description}>{mac.host}:{mac.port}</Text></View><ActionButton title="Connect" onPress={() => connect(mac.host, mac.port)} /></View>) : <View style={s.discoveryEmpty}><Text style={s.discoveryIcon}>⌁</Text><Text style={s.emptyTitle}>{searching ? 'Searching for Macs…' : 'No Mac found yet'}</Text><Text style={s.emptyDescription}>{discoveryError || 'Keep both devices on the same Wi-Fi and start Remote Mac Control. Manual connection also works.'}</Text></View>}
        </View>
        <View style={s.section}><Text style={s.sectionTitle}>WI-FI · MANUAL CONNECTION</Text><View style={s.fieldRow}><View style={{ flex: 1, gap: 7 }}><Text style={s.fieldLabel}>IP ADDRESS OR HOSTNAME</Text><TextInput accessibilityLabel="Mac hostname or IP address" placeholder="192.168.0.105" placeholderTextColor={t.dim} value={host} onChangeText={setHost} autoCapitalize="none" autoCorrect={false} style={s.field} returnKeyType="next" /></View><View style={{ width: 82, gap: 7 }}><Text style={s.fieldLabel}>PORT</Text><TextInput accessibilityLabel="Receiver port" placeholder={String(PROTOCOL.defaultPort)} placeholderTextColor={t.dim} keyboardType="number-pad" value={port} onChangeText={setPort} style={s.field} maxLength={5} /></View></View>
          {!!localError && <Text style={s.error}>{localError}</Text>}<ActionButton primary title={busy ? 'Connecting…' : 'Connect to Mac ↗'} disabled={busy || !host.trim()} onPress={() => connect()} />
          <Text style={s.footnote}>Find the address in the receiver window on your Mac.</Text>
          {!!settings.host && <Pressable accessibilityRole="button" onPress={() => { onDisconnect(); setHost(''); setPort(String(PROTOCOL.defaultPort)); onSettings({ ...settings, host: '', port: PROTOCOL.defaultPort, shakeActions: false }); }}><Text style={s.link}>Clear saved address</Text></Pressable>}
        </View>
        {(connection.status === 'authentication_required' || connection.status === 'permission_required' || ready) && <View onLayout={event => { sectionY.current.pairing = event.nativeEvent.layout.y; scrollToRequestedSection(); }} style={s.pairing}>
          <Text style={s.sectionTitle}>{ready ? 'PAIRED & CONNECTED' : connection.status === 'permission_required' ? 'ACCESSIBILITY REQUIRED' : 'PAIR THIS PHONE'}</Text>
          {connection.status === 'authentication_required' ? <><Text style={s.description}>Enter the six-digit code shown on your Mac. Only pair with a Mac you recognize.</Text><View style={s.fieldRow}><TextInput accessibilityLabel="Six digit pairing code" style={[s.field, s.code]} value={code} onChangeText={v => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6} placeholder="000000" placeholderTextColor={t.dim} secureTextEntry={false} /><ActionButton primary title="Pair phone" disabled={code.length !== 6} onPress={() => { client.pair(code); setCode(''); }} /></View></> : connection.status === 'permission_required' ? <Text style={s.description}>On your Mac, open System Settings → Privacy & Security → Accessibility, and enable Remote Mac Control. The receiver checks permission automatically.</Text> : <Text style={s.description}>Your phone can control the Mac. Revoke access at any time in the receiver window.</Text>}
          {ready && <ActionButton primary title="Start controlling ↗" onPress={onClose} />}
        </View>}
        <View style={s.actionRow}><ActionButton title="Reconnect" onPress={() => client.reconnect()} disabled={!settings.host && !settings.bluetooth} style={{ flex: 1 }} /><ActionButton title="Disconnect" onPress={onDisconnect} disabled={connection.status === 'disconnected'} style={{ flex: 1 }} /></View>
        {connection.serverId && <Pressable accessibilityRole="button" onPress={() => { const id = connection.serverId; onDisconnect(); if (id) void credentials.removeToken(id).catch(() => setLocalError('Could not remove this saved pairing.')); }}><Text style={s.forget}>Forget pairing on this phone</Text></Pressable>}
        <View style={s.divider} /><View style={s.section}><Text style={s.sectionTitle}>MOUSE & TRACKPAD</Text><SettingStepper title="Pointer sensitivity" detail="Fine movements to fast sweeps" value={settings.pointerSensitivity} onChange={v => onSettings({ ...settings, pointerSensitivity: v })} /><SettingStepper title="Scroll sensitivity" detail="Horizontal and vertical scrolling" value={settings.scrollSensitivity} onChange={v => onSettings({ ...settings, scrollSensitivity: v })} />{toggle('naturalScroll', 'Natural scrolling', 'Content follows your fingers')}{toggle('tapToClick', 'Tap to click', 'One finger for a left click')}{toggle('twoFingerRightClick', 'Two-finger right click', 'Tap with two fingers for the context menu')}</View>
        <View style={s.section}><Text style={s.sectionTitle}>FEEDBACK</Text>{toggle('haptics', 'Haptic feedback', 'A subtle response to keys and clicks')}</View>
        <View style={s.note}><Text style={s.noteTitle}>A few native details</Text><Text style={s.noteText}>Use the arrow buttons for desktops and macOS overview. Two fingers scroll horizontally or vertically. Pinch with two fingers to zoom. Enable the corresponding navigation shortcuts in macOS.</Text><Text style={s.noteText}>Use trusted Wi-Fi. Local WebSocket traffic in this version is not encrypted. There is no cloud relay.</Text></View>
        <Text style={s.version}>REMOTE MAC / VERSION 1.0.21 / LOCAL BY DESIGN</Text>
      </ScrollView>
    </View>;
}
const createStyles = (t: AppTheme) => StyleSheet.create({
  widgetAction: { minHeight: 44, minWidth: 72, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, backgroundColor: t.raised },
  sheet: { flex: 1, minHeight: 0, width: '100%', maxWidth: 640, alignSelf: 'center' }, header: { paddingTop: 4, paddingBottom: 18, gap: 4 }, title: { color: t.text, fontSize: 24, letterSpacing: -0.7, fontWeight: '500' }, content: { paddingHorizontal: 1, paddingBottom: 30, gap: 25 },
  connectionStatus: { borderWidth: 1, borderColor: t.border, borderRadius: 14, padding: 15, flexDirection: 'row', gap: 11, alignItems: 'center' }, dot: { width: 7, height: 7, borderRadius: 4 }, statusTitle: { color: t.text, fontSize: 13, fontWeight: '600' }, description: { color: t.muted, fontSize: 12, lineHeight: 18, marginTop: 4 }, section: { gap: 12 }, sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, sectionTitle: { color: t.muted, fontSize: 9, letterSpacing: 1.5, fontFamily: t.mono }, link: { color: t.accent, fontSize: 11 },
  discoveryEmpty: { borderWidth: 1, borderColor: t.border, borderStyle: 'dashed', borderRadius: 15, padding: 20, alignItems: 'center', gap: 8 }, discoveryIcon: { color: t.accent, fontSize: 28 }, emptyTitle: { color: t.text, fontSize: 13, textAlign: 'center' }, emptyDescription: { color: t.muted, fontSize: 11, lineHeight: 18, textAlign: 'center', maxWidth: 350 }, macRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: t.surface, padding: 13, borderRadius: 14 }, macIcon: { color: t.accent, fontSize: 30 },
  fieldRow: { flexDirection: 'row', gap: 10 }, fieldLabel: { fontFamily: t.mono, fontSize: 8, color: t.dim, letterSpacing: 0.6 }, field: { height: 47, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, borderRadius: 12, color: t.text, paddingHorizontal: 13, fontSize: 14 }, footnote: { color: t.dim, fontSize: 10, lineHeight: 16 }, error: { color: t.error, fontSize: 12 }, pairing: { padding: 18, gap: 12, backgroundColor: t.accentDark, borderRadius: 16 }, code: { flex: 1, fontFamily: t.mono, fontSize: 20, letterSpacing: 6 }, actionRow: { flexDirection: 'row', gap: 10 }, forget: { color: t.muted, fontSize: 11, textAlign: 'center' }, divider: { height: 1, backgroundColor: t.border },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 }, settingText: { flex: 1 }, settingTitle: { color: t.text, fontSize: 14 }, note: { backgroundColor: t.surface, borderRadius: 15, padding: 17, gap: 10 }, noteTitle: { color: t.text, fontSize: 12 }, noteText: { color: t.muted, fontSize: 11, lineHeight: 18 }, version: { color: t.dim, fontSize: 8, letterSpacing: 1, fontFamily: t.mono, textAlign: 'center' },
});
