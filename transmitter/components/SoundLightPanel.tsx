import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import type { ClientPayload } from '../../shared/protocol';
import { SoundLightController, type SoundLightMode } from '../services/SoundLightController';
import { useTheme, useThemedStyles, type AppTheme } from './theme';
import type { ConnectionManager } from '../networking/ConnectionManager';
import { AudioController, type AudioAction } from '../services/AudioController';

type Props = {
  client: ConnectionManager;
  connected: boolean;
  supported: boolean;
  session: string;
  paused: boolean;
  send: (payload: ClientPayload) => boolean;
  onConnect: () => void;
  haptic: () => void;
  embedded?: boolean;
  onExpand?: () => void;
  onInteractionChange?: (interacting: boolean) => void;
};

export function SoundLightPanel(props: Props) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const [mode, setMode] = useState<SoundLightMode>('volume');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [feedback, setFeedback] = useState({ steps: 0, moving: false, direction: 0 });
  const [dialInteracting, setDialInteracting] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [, renderAudio] = useState(0);
  const alive = useRef(true);
  const circleChanged = useRef(false);
  const audio = useMemo(() => new AudioController(props.client, () => { if (alive.current) renderAudio(version => version + 1); }), [props.client]);
  const audioState = audio.getSnapshot();
  const connection = props.client.getSnapshot();
  const audioSupported = connection.capabilities?.includes('audio_state') === true;
  const playbackSupported = connection.capabilities?.includes('voice_commands') === true;
  const actionBlocked = audioState.busy || !!connection.systemAction;
  const actionsEnabled = props.connected && !props.paused && foreground && !actionBlocked;
  const latest = useRef(props); latest.current = props;
  const changeDialInteraction = useCallback((interacting: boolean) => {
    setDialInteracting(interacting); latest.current.onInteractionChange?.(interacting);
  }, []);
  const controller = useMemo(() => new SoundLightController({
    send: payload => {
      const sent = latest.current.send(payload);
      if (sent) { circleChanged.current = true; if (payload.type === 'system_adjust' && payload.control === 'volume') audio.invalidateLevels(); }
      return sent;
    },
    enabled: () => latest.current.connected && latest.current.supported && !latest.current.paused && !latest.current.client.getSnapshot().systemAction && !audio.getSnapshot().busy,
    session: () => latest.current.session,
  }), [audio]);
  const enabled = actionsEnabled && props.supported;
  const tiny = size.height < 260;
  const small = size.height < 420;
  const buttonSize = tiny ? 64 : small ? 86 : 110;
  const radius = Math.max(buttonSize / 2 + 10, Math.min(size.width / 2 - 24, size.height / 2 - (tiny ? 32 : small ? 76 : 116)));
  const center = { x: size.width / 2, y: size.height / 2 };

  useEffect(() => {
    controller.reset(); changeDialInteraction(false); setFeedback({ steps: 0, moving: false, direction: 0 });
  }, [controller, enabled, props.session, mode, size.width, size.height]);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = props.client.subscribe(() => { audio.connectionChanged(); if (alive.current) renderAudio(version => version + 1); });
    return () => { alive.current = false; unsubscribe(); audio.reset(); };
  }, [audio, props.client]);
  useEffect(() => {
    if (props.connected && audioSupported && !props.paused && foreground && !props.client.getSnapshot().systemAction) void audio.run('audio_status');
  }, [audio, props.connected, props.session, props.paused, audioSupported, foreground]);
  useEffect(() => {
    const reset = () => { controller.reset(); changeDialInteraction(false); setFeedback(current => ({ ...current, moving: false })); };
    const subscription = AppState.addEventListener('change', state => { setForeground(state === 'active'); if (state !== 'active') { reset(); audio.reset(); } });
    if (Platform.OS === 'web') globalThis.addEventListener?.('blur', reset);
    return () => { controller.reset(); latest.current.onInteractionChange?.(false); subscription.remove(); if (Platform.OS === 'web') globalThis.removeEventListener?.('blur', reset); };
  }, [audio, controller]);

  const gesture = useMemo(() => Gesture.Pan().minPointers(1).maxPointers(1).minDistance(2).runOnJS(true).enabled(enabled)
    .onBegin(event => {
      changeDialInteraction(true);
      circleChanged.current = false;
      controller.begin({ x: event.x, y: event.y }, { x: size.width / 2, y: size.height / 2 }, buttonSize / 2 + 8, mode);
      setFeedback({ steps: 0, moving: false, direction: 0 });
    })
    .onTouchesDown(event => { if (event.numberOfTouches > 1) controller.reset(); })
    .onTouchesCancelled(() => controller.reset())
    .onUpdate(event => {
      const steps = controller.move({ x: event.x, y: event.y }, event.numberOfPointers);
      if (steps) setFeedback(current => ({ steps: current.steps + steps, moving: true, direction: Math.sign(steps) }));
    })
    .onFinalize(() => {
      controller.reset(); changeDialInteraction(false); setFeedback(current => ({ ...current, moving: false }));
      if (circleChanged.current && mode === 'volume' && audioSupported) void audio.run('audio_status');
      circleChanged.current = false;
    }),
  [audio, audioSupported, controller, enabled, mode, size.width, size.height, buttonSize]);

  const toggleMode = () => { controller.reset(); setMode(current => current === 'volume' ? 'brightness' : 'volume'); props.haptic(); };
  const label = mode === 'volume' ? 'Sound' : 'Display';
  const direction = feedback.direction > 0 ? 'CLOCKWISE · INCREASE' : 'ANTICLOCKWISE · DECREASE';
  const status = !props.connected ? 'Connect to your Mac to start.' : !props.supported ? 'Update the Mac receiver to use Sound & Light.' :
    'Draw around the centre. The further you turn, the more it changes.';

  const runAudio = (action: AudioAction) => { props.haptic(); void audio.run(action); };
  const unknownSound = connection.systemAction?.state === 'unknown' && connection.systemAction.id.startsWith('sound-');
  const audioControls = <View style={s.audioCard}>
      <View style={s.audioHeader}><View style={{ flex: 1, gap: 5 }}><Text style={s.audioTitle}>Mac sound</Text><Text accessibilityLiveRegion="polite" style={s.volumeText}>{audioState.volume === undefined ? 'Volume unavailable' : `${Math.round(audioState.volume)}%${audioState.muted ? ' · Muted' : ''}`}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh Mac volume" disabled={!actionsEnabled || !audioSupported} onPress={() => runAudio('audio_status')} style={[s.audioButton, (!actionsEnabled || !audioSupported) && s.disabled]}><Text style={s.audioButtonText}>Refresh ↻</Text></Pressable>
      </View>
      <View style={s.audioRow}>{([
        ['audio_volume_down', 'Volume −'], ['audio_mute_toggle', audioState.muted ? 'Unmute' : 'Mute / unmute'], ['audio_volume_up', 'Volume +'],
      ] as const).map(([action, title]) => <Pressable key={action} accessibilityRole="button" accessibilityLabel={title} disabled={!actionsEnabled || !audioSupported} onPress={() => runAudio(action)} style={[s.audioButton, s.audioGrow, (!actionsEnabled || !audioSupported) && s.disabled]}><Text style={s.audioButtonText}>{title}</Text></Pressable>)}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Play or pause in the active Mac app" disabled={!actionsEnabled || !playbackSupported} onPress={() => { props.haptic(); void audio.playPause(); }} style={[s.audioButton, (!actionsEnabled || !playbackSupported) && s.disabled]}><Text style={s.audioButtonText}>Play / pause</Text></Pressable>
      <Text style={s.audioHint}>Play / pause presses Space in the active Mac app. Refresh reads the current output volume.</Text>
      <Text accessibilityLiveRegion="polite" style={[s.audioHint, audioState.error ? { color: t.warning } : undefined]}>{audioState.error || (audioState.busy ? 'Waiting for the Mac…' : audioState.message) || (!props.connected ? 'Connect to your Mac to use sound controls.' : !audioSupported ? 'Update the Mac receiver for volume status and mute.' : 'Ready.')}</Text>
      {unknownSound && <><Text style={s.audioHint}>The previous action may have executed. Continuing allows another action without repeating it.</Text><Pressable accessibilityRole="button" onPress={() => { const pending = props.client.getSnapshot().systemAction; if (pending?.state === 'unknown' && pending.id.startsWith('sound-')) props.client.resumeSystemActions(pending.id); audio.reset(); }} style={s.audioButton}><Text style={s.audioButtonText}>Allow another action</Text></Pressable></>}
    </View>;
  const dial = <View style={[s.surface, props.embedded && s.embeddedSurface]} onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      setSize({ width, height });
    }}>
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} collapsable={false} testID="sound-light-surface">
          <View pointerEvents="none" style={s.topRow}><Text style={s.eyebrow}>{mode === 'volume' ? 'MAC VOLUME' : 'MAC DISPLAY BRIGHTNESS'}</Text><Text style={s.sectionNumber}>CIRCULAR CONTROL</Text></View>
          {!tiny && <View pointerEvents="none" style={[s.feedback, small && { top: 41 }]}>
            <Text style={[s.feedbackTitle, small && { fontSize: 16 }]}>{feedback.steps ? `${feedback.steps > 0 ? '+' : '−'}${Math.round(Math.abs(feedback.steps) * 360 / 64)}°` : 'Give it a spin.'}</Text>
            {!small && <Text style={s.feedbackCaption}>{feedback.steps ? direction : 'A CIRCULAR REMOTE FOR YOUR MAC'}</Text>}
          </View>}
          <View pointerEvents="none" style={[s.orbit, { width: radius * 2, height: radius * 2, borderRadius: radius, left: center.x - radius, top: center.y - radius, opacity: enabled ? 1 : 0.4 }]} />
          {Array.from({ length: 48 }, (_, i) => {
            const angle = i * Math.PI * 2 / 48 - Math.PI / 2;
            const active = feedback.moving && (feedback.direction > 0 ? i : (48 - i) % 48) < Math.min(48, Math.abs(feedback.steps) * 48 / 64);
            return <View key={i} pointerEvents="none" style={[s.tick, {
              left: center.x + Math.cos(angle) * (radius - 10) - 1,
              top: center.y + Math.sin(angle) * (radius - 10) - 3,
              backgroundColor: active ? t.accent : t.border,
              transform: [{ rotate: `${i * 360 / 48}deg` }],
            }]} />;
          })}
          {!tiny && <View pointerEvents="none" style={[s.directionHints, small && { bottom: 16 }]}>
            <View style={s.directionHint}><Text style={s.directionArrow}>↶</Text><Text style={s.directionText}>LESS</Text></View>
            <Text style={s.surfaceHint}>CIRCLE ANYWHERE AROUND THE BUTTON</Text>
            <View style={s.directionHint}><Text style={s.directionArrow}>↷</Text><Text style={s.directionText}>MORE</Text></View>
          </View>}
        </View>
      </GestureDetector>
      {/* A sibling button owns its touches, so a toggle never adjusts a level. */}
      <View pointerEvents="box-none" style={s.toggleLayer}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} selected. Switch to ${mode === 'volume' ? 'Mac display brightness' : 'Mac volume'}`}
          accessibilityHint="Tap to choose which Mac control circular gestures adjust" testID="sound-light-toggle" onPress={toggleMode}
          style={({ pressed }) => [s.toggle, { width: buttonSize, height: buttonSize, borderRadius: buttonSize / 2 }, pressed && s.togglePressed]}>
          <Text style={[s.modeIcon, small && { fontSize: 24 }, tiny && { fontSize: 21, lineHeight: 23 }]}>{mode === 'volume' ? '♪' : '☼'}</Text>
          <Text style={[s.modeLabel, tiny && { fontSize: 12 }]}>{label}</Text>
          {!tiny && <Text style={s.modeHint}>TAP TO SWITCH</Text>}
        </Pressable>
      </View>
    </View>;
  const content = <>
    {props.embedded && <View style={s.widgetHeader}><Text style={s.widgetTitle}>Sound & Light</Text>{props.onExpand && <Pressable accessibilityRole="button" accessibilityLabel="Open full sound and light controls" onPress={props.onExpand} style={s.expand}><Text style={s.expandText}>Expand ↗</Text></Pressable>}</View>}
    {props.embedded ? <>{dial}{audioControls}</> : <>{audioControls}{dial}</>}
    {!props.connected ? <Pressable accessibilityRole="button" onPress={props.onConnect} style={s.connect}><Text style={s.connectText}>Connect to your Mac ↗</Text></Pressable> : <Text style={[s.help, !props.supported && { color: t.warning }]}>{status}</Text>}
    {props.embedded ? <Text style={s.audioHint}>Light adjusts the Mac display. Smart lights are not connected.</Text> : <View style={s.lightsNote}><Text style={s.audioTitle}>Lights</Text><Text style={s.audioHint}>The display control adjusts Mac screen brightness. Smart lights are not connected. To add room lighting, configure a lighting device or bridge API in the Mac receiver.</Text></View>}
  </>;
  return props.embedded ? <View style={s.content}>{content}</View> : <ScrollView style={s.container} contentContainerStyle={s.content} showsVerticalScrollIndicator={false} scrollEnabled={!dialInteracting}>{content}</ScrollView>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  container: { flex: 1, minHeight: 0 }, content: { gap: 12, paddingBottom: 20 },
  surface: { height: 330, borderWidth: 1, borderColor: t.border, borderRadius: t.radius, backgroundColor: t.surface, overflow: 'hidden' },
  embeddedSurface: { height: 300 }, widgetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, widgetTitle: { color: t.text, fontSize: 19, fontWeight: '500' },
  expand: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }, expandText: { color: t.accent, fontSize: 11 },
  audioCard: { gap: 12, padding: 16, borderWidth: 1, borderColor: t.border, borderRadius: t.radius, backgroundColor: t.surface },
  audioHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, audioTitle: { color: t.text, fontSize: 16, fontWeight: '600' }, volumeText: { color: t.accent, fontSize: 21 },
  audioRow: { flexDirection: 'row', gap: 6 }, audioButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 9, borderRadius: t.controlRadius, borderWidth: 1, borderColor: t.border, backgroundColor: t.raised }, audioGrow: { flex: 1 }, audioButtonText: { color: t.text, fontSize: 11, textAlign: 'center' }, disabled: { opacity: 0.4 },
  audioHint: { color: t.muted, fontSize: 11, lineHeight: 17 }, lightsNote: { padding: 16, gap: 8, borderWidth: 1, borderColor: t.border, borderRadius: t.radius },
  topRow: { position: 'absolute', top: 21, left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  eyebrow: { color: t.muted, fontFamily: t.mono, fontSize: 9, letterSpacing: 1.3 },
  sectionNumber: { color: t.dim, fontFamily: t.mono, fontSize: 8 },
  feedback: { position: 'absolute', top: 63, left: 15, right: 15, alignItems: 'center', gap: 8 },
  feedbackTitle: { color: t.text, fontSize: 25, fontWeight: '400', letterSpacing: -0.6 },
  feedbackCaption: { color: t.dim, fontFamily: t.mono, fontSize: 8, letterSpacing: 1 },
  orbit: { position: 'absolute', borderWidth: 1, borderColor: t.border },
  tick: { position: 'absolute', width: 2, height: 6, borderRadius: 1 },
  toggleLayer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  toggle: { backgroundColor: t.accent, borderWidth: 1, borderColor: t.accent, alignItems: 'center', justifyContent: 'center', gap: 3 },
  togglePressed: { opacity: 0.8, transform: [{ scale: 0.96 }] },
  modeIcon: { color: t.onAccent, fontSize: 34, lineHeight: 35 },
  modeLabel: { color: t.onAccent, fontSize: 15, fontWeight: '600' },
  modeHint: { color: t.onAccent, opacity: 0.75, fontFamily: t.mono, fontSize: 6, letterSpacing: 0.6, marginTop: 3 },
  directionHints: { position: 'absolute', bottom: 26, left: 22, right: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  directionHint: { alignItems: 'center', gap: 3 },
  directionArrow: { color: t.muted, fontSize: 25 },
  directionText: { color: t.muted, fontSize: 7, fontFamily: t.mono, letterSpacing: 1.3 },
  surfaceHint: { color: t.dim, fontSize: 7, fontFamily: t.mono, textAlign: 'center', flexShrink: 1, maxWidth: 155, lineHeight: 13, letterSpacing: 0.6 },
  help: { color: t.muted, fontSize: 11, lineHeight: 17, textAlign: 'center', paddingHorizontal: 8 },
  connect: { alignSelf: 'center', backgroundColor: t.accent, paddingHorizontal: 18, paddingVertical: 11, borderRadius: t.controlRadius },
  connectText: { color: t.onAccent, fontWeight: '600', fontSize: 12 },
});
