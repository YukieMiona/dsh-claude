import type { GlobalSettingView } from './ClaudeCodeSettings.tsx'
import { HIDE_TURN_DURATION_ATTRIBUTE, HIDE_WORKING_DOCK_ATTRIBUTE } from './host-chrome.ts'

/** Apply the plugin's shown/hidden switches (server global-settings.ts) as
 *  attributes on <body>, which the Host chrome sheet reads. A setting the
 *  payload does not carry counts as shown. */
export function applyDisplaySwitches(settings: readonly GlobalSettingView[]): void {
  if (typeof document === 'undefined') return
  const hidden = (key: string): boolean => settings.find(setting => setting.key === key)?.value === 'hidden'
  document.body.toggleAttribute(HIDE_TURN_DURATION_ATTRIBUTE, hidden('turnDuration'))
  document.body.toggleAttribute(HIDE_WORKING_DOCK_ATTRIBUTE, hidden('workingDock'))
}
