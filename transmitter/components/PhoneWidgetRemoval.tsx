import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { controlWidgetsBridge, type ControlWidgetRemovalKind, type ControlWidgetRemovalResult, type ControlWidgetsStatus } from '../modules/control-widgets';
import { ActionButton } from './Controls';
import { useThemedStyles, type AppTheme } from './theme';

export interface PhoneWidgetRemovalProps {
  status: ControlWidgetsStatus; disabled?: boolean;
  onBusyChange(busy: boolean): void; onChanged(): Promise<void>;
}
const choices: { kind: ControlWidgetRemovalKind; label: string; target: string }[] = [
  { kind: 'voice', label: 'Voice', target: 'Voice widgets' },
  { kind: 'soundLight', label: 'Sound & Light', target: 'Sound & Light widgets' },
  { kind: 'mouse', label: 'Mouse', target: 'Mouse widgets' },
  { kind: 'gestures', label: 'Gestures', target: 'Gesture widgets' },
  { kind: 'all', label: 'All Remote Mac widgets', target: 'Remote Mac widgets' },
];
const manualInstructions = 'On the phone Home screen, touch and hold each Remote Mac widget, then choose Remove.';
const remainingInstructions = 'If a tile remains, touch and hold it, then choose Remove.';
function validResult(value: unknown): value is ControlWidgetRemovalResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return ['requested', 'removed', 'remaining'].every(key => Number.isSafeInteger(result[key]) && (result[key] as number) >= 0) &&
    (result.removed as number) <= (result.requested as number);
}

export function PhoneWidgetRemoval(props: PhoneWidgetRemovalProps) {
  const s = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<ControlWidgetRemovalKind | null>(null);
  const [operation, setOperation] = useState<'remove' | 'home' | null>(null);
  const [notice, setNotice] = useState('');
  const [manual, setManual] = useState(false);
  const selectedRef = useRef<ControlWidgetRemovalKind | null>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const latest = useRef(props); latest.current = props;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; selectedRef.current = null; }; }, []);
  const blocked = !!props.disabled || operation !== null;
  const canInteract = () => mounted.current && !busyRef.current && !latest.current.disabled;
  // These methods arrived with the Mouse provider; older native modules reject that kind.
  const supportsMouse = () => !!controlWidgetsBridge?.showFloatingMouse && !!controlWidgetsBridge?.hideFloatingMouse;
  const select = (kind: ControlWidgetRemovalKind | null) => { selectedRef.current = kind; setSelected(kind); };
  const fallback = () => { setManual(true); setNotice(`Automatic removal is unavailable. ${manualInstructions}`); };
  const begin = (kind: 'remove' | 'home') => { busyRef.current = true; setOperation(kind); latest.current.onBusyChange(true); };
  const finish = () => { busyRef.current = false; if (mounted.current) setOperation(null); latest.current.onBusyChange(false); };

  function openSelection() {
    if (!canInteract()) return;
    select(null); setNotice(''); setManual(false);
    if (!latest.current.status.supported || !controlWidgetsBridge?.removeWidgets) { setExpanded(false); fallback(); return; }
    setExpanded(true);
  }
  function cancel() {
    if (!canInteract()) return;
    select(null); setExpanded(false);
  }
  async function confirm(kind: ControlWidgetRemovalKind) {
    // A canceled, replaced, unmounted, or already-submitted confirmation can never delete later.
    if (!canInteract() || selectedRef.current !== kind) return;
    select(null); setExpanded(false);
    if (!latest.current.status.supported || !controlWidgetsBridge?.removeWidgets || (kind === 'mouse' && !supportsMouse())) { fallback(); return; }
    begin('remove'); setNotice('Requesting removal…');
    let message: string;
    try {
      try {
        const result = await controlWidgetsBridge.removeWidgets(kind);
        if (!validResult(result)) throw Error('Invalid removal result');
        if (result.requested === 0 && result.remaining === 0) {
          message = `No active ${choices.find(choice => choice.kind === kind)!.target} were found. ${remainingInstructions}`;
        } else if (result.remaining > 0) {
          message = `Removal requested. ${result.remaining} ${result.remaining === 1 ? 'widget still needs removal' : 'widgets still need removal'}. ${remainingInstructions}`;
        } else if (result.removed < result.requested) {
          message = `Removal requested. Android did not confirm every removal. ${remainingInstructions}`;
        } else message = `Removal requested. ${remainingInstructions}`;
      } catch {
        message = `Could not confirm automatic removal. ${manualInstructions}`;
      }
      if (mounted.current) {
        setNotice(message); setManual(true);
        try { await latest.current.onChanged(); }
        catch { if (mounted.current) setNotice(`${message} Reopen Settings to refresh widget counts.`); }
      }
    } finally { finish(); }
  }
  async function openHome() {
    if (!canInteract() || !controlWidgetsBridge?.openHomeScreen) return;
    begin('home');
    try {
      const opened = await controlWidgetsBridge.openHomeScreen();
      if (!opened && mounted.current) setNotice(`Could not open the phone Home screen. ${manualInstructions}`);
    } catch { if (mounted.current) setNotice(`Could not open the phone Home screen. ${manualInstructions}`); }
    finally { finish(); }
  }
  function choiceTitle(kind: ControlWidgetRemovalKind, label: string): string {
    const counts = props.status.widgetCounts;
    const supportedCounts = counts && [counts.voice, counts.soundLight, counts.gestures, ...(supportsMouse() ? [counts.mouse] : [])];
    const total = supportedCounts?.every(count => Number.isSafeInteger(count) && (count as number) >= 0)
      ? supportedCounts.reduce<number>((sum, count) => sum + (count as number), 0) : undefined;
    const count = !counts ? undefined : kind === 'all' ? total : counts[kind];
    return Number.isSafeInteger(count) && (count as number) >= 0 ? `${label} (${count})` : label;
  }
  const target = choices.find(choice => choice.kind === selected)?.target;
  return <View style={s.container}>
    {!expanded && <ActionButton title={operation === 'remove' ? 'Removing phone widgets…' : 'Remove phone widgets'} disabled={blocked} onPress={openSelection} />}
    {expanded && !selected && <>
      <Text style={s.description}>Choose Remote Mac widgets to remove from the phone Home screen.</Text>
      <View style={s.choices}>{choices.filter(choice => choice.kind !== 'mouse' || supportsMouse()).map(choice => <ActionButton key={choice.kind} title={choiceTitle(choice.kind, choice.label)} disabled={blocked} style={s.choice}
        onPress={() => { if (canInteract() && (choice.kind !== 'mouse' || supportsMouse())) select(choice.kind); }} />)}</View>
      <ActionButton title="Cancel" disabled={blocked} onPress={cancel} />
    </>}
    {expanded && selected && <View style={s.confirmation}>
      <Text style={s.description}>Remove {selected === 'all' ? 'all ' : ''}{target} from the phone Home screen?</Text>
      <View style={s.actions}><ActionButton title="Cancel" disabled={blocked} onPress={cancel} style={s.action} />
        <ActionButton title="Remove chosen widgets" disabled={blocked} onPress={() => { void confirm(selected); }} style={s.action} /></View>
    </View>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={s.description}>{notice}</Text>}
    {manual && !!controlWidgetsBridge?.openHomeScreen && <ActionButton title={operation === 'home' ? 'Opening phone Home screen…' : 'Open phone Home screen'} disabled={blocked} onPress={() => { void openHome(); }} />}
  </View>;
}
const createStyles = (t: AppTheme) => StyleSheet.create({
  container: { gap: 8 }, description: { color: t.muted, fontSize: 12, lineHeight: 18 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { flexGrow: 1, flexBasis: '45%' },
  confirmation: { gap: 10, borderWidth: 1, borderColor: t.border, borderRadius: t.controlRadius, padding: 12, backgroundColor: t.surface },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, action: { flexGrow: 1 },
});
