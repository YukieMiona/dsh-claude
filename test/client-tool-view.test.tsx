// @vitest-environment jsdom
/** Claude's native tool rows drawn in Claude Code's terminal form:
 *  `Bash(npm test)`, a dimmed `⎿` result line, the full call on a click. */
import { useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  DiffBlock: ({ diffs }: { diffs: { path: string; oldText: string | null; newText: string }[] }) => (
    <div data-diff="">{diffs.map(diff => `${diff.path}:${diff.oldText ?? ''}=>${diff.newText}`).join('|')}</div>
  ),
  TextShimmer: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  DisclosureRow: () => null,
  MarkdownText: () => null,
  StateDot: () => null,
  IconApiOutlineRegular: () => null,
  IconThinkOutlineRegular: () => null,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { ClaudeToolView } = await import('../src/client/ClaudeToolView.tsx')
const { claudeToolHeader, claudeToolSummary } = await import('../src/client/claude-tool-line.ts')
type ViewProps = import('../src/client/ClaudeToolView.tsx').ClaudeToolViewProps

/** The Host's disclosure hook: folded at first. */
function useDisclosure() {
  const [expanded, setExpanded] = useState(false)
  return { expanded, toggle: () => { setExpanded(value => !value) } }
}

/** The row name the server writes (native-tool-rows.ts `hostToolName`). */
const hostToolName = (name: string): string => `claude:${name}`

function settled(toolName: string, input: unknown, output: string, isError = false): ViewProps {
  return {
    toolName: hostToolName(toolName),
    callId: 'toolu_1',
    cwd: '/repo',
    useDisclosure,
    phase: 'result',
    block: {
      call: { name: hostToolName(toolName), argsRaw: JSON.stringify(input) },
      content: [{ type: 'text', text: output }],
      isError,
    },
    t: key => key,
  }
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => { root?.unmount() })
  host?.remove()
  root = undefined
  host = undefined
})

function render(props: ViewProps): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => { root!.render(<ClaudeToolView {...props} />) })
  return host
}

function open(container: HTMLElement): void {
  const trigger = container.querySelector<HTMLElement>('[role="button"]')
  expect(trigger?.getAttribute('aria-expanded')).toBe('false')
  act(() => { trigger!.click() })
  expect(trigger?.getAttribute('aria-expanded')).toBe('true')
}

describe('Claude tool view', () => {
  it('draws a Bash call as Bash(command) and a ⎿ line, the output only once opened', () => {
    const output = 'PASS test/a.test.ts\nPASS test/b.test.ts\nTests 12 passed'
    const container = render(settled('Bash', { command: 'npm test' }, output))
    const text = container.textContent ?? ''
    expect(text).toContain('Bash(npm test)')
    expect(container.querySelector('[data-claude-tool-summary]')?.textContent).toBe('⎿exit 0 · PASS test/a.test.ts … +2 lines')
    expect(container.querySelector('[data-claude-tool-output]')).toBeNull()
    expect(text).not.toContain('Tests 12 passed')
    open(container)
    expect(container.querySelector('[data-claude-tool-output]')?.textContent).toBe(output)
  })

  it('draws an Edit call as Edit(path) with +a −b, the diff only once opened', () => {
    const input = { file_path: '/repo/src/x.ts', old_string: 'const a = 1', new_string: 'const a = 2\nconst b = 3' }
    const container = render(settled('Edit', input, 'The file /repo/src/x.ts has been updated.'))
    expect(container.textContent).toContain('Edit(src/x.ts)')
    expect(container.querySelector('[data-claude-tool-summary]')?.textContent).toBe('⎿+2 −1')
    expect(container.querySelector('[data-diff]')).toBeNull()
    open(container)
    expect(container.querySelector('[data-diff]')?.textContent).toBe('/repo/src/x.ts:const a = 1=>const a = 2\nconst b = 3')
  })

  it('shows a failed command with its exit code', () => {
    const container = render(settled('Bash', { command: 'false' }, 'Exit code 1\nboom', true))
    expect(container.querySelector('[data-claude-tool]')?.getAttribute('data-state')).toBe('error')
    expect(container.querySelector('[data-claude-tool-summary]')?.textContent).toBe('⎿exit 1 · boom')
  })

  it('draws a running call without a ⎿ line and without a disclosure', () => {
    const container = render({ ...settled('Bash', { command: 'sleep 9' }, ''), phase: 'start', block: { argsRaw: '{"command":"sleep 9"}' } })
    expect(container.textContent).toContain('Bash(sleep 9)')
    expect(container.querySelector('[data-claude-tool-summary]')).toBeNull()
    expect(container.querySelector('[role="button"]')).toBeNull()
  })
})

describe('Claude tool lines', () => {
  it('names the call the way the terminal does', () => {
    expect(claudeToolHeader('Read', { file_path: '/home/u/x.md' }, '/repo', '/home/u')).toBe('Read(~/x.md)')
    expect(claudeToolHeader('Grep', { pattern: 'TODO', path: 'src' })).toBe('Grep("TODO")')
    expect(claudeToolHeader('Glob', { pattern: '**/*.ts' })).toBe('Glob("**/*.ts")')
    expect(claudeToolHeader('Bash', { command: 'a\nb' })).toBe('Bash(a …)')
    expect(claudeToolHeader('ExitPlanMode', {})).toBe('ExitPlanMode')
  })

  it('sums up each kind of result in one line', () => {
    const ok = (text: string) => ({ text, isError: false })
    expect(claudeToolSummary('Read', { file_path: '/a' }, ok('     1→a\n     2→b\n\n<system-reminder>x</system-reminder>'))).toBe('Read 2 lines')
    expect(claudeToolSummary('Write', { file_path: '/a', content: 'x\ny\nz' }, ok('File created'))).toBe('+3 −0')
    expect(claudeToolSummary('MultiEdit', { file_path: '/a', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c\nd', new_string: 'e' }] }, ok(''))).toBe('+2 −3')
    expect(claudeToolSummary('Grep', {}, ok('Found 3 files\na\nb\nc'))).toBe('Found 3 files')
    expect(claudeToolSummary('Grep', {}, ok('a:1:x\nb:2:y'))).toBe('2 matches')
    expect(claudeToolSummary('Glob', {}, ok('a.ts\nb.ts'))).toBe('Found 2 files')
    expect(claudeToolSummary('Glob', {}, ok('No files found'))).toBe('No files found')
    expect(claudeToolSummary('WebSearch', {}, ok('Web search results for query: "x"\n\nLinks: [{"title":"a","url":"u"},{"title":"b","url":"v"}]\n\nmore'))).toBe('2 results')
    expect(claudeToolSummary('Bash', {}, ok(''))).toBe('exit 0')
    expect(claudeToolSummary('Bash', {}, { text: '', isError: true, interrupted: true })).toBe('interrupted')
    expect(claudeToolSummary('mcp__x__y', {}, ok('\nfirst\nsecond'))).toBe('first')
  })
})
