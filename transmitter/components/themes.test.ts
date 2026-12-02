import { describe, expect, it } from 'vitest';
import { getTheme, isThemeId, themes } from './themes';

function luminance(color: string): number {
  const channels = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const first = luminance(foreground), second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe('theme resolution', () => {
  it.each([undefined, null, '', 'old-theme', 'constructor', 'toString', '__proto__', 7, {}, ['joker']])(
    'safely resolves unsupported persisted theme input (%s)', input => {
      expect(isThemeId(input)).toBe(false);
      expect(getTheme(input).id).toBe('graphite');
      expect(getTheme(input)).toBe(getTheme('graphite'));
    },
  );

  it.each(themes)('resolves $name without allocating a different theme on each render', theme => {
    expect(isThemeId(theme.id)).toBe(true);
    expect(getTheme(theme.id)).toBe(theme);
  });
});

describe('theme text readability', () => {
  it.each(themes)('keeps primary, secondary, touchpad, and selected-control text readable in $name', theme => {
    const pairs: [string, string, string][] = [
      ['body', theme.text, theme.bg],
      ['surface', theme.text, theme.surface],
      ['secondary', theme.muted, theme.surface],
      ['touchpad', theme.padText, theme.padBg],
      ['touchpad hint', theme.padMuted, theme.padBg],
      ['selected control', theme.onAccent, theme.accent],
      ['secondary on selected fill', theme.muted, theme.accentDark],
      ['accent on selected fill', theme.accent, theme.accentDark],
      ['positive status', theme.positive, theme.surface],
    ];
    for (const [label, foreground, background] of pairs) {
      expect(contrast(foreground, background), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
