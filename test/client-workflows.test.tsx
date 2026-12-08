import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ClaudeActivityEvent, ClaudeTaskInfo } from '../src/events.ts'
import { deriveTeam } from '../src/client/team.ts'
import { deriveWorkflowRuns, workflowRunName } from '../src/client/workflows.ts'
import { ClaudeWorkflowsPanel } from '../src/client/ClaudeWorkflowsPanel.tsx'
import { ClaudeOpenAgentContext, ClaudeWorkflowRun } from '../src/client/ClaudeActivityNode.tsx'
import { en, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'

const t = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name] ?? ''))

let ordinal = 0
const row = (fields: Partial<ClaudeActivityEvent>): ClaudeActivityEvent => ({ turn: 1, step: 1, ordinal: ordinal++, kind: 'subagent', phase: 'started', ...fields } as ClaudeActivityEvent)
const start = (agentId: string, label: string, call: string, phase?: string): ClaudeActivityEvent => row({
  parentToolUseId: `workflow-agent:${agentId}`, taskId: agentId, title: label,
  detail: JSON.stringify({ prompt: `do ${label}`, workflowCall: call, ...(phase === undefined ? {} : { phase }) }),
})
const end = (agentId: string, label: string, phase: 'completed' | 'failed'): ClaudeActivityEvent => row({ parentToolUseId: `workflow-agent:${agentId}`, taskId: agentId, title: label, phase })

describe('deriveWorkflowRuns', () => {
  it('lists runs newest first with their agents by phase, and the board state of a live run', () => {
    ordinal = 0
    const script = "export const meta = { name: 'review-changes', description: 'x' }\nphase('Review')"
    const activities = [
      row({ kind: 'tool-call', toolUseId: 'wf-1', toolName: 'Workflow', detail: JSON.stringify({ script }) }),
      start('a1', 'review:1', 'wf-1', 'Review'),
      start('a2', 'verify:1', 'wf-1', 'Verify'),
      end('a1', 'review:1', 'completed'),
      end('a2', 'verify:1', 'failed'),
      row({ kind: 'tool-call', toolUseId: 'wf-2', toolName: 'Workflow', detail: JSON.stringify({ name: 'saved-flow' }) }),
      start('b1', 'scan', 'wf-2'),
    ]
    const tasks: ClaudeTaskInfo[] = [{ taskId: 'w2', toolUseId: 'wf-2', taskType: 'local_workflow', status: 'running', description: 'saved', workflow: { phases: [], agents: [{ index: 1, label: 'scan', state: 'running', agentId: 'b1' }] } }]
    const runs = deriveWorkflowRuns(activities, tasks, deriveTeam(activities, tasks).workflowAgents)
    expect(runs.map(run => [run.name, run.status, run.agentCount, run.phases.map(phase => [phase.title, phase.agents.map(agent => `${agent.name}:${agent.status}`)])])).toEqual([
      ['saved-flow', 'running', 1, [[undefined, ['scan:running']]]],
      ['review-changes', 'failed', 2, [['Review', ['review:1:completed']], ['Verify', ['verify:1:failed']]]],
    ])
    const html = renderToStaticMarkup(<ClaudeWorkflowsPanel t={t} runs={runs} openAgent={() => undefined} />)
    expect(html).toContain('review-changes')
    expect(html).toContain('Open teammate verify:1')
    expect(html).toContain('title="do verify:1"')
  })

  it('places an agent with no recorded run by the live board, or under an unassigned run', () => {
    ordinal = 0
    const activities = [
      row({ kind: 'tool-call', toolUseId: 'wf-3', toolName: 'Workflow', detail: JSON.stringify({ name: 'live' }) }),
      row({ parentToolUseId: 'workflow-agent:c1', taskId: 'c1', title: 'old:1' }),
      row({ parentToolUseId: 'workflow-agent:c2', taskId: 'c2', title: 'old:2' }),
    ]
    const tasks: ClaudeTaskInfo[] = [{ taskId: 'w3', toolUseId: 'wf-3', taskType: 'local_workflow', status: 'running', description: 'live', workflow: { phases: [], agents: [{ index: 1, label: 'old:1', state: 'running', agentId: 'c1' }] } }]
    const runs = deriveWorkflowRuns(activities, tasks, deriveTeam(activities, tasks).workflowAgents)
    expect(runs.map(run => [run.toolUseId, run.phases.flatMap(phase => phase.agents.map(agent => agent.name))])).toEqual([
      ['wf-3', ['old:1']],
      ['workflow-unassigned', ['old:2']],
    ])
  })

  it('reads the run name from the script meta or the saved name', () => {
    expect(workflowRunName(JSON.stringify({ script: "export const meta = {\n  name: 'find-bugs',\n}" }))).toBe('find-bugs')
    expect(workflowRunName(JSON.stringify({ name: 'nightly' }))).toBe('nightly')
    expect(workflowRunName(undefined)).toBeUndefined()
  })
})

describe('Workflow card agent lines', () => {
  const workflow = { phases: [{ index: 1, title: 'Review' }], agents: [{ index: 1, label: 'review:1', phaseIndex: 1, state: 'running', agentId: 'a1' }, { index: 2, label: 'old', phaseIndex: 1, state: 'done' }] }

  it('draws an agent with an id as a button when the chat can open agents', () => {
    const html = renderToStaticMarkup(<ClaudeOpenAgentContext.Provider value={() => undefined}><ClaudeWorkflowRun workflow={workflow} /></ClaudeOpenAgentContext.Provider>)
    expect(html).toMatch(/<button[^>]*class="dsh-claude-workflow-agent-open"[^>]*>[^<]*review:1/u)
    expect(html).not.toMatch(/<button[^>]*>[^<]*old/u)
  })

  it('draws plain lines without an opener', () => {
    expect(renderToStaticMarkup(<ClaudeWorkflowRun workflow={workflow} />)).not.toContain('dsh-claude-workflow-agent-open')
  })
})
