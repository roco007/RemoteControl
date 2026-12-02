import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { createTrackpadGesture } from '../gestures/createTrackpadGesture';
import type { GestureInterpreter } from '../gestures/GestureInterpreter';
import type { InputEngine } from '../services/InputEngine';
import type { KeyboardController } from '../services/KeyboardController';
import { MessageType, type Button, type Direction } from '../../shared/protocol';
import { useTheme, useThemedStyles, type AppTheme } from './theme';
import { InputPressable } from './InputPressable';
import { ThemeButtonArt, ThemeCursorArt, ThemeSurfaceArt } from './ThemeArtwork';

export function Trackpad({ interpreter, input, keyboard, connected, onConnect, compact, hideArtwork = false }: {
  interpreter: GestureInterpreter; input: InputEngine; keyboard: KeyboardController; connected: boolean; onConnect: () => void; compact: boolean; hideArtwork?: boolean;
}) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const [surfaceHeight, setSurfaceHeight] = useState(0);
  const artworkHeight = t.decoration === 'symbiote' ? 129 : t.decoration === 'reactor' ? 114 : t.decoration === 'mechanical' ? 116 : t.decoration === 'joker' ? 104 : t.minimal ? 44 : t.id === 'ceramic' ? 78 : t.id === 'og' ? 72 : 70;
  const artworkScale = Math.min(compact ? 0.55 : 1, Math.max(0.25, ((surfaceHeight || 320) - (compact ? 80 : 128)) / artworkHeight));
  const gesture = useMemo(() => createTrackpadGesture(interpreter), [interpreter]);
  const navigate = (direction: Direction) => {
    if (!connected) return;
    interpreter.reset();
    keyboard.shortcut(direction, ['control']);
  };
  const button = (name: string, which: Button, mark: string) => <InputPressable enabled={connected} accessibilityRole="button" accessibilityLabel={`${name}, hold to drag`}
    onDown={() => { input.send({ type: MessageType.mouse_down, button: which }); }}
    onUp={() => { input.send({ type: MessageType.mouse_up, button: which }); }}
    style={({ pressed }) => [s.mouseButton, t.id === 'og' && s.ogMouseButton, which === 'left' ? s.leftMouseButton : s.rightMouseButton, compact && { height: 52 }, pressed && (t.id === 'og' ? s.activeButton : s.pressedMouseButton)]}>
    <ThemeButtonArt red={which === 'right'} />
    <View style={s.buttonMain}>{!t.minimal && <Text style={[s.buttonMark, which === 'left' && t.id !== 'og' && s.leftButtonText]}>{mark}</Text>}<Text style={[s.buttonLabel, which === 'left' && s.leftButtonText]}>{name}</Text></View><Text style={[s.buttonHint, which === 'left' && s.leftButtonHint, t.id === 'og' && s.ogButtonHint]}>{t.id === 'og' ? 'HOLD TO DRAG' : 'Hold to drag'}</Text>
  </InputPressable>;
  return <View style={s.container}>
    <View style={s.pad}>
      <ThemeSurfaceArt />
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={s.touchSurface} testID="touchpad" onLayout={event => setSurfaceHeight(event.nativeEvent.layout.height)}>
        <View pointerEvents="none" style={s.padTop}><View style={s.miniLabel}>{!t.minimal && <View style={[s.dot, !connected && { backgroundColor: t.padMuted }]} />}<Text style={s.eyebrow}>{t.padLabel}</Text></View>{!t.minimal && <Text style={s.padCorner}>{t.id === 'og' ? '01 / MOUSE' : 'MOUSE'}</Text>}</View>
        {!t.minimal && t.decoration !== 'symbiote' && <View pointerEvents="none" style={[s.dots, t.id === 'og' && s.ogDots]}>{Array.from({ length: 81 }, (_, i) => <View key={i} style={[s.gridDot, t.id === 'og' && s.ogGridDot]} />)}</View>}
        <View pointerEvents={!connected && compact ? 'box-none' : 'none'} style={[s.center, compact && s.compactCenter]}>
          {!hideArtwork && <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: artworkHeight * artworkScale }}><View style={{ marginTop: (artworkHeight * artworkScale - artworkHeight) / 2, transform: [{ scale: artworkScale }] }}><ThemeCursorArt /></View></View>}
          {!connected && compact ? <Pressable accessibilityRole="button" accessibilityLabel="Connect to a Mac" onPress={onConnect} style={s.inlineConnect}><Text style={s.connectText}>Connect to a Mac ↗</Text></Pressable> : <Text style={[s.padTitle, compact && { fontSize: 16 }]}>{connected ? t.title : 'Your Mac, within reach.'}</Text>}
          {!compact && <Text style={s.padDescription}>{connected ? t.subtitle : 'Connect your Mac to get started.'}</Text>}
        </View>
        </View>
      </GestureDetector>
      {!connected && !compact && <View style={s.connectRow}><Pressable accessibilityRole="button" accessibilityLabel="Connect to a Mac" onPress={onConnect} style={s.connectButton}><Text style={s.connectText}>Connect to a Mac <Text style={{ fontSize: 17 }}>↗</Text></Text></Pressable></View>}
      {/* Keep buttons outside the touch recognizer so navigation never clicks the Mac. */}
      <View style={[s.padBottom, compact && s.compactPadBottom]}>
        {!compact && <View pointerEvents="none" style={s.gestureHints}><Text style={s.gestureHint}>ONE FINGER<Text style={s.hintValue}>  Move</Text></Text><Text style={s.gestureHint}>TWO FINGERS<Text style={s.hintValue}>  Scroll</Text></Text></View>}
        <View style={s.navigationButtons}>
          {([['left', '←'], ['right', '→'], ['up', '↑'], ['down', '↓']] as const).map(([direction, arrow]) => <Pressable
            key={direction} disabled={!connected} accessibilityRole="button" accessibilityLabel={`Navigate ${direction}`}
            accessibilityState={{ disabled: !connected }} testID={`navigate-${direction}`} onPress={() => navigate(direction)}
            style={({ pressed }) => [s.navigationButton, t.id === 'og' && s.ogNavigationButton, pressed && s.activeButton, !connected && s.disabledButton]}>
            <Text style={s.navigationArrow}>{arrow}</Text><Text style={s.navigationLabel}>{direction.toUpperCase()}</Text>
          </Pressable>)}
        </View>
      </View>
    </View>
    <View style={s.buttons}>{button('Left click', 'left', '↖')}<Pressable disabled={!connected} accessibilityRole="button" accessibilityLabel="Double click" onPress={() => input.send({ type: MessageType.mouse_click, button: 'left', count: 2 })} style={({ pressed }) => [s.doubleButton, t.id === 'og' && s.ogDoubleButton, pressed && s.activeButton]}>{({ pressed }) => <Text style={[s.doubleText, pressed && s.doubleTextPressed]}>×2</Text>}</Pressable>{button('Right click', 'right', '↗')}</View>
    {!compact && <Text style={s.footerHint}>Arrow buttons: desktops & overview · Pinch to zoom</Text>}
  </View>;
}
const createStyles = (t: AppTheme) => StyleSheet.create({
  ogDots: { opacity: 0.34 }, ogGridDot: { backgroundColor: t.dim }, ogNavigationButton: { flexDirection: 'row', gap: 5, borderRadius: 12 },
  ogMouseButton: { height: 70, borderRadius: 17 }, ogDoubleButton: { borderRadius: 17 }, ogButtonHint: { color: t.dim, fontSize: 7, fontFamily: t.mono, letterSpacing: 1.3, opacity: 1 },
  inlineConnect: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: t.accent },
  container: { flex: 1, gap: 12, minHeight: 160 }, pad: { flex: 1, minHeight: 140, borderRadius: t.radius, borderTopRightRadius: t.id === 'symbiote' ? 8 : t.radius, borderBottomLeftRadius: t.id === 'symbiote' ? 12 : t.radius, borderWidth: t.minimal ? 0 : t.id === 'mechanical' ? 5 : 1, borderColor: t.padBorder, backgroundColor: t.padBg, overflow: 'hidden' },
  touchSurface: { flex: 1, minHeight: 0, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  padTop: { position: 'absolute', top: 18, left: 17, right: 17, flexDirection: 'row', justifyContent: 'space-between', gap: 8 }, miniLabel: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }, dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: t.id === 'joker' ? t.bg : t.accent }, eyebrow: { color: t.padMuted, fontSize: t.minimal ? 11 : 9, letterSpacing: t.minimal ? 0 : 0.8, fontFamily: t.minimal ? undefined : t.mono, flexShrink: 1 }, padCorner: { color: t.padMuted, fontSize: 9, fontFamily: t.mono },
  dots: { width: 234, height: 234, position: 'absolute', flexDirection: 'row', flexWrap: 'wrap', opacity: t.id === 'mechanical' ? 0.13 : 0.25 }, gridDot: { width: 2, height: 2, borderRadius: 1, backgroundColor: t.padMuted, margin: 12 },
  center: { alignItems: 'center', gap: 12, padding: 22, paddingTop: 44 }, compactCenter: { padding: 10, paddingTop: 42, gap: 4 }, padTitle: { color: t.padText, fontSize: t.id === 'ceramic' ? 23 : 21, letterSpacing: -0.5, fontWeight: t.minimal ? '400' : t.id === 'symbiote' ? '700' : '500', fontStyle: t.id === 'symbiote' || t.id === 'joker' ? 'italic' : 'normal', fontFamily: t.id === 'ceramic' || t.id === 'joker' ? Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia' }) : undefined, textAlign: 'center' }, padDescription: { color: t.padMuted, fontSize: 12, textAlign: 'center' },
  padBottom: { paddingHorizontal: t.minimal ? 0 : 12, paddingTop: 10, paddingBottom: t.minimal ? 0 : 12, gap: 12, borderTopWidth: t.minimal ? 0 : 1, borderTopColor: t.padBorder, backgroundColor: t.minimal ? t.bg : t.id === 'joker' ? '#e6dfea' : t.padBg }, compactPadBottom: { paddingTop: 7, paddingBottom: 8 }, gestureHints: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingHorizontal: t.minimal ? 12 : 0 }, gestureHint: { color: t.padMuted, fontFamily: t.minimal ? undefined : t.mono, fontSize: 8, letterSpacing: 0.2 }, hintValue: { color: t.padMuted, fontFamily: undefined, fontSize: 10 },
  navigationButtons: { flexDirection: 'row', gap: t.minimal ? 0 : 7 }, navigationButton: { flex: 1, minHeight: 48, borderRadius: t.minimal ? 0 : t.id === 'ceramic' ? 24 : t.controlRadius, backgroundColor: t.minimal ? 'transparent' : t.raised, borderWidth: t.minimal ? 0 : 1, borderRightWidth: 1, borderBottomWidth: t.id === 'mechanical' ? 4 : t.minimal ? 0 : 1, borderColor: t.border, borderBottomColor: t.id === 'mechanical' ? '#101510' : t.border, flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 1 }, navigationArrow: { color: t.accent, fontSize: 22 }, navigationLabel: { color: t.muted, fontSize: 8, fontFamily: t.minimal ? undefined : t.mono, letterSpacing: 0.3 }, disabledButton: { opacity: 0.45 },
  buttons: { flexDirection: 'row', gap: t.minimal ? 0 : 8, borderTopWidth: t.minimal ? 1 : 0, borderBottomWidth: t.minimal ? 1 : 0, borderColor: t.border }, mouseButton: { flex: 1, height: 66, borderRadius: t.minimal ? 0 : t.controlRadius, backgroundColor: t.minimal ? 'transparent' : t.surface, borderWidth: t.minimal ? 0 : 1, borderBottomWidth: t.id === 'mechanical' ? 4 : t.minimal ? 0 : 1, borderColor: t.border, borderBottomColor: t.id === 'mechanical' ? '#111610' : t.border, alignItems: 'center', justifyContent: 'center', gap: 5, overflow: 'hidden' },
  leftMouseButton: { backgroundColor: t.id === 'joker' || t.id === 'mechanical' ? t.accent : t.id === 'jarvis' ? '#6b1e28' : t.id === 'symbiote' ? '#1a1b21' : t.minimal ? 'transparent' : t.surface, borderColor: t.id === 'jarvis' ? t.secondaryAccent : t.border },
  rightMouseButton: { backgroundColor: t.id === 'symbiote' ? '#2e111a' : t.minimal ? 'transparent' : t.surface },
  leftButtonText: { color: t.id === 'joker' || t.id === 'mechanical' ? t.onAccent : t.id === 'jarvis' ? '#f5e4bf' : t.text },
  leftButtonHint: { color: t.id === 'joker' || t.id === 'mechanical' ? t.onAccent : t.muted, opacity: 0.8 },
  pressedMouseButton: { opacity: 0.7, transform: [{ translateY: t.id === 'mechanical' ? 2 : 1 }] },
  buttonMain: { flexDirection: 'row', alignItems: 'center', gap: 6 }, activeButton: { backgroundColor: t.accentDark, borderColor: t.accent }, buttonMark: { fontSize: 16, color: t.accent }, buttonLabel: { fontSize: 12, color: t.text, fontWeight: '500' }, buttonHint: { textAlign: 'center', color: t.muted, fontSize: 10 },
  doubleButton: { width: 44, borderRadius: t.minimal ? 0 : t.controlRadius, backgroundColor: t.minimal ? 'transparent' : t.id === 'joker' ? t.padBg : t.surface, borderWidth: t.minimal ? 0 : 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: t.border, justifyContent: 'center', alignItems: 'center' }, doubleText: { color: t.id === 'joker' ? t.secondaryAccent : t.muted, fontSize: 15, fontFamily: t.mono }, doubleTextPressed: { color: t.text },
  footerHint: { color: t.muted, fontSize: 10, textAlign: 'center', marginTop: 2 }, connectRow: { alignItems: 'center', paddingHorizontal: 12, paddingBottom: 12, flexShrink: 0 }, connectButton: { minHeight: 44, paddingHorizontal: 19, paddingVertical: 10, borderRadius: t.controlRadius, backgroundColor: t.accent, justifyContent: 'center' }, connectText: { color: t.onAccent, fontSize: 12, fontWeight: '600' },
});
