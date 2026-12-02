import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import type { ConnectionManager } from '../networking/ConnectionManager';
import { speechRecognizerBridge } from '../modules/speech-recognizer';
import { NativeSpeechRecognizer } from '../voice/SpeechRecognizer';
import { VoiceController, type VoiceState } from '../voice/VoiceController';
import { useTheme, useThemedStyles, type AppTheme } from './theme';

const stateLabels: Record<VoiceState, string> = {
  idle: 'Ready', listening: 'Listening…', processing: 'Processing', recognized: 'Command recognized',
  executing: 'Executing', success: 'Success', failed: 'Could not execute', disconnected: 'Disconnected',
};

export function VoiceControlPanel({ client, active, onConnect, embedded = false, onExpand }: {
  client: ConnectionManager; active: boolean; onConnect(): void; embedded?: boolean; onExpand?(): void;
}) {
  const t = useTheme(); const s = useThemedStyles(createStyles);
  const speech = useMemo(() => new NativeSpeechRecognizer(speechRecognizerBridge), []);
  const controller = useMemo(() => new VoiceController({ client, speech, makeId: () => `voice-${randomUUID()}` }), [client, speech]);
  const voice = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const connection = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  const [text, setText] = useState('');
  const busy = ['listening', 'processing', 'executing'].includes(voice.state);
  const pending = connection.systemAction;
  const voicePending = pending?.action === 'voice_command' && pending.id.startsWith('voice-') ? pending : undefined;
  const uncertain = voicePending?.state === 'unknown';
  const blocked = busy || !!pending;
  const connected = connection.status === 'connected';
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => { if (!active) controller.pause(); }, [controller, active]);
  useEffect(() => {
    const pause = () => controller.pause();
    const subscription = AppState.addEventListener('change', state => {
      // iOS permission sheets briefly report inactive. The native module keeps
      // that pending permission request but cancels an active recording itself.
      const nativePermissionPhase = Platform.OS === 'ios' && state === 'inactive' && controller.getSnapshot().state === 'listening';
      if (state !== 'active' && !nativePermissionPhase) pause();
    });
    if (Platform.OS === 'web') globalThis.addEventListener?.('blur', pause);
    return () => { subscription.remove(); if (Platform.OS === 'web') globalThis.removeEventListener?.('blur', pause); };
  }, [controller]);
  const submit = () => { if (text.trim() && !blocked && active) void controller.submit(text); };
  const content = <>
    <View style={s.heading}>{!embedded && <Text style={s.eyebrow}>SPEAK TO YOUR MAC</Text>}<View style={s.titleRow}><Text style={[s.title, embedded && s.widgetTitle]}>Voice Control</Text>{embedded && onExpand && <Pressable accessibilityRole="button" accessibilityLabel="Open full voice controls" onPress={onExpand} style={s.expand}><Text style={s.expandText}>Expand ↗</Text></Pressable>}</View>
      {!embedded && <Text style={s.caption}>Apps, music, videos and shortcuts. One command at a time.</Text>}</View>
    <View style={s.card}>
      <Pressable accessibilityRole="button" accessibilityLabel={voice.state === 'listening' ? 'Cancel listening' : 'Start voice command'}
        accessibilityHint="Uses your phone's speech recognition. Commands control your connected Mac."
        disabled={!active || !speech.available || (blocked && voice.state !== 'listening')}
        onPress={() => { if (voice.state === 'listening') controller.pause(); else void controller.listen(); }}
        style={({ pressed }) => [s.microphone, voice.state === 'listening' && s.listening, (!speech.available || !active || (blocked && voice.state !== 'listening')) && s.disabled, pressed && s.pressed]}>
        <Text style={s.micIcon}>{voice.state === 'listening' ? '■' : '🎙'}</Text>
        <Text style={s.micLabel}>{voice.state === 'listening' ? 'CANCEL' : 'TAP TO SPEAK'}</Text>
      </Pressable>
      <Text style={[s.status, { color: uncertain ? t.warning : voice.state === 'success' ? t.positive : voice.state === 'failed' || voice.state === 'disconnected' ? t.warning : t.accent }]}>{uncertain ? 'Completion uncertain' : voicePending ? 'Executing' : stateLabels[voice.state]}</Text>
      {!!voice.transcript && <Text selectable numberOfLines={embedded ? 3 : undefined} style={s.transcript}>“{voice.transcript}”</Text>}
      {!!voice.action && <Text style={s.action}>Action: {voice.action}</Text>}
      <Text accessibilityLiveRegion="polite" style={s.message}>{voicePending?.message || voice.message}</Text>
      {uncertain && voicePending && <><Text style={s.notice}>The Mac action may have run. Clearing it allows a new command without repeating the previous action.</Text><Pressable accessibilityRole="button" disabled={!active} onPress={() => controller.abandonPending(voicePending.id)} style={[s.choice, !active && s.disabled]}><Text style={s.choiceText}>Clear uncertain command</Text></Pressable></>}
      {voice.choices?.map((choice, index) => <Pressable key={choice.command.intent} accessibilityRole="button" disabled={!active || blocked}
        onPress={() => void controller.choose(index)} style={s.choice}><Text style={s.choiceText}>{choice.label}</Text></Pressable>)}
    </View>
    {!speech.available && <Text style={s.notice}>Microphone recognition is available in a native Remote Mac build. {embedded ? 'Expand to type a command.' : 'You can type commands here.'}</Text>}
    {pending && !voicePending && <Text style={s.notice}>{pending.state === 'unknown' ? 'Another control has an uncertain action. Resolve it in that control before using Voice.' : 'Another action is running. Voice will be ready when it finishes.'}</Text>}
    {!connected && <Pressable accessibilityRole="button" onPress={onConnect} style={s.connect}><Text style={s.connectText}>Connect to your Mac ↗</Text></Pressable>}
    {!embedded && <View style={s.inputGroup}><Text style={s.label}>OR TYPE A COMMAND</Text>
      <TextInput accessibilityLabel="Voice command text" value={text} onChangeText={setText} editable={!blocked && active} maxLength={320}
        placeholder="Open Chrome or play Blinding Lights" placeholderTextColor={t.dim} style={s.input} returnKeyType="go" onSubmitEditing={submit} />
      <Pressable accessibilityRole="button" accessibilityLabel="Run typed command" disabled={blocked || !active || !text.trim()} onPress={submit}
        style={({ pressed }) => [s.submit, (blocked || !active || !text.trim()) && s.disabled, pressed && s.pressed]}><Text style={s.submitText}>Run command</Text></Pressable>
    </View>}
    {!embedded && <><Text style={s.examples}>Try “Play Blinding Lights”, “Next song”, “Previous song”, “Play”, “Pause”, or “Set music volume to 30 percent”.</Text>
    <Text style={s.privacy}>Music player commands work in the background. Say “search” to browse without playing, then use “Scroll down” or “Play the second video on the screen”. Result numbers refer to visible items in the YouTube app. Recognition uses the phone’s speech service and may require internet; audio is never sent to the Mac.</Text></>}
  </>;
  return embedded ? <View style={s.widgetContent}>{content}</View> : <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{content}</ScrollView>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  content: { gap: 17, paddingVertical: 8, paddingBottom: 30 }, heading: { gap: 8 },
  widgetContent: { gap: 12 }, widgetTitle: { fontSize: 19 }, titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  expand: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }, expandText: { color: t.accent, fontSize: 11 },
  eyebrow: { color: t.dim, fontFamily: t.mono, fontSize: 9, letterSpacing: 1.2 },
  title: { color: t.text, fontSize: 29, fontWeight: '500' }, caption: { color: t.muted, fontSize: 12, lineHeight: 18 },
  card: { padding: 22, alignItems: 'center', gap: 14, borderRadius: t.radius, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
  microphone: { width: 116, height: 116, borderRadius: 58, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center', gap: 6 },
  listening: { borderWidth: 4, borderColor: t.positive }, micIcon: { fontSize: 36, color: t.onAccent }, micLabel: { fontSize: 8, fontFamily: t.mono, color: t.onAccent, letterSpacing: 1 },
  status: { fontSize: 13, fontWeight: '600' }, transcript: { color: t.text, fontSize: 20, lineHeight: 28, textAlign: 'center' },
  action: { color: t.muted, fontSize: 12, lineHeight: 18, textAlign: 'center' }, message: { color: t.text, fontSize: 12, lineHeight: 19, textAlign: 'center' },
  choice: { alignSelf: 'stretch', minHeight: 44, borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, justifyContent: 'center', padding: 12 },
  choiceText: { color: t.accent, textAlign: 'center', fontSize: 13 }, notice: { color: t.warning, fontSize: 12, lineHeight: 18 },
  connect: { padding: 13, alignItems: 'center', borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius }, connectText: { color: t.accent, fontWeight: '600', fontSize: 13 },
  inputGroup: { gap: 10 }, label: { color: t.dim, fontFamily: t.mono, fontSize: 9, letterSpacing: 1 },
  input: { minHeight: 48, padding: 13, color: t.text, backgroundColor: t.surface, borderRadius: t.controlRadius, borderWidth: 1, borderColor: t.border, fontSize: 13 },
  submit: { minHeight: 44, backgroundColor: t.accent, padding: 13, borderRadius: t.controlRadius, alignItems: 'center' }, submitText: { color: t.onAccent, fontWeight: '600', fontSize: 13 },
  examples: { color: t.muted, fontSize: 12, lineHeight: 19 }, privacy: { color: t.dim, fontSize: 10, lineHeight: 16 }, disabled: { opacity: 0.4 }, pressed: { opacity: 0.75 },
});
