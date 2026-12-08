import { useMemo, useSyncExternalStore } from 'react'
import { IconLayersOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClaudeTaskInfo } from '../events.ts'
import type { ClaudeClientProjection } from './projection.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import { ensureTeamCss, memberDot } from './ClaudeTeamHeaderAction.tsx'
import { deriveTeam, memberStatusKey } from './team.ts'
import { deriveWorkflowRuns, type ClaudeWorkflowRunView } from './workflows.ts'

type Translate = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string

const EMPTY_TASKS: readonly ClaudeTaskInfo[] = []

/** The session's Workflow runs, from the projection. */
export function useWorkflowRuns(useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>): readonly ClaudeWorkflowRunView[] {
  const activities = useClaudeProjection(projection => projection.activities)
  const tasks = useClaudeProjection(projection => projection.tasks?.tasks ?? EMPTY_TASKS)
  return useMemo(() => deriveWorkflowRuns(activities, tasks, deriveTeam(activities, tasks).workflowAgents), [activities, tasks])
}

export interface ClaudeWorkflowsHeaderActionInjected {
  t: Translate
  toggleWorkflows: () => void
  workflowsOpen: { subscribe(listener: () => void): () => void; getSnapshot(): boolean }
}

export interface ClaudeWorkflowsHeaderActionProps extends ClaudeWorkflowsHeaderActionInjected {
  useClaudeProjection: SnapshotSelectorHook<ClaudeClientProjection>
}

/** Beside the Agent Team trigger, once the session has run a Workflow. */
export function ClaudeWorkflowsHeaderAction({ t, toggleWorkflows, workflowsOpen, useClaudeProjection }: ClaudeWorkflowsHeaderActionProps) {
  const owned = useClaudeProjection(projection => projection.owned)
  const runs = useWorkflowRuns(useClaudeProjection)
  const open = useSyncExternalStore(workflowsOpen.subscribe, workflowsOpen.getSnapshot, workflowsOpen.getSnapshot)
  // Every hook above this line: the slot crashes on a conditional hook.
  if (!owned || runs.length === 0) return null
  ensureTeamCss()
  const label = t('workflowsTrigger')
  return (
    <div className="dsh-claude-team-root">
      <button type="button" className="dsh-claude-team-trigger" aria-label={label} aria-pressed={open} onClick={toggleWorkflows}>
        <IconLayersOutlineRegular size={14} />
        <span className="dsh-claude-team-trigger-label">{label}</span>
        <span className="dsh-claude-team-count">{runs.length}</span>
        {runs.some(run => run.status === 'running') ? <StateDot state="ongoing" /> : null}
      </button>
    </div>
  )
}

export interface ClaudeWorkflowsPanelProps {
  t: Translate
  runs: readonly ClaudeWorkflowRunView[]
  /** Open one agent's conversation in its own tab. */
  openAgent: (agentId: string) => void
}

/** Each run, newest first, with its agents by phase; an agent opens its tab. */
export function ClaudeWorkflowsPanel({ t, runs, openAgent }: ClaudeWorkflowsPanelProps) {
  ensureTeamCss()
  if (runs.length === 0) return <div className="dsh-claude-team-body"><p className="dsh-claude-team-empty">{t('workflowsEmpty')}</p></div>
  return (
    <div className="dsh-claude-team-body">
      {runs.map(run => (
        <section key={run.toolUseId} data-dsh-claude-workflow-run={run.toolUseId}>
          <h3>
            <StateDot state={memberDot(run.status)} />
            <span>{run.name}</span>
            <span className="dsh-claude-team-count">{run.agentCount}</span>
          </h3>
          {run.phases.map((phase, index) => (
            <div key={phase.title ?? `phase-${String(index)}`} className="dsh-claude-workflows-phase">
              {phase.title === undefined ? null : <div className="dsh-claude-team-meta">{phase.title}</div>}
              <div className="dsh-claude-team-roster">
                {phase.agents.map(agent => (
                  <button
                    key={agent.taskId}
                    type="button"
                    className="dsh-claude-team-member"
                    aria-label={t('teammateOpen', { name: agent.name })}
                    title={agent.prompt ?? agent.description}
                    onClick={() => { openAgent(agent.taskId) }}
                  >
                    <span className="dsh-claude-team-member-dot"><StateDot state={memberDot(agent.status)} /></span>
                    <span className="dsh-claude-team-member-text">
                      <span className="dsh-claude-team-member-name"><span className="dsh-claude-team-member-name-text">{agent.name}</span></span>
                      <small>{t(memberStatusKey(agent.status))}{agent.lastToolName === undefined ? '' : ` · ${agent.lastToolName}`}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
