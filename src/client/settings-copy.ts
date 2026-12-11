/** Copy keys of the global settings, shared by the page and scripts/settings-manifest.mts. */

import type { ClaudeCodeSettingsKey } from './locales.ts'

/** Per-setting label and the effect note that used to sit as a standalone
 *  paragraph under the card; it now hangs off the label as a hover hint. */
export const SETTING_COPY: Readonly<Record<string, { label: ClaudeCodeSettingsKey; hint: ClaudeCodeSettingsKey }>> = {
  outputStyle: { label: 'outputStyle', hint: 'globalSettingsNewSession' },
  permissionSelector: { label: 'permissionSelector', hint: 'permissionSelectorEffect' },
  permissionMode: { label: 'defaultPermissionMode', hint: 'defaultPermissionModeEffect' },
  renderer: { label: 'renderer', hint: 'rendererEffect' },
  prose: { label: 'prose', hint: 'proseEffect' },
  linkedRepositories: { label: 'linkedRepositories', hint: 'linkedRepositoriesEffect' },
  turnDuration: { label: 'turnDurationSetting', hint: 'turnDurationEffect' },
  workingDock: { label: 'workingDockSetting', hint: 'workingDockEffect' },
  worktreeBranchPrefix: { label: 'worktreeBranchPrefix', hint: 'worktreeBranchPrefixEffect' },
  maxProcesses: { label: 'maxProcessesSetting', hint: 'maxProcessesEffect' },
  idleTimeoutMinutes: { label: 'idleTimeoutSetting', hint: 'idleTimeoutEffect' },
}

/** Translated display text for the option vocabularies this plugin owns,
 *  keyed `<setting>:<option>`. Options discovered on the machine (output style
 *  names) carry no entry and keep the label the route reported. */
export const SETTING_OPTION_COPY: Readonly<Record<string, ClaudeCodeSettingsKey>> = {
  'permissionSelector:plugin': 'permissionSelectorPlugin',
  'permissionSelector:native': 'permissionSelectorNative',
  'permissionMode:plan': 'permissionModePlan',
  'permissionMode:default': 'permissionModeDefault',
  'permissionMode:acceptEdits': 'permissionModeAcceptEdits',
  'permissionMode:dontAsk': 'permissionModeDontAsk',
  'permissionMode:auto': 'permissionModeAuto',
  'permissionMode:bypassPermissions': 'permissionModeBypass',
  'renderer:plugin': 'rendererPlugin',
  'renderer:native': 'rendererNative',
  'prose:plain': 'prosePlain',
  'prose:enhanced': 'proseEnhanced',
  'linkedRepositories:auto': 'linkedRepositoriesAuto',
  'turnDuration:shown': 'displayShown',
  'turnDuration:hidden': 'displayHidden',
  'workingDock:shown': 'displayShown',
  'workingDock:hidden': 'displayHidden',
  'linkedRepositories:hidden': 'linkedRepositoriesHidden',
  'linkedRepositories:off': 'linkedRepositoriesOff',
  'linkedRepositories:expanded': 'linkedRepositoriesExpanded',
}
