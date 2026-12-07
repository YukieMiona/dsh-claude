import { useMemo } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { RepositoryStatus } from '../repository-status.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import type { ClaudeClientProjection } from './projection.ts'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { ClaudeTurnUsage, ensureActivityCss } from './ClaudeActivityNode.tsx'
import { panelRepositories } from './ClaudeDiffPanel.tsx'
import { latestTurnUsage, selectClaudeTurn, turnChangesKey, type ClaudeTurnChanges } from './conversation-sidecar.ts'
import { closingLine, closingReason } from './working-line.ts'

export interface ClaudeActivityTailInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
  /** Open this session's diff tab, on the given checkout when one is named. */
  openDiff: (initialRoot?: string) => void
}

export interface ClaudeActivityTailProps extends ClaudeActivityTailInjected, Pick<TurnTailOwnerProps, 'turn'> {
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
}

/** What the finished turn changed and what it cost. Background work is the
 *  Host's own session-header job list (see host-jobs.ts), not a launcher here. */
export function ClaudeActivityTail({ turn, useClaudeProjection, t, openDiff }: ClaudeActivityTailProps) {
  const matched = selectClaudeTurn({ turn })
  const usage = useClaudeProjection(value => matched === null ? undefined : latestTurnUsage(value.activities, matched.turn))
  // A string, so the tail re-renders only when this turn's changes do.
  const changesKey = useClaudeProjection(value => matched === null || turn.end === undefined ? '' : turnChangesKey(value.activities, matched.turn))
  const repository = useClaudeProjection(value => value.repository)
  const repositories = useClaudeProjection(value => value.repositories)
  const finished = turn.end !== undefined
  const turnNumber = matched?.turn
  const changes = useMemo(
    () => turnNumber === undefined || !finished || changesKey === '' ? undefined : JSON.parse(changesKey) as ClaudeTurnChanges,
    [changesKey, finished, turnNumber],
  )
  if (matched === null) return null
  const closing = turnClosing(turn, t)
  if (closing === undefined && usage === undefined && changes === undefined) return null
  ensureActivityCss()
  const open = (): void => {
    if (changes === undefined) return
    openDiff(changesRoot(changes.paths, panelRepositories({
      ...(repository === undefined ? {} : { repository }),
      ...(repositories === undefined ? {} : { repositories }),
    })))
  }
  return (
    <>
      {changes === undefined ? null : <TurnChangesCard changes={changes} t={t} onOpen={open} />}
      {closing === undefined ? null : <div className="dsh-claude-turn-closing"><span aria-hidden="true">✻</span> {closing}</div>}
      {usage === undefined ? null : <ClaudeTurnUsage usage={usage} t={t} />}
    </>
  )
}

/** How many file names the card lists before it folds the rest into a count. */
const LISTED_FILES = 5

function TurnChangesCard({ changes, t, onOpen }: {
  changes: ClaudeTurnChanges
  t: ClaudeActivityTailInjected['t']
  onOpen: () => void
}) {
  const count = changes.paths.length
  const listed = changes.paths.slice(0, LISTED_FILES)
  return (
    <button type="button" className="dsh-claude-turn-changes" title={t('turnChangesOpen')} onClick={onOpen}>
      <span>
        {t(count === 1 ? 'turnChangesFile' : 'turnChangesFiles', { count })}
        {' · '}
        <span className="dsh-claude-diff-add">+{changes.additions}</span>
        {' '}
        <span className="dsh-claude-diff-delete">−{changes.deletions}</span>
      </span>
      <span className="dsh-claude-turn-changes-files">
        {listed.map(path => <span key={path} className="dsh-claude-turn-changes-file" title={path}>{baseName(path)}</span>)}
        {count > LISTED_FILES ? <span>{t('turnChangesMore', { count: count - LISTED_FILES })}</span> : null}
      </span>
    </button>
  )
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/u).filter(part => part.length > 0)
  return parts[parts.length - 1] ?? path
}

/** The checkout the diff tab opens on: the one that holds most of the turn's
 *  files, by the deepest root that contains each path. Undefined when no
 *  checkout holds them, so the tab opens as its header button would. */
export function changesRoot(paths: readonly string[], repositories: readonly RepositoryStatus[]): string | undefined {
  const votes = new Map<string, number>()
  for (const path of paths) {
    let best: string | undefined
    for (const item of repositories) {
      const root = item.root
      if (root === undefined) continue
      const prefix = root.endsWith('/') ? root : `${root}/`
      if (!path.startsWith(prefix)) continue
      if (best === undefined || root.length > best.length) best = root
    }
    if (best !== undefined) votes.set(best, (votes.get(best) ?? 0) + 1)
  }
  let chosen: string | undefined
  for (const [root, total] of votes) {
    if (chosen === undefined || total > (votes.get(chosen) ?? 0)) chosen = root
  }
  return chosen
}

/** The closing line of a finished Claude turn, from the Host's own turn
 *  times, so it matches the Host's header and survives a reload. */
function turnClosing(turn: TurnTailOwnerProps['turn'], t: ClaudeActivityTailInjected['t']): string | undefined {
  const start = turn.start?.time
  const end = turn.end?.time
  if (start === undefined || end === undefined) return undefined
  return closingLine(closingReason(turn.end?.data.reason.kind), end - start, t)
}
