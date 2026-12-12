import type { CSSProperties } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeClientProjection } from './projection.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import { quotaAlerts, rateLimitWindows, useQuotaAlertThresholds } from './quota-alert.ts'

export interface ClaudeQuotaAlertInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
}

export interface ClaudeQuotaAlertProps extends ClaudeQuotaAlertInjected {
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
}

const line: CSSProperties = {
  flex: '0 1 auto',
  minWidth: 0,
  height: 22,
  display: 'inline-flex',
  alignItems: 'center',
  padding: '0 2px',
  color: 'var(--dsw-alias-state-warn-primary)',
  fontSize: 12,
  lineHeight: '20px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

/** One line in the statistics row under the composer when a plan window of
 *  this session's account is at or under the alert threshold (quota-alert.ts).
 *  Text only: no popup, nothing to dismiss; it goes away when the window resets
 *  or a newer reading is above the threshold. */
export function ClaudeQuotaAlert({ useClaudeProjection, t }: ClaudeQuotaAlertProps) {
  const owned = useClaudeProjection(value => value.owned)
  const activities = useClaudeProjection(value => value.activities)
  const thresholds = useQuotaAlertThresholds()
  if (!owned) return null
  const alerts = quotaAlerts(rateLimitWindows(activities), thresholds, Date.now())
  if (alerts.length === 0) return null
  const text = alerts
    .map(alert => t('quotaAlertLine', { window: t(`planWindow_${alert.id}` as ClaudeCodeSettingsKey), percent: alert.remaining }))
    .join(' · ')
  return <span role="status" style={line} title={text} data-dsh-claude-quota-alert="">{text}</span>
}
