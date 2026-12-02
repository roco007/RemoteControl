import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionButton } from '../components/Controls';
import { useTheme, useThemedStyles, type AppTheme } from '../components/theme';
import type { ConnectionManager } from '../networking/ConnectionManager';
import type { ConnectionSnapshot } from '../networking/types';
import type { Settings } from '../services/settings';
import { NfcActionEditor } from './NfcActionEditor';
import { localNfcConfig, parseLocalNfcDocument, type LocalNfcDocument } from './localConfig';
import { configFromDraft, draftFingerprint, draftFromConfig, exportDraftAsJson, newActionDraft, newTagDraft, type ActionDraft, type TagDraft } from './mapping-editor';
import { exportMappingJsonFile, pickMappingJsonFile } from './mapping-file-io';
import { findTagForSerial, formatNfcSerial, getConfiguredTags, type ConfiguredNfcTag, type NfcAction } from './tag-routing';
import { useNfc } from './useNfc';

const actionLabels = { open_url: 'Open URL', open_application: 'Open app', trigger: 'HTTP trigger', command: 'Command' } as const;
const actionSummary = (action: NfcAction) => action.displayName?.trim() || action.val;
const messageFrom = (error: unknown) => error instanceof Error ? error.message : 'The NFC operation could not finish.';
type ImportPreview = { name: string; document: LocalNfcDocument; includesProfiles: boolean };

export function NfcScreen({ client, connection, onConnect, settings, paused = false }: {
  client: ConnectionManager; connection: ConnectionSnapshot; onConnect: () => void;
  settings: Settings; paused?: boolean;
}) {
  const t = useTheme();
  const s = useThemedStyles(createStyles);
  const snapshot = useSyncExternalStore(localNfcConfig.subscribe, localNfcConfig.getSnapshot, localNfcConfig.getSnapshot);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TagDraft[]>([]);
  const [baseFingerprint, setBaseFingerprint] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editExpanded, setEditExpanded] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [manualSerial, setManualSerial] = useState('');
  const [scanTarget, setScanTarget] = useState<string | null>(null);
  const [jsonVisible, setJsonVisible] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importDocument, setImportDocument] = useState<LocalNfcDocument | null>(null);
  const nextId = useRef(0);
  const makeId = () => `nfc-row-${++nextId.current}`;
  const nfc = useNfc({ client, connection, config: snapshot.document.tags, loaded: snapshot.loaded, paused: paused || editing || jsonVisible || !snapshot.loaded, receiverHost: settings.host });
  const connected = connection.status === 'connected';
  const tags = useMemo(() => getConfiguredTags(snapshot.document.tags), [snapshot.document.tags]);
  const dirty = draftFingerprint(draft) !== baseFingerprint || importDocument !== null;
  const runBusy = nfc.busySerials.size > 0 || !!connection.systemAction;
  const validation = useMemo(() => { try { return { config: configFromDraft(draft), error: '' }; } catch (error) { return { config: null, error: messageFrom(error) }; } }, [draft]);

  useEffect(() => { void localNfcConfig.load().catch(() => {}); }, []);
  useEffect(() => {
    if (editing || !snapshot.loaded) return;
    const next = draftFromConfig(snapshot.document.tags, makeId);
    setDraft(next); setBaseFingerprint(draftFingerprint(next));
  }, [snapshot.document.tags, snapshot.loaded, editing]);

  const beginEdit = (serial?: string) => {
    const next = draftFromConfig(snapshot.document.tags, makeId);
    setDraft(next); setBaseFingerprint(draftFingerprint(next)); setImportDocument(null);
    setEditing(true); setEditExpanded(next.find(tag => tag.serial === serial)?.id ?? next[0]?.id ?? null); setMessage('');
  };
  const addTag = (serial = '') => {
    const newTag = { ...newTagDraft(makeId()), serial };
    if (!editing) {
      const current = draftFromConfig(snapshot.document.tags, makeId);
      setBaseFingerprint(draftFingerprint(current)); setDraft([...current, newTag]); setImportDocument(null); setEditing(true);
    } else setDraft(current => [...current, newTag]);
    setEditExpanded(newTag.id); setMessage('');
  };
  const updateTag = (id: string, update: (tag: TagDraft) => TagDraft) => setDraft(current => current.map(tag => tag.id === id ? update(tag) : tag));
  const updateAction = (tagId: string, actionId: string, patch: Partial<ActionDraft>) => updateTag(tagId, tag => ({ ...tag, actions: tag.actions.map(action => action.id === actionId ? { ...action, ...patch } : action) }));
  const moveAction = (tagId: string, from: number, to: number) => updateTag(tagId, tag => {
    const actions = [...tag.actions]; const [action] = actions.splice(from, 1);
    if (action) actions.splice(to, 0, action);
    return { ...tag, actions };
  });
  const save = async () => {
    if (busy || !validation.config) return;
    setBusy(true); setMessage('');
    try {
      if (importDocument) await localNfcConfig.save({ ...importDocument, tags: validation.config });
      else await localNfcConfig.saveTags(validation.config);
      setImportDocument(null); setEditing(false); setMessage('NFC settings saved on this phone.');
    } catch (error) { setMessage(messageFrom(error)); }
    finally { setBusy(false); }
  };
  const readSerial = (target: string | null = null) => {
    setScanTarget(target);
    void nfc.scan().then(scan => {
      if (target) setDraft(current => current.map(tag => tag.id === target ? { ...tag, serial: formatNfcSerial(scan.serialId) } : tag));
      setScanTarget(null);
    }).catch(error => { setMessage(messageFrom(error)); setScanTarget(null); });
  };
  const previewJson = (text: string, name: string) => {
    setJsonError(''); setImportPreview(null);
    try {
      if (text.length > 2 * 1024 * 1024) throw Error('Choose a JSON file that is 2 MiB or smaller.');
      const raw: unknown = JSON.parse(text);
      const document = parseLocalNfcDocument(raw);
      const includesProfiles = !!raw && typeof raw === 'object' && 'schemaVersion' in raw;
      setImportPreview({ name, document, includesProfiles });
    } catch (error) { setJsonError(error instanceof SyntaxError ? 'Invalid JSON. Check the commas, quotes and brackets.' : messageFrom(error)); }
  };
  const importFile = async () => {
    setBusy(true); setJsonError('');
    try { const file = await pickMappingJsonFile(); if (file) { setJsonText(file.contents); previewJson(file.contents, file.name); } }
    catch (error) { setJsonError(messageFrom(error)); }
    finally { setBusy(false); }
  };
  const applyImport = () => {
    if (!importPreview) return;
    const next = draftFromConfig(importPreview.document.tags, makeId);
    setDraft(next); setBaseFingerprint(draftFingerprint(draftFromConfig(snapshot.document.tags, makeId)));
    setImportDocument(importPreview.includesProfiles ? importPreview.document : null);
    setEditing(true); setEditExpanded(next[0]?.id ?? null); setJsonVisible(false);
    setMessage(`Loaded ${next.length} tags from ${importPreview.name} into your draft. Review and save to apply them.`); setImportPreview(null);
  };
  const exportJson = async (all: boolean) => {
    setBusy(true); setJsonError('');
    try {
      const exportDraft = editing ? draft : draftFromConfig(snapshot.document.tags, makeId);
      const contents = all ? `${JSON.stringify({ ...(importDocument ?? snapshot.document), tags: configFromDraft(exportDraft) }, null, 2)}\n` : exportDraftAsJson(exportDraft);
      await exportMappingJsonFile(contents, all ? 'remote-mac-nfc-settings.json' : 'remote-mac-nfc-tags.json');
      setMessage('JSON exported from the current NFC settings.');
    } catch (error) { setJsonError(messageFrom(error)); }
    finally { setBusy(false); }
  };
  const run = (tag: ConfiguredNfcTag, index?: number) => {
    const request = index === undefined ? nfc.runTag(tag) : nfc.runAction(tag, index);
    void request.catch(error => setMessage(messageFrom(error)));
  };

  return <View style={s.screen}>
    <View style={s.heading}><View><Text style={s.eyebrow}>TAP INTO YOUR ROUTINE</Text><Text style={s.title}>NFC</Text></View><Pressable accessibilityRole="button" accessibilityLabel="NFC connection settings" onPress={onConnect} style={s.connection}><View style={[s.dot, connected && s.dotConnected]} /><Text style={s.connectionText}>{connected ? connection.transport === 'bluetooth' ? 'Bluetooth' : 'Wi-Fi' : 'Connect Mac'}</Text></Pressable></View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
      {!!snapshot.error && <View style={s.notice}><Text accessibilityRole="alert" style={s.error}>{snapshot.error}</Text>{!snapshot.loaded && <ActionButton title="Retry local settings" onPress={() => { void localNfcConfig.load().catch(() => {}); }} />}</View>}
      {snapshot.recovered && <Text style={s.warning}>Invalid local settings were backed up and reset. Import a saved JSON file to restore your tags.</Text>}
      {!!message && <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>}
      {!snapshot.loaded && !snapshot.error && <View style={s.loading}><ActivityIndicator color={t.accent} /><Text style={s.hint}>Reading local NFC settings…</Text></View>}
      <View style={s.scanCard}>
        <View style={s.row}><View style={{ flex: 1 }}><Text style={s.sectionTitle}>{editing ? 'Editing tag settings' : 'Ready for your next tap'}</Text><Text style={s.hint}>{editing ? 'Automatic actions pause while you edit. Scanning here only reads the serial.' : nfc.scannerStatus}</Text></View><Text style={s.scanIcon}>◎</Text></View>
        {!!nfc.scannerError && <Text accessibilityRole="alert" style={s.error}>{nfc.scannerError}</Text>}
        <View style={s.rowWrap}><ActionButton primary title="Scan tag" disabled={!snapshot.loaded || busy || runBusy} onPress={() => readSerial()} /><ActionButton title="Cancel scan" onPress={() => { setScanTarget(null); void nfc.cancelScan().catch(error => setMessage(messageFrom(error))); }} /></View>
        {nfc.lastScan && <View style={s.lastScan}><Text style={s.label}>LAST SCANNED SERIAL</Text><Text selectable style={s.serial}>{formatNfcSerial(nfc.lastScan.serialId)}</Text><ActionButton title={findTagForSerial(snapshot.document.tags, nfc.lastScan.serialId) ? 'Edit scanned tag' : 'Add scanned tag'} disabled={busy || runBusy || editing} onPress={() => {
          const scanned = nfc.lastScan;
          if (!scanned) return;
          const found = findTagForSerial(snapshot.document.tags, scanned.serialId);
          if (found) beginEdit(found.serial); else addTag(formatNfcSerial(scanned.serialId));
        }} /></View>}
        <Text style={s.footnote}>Read and recognize tag serials. Tag contents are unchanged.</Text>
        {Platform.OS === 'android' && <Text style={s.hint}>Saved Mac actions also run when Remote Mac is closed. Pair your Mac once, save the tag, then scan it with your phone unlocked.</Text>}
      </View>
      {nfc.pendingUnknown && <View style={s.notice}><Text style={s.warning}>The Mac action may have run, but its completion is unconfirmed. Clearing it stops the remaining list and allows a fresh scan. It does not replay the action.</Text><ActionButton title="Clear unconfirmed NFC action" onPress={nfc.resumeUnknown} /></View>}
      {nfc.pausedForPhoneAction && <View style={s.notice}><Text style={s.message}>The phone app was opened. Return to Remote Mac, then continue the remaining actions in order.</Text><View style={s.rowWrap}><ActionButton primary title="Continue NFC actions" onPress={nfc.continueActions} /><ActionButton title="Stop remaining actions" onPress={nfc.cancelRemaining} /></View></View>}
      <View style={s.row}><Text style={s.sectionTitle}>{editing ? 'Tag editor' : `Your tags · ${tags.length}`}</Text><Pressable accessibilityRole="button" accessibilityLabel="Import or export NFC JSON" disabled={!snapshot.loaded || busy || runBusy} onPress={() => { setJsonVisible(true); setJsonError(''); setImportPreview(null); }} style={s.linkButton}><Text style={s.link}>Import / export</Text></Pressable></View>
      {editing ? <>
        <Text style={s.hint}>{dirty ? 'Unsaved changes. Actions keep using the last saved mapping.' : 'Edit names, serials and the actions that run in order.'}</Text>
        {draft.map((tag, tagIndex) => <View key={tag.id} style={s.tagEditor}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${editExpanded === tag.id ? 'Collapse' : 'Expand'} tag editor ${tagIndex + 1}`} onPress={() => setEditExpanded(current => current === tag.id ? null : tag.id)} style={s.row}><Text style={s.tagName}>{tag.name || `New tag ${tagIndex + 1}`}</Text><Text style={s.link}>{editExpanded === tag.id ? '−' : '+'}</Text></Pressable>
          {editExpanded === tag.id && <>
            <Text style={s.label}>TAG NAME</Text><TextInput accessibilityLabel={`Name for tag ${tagIndex + 1}`} editable={!busy} value={tag.name} onChangeText={name => updateTag(tag.id, current => ({ ...current, name }))} placeholder="Desk routine" placeholderTextColor={t.dim} style={s.field} />
            <Text style={s.label}>SERIAL</Text><TextInput accessibilityLabel={`Serial for tag ${tagIndex + 1}`} editable={!busy} value={tag.serial} onChangeText={serial => updateTag(tag.id, current => ({ ...current, serial }))} autoCapitalize="characters" autoCorrect={false} placeholder="AA:01:02:03" placeholderTextColor={t.dim} style={[s.field, s.serialField]} />
            <View style={s.rowWrap}><ActionButton title="Read serial from tag" disabled={busy} onPress={() => readSerial(tag.id)} />{nfc.lastScan && <ActionButton title="Use last serial" disabled={busy} onPress={() => updateTag(tag.id, current => ({ ...current, serial: formatNfcSerial(nfc.lastScan?.serialId) }))} />}</View>
            {tag.actions.map((action, index) => <NfcActionEditor key={action.id} action={action} index={index} disabled={busy} client={client} onChange={patch => updateAction(tag.id, action.id, patch)} onRemove={() => updateTag(tag.id, current => ({ ...current, actions: current.actions.filter(row => row.id !== action.id) }))} onMoveUp={index > 0 ? () => moveAction(tag.id, index, index - 1) : undefined} onMoveDown={index < tag.actions.length - 1 ? () => moveAction(tag.id, index, index + 1) : undefined} />)}
            <View style={s.rowWrap}><ActionButton title="Add action" disabled={busy} onPress={() => updateTag(tag.id, current => ({ ...current, actions: [...current.actions, newActionDraft(makeId())] }))} /><ActionButton title="Delete tag" disabled={busy} onPress={() => setDraft(current => current.filter(row => row.id !== tag.id))} /></View>
          </>}
        </View>)}
        <ActionButton title="Add tag" disabled={busy} onPress={() => addTag()} />
        {!!validation.error && <Text accessibilityRole="alert" style={s.warning}>{validation.error}</Text>}
        <View style={s.rowWrap}><ActionButton primary title={busy ? 'Saving…' : 'Save NFC settings'} disabled={busy || !validation.config || !dirty} onPress={() => { void save(); }} /><ActionButton title={dirty ? 'Discard changes' : 'Close editor'} disabled={busy} onPress={() => { setImportDocument(null); setEditing(false); setScanTarget(null); setMessage(''); }} /></View>
      </> : <>
        {!tags.length && <View style={s.empty}><Text style={s.emptyIcon}>⌁</Text><Text style={s.sectionTitle}>Build a tap routine</Text><Text style={s.hint}>Add a tag serial, then choose phone actions and Mac actions. Everything is saved locally.</Text></View>}
        {tags.map(tag => {
          const status = nfc.tagStatuses[tag.normalizedSerial]; const tagBusy = nfc.busySerials.has(tag.normalizedSerial);
          return <View key={tag.normalizedSerial} style={s.tagCard}>
            <View style={s.cardHeader}><Pressable accessibilityRole="button" accessibilityLabel={`Run all actions for ${tag.name}`} disabled={runBusy || !tag.actions.length} onPress={() => run(tag)} style={[s.runIcon, (runBusy || !tag.actions.length) && s.disabled]}>{tagBusy ? <ActivityIndicator color={t.accent} /> : <Text style={s.runGlyph}>▷</Text>}</Pressable><Pressable accessibilityRole="button" accessibilityLabel={`${expanded === tag.normalizedSerial ? 'Collapse' : 'Expand'} ${tag.name}`} onPress={() => setExpanded(current => current === tag.normalizedSerial ? null : tag.normalizedSerial)} style={s.cardTitle}><Text style={s.tagName}>{tag.name}</Text><Text style={s.hint}>{tag.actions.length} {tag.actions.length === 1 ? 'action' : 'actions'} · {formatNfcSerial(tag.serial)}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={`Toggle ${tag.name} actions`} onPress={() => setExpanded(current => current === tag.normalizedSerial ? null : tag.normalizedSerial)} style={s.chevronButton}><Text style={s.chevron}>{expanded === tag.normalizedSerial ? '−' : '+'}</Text></Pressable></View>
            {status && <Text accessibilityLiveRegion="polite" style={status.state === 'error' ? s.warning : s.message}>{status.message}</Text>}
            {expanded === tag.normalizedSerial && <View style={s.expanded}>
              {tag.actions.map((action, index) => {
                const actionStatus = nfc.actionStatuses[`${tag.normalizedSerial}:${index}`];
                return <View key={index} style={s.actionRow}><View style={{ flex: 1, gap: 4 }}><Text style={s.actionTitle}>{actionSummary(action)}</Text><Text style={s.hint}>{action.target === 'server' ? 'Mac' : 'Phone'} · {actionLabels[action.actionType]}</Text>{actionStatus && <Text accessibilityLiveRegion="polite" style={actionStatus.state === 'error' ? s.warning : s.message}>{actionStatus.message}</Text>}</View><ActionButton title={`Run ${index + 1}`} disabled={runBusy} onPress={() => run(tag, index)} /></View>;
              })}
              <ActionButton title={`Edit ${tag.name}`} disabled={busy || runBusy} onPress={() => beginEdit(tag.serial)} />
            </View>}
          </View>;
        })}
        <View style={s.rowWrap}><ActionButton primary title="Add tag" disabled={!snapshot.loaded || busy || runBusy} onPress={() => addTag()} />{!!tags.length && <ActionButton title="Edit tags" disabled={busy || runBusy} onPress={() => beginEdit()} />}</View>
        <View style={s.manual}><Text style={s.label}>RUN A SAVED SERIAL</Text><TextInput accessibilityLabel="NFC serial to test" value={manualSerial} onChangeText={setManualSerial} autoCapitalize="characters" autoCorrect={false} placeholder="AA:01:02:03" placeholderTextColor={t.dim} style={[s.field, s.serialField]} /><ActionButton title="Run saved serial" disabled={!snapshot.loaded || runBusy || !manualSerial.trim()} onPress={() => {
          const found = findTagForSerial(snapshot.document.tags, manualSerial);
          if (found) run(found); else setMessage('This serial has no saved tag. Add it before running actions.');
        }} /></View>
      </>}
    </ScrollView>
    <Modal visible={jsonVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) setJsonVisible(false); }}>
      <SafeAreaView style={s.modal} edges={['top', 'bottom']}><View style={s.modalHeader}><Text style={s.sectionTitle}>NFC JSON</Text><ActionButton title="Close" disabled={busy} onPress={() => setJsonVisible(false)} /></View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.modalContent}>
          <Text style={s.hint}>Import nfcPort tag mappings or a local NFC settings backup. Imported data stays in a draft until you review and save.</Text>
          <ActionButton title={busy ? 'Working…' : 'Choose JSON file'} disabled={busy} onPress={() => { void importFile(); }} />
          <Text style={s.label}>OR PASTE JSON</Text><TextInput accessibilityLabel="NFC mapping JSON" multiline textAlignVertical="top" autoCapitalize="none" autoCorrect={false} editable={!busy} value={jsonText} onChangeText={text => { setJsonText(text); setImportPreview(null); setJsonError(''); }} placeholder='{"AA:01":{"name":"Desk","actions":[]}}' placeholderTextColor={t.dim} style={[s.field, s.json]} maxLength={2 * 1024 * 1024} />
          <ActionButton title="Preview import" disabled={busy || !jsonText.trim()} onPress={() => previewJson(jsonText, 'pasted JSON')} />
          {!!jsonError && <Text accessibilityRole="alert" style={s.error}>{jsonError}</Text>}
          {importPreview && <View style={s.scanCard}><Text style={s.sectionTitle}>Review {importPreview.name}</Text><Text style={s.hint}>{Object.keys(importPreview.document.tags).length} tags · {Object.values(importPreview.document.tags).reduce((count, tag) => count + tag.actions.length, 0)} actions{importPreview.includesProfiles ? ` · ${importPreview.document.servers.length} server profiles` : ''}</Text>{Object.values(importPreview.document.tags).slice(0, 10).map((tag, index) => <Text key={index} style={s.actionTitle}>{tag.name} · {tag.actions.length} actions</Text>)}<Text style={s.warning}>This replaces the current tag draft{importPreview.includesProfiles ? ' and saved server profiles when you save' : ''}.</Text><ActionButton primary title="Load into draft" disabled={busy} onPress={applyImport} /></View>}
          <View style={s.divider} /><Text style={s.sectionTitle}>Export</Text><Text style={s.hint}>Exports include the current editor draft. Settings backups also include local server names and IP addresses.</Text>
          <ActionButton title="Export tag mapping" disabled={busy || !snapshot.loaded || (editing && !validation.config)} onPress={() => { void exportJson(false); }} /><ActionButton title="Export local NFC settings" disabled={busy || !snapshot.loaded || (editing && !validation.config)} onPress={() => { void exportJson(true); }} />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
  screen: { flex: 1, minHeight: 0 }, heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingHorizontal: 5, paddingBottom: 13 }, eyebrow: { color: t.dim, fontFamily: t.mono, fontSize: 8, letterSpacing: 1.2, marginBottom: 7 }, title: { color: t.text, fontSize: 26, fontWeight: '600', letterSpacing: -0.8 }, connection: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, paddingHorizontal: 12, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7 }, dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.warning }, dotConnected: { backgroundColor: t.positive }, connectionText: { color: t.muted, fontSize: 11 },
  content: { gap: 16, paddingBottom: 25, paddingHorizontal: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 }, sectionTitle: { color: t.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.25 }, hint: { color: t.muted, fontSize: 12, lineHeight: 18 }, label: { color: t.muted, fontFamily: t.mono, fontSize: 9, letterSpacing: 0.7 }, scanCard: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, borderRadius: t.radius, padding: 16, gap: 13 }, scanIcon: { color: t.accent, fontSize: 39, paddingLeft: 8 }, lastScan: { gap: 8, paddingTop: 4 }, serial: { color: t.accent, fontFamily: t.mono, fontSize: 14 }, footnote: { color: t.dim, fontSize: 11, lineHeight: 16 }, notice: { padding: 14, gap: 11, backgroundColor: t.raised, borderRadius: t.radius }, warning: { color: t.warning, fontSize: 12, lineHeight: 18 }, error: { color: t.error, fontSize: 12, lineHeight: 18 }, message: { color: t.accent, fontSize: 12, lineHeight: 18 }, loading: { padding: 20, alignItems: 'center', gap: 12 }, linkButton: { minHeight: 40, paddingHorizontal: 5, justifyContent: 'center' }, link: { color: t.accent, fontSize: 12 },
  empty: { borderColor: t.border, borderWidth: 1, borderStyle: 'dashed', padding: 22, borderRadius: t.radius, gap: 10 }, emptyIcon: { color: t.accent, fontSize: 30 }, tagCard: { borderBottomWidth: 1, backgroundColor: t.minimal ? t.bg : t.surface, borderWidth: t.minimal ? 0 : 1, borderColor: t.border, borderRadius: t.minimal ? 0 : t.radius, padding: 13, gap: 11 }, cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 }, runIcon: { width: 45, height: 45, backgroundColor: t.accentDark, borderRadius: t.controlRadius, alignItems: 'center', justifyContent: 'center' }, runGlyph: { color: t.accent, fontSize: 25 }, cardTitle: { flex: 1, minHeight: 48, justifyContent: 'center', gap: 3 }, tagName: { color: t.text, fontSize: 15, fontWeight: '600' }, chevronButton: { minWidth: 36, minHeight: 46, alignItems: 'center', justifyContent: 'center' }, chevron: { color: t.muted, fontSize: 19 }, disabled: { opacity: 0.4 }, expanded: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: 12, gap: 12 }, actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 5 }, actionTitle: { color: t.text, fontSize: 13, lineHeight: 18 }, manual: { gap: 10, paddingTop: 5 }, field: { minHeight: 46, color: t.text, backgroundColor: t.bg, borderColor: t.border, borderWidth: 1, borderRadius: t.controlRadius, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 }, serialField: { fontFamily: t.mono }, tagEditor: { gap: 12, padding: 13, backgroundColor: t.raised, borderRadius: t.radius },
  modal: { flex: 1, backgroundColor: t.bg }, modalHeader: { paddingHorizontal: 20, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, modalContent: { padding: 20, paddingTop: 0, gap: 15 }, json: { minHeight: 200, fontFamily: t.mono, fontSize: 12 }, divider: { height: 1, backgroundColor: t.border, marginVertical: 4 },
});
