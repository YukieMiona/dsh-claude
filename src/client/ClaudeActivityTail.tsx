import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import type { ClaudeClientProjection } from './projection.ts'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { ClaudeTurnUsage, ensureActivityCss } from './ClaudeActivityNode.tsx'
import { latestTurnUsage, selectClaudeTurn } from './conversation-sidecar.ts'
import { closingLine, closingReason } from './working-line.ts'

export interface ClaudeActivityTailInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
}

export interface ClaudeActivityTailProps extends ClaudeActivityTailInjected, Pick<TurnTailOwnerProps, 'turn'> {
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
}

/** What the turn cost, once it is over. Background work is the Host's own
 *  session-header job list (see host-jobs.ts), not a launcher here. */
export function ClaudeActivityTail({ turn, useClaudeProjection, t }: ClaudeActivityTailProps) {
  const matched = selectClaudeTurn({ turn })
  const usage = useClaudeProjection(value => matched === null ? undefined : latestTurnUsage(value.activities, matched.turn))
  if (matched === null) return null
  const closing = turnClosing(turn, t)
  if (closing === undefined && usage === undefined) return null
  ensureActivityCss()
  return (
    <>
      {closing === undefined ? null : <div className="dsh-claude-turn-closing"><span aria-hidden="true">✻</span> {closing}</div>}
      {usage === undefined ? null : <ClaudeTurnUsage usage={usage} t={t} />}
    </>
  )
}

/** The closing line of a finished Claude turn, from the Host's own turn
 *  times, so it matches the Host's header and survives a reload. */
function turnClosing(turn: TurnTailOwnerProps['turn'], t: ClaudeActivityTailInjected['t']): string | undefined {
  const start = turn.start?.time
  const end = turn.end?.time
  if (start === undefined || end === undefined) return undefined
  return closingLine(closingReason(turn.end?.data.reason.kind), end - start, end, t)
}
