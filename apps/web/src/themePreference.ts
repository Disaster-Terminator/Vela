export type ThemeMode = "dark" | "light";

export type ThemePreferenceStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export const themeStorageKey = "vela:theme";
export const legacyToneStorageKey = "vela:tone";

export function resolveThemeMode(storedMode: string | null | undefined): ThemeMode {
  return storedMode === "light" ? "light" : "dark";
}

export function readRememberedThemeMode(storage?: ThemePreferenceStorage | null): ThemeMode {
  const storedTheme = storage?.getItem(themeStorageKey);
  if (storedTheme) {
    return resolveThemeMode(storedTheme);
  }
  return resolveThemeMode(storage?.getItem(legacyToneStorageKey) ?? null);
}

export function rememberThemeMode(mode: ThemeMode, storage?: ThemePreferenceStorage | null): void {
  if (!storage) {
    return;
  }
  storage.setItem(themeStorageKey, mode);
  storage.removeItem(legacyToneStorageKey);
}

export function browserThemeStorage(): ThemePreferenceStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
