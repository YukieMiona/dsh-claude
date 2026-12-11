/** Global settings read synchronously where the reader cannot wait: a tool
 *  row's card name (native-tool-rows.ts) and the Timeline sync mode. Both
 *  live in the plugin's settings.json, written by the Settings page
 *  (global-settings.ts); a missing or unreadable file gives the defaults. */

import { readFileSync } from 'node:fs'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { DEFAULT_TIMELINE_PROGRESS, isTimelineProgressMode, type TimelineProgressMode } from './timeline-sync.ts'

export function pluginSettingsFile(): string {
  return dshHomePath('plugins', 'dsh-claude', 'settings.json')
}

function readSettings(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** Whether Claude's calls of bridged DSH tools are drawn with DSH's own cards. */
export function dshToolCardsOn(file = pluginSettingsFile()): boolean {
  return readSettings(file).dshToolCards !== 'off'
}

/** How much of Claude's task list goes into the Timeline tree. */
export function timelineProgressMode(file = pluginSettingsFile()): TimelineProgressMode {
  const value = readSettings(file).timelineProgress
  return isTimelineProgressMode(value) ? value : DEFAULT_TIMELINE_PROGRESS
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
