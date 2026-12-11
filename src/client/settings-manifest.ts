/**
 * The settings page as data (skill dsh-plugin-ui, ADR U3-U5). One row per
 * global setting: its control, its group (and so its tab), the setting it
 * depends on, and the copy keys. Rows carry no description: the title and the
 * control explain the setting (owner, 2026-12-11); a note appears only on a
 * row that cannot act. scripts/settings-manifest.mts exports this for
 * `ui_lint.py`.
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
  { key: 'permissionSelector', control: 'segmented', group: 'session', title: 'permissionSelector', description: null,
    optionLabels: { plugin: 'optionPlugin', native: 'optionDshNative' } },
  { key: 'permissionMode', control: 'menu', group: 'session', title: 'defaultPermissionMode', description: null,
    parent: 'permissionSelector', disabledWhen: { values: ['native'], note: 'rowPermissionModeNote' } },
  { key: 'outputStyle', control: 'menu', group: 'session', title: 'outputStyle', description: null },
  { key: 'worktreeBranchPrefix', control: 'input', group: 'session', title: 'worktreeBranchPrefix', description: null },
  { key: 'renderer', control: 'segmented', group: 'display', title: 'renderer', description: null,
    optionLabels: { plugin: 'optionPlugin', native: 'optionDshNative' } },
  { key: 'dshToolCards', control: 'switch', group: 'display', title: 'dshToolCardsSetting', description: null,
    parent: 'renderer', disabledWhen: { values: ['plugin'], note: 'rowDshToolCardsNote' },
    switchValues: { on: 'on', off: 'off' } },
  { key: 'prose', control: 'switch', group: 'display', title: 'prose', description: null,
    switchValues: { on: 'enhanced', off: 'plain' } },
  { key: 'linkedRepositories', control: 'segmented', group: 'display', title: 'linkedRepositories', description: null,
    optionLabels: { auto: 'optionLinkedAuto', hidden: 'optionLinkedHidden', expanded: 'optionLinkedExpanded', off: 'optionLinkedOff' } },
  { key: 'turnDuration', control: 'switch', group: 'display', title: 'turnDurationSetting', description: null,
    switchValues: { on: 'shown', off: 'hidden' } },
  { key: 'workingDock', control: 'switch', group: 'display', title: 'workingDockSetting', description: null,
    switchValues: { on: 'shown', off: 'hidden' } },
  { key: 'timelineProgress', control: 'segmented', group: 'display', title: 'timelineProgressSetting', description: null,
    optionLabels: { status: 'optionProgressStatus', fields: 'optionProgressFields', metadata: 'optionProgressMetadata', tool: 'optionProgressTool' } },
  { key: 'maxProcesses', control: 'input', group: 'processes', title: 'maxProcessesSetting', description: null },
  { key: 'idleTimeoutMinutes', control: 'input', group: 'processes', title: 'idleTimeoutSetting', description: null },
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
