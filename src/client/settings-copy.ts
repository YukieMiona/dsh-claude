/** Option copy keys of the global settings, shared by the page and scripts/settings-manifest.mts. */

import type { ClaudeCodeSettingsKey } from './locales.ts'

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
  'effortLevel:default': 'effortDefault',
  'effortLevel:low': 'effortLow',
  'effortLevel:medium': 'effortMedium',
  'effortLevel:high': 'effortHigh',
  'effortLevel:xhigh': 'effortXhigh',
  'effortLevel:ultracode': 'effortUltracode',
  'fallbackModel:none': 'fallbackNone',
}
