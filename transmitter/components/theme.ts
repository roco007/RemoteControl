import { createContext, useContext, useMemo } from 'react';
import { Platform } from 'react-native';
import { getTheme, themes, type ThemeDefinition, type ThemeId } from './themes';

export type AppTheme = ThemeDefinition & { mono: string | undefined };

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
const appThemes = new Map<ThemeId, AppTheme>(themes.map(theme => [theme.id, Object.freeze({ ...theme, mono })]));

export function getAppTheme(id: unknown): AppTheme {
  return appThemes.get(getTheme(id).id)!;
}

const ThemeContext = createContext<AppTheme>(getAppTheme('graphite'));
export const ThemeProvider = ThemeContext.Provider;

export function useTheme(): AppTheme {
  return useContext(ThemeContext);
}

export function useThemedStyles<T>(factory: (theme: AppTheme) => T): T {
  const theme = useTheme();
  return useMemo(() => factory(theme), [factory, theme]);
}

/** @deprecated Use useTheme or useThemedStyles so the selection updates live. */
export const theme = getAppTheme('graphite');
