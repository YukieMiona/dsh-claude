/**
 * The settings page as data (skill dsh-plugin-ui, ADR U3-U5). One row per
 * global setting: its control, its group, the setting it depends on, and the
 * copy keys. The `clean` layout renders from this list, and
 * scripts/settings-manifest.mts exports it for `ui_lint.py`.
 */

import type { ClaudeCodeSettingsKey } from './locales.ts'

export type RowControl = 'switch' | 'segmented' | 'menu' | 'input'
export type RowGroup = 'session' | 'display' | 'processes'

export interface SettingRowSpec {
  readonly key: string
  readonly control: RowControl
  readonly group: RowGroup
  readonly title: ClaudeCodeSettingsKey
  readonly description: ClaudeCodeSettingsKey | null
  /** The setting this row hangs under (ADR U4). */
  readonly parent?: string
  /** Parent values under which this row cannot act, with the note it shows then. */
  readonly disabledWhen?: { readonly values: readonly string[]; readonly note: ClaudeCodeSettingsKey }
  /** Short option labels for a segmented control or a switch, keyed by value. */
  readonly optionLabels?: Readonly<Record<string, ClaudeCodeSettingsKey>>
  /** Switch values: the value written when on and when off. */
  readonly switchValues?: { readonly on: string; readonly off: string }
}

export const SETTING_ROWS: readonly SettingRowSpec[] = [
  { key: 'permissionSelector', control: 'segmented', group: 'session', title: 'permissionSelector', description: 'rowPermissionSelectorDesc',
    optionLabels: { plugin: 'optionPlugin', native: 'optionDshNative' } },
  { key: 'permissionMode', control: 'menu', group: 'session', title: 'defaultPermissionMode', description: 'rowPermissionModeDesc',
    parent: 'permissionSelector', disabledWhen: { values: ['native'], note: 'rowPermissionModeNote' } },
  { key: 'outputStyle', control: 'menu', group: 'session', title: 'outputStyle', description: 'rowOutputStyleDesc' },
  { key: 'worktreeBranchPrefix', control: 'input', group: 'session', title: 'worktreeBranchPrefix', description: 'rowWorktreeBranchPrefixDesc' },
  { key: 'renderer', control: 'segmented', group: 'display', title: 'renderer', description: 'rowRendererDesc',
    optionLabels: { plugin: 'optionPlugin', native: 'optionDshNative' } },
  { key: 'prose', control: 'switch', group: 'display', title: 'prose', description: 'rowProseDesc',
    switchValues: { on: 'enhanced', off: 'plain' } },
  { key: 'linkedRepositories', control: 'segmented', group: 'display', title: 'linkedRepositories', description: 'rowLinkedRepositoriesDesc',
    optionLabels: { auto: 'optionLinkedAuto', hidden: 'optionLinkedHidden', expanded: 'optionLinkedExpanded', off: 'optionLinkedOff' } },
  { key: 'turnDuration', control: 'switch', group: 'display', title: 'turnDurationSetting', description: 'rowTurnDurationDesc',
    switchValues: { on: 'shown', off: 'hidden' } },
  { key: 'workingDock', control: 'switch', group: 'display', title: 'workingDockSetting', description: 'rowWorkingDockDesc',
    switchValues: { on: 'shown', off: 'hidden' } },
  { key: 'maxProcesses', control: 'input', group: 'processes', title: 'maxProcessesSetting', description: 'rowMaxProcessesDesc' },
  { key: 'idleTimeoutMinutes', control: 'input', group: 'processes', title: 'idleTimeoutSetting', description: 'rowIdleTimeoutDesc' },
]

export const ROW_GROUP_TITLES: Readonly<Record<RowGroup, ClaudeCodeSettingsKey>> = {
  session: 'groupSession',
  display: 'groupDisplay',
  processes: 'groupProcesses',
}

/** The row spec for a setting key, if the page declares one. */
export function rowSpec(key: string): SettingRowSpec | undefined {
  return SETTING_ROWS.find(row => row.key === key)
}
