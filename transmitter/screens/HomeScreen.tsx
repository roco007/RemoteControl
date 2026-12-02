import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useThemedStyles, type AppTheme } from '../components/theme';
import { availableControls, type ControllerMode } from '../services/homeWidgets';
import type { HomeWidgets } from '../services/settings';
import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ConnectionSnapshot } from '../networking/types';
import type { ClientPayload } from '../../shared/protocol';
import { VoiceControlPanel } from '../components/VoiceControlPanel';
import { SoundLightPanel } from '../components/SoundLightPanel';

export function HomeScreen({ widgets, onOpen, onConfigure, client, connection, paused, send, onConnect, haptic }: {
  widgets: HomeWidgets; onOpen: (mode: ControllerMode) => void; onConfigure: () => void;
  client: ConnectionManager; connection: ConnectionSnapshot; paused: boolean; send: (payload: ClientPayload) => boolean; onConnect(): void; haptic(): void;
}) {
  const s = useThemedStyles(createStyles);
  const [dialInteracting, setDialInteracting] = useState(false);
  return <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false} scrollEnabled={!dialInteracting} keyboardShouldPersistTaps="handled">
    <View style={s.heading}><View style={s.intro}><Text style={s.eyebrow}>YOUR MAC, WITHIN REACH</Text><Text style={s.title}>Home</Text></View>
      <Pressable accessibilityRole="button" onPress={onConfigure} style={s.configure}><Text style={s.configureText}>Edit widgets</Text></Pressable>
    </View>
    {widgets.voiceControl && <VoiceControlPanel client={client} active={!paused} onConnect={onConnect} embedded onExpand={() => onOpen('voice')} />}
    {widgets.lightsSound && <SoundLightPanel client={client} connected={connection.status === 'connected'} supported={connection.capabilities?.includes('system_adjust') === true} session={`${connection.serverId ?? ''}/${connection.transport ?? ''}`} paused={paused} send={send} onConnect={onConnect} haptic={haptic} embedded onExpand={() => onOpen('sound-light')} onInteractionChange={setDialInteracting} />}
    <View style={s.grid}>{availableControls(widgets).filter(control => control.id !== 'voice' && control.id !== 'sound-light').map(control => <Pressable key={control.id} accessibilityRole="button" accessibilityLabel={`Open ${control.label}`} onPress={() => onOpen(control.id)} style={({ pressed }) => [s.card, pressed && s.pressed]}>
      <View style={s.cardHeader}><Text style={s.icon}>{control.icon}</Text><Text style={s.arrow}>↗</Text></View>
      <Text style={s.cardTitle}>{control.label}</Text><Text style={s.description}>{control.description}</Text>
    </Pressable>)}</View>
    <Text style={s.note}>Choose in-app widgets or add widgets to your phone’s Home screen in Settings.</Text>
  </ScrollView>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  content: { paddingVertical: 8, paddingBottom: 24, gap: 20 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  intro: { flex: 1, gap: 7 }, eyebrow: { color: t.dim, fontFamily: t.mono, fontSize: 8, letterSpacing: 1.1 },
  title: { color: t.text, fontSize: 29, fontWeight: '500', letterSpacing: -0.7 },
  configure: { minHeight: 44, paddingHorizontal: 13, justifyContent: 'center', borderRadius: t.controlRadius, borderWidth: 1, borderColor: t.border },
  configureText: { color: t.accent, fontSize: 11 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { flexGrow: 1, flexBasis: '45%', minWidth: 130, minHeight: 156, padding: 17, borderRadius: t.radius, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, gap: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 },
  icon: { color: t.accent, fontSize: 27 }, arrow: { color: t.dim, fontSize: 20 }, cardTitle: { color: t.text, fontSize: 16, fontWeight: '600' },
  description: { color: t.muted, fontSize: 11, lineHeight: 17 }, note: { color: t.dim, fontSize: 11, lineHeight: 17 }, pressed: { opacity: 0.72 },
});
