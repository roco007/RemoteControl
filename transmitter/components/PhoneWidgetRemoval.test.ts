import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const env = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as (() => void)[],
  available: true, openAvailable: true, mouseAvailable: false, remove: vi.fn(), openHome: vi.fn(), showMouse: vi.fn(), hideMouse: vi.fn() }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  return { ...actual,
    useState: (initial: unknown) => { const i = env.cursor++; if (!(i in env.slots)) env.slots[i] = initial; return [env.slots[i], (next: any) => { env.slots[i] = typeof next === 'function' ? next(env.slots[i]) : next; }]; },
    useRef: (initial: unknown) => { const i = env.cursor++; return env.slots[i] ??= { current: initial }; },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => { const i = env.cursor++; const old = env.slots[i]; if (!old || deps.some((x, j) => x !== old.deps[j])) env.effects.push(() => { old?.cleanup?.(); env.slots[i] = { deps, cleanup: effect() }; }); },
  };
});
vi.mock('react-native', () => ({ Text: 'Text', View: 'View', StyleSheet: { create: (x: unknown) => x } }));
vi.mock('./Controls', () => ({ ActionButton: 'ActionButton' }));
vi.mock('./theme', () => ({ useThemedStyles: () => ({}) }));
vi.mock('../modules/control-widgets', () => ({ controlWidgetsBridge: {
  get removeWidgets() { return env.available ? env.remove : undefined; },
  get openHomeScreen() { return env.openAvailable ? env.openHome : undefined; },
  get showFloatingMouse() { return env.mouseAvailable ? env.showMouse : undefined; },
  get hideFloatingMouse() { return env.mouseAvailable ? env.hideMouse : undefined; },
} }));
import { PhoneWidgetRemoval, type PhoneWidgetRemovalProps } from './PhoneWidgetRemoval';
let props: PhoneWidgetRemovalProps;
function render() { env.cursor = 0; const tree = PhoneWidgetRemoval(props); env.effects.splice(0).forEach(effect => effect()); return tree; }
function nodes(tree: React.ReactNode): React.ReactElement<any>[] { if (Array.isArray(tree)) return tree.flatMap(nodes); if (!React.isValidElement<any>(tree)) return []; const element = tree as React.ReactElement<any>; return [element, ...nodes(element.props.children)]; }
function words(tree: React.ReactNode): string { if (Array.isArray(tree)) return tree.map(words).join(' '); if (React.isValidElement<any>(tree)) return words((tree as React.ReactElement<any>).props.children); return typeof tree === 'string' ? tree : ''; }
function button(tree: React.ReactNode, title: string) { const node = nodes(tree).find(node => node.props.title === title); expect(node, title).toBeDefined(); return node!.props; }
function choose(title = 'Voice') { button(render(), 'Remove phone widgets').onPress(); button(render(), title).onPress(); return render(); }
async function flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
beforeEach(() => { vi.clearAllMocks(); env.cursor = 0; env.slots = []; env.effects = []; env.available = true; env.openAvailable = true; env.mouseAvailable = false;
  env.remove.mockResolvedValue({ requested: 1, removed: 1, remaining: 0 }); env.openHome.mockResolvedValue(true);
  props = { status: { supported: true, pinningSupported: true, voicePermission: true }, onBusyChange: vi.fn(), onChanged: vi.fn().mockResolvedValue(undefined) };
});
afterEach(() => { env.slots.forEach(slot => slot?.cleanup?.()); });
it('never removes on selection or cancellation, including a stale confirmation handler', async () => {
  const tree = choose(); const confirm = button(tree, 'Remove chosen widgets').onPress;
  expect(env.remove).not.toHaveBeenCalled(); button(tree, 'Cancel').onPress(); confirm(); await flush();
  expect(env.remove).not.toHaveBeenCalled(); expect(props.onBusyChange).not.toHaveBeenCalled();
});
it.each([['Voice', 'voice'], ['Sound & Light', 'soundLight'], ['Gestures', 'gestures'], ['All Remote Mac widgets', 'all']])('removes exactly %s only after explicit confirmation', async (label, kind) => {
  const tree = choose(label); expect(env.remove).not.toHaveBeenCalled();
  expect(words(tree)).toContain('phone Home screen'); button(tree, 'Remove chosen widgets').onPress(); await flush();
  expect(env.remove).toHaveBeenCalledExactlyOnceWith(kind); expect(props.onChanged).toHaveBeenCalledOnce();
  expect(props.onBusyChange).toHaveBeenNthCalledWith(1, true); expect(props.onBusyChange).toHaveBeenLastCalledWith(false);
  const message = words(render()); expect(message).toContain('Removal requested.'); expect(message).toContain('If a tile remains'); expect(message).not.toContain('successfully removed');
});
it('blocks repeat presses and selection until removal and status refresh both finish', async () => {
  let finish!: (value: { requested: number; removed: number; remaining: number }) => void;
  let refresh!: () => void;
  env.remove.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  props.onChanged = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { refresh = resolve; }));
  const confirm = button(choose(), 'Remove chosen widgets').onPress;
  confirm(); confirm(); expect(env.remove).toHaveBeenCalledOnce();
  let tree = render(); expect(nodes(tree).filter(node => node.props.title).every(node => node.props.disabled)).toBe(true);
  finish({ requested: 1, removed: 1, remaining: 0 }); await flush(); confirm();
  expect(env.remove).toHaveBeenCalledOnce(); expect(props.onBusyChange).not.toHaveBeenCalledWith(false);
  refresh(); await flush(); tree = render(); expect(button(tree, 'Remove phone widgets').disabled).toBe(false);
  confirm(); expect(env.remove).toHaveBeenCalledOnce();
});
it('honestly reports partial removal and offers manual Home screen removal', async () => {
  env.remove.mockResolvedValue({ requested: 3, removed: 2, remaining: 1 });
  button(choose('All Remote Mac widgets'), 'Remove chosen widgets').onPress(); await flush();
  const tree = render(); expect(words(tree)).toContain('1 widget still needs removal');
  expect(words(tree)).toContain('touch and hold'); expect(button(tree, 'Open phone Home screen')).toBeDefined();
});
it('reports no matching widgets without claiming removal', async () => {
  env.remove.mockResolvedValue({ requested: 0, removed: 0, remaining: 0 });
  button(choose('Gestures'), 'Remove chosen widgets').onPress(); await flush();
  const tree = render();
  expect(words(tree)).toContain('No active Gesture widgets were found'); expect(words(tree)).not.toContain('Removal requested.');
  expect(words(tree)).toContain('If a tile remains'); expect(button(tree, 'Open phone Home screen')).toBeDefined();
});
it.each(['missing API', 'native failure', 'invalid result'])('offers an honest manual fallback after %s', async reason => {
  if (reason === 'missing API') env.available = false;
  if (reason === 'native failure') env.remove.mockRejectedValue(Error('private native details'));
  if (reason === 'invalid result') env.remove.mockResolvedValue({ requested: 1, removed: -1, remaining: 0 });
  if (reason === 'missing API') button(render(), 'Remove phone widgets').onPress();
  else button(choose(), 'Remove chosen widgets').onPress();
  await flush(); const tree = render();
  expect(words(tree)).toContain('touch and hold each Remote Mac widget'); expect(words(tree)).not.toContain('private native details');
  expect(words(tree)).not.toContain('Removal requested.');
  if (reason === 'missing API') expect(env.remove).not.toHaveBeenCalled();
  button(tree, 'Open phone Home screen').onPress(); await flush(); expect(env.openHome).toHaveBeenCalledOnce();
});
it('honors external disabled changes and does not delete from an unmounted confirmation', async () => {
  const confirm = button(choose(), 'Remove chosen widgets').onPress;
  props = { ...props, disabled: true }; render(); confirm(); expect(env.remove).not.toHaveBeenCalled();
  props = { ...props, disabled: false }; render(); env.slots.forEach(slot => slot?.cleanup?.()); confirm(); await flush();
  expect(env.remove).not.toHaveBeenCalled();
});
it('shows optional native counts and manual instructions when Home navigation is unavailable', () => {
  props.status.widgetCounts = { voice: 2, soundLight: 1, gestures: 0 };
  button(render(), 'Remove phone widgets').onPress(); expect(button(render(), 'Voice (2)')).toBeDefined();
  env.slots = []; env.available = false; env.openAvailable = false;
  button(render(), 'Remove phone widgets').onPress(); const tree = render();
  expect(words(tree)).toContain('then choose Remove'); expect(nodes(tree).some(node => node.props.title === 'Open phone Home screen')).toBe(false);
});
it('removes only Mouse after selection and explicit confirmation', async () => {
  env.mouseAvailable = true;
  const tree = choose('Mouse'); expect(env.remove).not.toHaveBeenCalled();
  expect(words(tree).replace(/\s+/g, ' ')).toContain('Remove Mouse widgets from the phone Home screen?');
  button(tree, 'Remove chosen widgets').onPress(); await flush();
  expect(env.remove).toHaveBeenCalledExactlyOnceWith('mouse'); expect(props.onChanged).toHaveBeenCalledOnce();
});
it('does not send Mouse removal to an older native module, including a stale confirmation', async () => {
  env.mouseAvailable = true; const confirm = button(choose('Mouse'), 'Remove chosen widgets').onPress;
  env.mouseAvailable = false; render(); confirm(); await flush();
  expect(env.remove).not.toHaveBeenCalled(); expect(words(render())).toContain('Automatic removal is unavailable');
  button(render(), 'Remove phone widgets').onPress();
  expect(nodes(render()).some(node => node.props.title === 'Mouse')).toBe(false);
});
it('includes Mouse in complete counts without silently treating a missing Mouse count as zero', () => {
  env.mouseAvailable = true;
  props.status.widgetCounts = { voice: 2, soundLight: 1, gestures: 0, mouse: 3 };
  button(render(), 'Remove phone widgets').onPress();
  expect(button(render(), 'Mouse (3)')).toBeDefined(); expect(button(render(), 'All Remote Mac widgets (6)')).toBeDefined();
  props.status.widgetCounts = { voice: 2, soundLight: 1, gestures: 0 };
  expect(button(render(), 'Mouse')).toBeDefined(); expect(button(render(), 'All Remote Mac widgets')).toBeDefined();
});
it('keeps the legacy total when Mouse methods are absent', () => {
  props.status.widgetCounts = { voice: 2, soundLight: 1, gestures: 0 };
  button(render(), 'Remove phone widgets').onPress(); const tree = render();
  expect(button(tree, 'All Remote Mac widgets (3)')).toBeDefined();
  expect(nodes(tree).some(node => /^Mouse/.test(node.props.title))).toBe(false);
});
