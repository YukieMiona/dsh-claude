import { useCallback, useMemo, type KeyboardEvent } from 'react'
import { DiffBlock, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import { diffBlockLabels } from './ClaudeActivityNode.tsx'
import { editDiffs } from './conversation-sidecar.ts'
import { claudeToolHeader, claudeToolName, claudeToolSummary, parseToolInput } from './claude-tool-line.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import * as styles from './styles.ts'

type Translate = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string

/** The part of the Host's `tool.call.toolview` owner props this view reads
 *  (dsh-client-ui-tool contract/slots.ts `ToolCallOwnerProps`). */
export interface ClaudeToolViewProps {
  readonly toolName: string
  readonly callId: string
  readonly cwd?: string | undefined
  readonly home?: string | undefined
  /** One initially folded disclosure that the Host resets with the turn. */
  readonly useDisclosure: () => { readonly expanded: boolean; readonly toggle: () => void }
  readonly phase: 'preparing' | 'start' | 'result'
  readonly block: {
    readonly argsRaw?: string
    readonly call?: { readonly name: string; readonly argsRaw: string } | null
    readonly content?: readonly { readonly type: string; readonly text?: string }[]
    readonly isError?: boolean
    readonly error?: { readonly code: string }
  }
  readonly t: Translate
}

function resultText(block: ClaudeToolViewProps['block']): string {
  return (block.content ?? []).flatMap(part => part.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n')
}

/** One Claude tool call as Claude Code's terminal prints it: `Bash(npm test)`
 *  and a dimmed `⎿` result line. The full input and output open on click. */
export function ClaudeToolView({ toolName, cwd, home, useDisclosure, phase, block, t }: ClaudeToolViewProps) {
  const name = claudeToolName(toolName)
  const argsRaw = phase === 'result' ? block.call?.argsRaw : block.argsRaw
  const input = useMemo(() => parseToolInput(argsRaw), [argsRaw])
  const header = phase === 'preparing' ? name : claudeToolHeader(name, input, cwd, home)
  const settled = phase === 'result'
  const output = settled ? resultText(block) : ''
  const interrupted = settled && block.error?.code === 'interrupted'
  const failed = settled && block.isError === true && !interrupted
  const summary = settled ? claudeToolSummary(name, input, { text: output, isError: block.isError === true, interrupted }) : undefined
  const diffs = useMemo(() => editDiffs(name, input), [name, input])
  const { expanded, toggle } = useDisclosure()
  const expandable = settled && (input !== undefined || output !== '')
  const open = expanded && expandable
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggle()
  }, [toggle])
  const disclosure = expandable
    ? { role: 'button', tabIndex: 0, 'aria-expanded': open, onClick: toggle, onKeyDown }
    : {}
  return (
    <div data-claude-tool={name} data-state={settled ? (failed ? 'error' : interrupted ? 'stopped' : 'ok') : 'running'} style={styles.claudeToolView}>
      <div {...disclosure} style={expandable ? styles.claudeToolViewTriggerClickable : styles.claudeToolViewTrigger}>
        <div style={styles.claudeToolViewHead}>
          <span aria-hidden style={failed ? styles.claudeToolViewBulletError : settled ? styles.claudeToolViewBullet : styles.claudeToolViewBulletRunning}>⏺</span>
          <TextShimmer active={!settled}>
            <span style={styles.claudeToolViewHeader}>{header}</span>
          </TextShimmer>
        </div>
        {summary === undefined ? null : (
          <div data-claude-tool-summary="" style={failed ? styles.claudeToolViewSummaryError : styles.claudeToolViewSummary}>
            <span aria-hidden style={styles.claudeToolViewElbow}>⎿</span>
            <span style={styles.claudeToolViewSummaryText}>{summary}</span>
          </div>
        )}
      </div>
      {open ? (
        <div data-claude-tool-body="" style={styles.claudeToolViewBody}>
          {diffs !== undefined && !failed
            ? <DiffBlock diffs={[...diffs]} labels={diffBlockLabels(t)} />
            : input === undefined ? null : <pre style={styles.claudeToolViewPre}>{JSON.stringify(input, null, 2)}</pre>}
          {output === '' ? null : <pre data-claude-tool-output="" style={styles.claudeToolViewPre}>{output}</pre>}
        </div>
      ) : null}
    </div>
  )
}
