import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ActionButton } from '../components/Controls';
import { useTheme, useThemedStyles, type AppTheme } from '../components/theme';
import type { Settings } from '../services/settings';
import { PROTOCOL } from '../../shared/protocol';
import { localNfcConfig, type NfcServerProfile } from './localConfig';

export function NfcServerProfiles({ profiles, settings, onSettings, onConnect, onEditingChange }: {
  profiles: readonly NfcServerProfile[]; settings: Settings; onSettings: (settings: Settings) => void; onConnect: () => void; onEditingChange: (editing: boolean) => void;
}) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const [editing, setEditing] = useState<number | undefined>();
  const [name, setName] = useState(''); const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const mutation = useRef(false);
  const hasDraft = editing !== undefined || !!name || !!address || busy;
  useEffect(() => { onEditingChange(hasDraft); return () => onEditingChange(false); }, [hasDraft, onEditingChange]);
  const reset = () => { setEditing(undefined); setName(''); setAddress(''); };
  const save = async () => {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true); setMessage('');
    try { await localNfcConfig.upsertServer({ id: editing, serverName: name, ipAddress: address }); reset(); setMessage('Server profile saved on this phone.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save this server.'); }
    finally { mutation.current = false; setBusy(false); }
  };
  const remove = async (id: number) => {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true); setMessage('');
    try { await localNfcConfig.deleteServer(id); if (editing === id) reset(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not remove this server.'); }
    finally { mutation.current = false; setBusy(false); }
  };
  return <View style={s.section}>
    <Text style={s.title}>Saved servers</Text>
    <Text style={s.hint}>Names and IP addresses live in local JSON on this phone. Select one to use it in Connection settings.</Text>
    {profiles.map(profile => <View key={profile.id} style={s.profile}>
      <Text style={s.name}>{profile.serverName}</Text><Text selectable style={s.address}>{profile.ipAddress}</Text>
      <View style={s.row}><ActionButton title={`Use ${profile.serverName}`} disabled={busy} onPress={() => {
        try {
          const port = settings.port === 3001 ? PROTOCOL.defaultPort : settings.port;
          onSettings({ ...settings, host: profile.ipAddress, port, transportMode: settings.transportMode === 'bluetooth' ? 'automatic' : settings.transportMode, bluetooth: settings.host === profile.ipAddress ? settings.bluetooth : undefined });
          onConnect();
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not apply this server profile.'); }
      }} /><ActionButton title="Edit" disabled={busy} onPress={() => { setEditing(profile.id); setName(profile.serverName); setAddress(profile.ipAddress); setMessage(''); }} /><ActionButton title="Delete" disabled={busy} onPress={() => { void remove(profile.id); }} /></View>
    </View>)}
    {!profiles.length && <Text style={s.hint}>No saved servers. Your paired Mac remains available in Connection settings.</Text>}
    <Text style={s.label}>{editing ? 'EDIT SERVER' : 'ADD SERVER'}</Text>
    <TextInput accessibilityLabel="NFC server name" editable={!busy} value={name} onChangeText={setName} placeholder="Desk Mac" placeholderTextColor={t.dim} style={s.field} />
    <TextInput accessibilityLabel="NFC server IP address" editable={!busy} value={address} onChangeText={setAddress} placeholder="IPv4 or IPv6 address" placeholderTextColor={t.dim} autoCapitalize="none" autoCorrect={false} style={s.field} />
    <View style={s.row}><ActionButton title={busy ? 'Saving…' : editing ? 'Update server' : 'Save server'} disabled={busy || !name.trim() || !address.trim()} onPress={() => { void save(); }} />{editing !== undefined && <ActionButton title="Cancel edit" disabled={busy} onPress={reset} />}</View>
    {!!message && <Text accessibilityLiveRegion="polite" style={s.hint}>{message}</Text>}
    <Text style={s.hint}>Remote Mac uses the receiver port from Connection settings. Legacy port 3001 is migrated to {PROTOCOL.defaultPort}. Switching Macs clears the previous Bluetooth fallback; pair the selected Mac in Connection settings.</Text>
  </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  section: { gap: 12 }, title: { color: t.text, fontSize: 17, fontWeight: '600' }, hint: { color: t.muted, fontSize: 12, lineHeight: 18 }, profile: { borderBottomWidth: 1, borderWidth: t.minimal ? 0 : 1, borderColor: t.border, padding: 13, borderRadius: t.minimal ? 0 : t.radius, gap: 8 }, name: { color: t.text, fontSize: 14, fontWeight: '600' }, address: { color: t.accent, fontFamily: t.mono, fontSize: 12 }, row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, label: { color: t.muted, fontFamily: t.mono, fontSize: 10, letterSpacing: 1 }, field: { color: t.text, backgroundColor: t.bg, borderColor: t.border, borderWidth: 1, borderRadius: t.controlRadius, minHeight: 46, paddingHorizontal: 12, fontSize: 13 },
});
