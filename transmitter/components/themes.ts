export type ThemeId = 'og' | 'minimaldark' | 'minimal' | 'mechanical' | 'jarvis' | 'symbiote' | 'joker' | 'crimson' | 'graphite' | 'ceramic' | 'signal';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  dark: boolean;
  minimal: boolean;
  decoration: 'none' | 'joker' | 'symbiote' | 'reactor' | 'mechanical' | 'signal';
  bg: string;
  surface: string;
  raised: string;
  border: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  onAccent: string;
  accentDark: string;
  warning: string;
  error: string;
  positive: string;
  padBg: string;
  padText: string;
  padMuted: string;
  padBorder: string;
  secondaryAccent: string;
  radius: number;
  controlRadius: number;
  title: string;
  subtitle: string;
  padLabel: string;
}

type ThemeOptions = Pick<ThemeDefinition, 'id' | 'name'> & Partial<Omit<ThemeDefinition, 'id' | 'name'>>;

// The approved preview themes plus the app's original palette, preserved as OG.
function defineTheme(options: ThemeOptions): ThemeDefinition {
  const palette = {
    dark: true, minimal: false, decoration: 'none' as const,
    bg: '#171c22', surface: '#202831', raised: '#2a3541', border: '#384450',
    text: '#eff4fa', muted: '#a6b3c1', dim: '#99a7b6',
    accent: '#9bd2ff', onAccent: '#132c40', accentDark: '#243d51',
    warning: '#f5c98a', error: '#ffafa6', positive: '#94d4b0',
    radius: 22, controlRadius: 13,
    title: 'Make your move.', subtitle: 'A little space. Complete control.', padLabel: 'Touch surface',
    ...options,
  };
  return Object.freeze({
    ...palette,
    padBg: options.padBg ?? palette.surface,
    padText: options.padText ?? palette.text,
    padMuted: options.padMuted ?? palette.muted,
    padBorder: options.padBorder ?? palette.border,
    secondaryAccent: options.secondaryAccent ?? palette.accent,
  });
}

export const themes: readonly ThemeDefinition[] = Object.freeze([
  defineTheme({
    id: 'og', name: 'OG',
    bg: '#101719', surface: '#182124', raised: '#222d30', border: '#334044',
    text: '#f0f3ed', muted: '#93a3a7', dim: '#617478', accent: '#c4f58a', onAccent: '#101719',
    accentDark: '#273a23', warning: '#f5c98a', error: '#ffafa6', positive: '#c4f58a',
    radius: 25, controlRadius: 13, padLabel: 'TOUCH SURFACE',
  }),
  defineTheme({
    id: 'minimaldark', name: 'Minimalist Dark', minimal: true,
    bg: '#101211', surface: '#1b1e1c', raised: '#272c28', border: '#353c36',
    text: '#e6eae4', muted: '#9ca69d', dim: '#929d93', accent: '#dbe4d7', onAccent: '#172015',
    accentDark: '#303b30', positive: '#91ae94', radius: 16, controlRadius: 7,
    title: 'Touch to move.', subtitle: 'Tap anywhere to click.', padLabel: 'Touchpad',
  }),
  defineTheme({
    id: 'minimal', name: 'Minimalist Light', dark: false, minimal: true,
    bg: '#fbfbfa', surface: '#f1f2f0', raised: '#e8eae7', border: '#daddd7',
    text: '#252a26', muted: '#687067', dim: '#626b62', accent: '#303a32', onAccent: '#ffffff',
    accentDark: '#eff3eb', warning: '#8b5a12', error: '#a42c36', positive: '#58725e',
    radius: 16, controlRadius: 7,
    title: 'Touch to move.', subtitle: 'Tap anywhere to click.', padLabel: 'Touchpad',
  }),
  defineTheme({
    id: 'mechanical', name: 'Mechanical', decoration: 'mechanical',
    bg: '#292b2c', surface: '#1a1c1c', raised: '#3b3e3f', border: '#525655',
    text: '#ecece5', muted: '#b2b6b0', dim: '#a6ada6', accent: '#e1b565', onAccent: '#302611',
    accentDark: '#4c412c', positive: '#9eb981', padBg: '#171a19', padBorder: '#3d4141',
    secondaryAccent: '#9eb981', radius: 10, controlRadius: 6,
    title: 'Built for control.', subtitle: 'Every movement. Precisely yours.', padLabel: 'Trackpad / Input',
  }),
  defineTheme({
    id: 'jarvis', name: 'Iron Man–JARVIS', decoration: 'reactor',
    bg: '#0a131b', surface: '#0f202d', raised: '#183140', border: '#365768',
    text: '#edf8f8', muted: '#a0bac7', dim: '#92acba', accent: '#83e5f4', onAccent: '#09242b',
    accentDark: '#173c48', positive: '#91d7ba', padBg: '#0c1b26', padBorder: '#437181',
    secondaryAccent: '#e2bc70', radius: 13, controlRadius: 8,
    title: 'At your command.', padLabel: 'J.A.R.V.I.S. / Touchpad',
  }),
  defineTheme({
    id: 'symbiote', name: 'Venom–Carnage', decoration: 'symbiote',
    bg: '#08090b', surface: '#141519', raised: '#24252b', border: '#4b434a',
    text: '#f0efe9', muted: '#b6afb6', dim: '#a49ba4', accent: '#f0efe9', onAccent: '#111216',
    accentDark: '#3a181e', positive: '#a3d7bb', padBg: '#0b0d11', padBorder: '#55454f',
    secondaryAccent: '#ff6470', radius: 23, controlRadius: 11,
    title: 'Control. Unleashed.', subtitle: 'Two instincts. One connection.', padLabel: 'Venom / Carnage',
  }),
  defineTheme({
    id: 'joker', name: 'Joker', decoration: 'joker',
    bg: '#241033', surface: '#341b48', raised: '#48285e', border: '#725286',
    text: '#f5f3ed', muted: '#c3b3cf', dim: '#b9a5c7', accent: '#b5f45b', onAccent: '#201029',
    accentDark: '#3a4930', positive: '#b5f45b', padBg: '#f5f3ed', padText: '#35213e',
    padMuted: '#6b5b72', padBorder: '#d3cbd7', secondaryAccent: '#d12e43',
    radius: 19, controlRadius: 10,
    title: 'A little chaos.', subtitle: 'Your Mac. Your rules.', padLabel: 'Joker / Touchpad',
  }),
  defineTheme({
    id: 'crimson', name: 'Black & Red',
    bg: '#09090b', surface: '#161214', raised: '#24191d', border: '#594149',
    text: '#fff2f3', muted: '#bba5ab', dim: '#ac969d', accent: '#ff4b4b', onAccent: '#26060c',
    accentDark: '#3b171f', radius: 16, controlRadius: 10,
  }),
  defineTheme({ id: 'graphite', name: 'Graphite & Ice' }),
  defineTheme({
    id: 'ceramic', name: 'Warm Ceramic', dark: false,
    bg: '#f1ede5', surface: '#fffcf6', raised: '#e9e2d7', border: '#d7cdbf',
    text: '#302c27', muted: '#73675c', dim: '#716256', accent: '#b14f2d', onAccent: '#fff9f2',
    accentDark: '#fcefe3', warning: '#885c17', error: '#a52f39', positive: '#50765d',
    radius: 29, controlRadius: 22,
    title: 'Your Mac, within reach.', padLabel: 'Your touchpad',
  }),
  defineTheme({
    id: 'signal', name: 'Midnight Signal', decoration: 'signal',
    bg: '#090e1b', surface: '#111b2e', raised: '#1a2840', border: '#2a3a56',
    text: '#f0f4ff', muted: '#a3b1cc', dim: '#93a3c1', accent: '#79aaff', onAccent: '#091b38',
    accentDark: '#213b61', positive: '#92dfbc', secondaryAccent: '#b9a6fc',
    radius: 13, controlRadius: 7, padLabel: 'Touch surface / 01',
  }),
]);

const themeById = new Map(themes.map(theme => [theme.id, theme]));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && themeById.has(value as ThemeId);
}

export function getTheme(id: unknown): ThemeDefinition {
  return themeById.get(isThemeId(id) ? id : 'graphite')!;
}
