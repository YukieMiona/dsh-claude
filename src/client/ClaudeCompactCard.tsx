import { useEffect, useState } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeActivityEvent } from '../events.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import type { ClaudeClientProjection } from './projection.ts'
import * as styles from './styles.ts'

/** Context share at which the card offers Claude's /compact (owner, 2026-12-06). */
export const COMPACT_AT_PERCENT = 75

/** The Host's context pressure projection, as far as this card reads it. */
export interface ContextPressureView {
  readonly projectedTokens?: number
  readonly pressureTokens?: number
  readonly contextWindow?: number
}

/** The same occupancy as the Host's composer ring (contextOccupancy). */
export function contextPercent(pressure: ContextPressureView | undefined): number | undefined {
  const used = pressure?.projectedTokens ?? pressure?.pressureTokens
  if (used === undefined || pressure?.contextWindow === undefined || pressure.contextWindow <= 0) return undefined
  return Math.min(100, Math.round(used / pressure.contextWindow * 100))
}

/** Whether the latest turn compacted. The ring keeps the reading from
 *  before the compaction until the next request reports usage, so the card
 *  stays away until a later turn says how full the context is. */
export function compactedLast(activities: readonly ClaudeActivityEvent[]): boolean {
  let turn = -1
  for (const activity of activities) if (activity.turn > turn) turn = activity.turn
  return activities.some(activity => activity.turn === turn && activity.kind === 'compaction')
}

/** Whether to show the card: at or over the threshold, no turn running, the
 *  latest turn did not compact, and not dismissed within this 10 % step. */
export function compactCardShown(state: {
  percent: number | undefined
  running: boolean
  compacted: boolean
  dismissedStep: number | undefined
}): boolean {
  const { percent, running, compacted, dismissedStep } = state
  if (percent === undefined || percent < COMPACT_AT_PERCENT || running || compacted) return false
  return dismissedStep === undefined || Math.floor(percent / 10) > dismissedStep
}

export interface ClaudeCompactCardInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
  /** Sends Claude's /compact as the session's next message. */
  compact?: () => Promise<void>
}

export interface ClaudeCompactCardProps extends ClaudeCompactCardInjected {
  sessionId: string
  useProjection: (key: 'contextPressure') => ContextPressureView | undefined
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
  useSessions: SnapshotSelectorHook<{ readonly byId: Readonly<Record<string, { readonly running?: boolean } | undefined>> }>
}

/** "Context 76% · Compact · ×" above the composer. Static: it changes only
 *  when a turn reports usage, so nothing runs while it shows. */
export function ClaudeCompactCard({ sessionId, useProjection, useClaudeProjection, useSessions, t, compact }: ClaudeCompactCardProps) {
  const running = useSessions(value => value.byId[sessionId]?.running === true)
  const owned = useClaudeProjection(value => value.owned)
  const compacted = useClaudeProjection(value => compactedLast(value.activities))
  const percent = contextPercent(useProjection('contextPressure'))
  const [dismissedStep, setDismissedStep] = useState<number | undefined>(undefined)
  const [sending, setSending] = useState(false)
  // The dock entry can outlive a session switch: a dismissal is per session.
  useEffect(() => {
    setDismissedStep(undefined)
    setSending(false)
  }, [sessionId])
  if (!owned || compact === undefined || !compactCardShown({ percent, running: running || sending, compacted, dismissedStep })) return null
  const step = Math.floor(percent! / 10)
  const send = (): void => {
    setSending(true)
    // Hidden while it sends; dismissed only once the send went out, so a
    // failed send brings the card back.
    compact().then(() => { setDismissedStep(step) }, () => undefined).finally(() => { setSending(false) })
  }
  return (
    <div style={styles.floatSeat}>
    <div data-claude-compact-card="" role="status" style={styles.compactCard}>
      <span style={styles.compactCardLabel}>{t('compactCardContext', { percent: percent! })}</span>
      <button type="button" style={styles.button} onClick={send}>{t('compactCardAction')}</button>
      <button type="button" style={styles.compactCardClose} aria-label={t('compactCardDismiss')} onClick={() => { setDismissedStep(step) }}>×</button>
    </div>
    </div>
  )
}
