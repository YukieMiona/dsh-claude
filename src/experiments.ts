/** Server-side switches, one JSON file the owner edits:
 *  `~/.dsh/plugins/dsh-claude/experiments.json`. A missing file, a bad file
 *  or a missing key gives the default chosen from the 2026-12-10 experiments
 *  (notes in Desktop/Project/active/workspace/dsh-claude/notes/timeline-exp/):
 *  `dshToolCards` true, `timelineProgress` "metadata". Set `false` or
 *  "status" to return to the behaviour before them.
 *  Read on each use, so a change needs no restart (except where a value is
 *  fixed into a new Claude process, such as the system prompt). */

import { readFileSync } from 'node:fs'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { isTimelineProgressMode, type TimelineProgressMode } from './timeline-sync.ts'

export function experimentsFile(): string {
  return dshHomePath('plugins', 'dsh-claude', 'experiments.json')
}

function readExperiments(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** Whether Claude's calls of bridged DSH tools are drawn with DSH's own cards (native-tool-rows.ts). */
export function dshToolCardsOn(file = experimentsFile()): boolean {
  return readExperiments(file).dshToolCards !== false
}

/** How much of Claude's task list goes into the Timeline tree (timeline-sync.ts). */
export function timelineProgressMode(file = experimentsFile()): TimelineProgressMode {
  const value = readExperiments(file).timelineProgress
  return isTimelineProgressMode(value) ? value : 'metadata'
}

/** The system prompt lines a progress mode needs; empty for the modes that ask nothing of Claude. */
export function timelineProgressPrompt(mode: TimelineProgressMode): string {
  if (mode === 'metadata') {
    return [
      'Task progress: when you create or update a task with TaskCreate or TaskUpdate, put its progress in metadata.',
      'Use metadata.progress = [stepsDone, stepsTotal] (numbers; stepsTotal is your current estimate), metadata.weight = relative effort (1 = a normal task), and on completion metadata.result = one sentence with the outcome.',
      'Update metadata.progress after each step you finish, in the same TaskUpdate call you would make anyway.',
    ].join('\n')
  }
  if (mode === 'tool') {
    return [
      'Task progress: your tasks are mirrored into the DSH Timeline tree as ids "claude-<task id>".',
      'After each step you finish, call mcp__dsh__timeline_tasks with { tasks: [{ id: "claude-<task id>", done: [stepsDone, stepsTotal], note: "<what changed>" }] }.',
      'When a task completes, also send details: one to three sentences with the outcome and evidence. Do not change status there; TaskUpdate owns status.',
    ].join('\n')
  }
  return ''
}
