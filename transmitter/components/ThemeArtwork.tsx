import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useTheme } from './theme';

const strands = {
  pad: require('../assets/themes/symbiote-pad.png'),
  black: require('../assets/themes/symbiote-black.png'),
  red: require('../assets/themes/symbiote-red.png'),
};
const symbioteFace = require('../assets/themes/symbiote-face.png');

/** Decorative layers never receive input or appear in the accessibility tree. */
export function ThemeSurfaceArt() {
  const t = useTheme();
  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
    {t.decoration === 'symbiote' && <Image source={strands.pad} resizeMode="stretch" style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', opacity: 0.9 }]} />}
    {t.decoration === 'reactor' && <>
      <View style={[a.armourTop, { borderBottomColor: t.secondaryAccent }]} />
      <View style={[a.armourSide, { borderLeftColor: t.secondaryAccent }]} />
      <View style={[a.hudBracket, a.hudLeft, { borderColor: t.accent }]} />
      <View style={[a.hudBracket, a.hudRight, { borderColor: t.accent }]} />
    </>}
    {t.decoration === 'mechanical' && <>{[a.topLeft, a.topRight, a.bottomLeft, a.bottomRight].map((position, index) => <View key={index} style={[a.screw, position]}><View style={a.screwSlot} /></View>)}</>}
    {t.decoration === 'joker' && <>
      <Text style={[a.cardMark, a.cardTop]}>J</Text><Text style={[a.cardMark, a.cardBottom]}>J</Text>
    </>}
    {t.decoration === 'signal' && <>
      <View style={[a.axisVertical, { backgroundColor: t.padBorder }]} /><View style={[a.axisHorizontal, { backgroundColor: t.padBorder }]} />
    </>}
  </View>;
}

export function ThemeButtonArt({ red = false }: { red?: boolean }) {
  const t = useTheme();
  if (t.decoration !== 'symbiote') return null;
  return <Image source={red ? strands.red : strands.black} resizeMode="stretch" pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', opacity: 0.5 }]} />;
}

function Gear({ size, small = false }: { size: number; small?: boolean }) {
  return <View style={{ width: size, height: size }}>
    {Array.from({ length: 12 }, (_, index) => <View key={index} style={{ position: 'absolute', top: 0, left: size * 0.44, width: size * 0.12, height: size, transform: [{ rotate: `${index * 30}deg` }] }}>
      <View style={{ height: size * 0.18, width: '100%', backgroundColor: small ? '#646e65' : '#7b857b', borderRadius: 2 }} />
    </View>)}
    <View style={{ position: 'absolute', inset: size * 0.13, borderRadius: size, backgroundColor: '#292f29', borderWidth: size * 0.065, borderColor: small ? '#646e65' : '#7b857b', alignItems: 'center', justifyContent: 'center' }}>
      {small ? <View style={{ width: size * 0.14, height: size * 0.14, borderRadius: size, backgroundColor: '#111810', borderWidth: 1, borderColor: '#87917b' }} /> : <Text style={{ color: '#e1b565', fontSize: size * 0.34 }}>↖</Text>}
    </View>
  </View>;
}

export function ThemeCursorArt() {
  const t = useTheme();
  if (t.id === 'og') return <View style={{ width: 72, height: 72, borderRadius: 24, backgroundColor: t.bg, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: t.accent, fontSize: 40, fontWeight: '200' }}>↖</Text></View>;
  if (t.decoration === 'symbiote') return <Image source={symbioteFace} resizeMode="contain" accessible={false} style={a.symbioteFace} />;
  if (t.decoration === 'reactor') return <View style={[a.reactor, { borderColor: t.accent }]}>
    {Array.from({ length: 12 }, (_, index) => <View key={index} style={[a.reactorTickFrame, { transform: [{ rotate: `${index * 30}deg` }] }]}><View style={[a.reactorTick, { backgroundColor: t.accent }]} /></View>)}
    <View style={[a.reactorRing, { borderColor: t.accent }]}><View style={[a.reactorCore, { borderColor: t.accent }]} /></View>
  </View>;
  if (t.decoration === 'mechanical') return <View style={a.gearGroup}><Gear size={92} /><View style={a.smallGear}><Gear size={47} small /></View></View>;
  if (t.decoration === 'joker') return <View style={a.jokerCursor}><Text style={[a.jokerArrow, { color: t.bg }]}>↖</Text><View style={a.jokerGrin} /><View style={a.jokerScar} /></View>;
  return <View style={{ width: t.minimal ? 44 : t.id === 'ceramic' ? 78 : 70, height: t.minimal ? 44 : t.id === 'ceramic' ? 78 : 70, borderRadius: t.id === 'ceramic' ? 42 : t.controlRadius, backgroundColor: t.minimal ? 'transparent' : t.accentDark, borderWidth: t.minimal || t.id === 'ceramic' ? 0 : 1, borderColor: t.padBorder, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: t.minimal ? t.padText : t.accent, fontSize: 38, fontWeight: '300' }}>↖</Text></View>;
}

const a = StyleSheet.create({
  armourTop: { position: 'absolute', top: 0, left: 0, width: 68, height: 7, backgroundColor: '#6b1e28', borderBottomWidth: 1 },
  armourSide: { position: 'absolute', top: 0, right: 0, width: 7, height: 63, backgroundColor: '#6b1e28', borderLeftWidth: 1 },
  hudBracket: { position: 'absolute', top: '40%', width: 22, height: 45, borderTopWidth: 1, borderBottomWidth: 1, opacity: 0.4 },
  hudLeft: { left: 16, borderLeftWidth: 2 }, hudRight: { right: 16, borderRightWidth: 2 },
  screw: { position: 'absolute', width: 7, height: 7, borderRadius: 4, backgroundColor: '#737b73', borderWidth: 1, borderColor: '#171e16', alignItems: 'center', justifyContent: 'center' },
  screwSlot: { width: 5, height: 1, backgroundColor: '#1a2118', transform: [{ rotate: '-40deg' }] },
  topLeft: { top: 5, left: 5 }, topRight: { top: 5, right: 5 }, bottomLeft: { bottom: 5, left: 5 }, bottomRight: { bottom: 5, right: 5 },
  cardMark: { position: 'absolute', fontFamily: 'Georgia', color: '#a82e42', fontWeight: '700', fontSize: 24 }, cardTop: { top: 42, left: 15 }, cardBottom: { bottom: 100, right: 15, transform: [{ rotate: '180deg' }] },
  axisVertical: { position: 'absolute', top: 45, bottom: 105, width: 1, left: '50%', opacity: 0.4 }, axisHorizontal: { position: 'absolute', top: '38%', left: 18, right: 18, height: 1, opacity: 0.4 },
  symbioteFace: { width: 174, height: 129 },
  reactor: { width: 114, height: 114, borderRadius: 60, borderWidth: 1, backgroundColor: '#102532', alignItems: 'center', justifyContent: 'center' },
  reactorTickFrame: { position: 'absolute', height: 100, width: 6, left: 53, top: 6 }, reactorTick: { width: 6, height: 8 },
  reactorRing: { width: 76, height: 76, borderRadius: 40, borderWidth: 1, backgroundColor: '#0d2633', alignItems: 'center', justifyContent: 'center' },
  reactorCore: { width: 43, height: 43, borderRadius: 24, borderWidth: 5, backgroundColor: '#ddfbff', shadowColor: '#83e5f4', shadowOpacity: 0.5, shadowRadius: 12, shadowOffset: { width: 0, height: 0 } },
  gearGroup: { width: 125, height: 116 }, smallGear: { position: 'absolute', left: 74, top: 68, transform: [{ rotate: '14deg' }] },
  jokerCursor: { width: 100, height: 104, alignItems: 'center', justifyContent: 'center' }, jokerArrow: { fontSize: 51, fontWeight: '300', marginTop: -20 },
  jokerGrin: { position: 'absolute', left: 6, top: 48, width: 90, height: 36, borderBottomWidth: 5, borderBottomColor: '#b32942', borderBottomLeftRadius: 48, borderBottomRightRadius: 40, transform: [{ rotate: '-8deg' }] },
  jokerScar: { position: 'absolute', top: 67, right: 0, width: 24, height: 3, borderRadius: 2, backgroundColor: '#b32942', transform: [{ rotate: '-36deg' }] },
});
