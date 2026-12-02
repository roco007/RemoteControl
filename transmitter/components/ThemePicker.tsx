import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { themes, type ThemeId } from './themes';
import { useThemedStyles, type AppTheme } from './theme';

export function ThemePicker({ value, onChange, disabled = false }: {
  value: ThemeId;
  onChange: (id: ThemeId) => void;
  disabled?: boolean;
}) {
  const s = useThemedStyles(createStyles);
  return <View style={s.list} accessibilityRole="radiogroup" accessibilityLabel="App theme">
    {themes.map(theme => {
      const selected = theme.id === value;
      return <Pressable key={theme.id} accessibilityRole="radio" accessibilityLabel={theme.name}
        accessibilityHint="Use this theme throughout the app"
        accessibilityState={{ checked: selected, disabled }} aria-checked={selected} aria-disabled={disabled} disabled={disabled}
        onPress={() => onChange(theme.id)}
        style={({ pressed }) => [s.option, { backgroundColor: theme.bg, borderColor: theme.border },
          selected && s.selected, pressed && s.pressed, disabled && s.disabled]}>
        <View style={[s.preview, { backgroundColor: theme.surface, borderColor: theme.border }]}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[s.previewPad, { backgroundColor: theme.padBg, borderColor: theme.padBorder, borderRadius: Math.min(theme.radius / 2, 12) }]}>
            <Text style={[s.previewCursor, { color: theme.padText }]}>↖</Text>
          </View>
          <View style={s.previewNavigation}>
            <View style={[s.previewTab, { backgroundColor: theme.accent }]} />
            <View style={[s.previewTab, { backgroundColor: theme.raised }]} />
            <View style={[s.previewTab, { backgroundColor: theme.raised }]} />
          </View>
        </View>
        <View style={s.description}>
          <Text style={[s.name, { color: theme.text }]}>{theme.name}</Text>
          <Text style={[s.detail, { color: theme.muted }]}>{theme.id === 'og' ? 'Original appearance' : theme.dark ? 'Dark appearance' : 'Light appearance'}</Text>
          <View style={s.swatches} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {[theme.surface, theme.accent, theme.secondaryAccent].map((color, index) => <View key={index}
              style={[s.swatch, { backgroundColor: color, borderColor: theme.border }]} />)}
          </View>
        </View>
        <View style={[s.radio, { borderColor: selected ? theme.accent : theme.muted, backgroundColor: selected ? theme.accent : 'transparent' }]}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {selected && <Text style={[s.check, { color: theme.onAccent }]}>✓</Text>}
        </View>
      </Pressable>;
    })}
  </View>;
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  list: { gap: 12 },
  option: { minHeight: 110, borderWidth: 1, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 13 },
  selected: { borderWidth: 2, borderColor: theme.accent, padding: 13 },
  pressed: { opacity: 0.8 }, disabled: { opacity: 0.55 },
  preview: { width: 58, height: 78, borderRadius: 10, borderWidth: 1, padding: 5, gap: 5 },
  previewPad: { flex: 1, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  previewCursor: { fontSize: 24 }, previewNavigation: { flexDirection: 'row', gap: 3, height: 10 },
  previewTab: { flex: 1, borderRadius: 3 },
  description: { flex: 1, minWidth: 0, gap: 5 }, name: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  detail: { fontSize: 12, lineHeight: 17 }, swatches: { flexDirection: 'row', gap: 5, marginTop: 2 },
  swatch: { width: 15, height: 5, borderWidth: 0.5, borderRadius: 3 },
  radio: { width: 24, height: 24, borderWidth: 1.5, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  check: { fontSize: 15, fontWeight: '700' },
});
