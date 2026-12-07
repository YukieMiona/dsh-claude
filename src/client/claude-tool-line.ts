import { CLAUDE_TOOL_VIEW_PREFIX } from '../constants.ts'
import { editDiffs, lineCount } from './conversation-sidecar.ts'

/** The two lines Claude Code's terminal prints for one tool call:
 *  `Bash(npm test)` and, under it, `⎿ <result summary>`. */

const HEADER_MAX_CHARS = 120
const SUMMARY_MAX_CHARS = 160

/** Claude's tool name of a `claude:<name>` row. */
export function claudeToolName(rowName: string): string {
  return rowName.startsWith(CLAUDE_TOOL_VIEW_PREFIX) ? rowName.slice(CLAUDE_TOOL_VIEW_PREFIX.length) : rowName
}

/** The call input, or undefined when the arguments are not a JSON object. */
export function parseToolInput(argsRaw: string | undefined): Record<string, unknown> | undefined {
  if (argsRaw === undefined || argsRaw === '') return undefined
  try {
    const value: unknown = JSON.parse(argsRaw)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

function str(input: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = input?.[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function firstLine(text: string): string {
  return text.split(/\r?\n/u).find(line => line.trim() !== '')?.trim() ?? ''
}

/** A path as the terminal shows it: relative to the session folder, `~` for home. */
export function displayPath(path: string, cwd?: string, home?: string): string {
  if (cwd !== undefined && cwd !== '' && path.startsWith(`${cwd.replace(/\/$/u, '')}/`)) return path.slice(cwd.replace(/\/$/u, '').length + 1)
  if (home !== undefined && home !== '' && path.startsWith(`${home.replace(/\/$/u, '')}/`)) return `~${path.slice(home.replace(/\/$/u, '').length)}`
  return path
}

/** `Bash(npm test)`, `Read(src/x.ts)`, `Grep("pattern")`; the bare name when
 *  the input names nothing. */
export function claudeToolHeader(name: string, input: Record<string, unknown> | undefined, cwd?: string, home?: string): string {
  const path = str(input, 'file_path') ?? str(input, 'notebook_path') ?? str(input, 'path')
  let argument: string | undefined
  switch (name) {
    case 'Bash':
      argument = str(input, 'command')
      break
    case 'Grep': case 'Glob': case 'WebSearch': {
      const pattern = str(input, 'pattern') ?? str(input, 'query')
      argument = pattern === undefined ? undefined : `"${pattern}"`
      break
    }
    case 'WebFetch':
      argument = str(input, 'url')
      break
    default: {
      argument = path === undefined ? undefined : displayPath(path, cwd, home)
      argument ??= str(input, 'skill') ?? str(input, 'bash_id') ?? str(input, 'shell_id') ?? str(input, 'task_id')
        ?? str(input, 'query') ?? str(input, 'url') ?? str(input, 'command')
    }
  }
  if (argument === undefined) return name
  return `${name}(${clip(argument.split(/\r?\n/u)[0]!, HEADER_MAX_CHARS)}${argument.includes('\n') ? ' …' : ''})`
}

/** What a settled call left: its result text and how it ended. */
export interface ClaudeToolOutcome {
  readonly text: string
  readonly isError: boolean
  /** The Host closed the call (stop, crash) before Claude answered it. */
  readonly interrupted?: boolean
}

function lines(text: string): string[] {
  const all = text.split(/\r?\n/u)
  while (all.length > 0 && all.at(-1)!.trim() === '') all.pop()
  return all
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

function bashSummary(text: string, isError: boolean): string {
  const all = lines(text)
  // Claude Code starts a failed command's result with "Exit code N".
  const code = isError ? /^Exit code (\d+)/u.exec(all[0] ?? '')?.[1] : '0'
  const output = isError && code !== undefined ? all.slice(1) : all
  const shown = output.filter(line => line.trim() !== '')
  const status = code === undefined ? 'failed' : `exit ${code}`
  if (shown.length === 0) return status
  const more = shown.length > 1 ? ` … +${plural(shown.length - 1, 'line')}` : ''
  return `${status} · ${clip(shown[0]!.trim(), SUMMARY_MAX_CHARS)}${more}`
}

/** Read results come numbered (`   12→text`); a trailing reminder block is not file text. */
function readSummary(text: string): string {
  const numbered = lines(text).filter(line => /^\s*\d+(?:\t|→)/u.test(line)).length
  return `Read ${plural(numbered > 0 ? numbered : lines(text).length, 'line')}`
}

function searchSummary(name: string, text: string): string {
  const first = firstLine(text)
  if (/^(?:Found \d+|No (?:files|matches) found)/u.test(first)) return first
  const found = lines(text).filter(line => line.trim() !== '' && !line.startsWith('(Results are truncated'))
  return name === 'Glob' ? `Found ${plural(found.length, 'file')}` : plural(found.length, 'match', 'matches')
}

function webSearchSummary(text: string): string {
  const links = /Links:\s*(\[[\s\S]*?\])\s*(?:\n|$)/u.exec(text)?.[1]
  if (links !== undefined) {
    try {
      const parsed: unknown = JSON.parse(links)
      if (Array.isArray(parsed)) return plural(parsed.length, 'result')
    } catch {
      // Not JSON: fall back to the first line.
    }
  }
  return clip(firstLine(text), SUMMARY_MAX_CHARS)
}

/** `+a −b` of an Edit, MultiEdit or Write, counted the way the plugin's own
 *  cards count them (conversation-sidecar `lineCount` of each side). */
export function editStats(name: string, input: Record<string, unknown> | undefined): { additions: number; deletions: number } | undefined {
  const diffs = editDiffs(name, input)
  if (diffs === undefined) return undefined
  return {
    additions: diffs.reduce((total, diff) => total + lineCount(diff.newText), 0),
    deletions: diffs.reduce((total, diff) => total + (diff.oldText === null ? 0 : lineCount(diff.oldText)), 0),
  }
}

/** The `⎿` line of a settled call. */
export function claudeToolSummary(name: string, input: Record<string, unknown> | undefined, outcome: ClaudeToolOutcome): string {
  const { text, isError } = outcome
  if (outcome.interrupted === true) return 'interrupted'
  if (name === 'Bash') return bashSummary(text, isError)
  if (isError) return clip(firstLine(text), SUMMARY_MAX_CHARS) || 'failed'
  switch (name) {
    case 'Read': return readSummary(text)
    case 'Edit': case 'MultiEdit': case 'Write': {
      const stats = editStats(name, input)
      if (stats !== undefined) return `+${stats.additions} −${stats.deletions}`
      break
    }
    case 'Grep': case 'Glob': return searchSummary(name, text)
    case 'WebSearch': return webSearchSummary(text)
  }
  return clip(firstLine(text), SUMMARY_MAX_CHARS)
}
