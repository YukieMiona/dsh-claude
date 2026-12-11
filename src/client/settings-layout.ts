/**
 * Which settings layout this browser shows (2026-12-10). `classic` is the
 * page as it was and stays the default until the owner accepts `clean`, the
 * page built to the dsh-plugin-ui standard (SettingsClean.tsx). Each browser
 * keeps its own choice in localStorage; the picker at the end of the page
 * switches between the two, which is the rollback.
 */

export const SETTINGS_UI_VALUES = ['classic', 'clean'] as const
export type SettingsUi = typeof SETTINGS_UI_VALUES[number]
export const DEFAULT_SETTINGS_UI: SettingsUi = 'classic'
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
