/**
 * Layout prototypes of the Claude Code settings page (2026-12-10).
 *
 * Each browser keeps its own choice in localStorage, so a layout can be tried
 * on one device and rolled back by picking `classic` again. `classic` is the
 * page as it was before the prototypes and stays the default.
 *
 * - `classic`: the original order and the plugin's own controls.
 * - `dsh`: the original order; the global settings use DSH rows (`Menu`,
 *   `Switch`) on the DSH settings-card tokens. Isolates the rendering choice.
 * - `function`: DSH rows; settings first, grouped by what they act on; the
 *   read-only status cards last.
 * - `frequency`: DSH rows; a short list of everyday settings first, the rest
 *   folded under one disclosure; the read-only status cards last.
 */

import type { ClaudeCodeSettingsKey } from './locales.ts'

export const SETTINGS_UI_VALUES = ['classic', 'dsh', 'function', 'frequency'] as const
export type SettingsUi = typeof SETTINGS_UI_VALUES[number]
export const DEFAULT_SETTINGS_UI: SettingsUi = 'classic'
export const SETTINGS_UI_STORAGE_KEY = 'dsh-claude:settings-ui'
/** `on` shows a live preview under the display group of the DSH layouts. */
export const SETTINGS_PREVIEW_STORAGE_KEY = 'dsh-claude:settings-preview'

export interface LayoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function isSettingsUi(value: unknown): value is SettingsUi {
  return typeof value === 'string' && (SETTINGS_UI_VALUES as readonly string[]).includes(value)
}

export function readSettingsUi(storage: LayoutStorage | undefined): SettingsUi {
  try {
    const stored = storage?.getItem(SETTINGS_UI_STORAGE_KEY)
    return isSettingsUi(stored) ? stored : DEFAULT_SETTINGS_UI
  } catch {
    return DEFAULT_SETTINGS_UI
  }
}

export function readSettingsPreview(storage: LayoutStorage | undefined): boolean {
  try {
    return storage?.getItem(SETTINGS_PREVIEW_STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

/** Storage can refuse a write (private mode, quota); the page keeps the choice for this visit. */
export function writeLayoutChoice(storage: LayoutStorage | undefined, key: string, value: string): void {
  try { storage?.setItem(key, value) } catch { /* kept in memory only */ }
}

export function browserLayoutStorage(): LayoutStorage | undefined {
  try { return window.localStorage } catch { return undefined }
}

export interface SettingsGroupSpec {
  readonly id: string
  readonly title: ClaudeCodeSettingsKey
  readonly keys: readonly string[]
  /** Folded behind a disclosure until the reader opens it. */
  readonly folded?: boolean
  /** The live preview, when on, renders under this group. */
  readonly preview?: boolean
}

/** Grouped by what a setting acts on. */
export const FUNCTION_GROUPS: readonly SettingsGroupSpec[] = [
  { id: 'session', title: 'groupSession', keys: ['permissionMode', 'permissionSelector', 'outputStyle', 'worktreeBranchPrefix'] },
  { id: 'display', title: 'groupDisplay', keys: ['renderer', 'prose', 'linkedRepositories', 'turnDuration', 'workingDock'], preview: true },
  { id: 'processes', title: 'groupProcesses', keys: ['maxProcesses', 'idleTimeoutMinutes'] },
]

/**
 * Grouped by how often a setting changes. No usage data exists, so the
 * everyday list holds the settings that change what each turn looks like or
 * may do; the rest are set once.
 */
export const FREQUENCY_GROUPS: readonly SettingsGroupSpec[] = [
  { id: 'everyday', title: 'groupEveryday', keys: ['permissionMode', 'renderer', 'prose', 'turnDuration', 'workingDock', 'linkedRepositories'], preview: true },
  { id: 'advanced', title: 'groupAdvanced', keys: ['permissionSelector', 'outputStyle', 'worktreeBranchPrefix', 'maxProcesses', 'idleTimeoutMinutes'], folded: true },
]

/**
 * Sort the visible settings into the layout's groups. A key that no group
 * names lands in the last group, so a new setting never disappears.
 */
export function groupSettings<T extends { key: string }>(
  settings: readonly T[],
  groups: readonly SettingsGroupSpec[],
): { group: SettingsGroupSpec; settings: T[] }[] {
  const result = groups.map(group => ({ group, settings: [] as T[] }))
  if (result.length === 0) return result
  for (const setting of settings) {
    const index = groups.findIndex(group => group.keys.includes(setting.key))
    result[index === -1 ? result.length - 1 : index]!.settings.push(setting)
  }
  for (const entry of result) {
    entry.settings.sort((a, b) => order(entry.group, a.key) - order(entry.group, b.key))
  }
  return result.filter(entry => entry.settings.length > 0)
}

function order(group: SettingsGroupSpec, key: string): number {
  const index = group.keys.indexOf(key)
  return index === -1 ? group.keys.length : index
}

/** Two-way display choices render as a switch in the DSH layouts. */
export const SWITCH_VALUES: Readonly<Record<string, { on: string; off: string }>> = {
  turnDuration: { on: 'shown', off: 'hidden' },
  workingDock: { on: 'shown', off: 'hidden' },
  prose: { on: 'enhanced', off: 'plain' },
  settingsPreview: { on: 'on', off: 'off' },
}
