import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ConnectionSnapshot } from '../networking/types';

// Small hook driver: exercise component effects across committed renders without
// requiring a native renderer or device microphone in this unit suite.
const env = vi.hoisted(() => ({
  cursor: 0, slots: [] as any[], effects: [] as (() => void)[],
  appState: 'active', available: true, voiceState: 'idle',
  listen: vi.fn(), pause: vi.fn(), dispose: vi.fn(), abandon: vi.fn(),
}));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  const changed = (a: unknown[] | undefined, b: unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((value, index) => value !== b[index]);
  return { ...actual,
    useState: (initial: unknown) => { const index = env.cursor++; if (!(index in env.slots)) env.slots[index] = initial; return [env.slots[index], (next: any) => { env.slots[index] = typeof next === 'function' ? next(env.slots[index]) : next; }]; },
    useRef: (initial: unknown) => { const index = env.cursor++; return env.slots[index] ??= { current: initial }; },
    useMemo: (fn: () => unknown, deps: unknown[]) => { const index = env.cursor++; const previous = env.slots[index]; if (!previous || changed(previous.deps, deps)) env.slots[index] = { value: fn(), deps }; return env.slots[index].value; },
    useEffect: (effect: () => (() => void) | undefined, deps?: unknown[]) => { const index = env.cursor++; const previous = env.slots[index]; if (!previous || changed(previous.deps, deps)) env.effects.push(() => { previous?.cleanup?.(); env.slots[index] = { deps, cleanup: effect() }; }); },
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
});
vi.mock('react-native', () => ({
  AppState: { get currentState() { return env.appState; }, addEventListener: () => ({ remove: vi.fn() }) }, Platform: { OS: 'android' },
  Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'uuid' }));
vi.mock('../modules/speech-recognizer', () => ({ speechRecognizerBridge: {} }));
vi.mock('../voice/SpeechRecognizer', () => ({ NativeSpeechRecognizer: class { get available() { return env.available; } } }));
vi.mock('../voice/VoiceController', () => ({ VoiceController: class {
  listen = env.listen; pause = env.pause; dispose = env.dispose; abandonPending = env.abandon;
  subscribe = () => () => {}; getSnapshot = () => ({ state: env.voiceState, message: 'Ready to speak' });
} }));
vi.mock('./theme', () => ({ useTheme: () => ({}), useThemedStyles: () => ({}) }));
vi.mock('./SoundLightPanel', () => ({ SoundLightPanel: () => null }));

import { HomeScreen } from '../screens/HomeScreen';
import { VoiceControlPanel } from './VoiceControlPanel';
import { SoundLightPanel } from './SoundLightPanel';

function render<T>(component: () => T): T { env.cursor = 0; const tree = component(); env.effects.splice(0).forEach(effect => effect()); return tree; }
function nodes(tree: React.ReactNode): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<any>(tree)) return [];
  const element = tree as React.ReactElement<any>;
  return [element, ...nodes(element.props.children)];
}
let snapshot: ConnectionSnapshot;
let client: ConnectionManager;
beforeEach(() => {
  vi.clearAllMocks(); env.cursor = 0; env.slots = []; env.effects = []; env.appState = 'active'; env.available = true; env.voiceState = 'idle';
  snapshot = { status: 'connected', serverId: 'mac', capabilities: ['voice_commands', 'audio_state', 'system_adjust'] };
  client = { subscribe: () => () => {}, getSnapshot: () => snapshot } as unknown as ConnectionManager;
});
afterEach(() => { env.slots.forEach(slot => slot?.cleanup?.()); });

describe('embedded Home controls', () => {
  it('embeds the actual microphone and circular panel once, and holds Home scrolling during dial input', () => {
    const props = { widgets: { voiceControl: true, lightsSound: true, nfc: true }, onOpen: vi.fn(), onConfigure: vi.fn(), client, connection: snapshot, paused: false, send: vi.fn(), onConnect: vi.fn(), haptic: vi.fn() };
    let tree = render(() => HomeScreen(props));
    const voice = nodes(tree).filter(node => node.type === VoiceControlPanel);
    const sound = nodes(tree).filter(node => node.type === SoundLightPanel);
    expect(voice).toHaveLength(1); expect(sound).toHaveLength(1);
    expect(voice[0]!.props.embedded).toBe(true); expect(sound[0]!.props.embedded).toBe(true);
    expect(nodes(tree).some(node => node.props.accessibilityLabel === 'Open Voice Control')).toBe(false);
    sound[0]!.props.onInteractionChange(true);
    tree = render(() => HomeScreen(props)); expect(tree.props.scrollEnabled).toBe(false);
    sound[0]!.props.onInteractionChange(false);
    tree = render(() => HomeScreen(props)); expect(tree.props.scrollEnabled).toBe(true);
    voice[0]!.props.onExpand(); expect(props.onOpen).toHaveBeenCalledWith('voice');
    tree = render(() => HomeScreen({ ...props, widgets: { voiceControl: false, lightsSound: false, nfc: false } }));
    expect(nodes(tree).filter(node => node.type === VoiceControlPanel || node.type === SoundLightPanel)).toHaveLength(0);
    expect(nodes(tree).filter(node => ['Open Mouse', 'Open Keyboard', 'Open Gestures'].includes(node.props.accessibilityLabel))).toHaveLength(3);
  });

  it('keeps the microphone/status in embedded mode and the typed fallback in full mode', () => {
    const props = { client, active: true, onConnect: vi.fn() };
    let tree = render(() => VoiceControlPanel({ ...props, embedded: true }));
    expect(nodes(tree).some(node => node.props.accessibilityLabel === 'Start voice command')).toBe(true);
    expect(nodes(tree).some(node => node.type === 'TextInput')).toBe(false);
    tree = render(() => VoiceControlPanel(props));
    expect(nodes(tree).some(node => node.props.accessibilityLabel === 'Voice command text')).toBe(true);
  });
});

describe('foreground microphone controls', () => {
  it('never starts listening merely because the app renders Voice', () => {
    const props = { client, active: true, onConnect: vi.fn() };
    render(() => VoiceControlPanel(props)); render(() => VoiceControlPanel(props));
    expect(env.listen).not.toHaveBeenCalled();
    const tree = render(() => VoiceControlPanel(props));
    const microphone = nodes(tree).find(node => node.props.accessibilityLabel === 'Start voice command');
    microphone!.props.onPress();
    expect(env.listen).toHaveBeenCalledOnce();
  });
});
