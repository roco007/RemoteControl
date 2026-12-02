import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { GestureApplicationPicker } from '../components/GestureApplicationPicker';
import { ActionButton } from '../components/Controls';
import { useTheme, useThemedStyles, type AppTheme } from '../components/theme';
import { gestureBridge } from '../modules/gesture-service';
import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ActionDraft } from './mapping-editor';

const labels = { open_url: 'Open URL', open_application: 'Open app', trigger: 'HTTP trigger', command: 'Command' } as const;
export function NfcActionEditor({ action, index, disabled, client, onChange, onRemove, onMoveUp, onMoveDown }: {
  action: ActionDraft; index: number; disabled: boolean; client: ConnectionManager;
  onChange: (patch: Partial<ActionDraft>) => void; onRemove: () => void;
  onMoveUp?: () => void; onMoveDown?: () => void;
}) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const server = action.target === 'server';
  const choices = server ? ['open_application', 'open_url', 'command'] as const : ['open_application', 'open_url', 'trigger'] as const;
  const selectTarget = (target: 'client' | 'server') => {
    if (target === action.target) return;
    onChange({ target, val: '', serverBaseUrl: '', actionType: action.actionType === 'trigger' || action.actionType === 'command' ? 'open_url' : action.actionType });
  };
  return <View style={s.card}>
    <View style={s.row}><Text style={s.title}>Action {index + 1}</Text><View style={s.row}>
      {onMoveUp && <Pressable accessibilityRole="button" accessibilityLabel={`Move action ${index + 1} up`} disabled={disabled} onPress={onMoveUp} style={s.small}><Text style={s.link}>↑</Text></Pressable>}
      {onMoveDown && <Pressable accessibilityRole="button" accessibilityLabel={`Move action ${index + 1} down`} disabled={disabled} onPress={onMoveDown} style={s.small}><Text style={s.link}>↓</Text></Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove action ${index + 1}`} disabled={disabled} onPress={onRemove} style={s.small}><Text style={s.remove}>Remove</Text></Pressable>
    </View></View>
    <View style={s.choices}>{(['client', 'server'] as const).map(target => <Pressable key={target} accessibilityRole="radio" accessibilityLabel={`${target === 'client' ? 'Client' : 'Server'} action ${index + 1}`} accessibilityState={{ checked: action.target === target, disabled }} disabled={disabled} onPress={() => selectTarget(target)} style={[s.choice, action.target === target && s.selected]}><Text style={[s.choiceText, action.target === target && s.selectedText]}>{target === 'client' ? 'This phone' : 'Connected Mac'}</Text></Pressable>)}</View>
    <View style={s.choices}>{choices.map(type => <Pressable key={type} accessibilityRole="radio" accessibilityLabel={`${labels[type]} for action ${index + 1}`} accessibilityState={{ checked: action.actionType === type, disabled }} disabled={disabled} onPress={() => onChange({ actionType: type, val: action.actionType === type ? action.val : '' })} style={[s.choice, action.actionType === type && s.selected]}><Text style={[s.choiceText, action.actionType === type && s.selectedText]}>{labels[type]}</Text></Pressable>)}</View>
    {!!action.serverBaseUrl && server && <View style={s.legacy}><Text style={s.hint}>Imported server: {action.serverBaseUrl}</Text><Text style={s.hint}>This action keeps its original destination until you choose the connected Mac.</Text><ActionButton title="Use connected Mac" disabled={disabled} onPress={() => onChange({ serverBaseUrl: '' })} /></View>}
    {action.actionType === 'open_application' && !disabled && <GestureApplicationPicker key={`${action.id}:${action.target}`} target={server ? 'server' : 'mobile'} selected={action.val ? { id: action.val, name: action.val.split('/').pop()?.replace(/\.app$/, '') || action.val } : null} onSelect={app => onChange({ val: app.id })} loadApps={async () => {
      if (server) return client.listInstalledApps();
      if (!gestureBridge) throw Error('Installed phone apps require the Android app. Enter a package ID or app link below.');
      return (await gestureBridge.listInstalledApps()).map(app => ({ ...app, icon: app.icon ?? undefined }));
    }} />}
    <Text style={s.label}>{action.actionType === 'open_application' ? 'APP NAME, ID OR LINK' : action.actionType === 'command' ? 'COMMAND PATH' : action.actionType === 'trigger' ? 'HTTP ENDPOINT' : 'URL'}</Text>
    <TextInput accessibilityLabel={`Value for action ${index + 1}`} editable={!disabled} autoCapitalize="none" autoCorrect={false} value={action.val} onChangeText={val => onChange({ val })} placeholder={action.actionType === 'command' ? 'health, unlock or unlock/status' : action.actionType === 'open_application' ? (server ? 'Safari or /Applications/Safari.app' : 'App name or package ID') : 'https://example.com'} placeholderTextColor={t.dim} style={s.field} />
    <Text style={s.hint}>{action.actionType === 'trigger' ? 'Makes an HTTP request without opening a browser.' : server ? (action.actionType === 'command' ? 'Runs a receiver command through your paired connection.' : 'Runs on your Mac through the shared Wi-Fi or Bluetooth connection.') : 'Opens on this phone using the installed app for the destination.'}</Text>
    <Text style={s.label}>DISPLAY NAME · OPTIONAL</Text>
    <TextInput accessibilityLabel={`Display name for action ${index + 1}`} editable={!disabled} value={action.displayName} onChangeText={displayName => onChange({ displayName })} placeholder="e.g. Start my playlist" placeholderTextColor={t.dim} style={s.field} />
  </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  card: { borderWidth: 1, borderColor: t.border, borderRadius: t.radius, padding: 13, gap: 10, backgroundColor: t.surface }, row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 7 }, title: { color: t.text, fontSize: 13, fontWeight: '600' }, small: { minWidth: 34, minHeight: 42, alignItems: 'center', justifyContent: 'center' }, link: { color: t.accent, fontSize: 19 }, remove: { color: t.warning, fontSize: 11 }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, choice: { borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, paddingHorizontal: 11, minHeight: 42, justifyContent: 'center', flexGrow: 1, alignItems: 'center' }, selected: { backgroundColor: t.accentDark, borderColor: t.accent }, choiceText: { color: t.muted, fontSize: 12 }, selectedText: { color: t.accent }, label: { color: t.muted, fontFamily: t.mono, fontSize: 9, letterSpacing: 0.7 }, field: { backgroundColor: t.bg, borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, minHeight: 46, color: t.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 }, hint: { color: t.muted, fontSize: 11, lineHeight: 17 }, legacy: { gap: 9, padding: 11, borderRadius: t.radius, backgroundColor: t.raised },
});
