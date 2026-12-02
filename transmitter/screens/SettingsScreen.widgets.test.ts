import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const env = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as (() => void)[], active: undefined as ((state: string) => void) | undefined,
  status: { supported: true, pinningSupported: true, voicePermission: false, overlayPermission: false, floatingDiscVisible: false, floatingMouseVisible: false,
    notificationPermission: false, lockScreenControlsEnabled: false, lockScreenNotificationReady: false, lockScreenVoiceSupported: false, lockScreenReorderingSupported: false },
  floatingAvailable: true, mouseAvailable: false, lockScreenAvailable: false, lockScreenNfcAvailable: true, notificationSettingsAvailable: true,
  getStatus: vi.fn(), requestOverlayPermission: vi.fn(), requestVoicePermission: vi.fn(), requestPin: vi.fn(), showFloatingDisc: vi.fn(), hideFloatingDisc: vi.fn(), showFloatingMouse: vi.fn(), hideFloatingMouse: vi.fn(),
  requestNotificationPermission: vi.fn(), setLockScreenEnabled: vi.fn(), openNotificationSettings: vi.fn(),
}));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  return { ...actual,
    useState: (initial: unknown) => { const i = env.cursor++; if (!(i in env.slots)) env.slots[i] = initial; return [env.slots[i], (next: any) => { env.slots[i] = typeof next === 'function' ? next(env.slots[i]) : next; }]; },
    useRef: (initial: unknown) => { const i = env.cursor++; return env.slots[i] ??= { current: initial }; },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => { const i = env.cursor++; const old = env.slots[i]; if (!old || deps.some((x, j) => x !== old.deps[j])) env.effects.push(() => { old?.cleanup?.(); env.slots[i] = { deps, cleanup: effect() }; }); },
  };
});
vi.mock('react-native', () => ({ AppState: { addEventListener: (_: string, listener: (state: string) => void) => { env.active = listener; return { remove: () => { env.active = undefined; } }; } },
  Platform: { OS: 'android' }, Pressable: 'Pressable', ScrollView: 'ScrollView', Switch: 'Switch', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (x: unknown) => x } }));
vi.mock('../modules/lan-discovery', () => ({ discoveryAvailable: false }));
vi.mock('../components/BluetoothConnectionSection', () => ({ BluetoothConnectionSection: 'Bluetooth' }));
vi.mock('../services/credentials', () => ({ credentials: {} }));
vi.mock('../components/Controls', () => ({ ActionButton: 'ActionButton', SettingStepper: 'SettingStepper' }));
vi.mock('../components/theme', () => ({ useTheme: () => ({}), useThemedStyles: () => ({}) }));
vi.mock('../components/ThemePicker', () => ({ ThemePicker: 'ThemePicker' }));
vi.mock('../modules/control-widgets', () => ({ controlWidgetsBridge: { getStatus: env.getStatus, requestOverlayPermission: env.requestOverlayPermission, requestVoicePermission: env.requestVoicePermission, requestPin: env.requestPin,
  get showFloatingDisc() { return env.floatingAvailable ? env.showFloatingDisc : undefined; },
  get hideFloatingDisc() { return env.floatingAvailable ? env.hideFloatingDisc : undefined; },
  get showFloatingMouse() { return env.mouseAvailable ? env.showFloatingMouse : undefined; },
  get hideFloatingMouse() { return env.mouseAvailable ? env.hideFloatingMouse : undefined; },
  get requestWidgetNotificationPermission() { return env.lockScreenAvailable ? env.requestNotificationPermission : undefined; },
  get setLockScreenControlsEnabled() { return env.lockScreenAvailable ? env.setLockScreenEnabled : undefined; },
  get openLockScreenNotificationSettings() { return env.notificationSettingsAvailable ? env.openNotificationSettings : undefined; },
  get publishLockScreenNfcCatalog() { return env.lockScreenNfcAvailable ? () => Promise.resolve(true) : undefined; },
  get setLockScreenNfcProgress() { return env.lockScreenNfcAvailable ? () => Promise.resolve(true) : undefined; },
} }));
import { SettingsScreen } from './SettingsScreen';
const props = { visible: true, initialSection: 'appearance', onClose: vi.fn(), settings: { host: '', port: 8765, homeWidgets: { voiceControl: true, lightsSound: true, nfc: true } },
  onSettings: vi.fn(), onThemeChange: vi.fn(), onWidgetsChange: vi.fn(), themeSelectionEnabled: true, client: {}, connection: { status: 'disconnected' }, onDisconnect: vi.fn() } as any;
function render() { env.cursor = 0; const tree = SettingsScreen(props); env.effects.splice(0).forEach(effect => effect()); return tree; }
function nodes(tree: React.ReactNode): React.ReactElement<any>[] { if (Array.isArray(tree)) return tree.flatMap(nodes); if (!React.isValidElement<any>(tree)) return []; const element = tree as React.ReactElement<any>; return [element, ...nodes(element.props.children)]; }
function words(tree: React.ReactNode): string { if (Array.isArray(tree)) return tree.map(words).join(' '); if (React.isValidElement<any>(tree)) return words((tree as React.ReactElement<any>).props.children); return typeof tree === 'string' ? tree : ''; }
async function flush() { for (let i = 0; i < 6; i++) await Promise.resolve(); }
beforeEach(() => { vi.clearAllMocks(); env.cursor = 0; env.slots = []; env.effects = []; env.active = undefined; props.visible = true; env.lockScreenNfcAvailable = true;
  env.status = { supported: true, pinningSupported: true, voicePermission: false, overlayPermission: false, floatingDiscVisible: false, floatingMouseVisible: false,
    notificationPermission: false, lockScreenControlsEnabled: false, lockScreenNotificationReady: false, lockScreenVoiceSupported: false, lockScreenReorderingSupported: false };
  env.floatingAvailable = true; env.mouseAvailable = false; env.lockScreenAvailable = false; env.notificationSettingsAvailable = true;
  env.getStatus.mockImplementation(async () => ({ ...env.status })); env.requestOverlayPermission.mockResolvedValue(true); env.requestPin.mockResolvedValue(true);
  env.showFloatingDisc.mockImplementation(async () => { env.status.floatingDiscVisible = true; env.status.floatingMouseVisible = false; return true; });
  env.hideFloatingDisc.mockImplementation(async () => { env.status.floatingDiscVisible = false; return true; });
  env.showFloatingMouse.mockImplementation(async () => { env.status.floatingMouseVisible = true; env.status.floatingDiscVisible = false; return true; });
  env.hideFloatingMouse.mockImplementation(async () => { env.status.floatingMouseVisible = false; return true; });
  env.requestNotificationPermission.mockImplementation(async () => { env.status.notificationPermission = true; env.status.lockScreenNotificationReady = true; return true; });
  env.setLockScreenEnabled.mockImplementation(async (enabled: boolean) => { env.status.lockScreenControlsEnabled = enabled; return true; });
  env.openNotificationSettings.mockResolvedValue(true);
});
afterEach(() => { env.slots.forEach(slot => slot?.cleanup?.()); });
function button(tree: React.ReactNode, title: string) { const found = nodes(tree).find(node => node.props.title === title); expect(found, title).toBeDefined(); return found!.props; }
it.each([false, true])('only offers explicit floating-disc actions without auto-opening anything (grant: %s)', async overlayPermission => {
  env.status.overlayPermission = overlayPermission;
  render(); await flush(); const tree = render();
  expect(button(tree, 'Show floating disc').disabled).toBe(!overlayPermission);
  expect(nodes(tree).some(node => node.props.title === 'Allow display over other apps')).toBe(!overlayPermission);
  expect(env.requestOverlayPermission).not.toHaveBeenCalled(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
  expect(words(tree)).toContain('floats over other apps');
  expect(nodes(tree).some(node => node.props.accessibilityLabel === 'Use tap controls for Sound & Light')).toBe(false);
});
it('opens permission settings only on press and does not treat an opened screen as a grant', async () => {
  render(); await flush(); let tree = render();
  button(tree, 'Allow display over other apps').onPress(); await flush(); tree = render();
  expect(env.requestOverlayPermission).toHaveBeenCalledOnce(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
  expect(button(tree, 'Show floating disc').disabled).toBe(true);
  env.status.overlayPermission = true; env.active?.('active'); await flush(); tree = render();
  expect(button(tree, 'Show floating disc').disabled).toBe(false);
  expect(env.requestOverlayPermission).toHaveBeenCalledOnce(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it('does not show through a stale enabled handler after overlay permission is revoked', async () => {
  env.status.overlayPermission = true; render(); await flush(); const show = button(render(), 'Show floating disc').onPress;
  env.status.overlayPermission = false; env.active?.('active'); await flush(); render(); show(); await flush();
  expect(env.showFloatingDisc).not.toHaveBeenCalled(); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
});
it('shows and hides only after the corresponding explicit press and native confirmation', async () => {
  env.status.overlayPermission = true; render(); await flush();
  button(render(), 'Show floating disc').onPress(); await flush(); let tree = render();
  expect(env.showFloatingDisc).toHaveBeenCalledOnce(); expect(button(tree, 'Hide floating disc').disabled).toBe(false);
  button(tree, 'Hide floating disc').onPress(); await flush(); tree = render();
  expect(env.hideFloatingDisc).toHaveBeenCalledOnce(); expect(button(tree, 'Show floating disc').disabled).toBe(false);
});
it('allows hiding an existing disc even if overlay permission was revoked', async () => {
  env.status.floatingDiscVisible = true; render(); await flush();
  button(render(), 'Hide floating disc').onPress(); await flush();
  expect(env.hideFloatingDisc).toHaveBeenCalledOnce(); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
});
it('serializes floating actions with pinning and removal until the refreshed status arrives', async () => {
  env.status.overlayPermission = true;
  let finish!: (success: boolean) => void;
  env.showFloatingDisc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(); await flush(); const tree = render();
  const show = button(tree, 'Show floating disc').onPress;
  const add = button(tree, 'Add Sound & Light icon (1×1)').onPress;
  show(); show(); add();
  expect(env.showFloatingDisc).toHaveBeenCalledOnce(); expect(env.requestPin).not.toHaveBeenCalled();
  const busy = render(); expect(button(busy, 'Showing floating disc…').disabled).toBe(true);
  const removal = nodes(busy).find(node => node.props.onBusyChange); expect(removal?.props.disabled).toBe(true);
  let refresh!: (status: typeof env.status) => void;
  env.getStatus.mockImplementationOnce(() => new Promise(resolve => { refresh = resolve; }));
  env.status.floatingDiscVisible = true; finish(true); await flush();
  expect(button(render(), 'Showing floating disc…').disabled).toBe(true); add(); expect(env.requestPin).not.toHaveBeenCalled();
  refresh({ ...env.status }); await flush(); expect(button(render(), 'Hide floating disc').disabled).toBe(false);
});
it.each(['false', 'rejection'])('preserves observed visibility and reports a failed show (%s)', async failure => {
  env.status.overlayPermission = true;
  if (failure === 'false') env.showFloatingDisc.mockResolvedValueOnce(false); else env.showFloatingDisc.mockRejectedValueOnce(Error('private native details'));
  render(); await flush(); button(render(), 'Show floating disc').onPress(); await flush(); const tree = render();
  expect(button(tree, 'Show floating disc').disabled).toBe(false);
  expect(words(tree)).toContain('Could not show the floating disc'); expect(words(tree)).not.toContain('private native details');
});
it('does not overwrite a completed show with an older status reply', async () => {
  env.status.overlayPermission = true; render(); await flush(); const show = button(render(), 'Show floating disc').onPress;
  let finishOld!: (status: typeof env.status) => void;
  env.getStatus.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  env.active?.('active'); show(); await flush(); expect(button(render(), 'Hide floating disc')).toBeDefined();
  finishOld({ ...env.status, floatingDiscVisible: false }); await flush(); expect(button(render(), 'Hide floating disc')).toBeDefined();
});
it('refreshes externally closed discs and Voice microphone permission on foreground return without showing again', async () => {
  env.status.overlayPermission = true; env.status.floatingDiscVisible = true;
  render(); await flush(); expect(button(render(), 'Hide floating disc')).toBeDefined();
  env.status.floatingDiscVisible = false; env.status.voicePermission = true; env.active?.('active'); await flush(); const tree = render();
  expect(button(tree, 'Show floating disc')).toBeDefined(); expect(words(tree)).toContain('Microphone enabled. Tap Voice to listen');
  expect(env.showFloatingDisc).not.toHaveBeenCalled(); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
});
it('never opens or shows from a stale handler after Settings closes', async () => {
  env.status.overlayPermission = true; render(); await flush(); const show = button(render(), 'Show floating disc').onPress;
  props.visible = false; render(); show(); await flush(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it.each([{ supported: false, method: true }, { supported: true, method: false }])('handles unavailable floating controls without launching anything: %o', async ({ supported, method }) => {
  env.status.supported = supported; env.floatingAvailable = method; render(); await flush(); const tree = render();
  expect(nodes(tree).some(node => /^(Show|Hide) floating disc$/.test(node.props.title))).toBe(false);
  expect(env.requestOverlayPermission).not.toHaveBeenCalled(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it('pins the compact launcher icon independently of overlay permission and reports awaiting confirmation', async () => {
  render(); await flush(); button(render(), 'Add Sound & Light icon (1×1)').onPress(); await flush(); const tree = render();
  expect(env.requestPin).toHaveBeenCalledExactlyOnceWith('soundLight'); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
  expect(words(tree)).toContain('Confirm Add'); expect(words(tree)).not.toContain('Widget added');
});
it('does not show the disc while widget removal is pending', async () => {
  env.status.overlayPermission = true; render(); await flush(); let tree = render();
  const show = button(tree, 'Show floating disc').onPress;
  nodes(tree).find(node => node.props.onBusyChange)!.props.onBusyChange(true); tree = render();
  expect(button(tree, 'Show floating disc').disabled).toBe(true); show(); await flush(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
});

it.each(['false', 'rejection'])('keeps permission-dependent Show disabled when opening Android settings fails (%s)', async failure => {
  if (failure === 'false') env.requestOverlayPermission.mockResolvedValueOnce(false); else env.requestOverlayPermission.mockRejectedValueOnce(Error('native details'));
  render(); await flush(); button(render(), 'Allow display over other apps').onPress(); await flush(); const tree = render();
  expect(button(tree, 'Show floating disc').disabled).toBe(true); expect(words(tree)).toContain('Could not open overlay permission settings');
  expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it('keeps a failed hide recoverable and never silently shows again', async () => {
  env.status.overlayPermission = true; env.status.floatingDiscVisible = true; env.hideFloatingDisc.mockResolvedValueOnce(false);
  render(); await flush(); button(render(), 'Hide floating disc').onPress(); await flush(); const tree = render();
  expect(button(tree, 'Hide floating disc').disabled).toBe(false); expect(words(tree)).toContain('Could not hide the floating disc');
  expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it('does not claim a visible disc when the confirmed native state is already closed', async () => {
  env.status.overlayPermission = true; env.showFloatingDisc.mockResolvedValueOnce(true);
  render(); await flush(); button(render(), 'Show floating disc').onPress(); await flush();
  expect(button(render(), 'Show floating disc').disabled).toBe(false);
});

it('offers Mouse pinning and a shared explicit permission step without showing either control automatically', async () => {
  env.mouseAvailable = true; render(); await flush(); let tree = render();
  expect(button(tree, 'Show floating mouse').disabled).toBe(true);
  expect(nodes(tree).filter(node => node.props.title === 'Allow display over other apps')).toHaveLength(1);
  button(tree, 'Add Mouse icon (1×1)').onPress(); await flush();
  expect(env.requestPin).toHaveBeenCalledExactlyOnceWith('mouse');
  expect(env.showFloatingMouse).not.toHaveBeenCalled(); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
  button(render(), 'Allow display over other apps').onPress(); await flush(); tree = render();
  expect(words(tree)).toContain('then return and choose a floating control');
  env.status.overlayPermission = true; env.active?.('active'); await flush();
  expect(button(render(), 'Show floating mouse').disabled).toBe(false);
  expect(env.showFloatingMouse).not.toHaveBeenCalled(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
});
it('refreshes both control states when switching from the disc to Mouse and back', async () => {
  env.mouseAvailable = true; env.status.overlayPermission = true; env.status.floatingDiscVisible = true;
  render(); await flush(); button(render(), 'Show floating mouse').onPress(); await flush(); let tree = render();
  expect(env.showFloatingMouse).toHaveBeenCalledOnce();
  expect(button(tree, 'Hide floating mouse').disabled).toBe(false); expect(button(tree, 'Show floating disc').disabled).toBe(false);
  button(tree, 'Show floating disc').onPress(); await flush(); tree = render();
  expect(button(tree, 'Show floating mouse').disabled).toBe(false); expect(button(tree, 'Hide floating disc').disabled).toBe(false);
  expect(env.hideFloatingDisc).not.toHaveBeenCalled(); expect(env.hideFloatingMouse).not.toHaveBeenCalled();
});
it('serializes Mouse, disc, pinning, and removal through the native completion and status refresh', async () => {
  env.mouseAvailable = true; env.status.overlayPermission = true;
  let finish!: (success: boolean) => void;
  env.showFloatingMouse.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(); await flush(); const tree = render();
  const mouse = button(tree, 'Show floating mouse').onPress;
  const disc = button(tree, 'Show floating disc').onPress;
  const pin = button(tree, 'Add Mouse icon (1×1)').onPress;
  mouse(); mouse(); disc(); pin();
  expect(env.showFloatingMouse).toHaveBeenCalledOnce(); expect(env.showFloatingDisc).not.toHaveBeenCalled(); expect(env.requestPin).not.toHaveBeenCalled();
  expect(nodes(render()).find(node => node.props.onBusyChange)?.props.disabled).toBe(true);
  let refresh!: (status: typeof env.status) => void;
  env.getStatus.mockImplementationOnce(() => new Promise(resolve => { refresh = resolve; }));
  finish(true); await flush(); disc(); expect(env.showFloatingDisc).not.toHaveBeenCalled();
  expect(button(render(), 'Showing floating mouse…').disabled).toBe(true);
  refresh({ ...env.status, floatingMouseVisible: true }); await flush();
  expect(button(render(), 'Hide floating mouse').disabled).toBe(false);
});
it('hides Mouse after explicit press even with revoked permission and preserves failure recovery', async () => {
  env.mouseAvailable = true; env.status.floatingMouseVisible = true; env.hideFloatingMouse.mockResolvedValueOnce(false);
  render(); await flush(); button(render(), 'Hide floating mouse').onPress(); await flush();
  expect(words(render())).toContain('Could not hide the floating mouse'); expect(button(render(), 'Hide floating mouse').disabled).toBe(false);
  button(render(), 'Hide floating mouse').onPress(); await flush();
  expect(button(render(), 'Show floating mouse').disabled).toBe(true);
  expect(env.showFloatingMouse).not.toHaveBeenCalled(); expect(env.requestOverlayPermission).not.toHaveBeenCalled();
});
it('does not show or pin Mouse from stale handlers after support disappears or Settings closes', async () => {
  env.mouseAvailable = true; env.status.overlayPermission = true; render(); await flush(); const tree = render();
  const show = button(tree, 'Show floating mouse').onPress;
  const pin = button(tree, 'Add Mouse icon (1×1)').onPress;
  env.mouseAvailable = false; render(); show(); pin(); await flush();
  expect(env.showFloatingMouse).not.toHaveBeenCalled(); expect(env.requestPin).not.toHaveBeenCalled();
  env.mouseAvailable = true; props.visible = false; render(); show(); pin(); await flush();
  expect(env.showFloatingMouse).not.toHaveBeenCalled(); expect(env.requestPin).not.toHaveBeenCalled();
});
it('keeps Mouse absent for older native modules while preserving disc and legacy pin actions', async () => {
  render(); await flush(); const tree = render();
  expect(nodes(tree).some(node => /floating mouse|Mouse icon/.test(node.props.title))).toBe(false);
  expect(button(tree, 'Add Voice icon (1×1)')).toBeDefined(); expect(button(tree, 'Show floating disc')).toBeDefined();
});
it('refreshes an externally closed Mouse on resume without re-showing it', async () => {
  env.mouseAvailable = true; env.status.overlayPermission = true; env.status.floatingMouseVisible = true;
  render(); await flush(); expect(button(render(), 'Hide floating mouse')).toBeDefined();
  env.status.floatingMouseVisible = false; env.active?.('active'); await flush();
  expect(button(render(), 'Show floating mouse')).toBeDefined(); expect(env.showFloatingMouse).not.toHaveBeenCalled();
});

it('keeps lock-screen controls off until an explicit enable and explains locked-phone access', async () => {
  env.lockScreenAvailable = true; render(); await flush(); const tree = render();
  expect(words(tree)).toContain('Lock-screen controls');
  expect(words(tree)).toContain('Use Sound/Light, Mouse and saved NFC routines while your phone stays locked.');
  expect(words(tree)).toContain('Unlock and open the NFC section to edit them.');
  expect(words(tree)).toContain('anyone using these controls on your locked phone can control your saved Mac');
  expect(button(tree, 'Enable lock-screen controls').disabled).toBe(false);
  env.active?.('active'); await flush();
  expect(env.requestNotificationPermission).not.toHaveBeenCalled(); expect(env.setLockScreenEnabled).not.toHaveBeenCalled();
  expect(env.openNotificationSettings).not.toHaveBeenCalled();
});
it('keeps older native lock-screen controls available without claiming NFC support', async () => {
  env.lockScreenAvailable = true; env.lockScreenNfcAvailable = false;
  render(); await flush(); const tree = render();
  expect(words(tree)).toContain('Update the Android app to add NFC routines');
  expect(words(tree)).not.toContain('Run NFC routines or individual actions.');
  expect(button(tree, 'Enable lock-screen controls').disabled).toBe(false);
});
it('offers lock-screen Voice permission explicitly and explains persistent section dragging only on supported native versions', async () => {
  env.lockScreenAvailable = true; env.status.lockScreenVoiceSupported = true; env.status.lockScreenReorderingSupported = true;
  env.requestVoicePermission.mockResolvedValueOnce(true);
  render(); await flush(); let tree = render();
  expect(words(tree)).toContain('Use Voice, Sound/Light, Mouse and saved NFC routines');
  expect(words(tree)).toContain('Hold and drag a section name');
  expect(env.requestVoicePermission).not.toHaveBeenCalled();
  button(tree, 'Enable microphone for lock-screen Voice').onPress(); await flush(); tree = render();
  expect(env.requestVoicePermission).toHaveBeenCalledOnce();
  expect(env.setLockScreenEnabled).not.toHaveBeenCalled();
  expect(words(tree)).toContain('Microphone enabled. Tap Voice when you want to speak.');
});
it('does not claim Voice or section dragging on older lock-screen native versions', async () => {
  env.lockScreenAvailable = true; render(); await flush(); const tree = render();
  expect(words(tree)).not.toContain('Hold and drag a section name');
  expect(words(tree)).not.toContain('Use Voice, Sound/Light');
  expect(nodes(tree).some(node => node.props.title === 'Enable microphone for lock-screen Voice')).toBe(false);
});
it('requests notification permission before enabling and reports observed status without claiming lock-screen visibility', async () => {
  env.lockScreenAvailable = true; render(); await flush();
  button(render(), 'Enable lock-screen controls').onPress(); await flush(); const tree = render();
  expect(env.requestNotificationPermission).toHaveBeenCalledOnce(); expect(env.setLockScreenEnabled).toHaveBeenCalledExactlyOnceWith(true);
  expect(env.requestNotificationPermission.mock.invocationCallOrder[0]!).toBeLessThan(env.setLockScreenEnabled.mock.invocationCallOrder[0]!);
  expect(button(tree, 'Disable lock-screen controls').disabled).toBe(false);
  expect(words(tree)).toContain('Lock-screen visibility follows your phone’s notification settings');
  expect(words(tree)).not.toContain('visible on your lock screen');
});
it('does not enable after notification denial and opens settings only after another explicit press', async () => {
  env.lockScreenAvailable = true; env.requestNotificationPermission.mockResolvedValueOnce(false);
  render(); await flush(); button(render(), 'Enable lock-screen controls').onPress(); await flush(); let tree = render();
  expect(env.setLockScreenEnabled).not.toHaveBeenCalled(); expect(words(tree)).toContain('Notifications are off');
  expect(button(tree, 'Enable lock-screen controls').disabled).toBe(false); expect(env.openNotificationSettings).not.toHaveBeenCalled();
  button(tree, 'Lock-screen notification settings').onPress(); await flush();
  expect(env.openNotificationSettings).toHaveBeenCalledOnce();
  env.status.notificationPermission = true; env.status.lockScreenNotificationReady = true; env.active?.('active'); await flush(); tree = render();
  expect(env.setLockScreenEnabled).not.toHaveBeenCalled(); expect(button(tree, 'Enable lock-screen controls')).toBeDefined();
  expect(env.requestNotificationPermission).toHaveBeenCalledOnce(); expect(env.openNotificationSettings).toHaveBeenCalledOnce();
});
it('distinguishes saved enablement from blocked notification delivery', async () => {
  env.lockScreenAvailable = true;
  env.requestNotificationPermission.mockImplementationOnce(async () => { env.status.notificationPermission = true; return true; });
  render(); await flush(); button(render(), 'Enable lock-screen controls').onPress(); await flush(); const tree = render();
  expect(button(tree, 'Disable lock-screen controls').disabled).toBe(false);
  expect(words(tree)).toContain('Enabled, but notifications are blocked');
  expect(button(tree, 'Lock-screen notification settings')).toBeDefined();
  expect(words(tree)).not.toContain('Lock-screen visibility follows');
});
it('disables lock-screen controls even when notification permission is off', async () => {
  env.lockScreenAvailable = true; env.status.lockScreenControlsEnabled = true;
  render(); await flush(); button(render(), 'Disable lock-screen controls').onPress(); await flush();
  expect(env.setLockScreenEnabled).toHaveBeenCalledExactlyOnceWith(false); expect(env.requestNotificationPermission).not.toHaveBeenCalled();
  expect(button(render(), 'Enable lock-screen controls').disabled).toBe(false);
});
it('serializes notification enablement with floating controls, pinning and removal through its final refresh', async () => {
  env.lockScreenAvailable = true; env.status.overlayPermission = true;
  let permission!: (allowed: boolean) => void;
  env.requestNotificationPermission.mockImplementationOnce(() => new Promise(resolve => { permission = resolve; }));
  render(); await flush(); const tree = render();
  const enable = button(tree, 'Enable lock-screen controls').onPress;
  const show = button(tree, 'Show floating disc').onPress; const pin = button(tree, 'Add Voice icon (1×1)').onPress;
  enable(); enable(); show(); pin();
  expect(env.requestNotificationPermission).toHaveBeenCalledOnce(); expect(env.showFloatingDisc).not.toHaveBeenCalled(); expect(env.requestPin).not.toHaveBeenCalled();
  expect(nodes(render()).find(node => node.props.onBusyChange)?.props.disabled).toBe(true);
  let refresh!: (status: typeof env.status) => void;
  env.getStatus.mockImplementationOnce(() => new Promise(resolve => { refresh = resolve; }));
  permission(true); await flush(); expect(env.setLockScreenEnabled).toHaveBeenCalledExactlyOnceWith(true);
  show(); expect(env.showFloatingDisc).not.toHaveBeenCalled(); expect(button(render(), 'Enabling lock-screen controls…').disabled).toBe(true);
  refresh({ ...env.status, lockScreenControlsEnabled: true, notificationPermission: true, lockScreenNotificationReady: true }); await flush();
  expect(button(render(), 'Disable lock-screen controls').disabled).toBe(false);
});
it.each(['close', 'close and reopen', 'native support disappears'])('does not continue permission-driven enablement after %s', async reason => {
  env.lockScreenAvailable = true;
  let permission!: (allowed: boolean) => void;
  env.requestNotificationPermission.mockImplementationOnce(() => new Promise(resolve => { permission = resolve; }));
  render(); await flush(); button(render(), 'Enable lock-screen controls').onPress();
  if (reason === 'native support disappears') { env.lockScreenAvailable = false; render(); }
  else { props.visible = false; render(); if (reason === 'close and reopen') { props.visible = true; render(); await flush(); } }
  permission(true); await flush(); expect(env.setLockScreenEnabled).not.toHaveBeenCalled();
});
it.each(['false', 'rejection'])('keeps enablement truthful after native save failure (%s)', async failure => {
  env.lockScreenAvailable = true;
  if (failure === 'false') env.setLockScreenEnabled.mockResolvedValueOnce(false); else env.setLockScreenEnabled.mockRejectedValueOnce(Error('private native details'));
  render(); await flush(); button(render(), 'Enable lock-screen controls').onPress(); await flush(); const tree = render();
  expect(button(tree, 'Enable lock-screen controls').disabled).toBe(false); expect(words(tree)).toContain('Could not update lock-screen controls');
  expect(words(tree)).not.toContain('private native details');
});
it('does not overwrite confirmed lock-screen status with an older foreground refresh', async () => {
  env.lockScreenAvailable = true; render(); await flush(); const enable = button(render(), 'Enable lock-screen controls').onPress;
  let older!: (status: typeof env.status) => void;
  env.getStatus.mockImplementationOnce(() => new Promise(resolve => { older = resolve; }));
  env.active?.('active'); enable(); await flush(); expect(button(render(), 'Disable lock-screen controls')).toBeDefined();
  older({ ...env.status, lockScreenControlsEnabled: false }); await flush(); expect(button(render(), 'Disable lock-screen controls')).toBeDefined();
});
it('keeps lock-screen actions absent for older modules and leaves manual guidance when settings navigation is unavailable', async () => {
  render(); await flush(); expect(nodes(render()).some(node => /lock-screen controls/i.test(node.props.title))).toBe(false);
  env.lockScreenAvailable = true; env.notificationSettingsAvailable = false;
  env.requestNotificationPermission.mockResolvedValueOnce(false); button(render(), 'Enable lock-screen controls').onPress(); await flush(); const tree = render();
  expect(words(tree)).toContain('Android notification settings');
  expect(nodes(tree).some(node => node.props.title === 'Lock-screen notification settings')).toBe(false);
});
