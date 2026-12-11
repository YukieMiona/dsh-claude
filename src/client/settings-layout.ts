/**
 * Which settings layout this browser shows. `clean`, built to the
 * dsh-plugin-ui standard (SettingsClean.tsx), is the default since the owner
 * accepted it (2026-12-10). `classic` is the page before it, kept one more
 * round as the rollback; each browser keeps its own choice in localStorage
 * and the picker at the end of the page switches between the two.
 */

export const SETTINGS_UI_VALUES = ['classic', 'clean'] as const
export type SettingsUi = typeof SETTINGS_UI_VALUES[number]
export const DEFAULT_SETTINGS_UI: SettingsUi = 'clean'
export const SETTINGS_UI_STORAGE_KEY = 'dsh-claude:settings-ui'

export interface LayoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function isSettingsUi(value: unknown): value is SettingsUi {
  return typeof value === 'string' && (SETTINGS_UI_VALUES as readonly string[]).includes(value)
}

/** A value from a removed prototype (`dsh`, `function`, `frequency`) reads as the default. */
export function readSettingsUi(storage: LayoutStorage | undefined): SettingsUi {
  try {
    const stored = storage?.getItem(SETTINGS_UI_STORAGE_KEY)
    return isSettingsUi(stored) ? stored : DEFAULT_SETTINGS_UI
  } catch {
    return DEFAULT_SETTINGS_UI
  }
}

/** Storage can refuse a write (private mode, quota); the page keeps the choice for this visit. */
export function writeLayoutChoice(storage: LayoutStorage | undefined, key: string, value: string): void {
  try { storage?.setItem(key, value) } catch { /* kept in memory only */ }
}

export function browserLayoutStorage(): LayoutStorage | undefined {
  try { return window.localStorage } catch { return undefined }
}
