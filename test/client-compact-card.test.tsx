// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeActivityEvent } from '../src/events.ts'
import { en, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'
import type { ClaudeClientProjection } from '../src/client/projection.ts'
import { ClaudeCompactCard, compactCardShown, compactedLast, contextPercent, type ContextPressureView } from '../src/client/ClaudeCompactCard.tsx'
import { HOST_CHROME_CSS } from '../src/client/host-chrome.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const t = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''))

const activity = (turn: number, kind: ClaudeActivityEvent['kind']): ClaudeActivityEvent => ({ turn, step: 1, ordinal: 0, kind })

describe('compact card rules', () => {
  it('reads the same percent as the composer ring', () => {
    expect(contextPercent({ pressureTokens: 760, contextWindow: 1000 })).toBe(76)
    expect(contextPercent({ pressureTokens: 100, projectedTokens: 800, contextWindow: 1000 })).toBe(80)
    expect(contextPercent({ pressureTokens: 2000, contextWindow: 1000 })).toBe(100)
    expect(contextPercent({ pressureTokens: 10 })).toBeUndefined()
    expect(contextPercent(undefined)).toBeUndefined()
  })

  it('shows at 75 % and over, idle, not right after a compaction, not dismissed in this step', () => {
    const base = { running: false, compacted: false, dismissedStep: undefined }
    expect(compactCardShown({ ...base, percent: 74 })).toBe(false)
    expect(compactCardShown({ ...base, percent: 75 })).toBe(true)
    expect(compactCardShown({ ...base, percent: 80, running: true })).toBe(false)
    expect(compactCardShown({ ...base, percent: 80, compacted: true })).toBe(false)
    expect(compactCardShown({ ...base, percent: 79, dismissedStep: 7 })).toBe(false)
    expect(compactCardShown({ ...base, percent: 80, dismissedStep: 7 })).toBe(true)
  })

  it('knows when the latest turn compacted', () => {
    expect(compactedLast([activity(1, 'compaction'), activity(2, 'text')])).toBe(false)
    expect(compactedLast([activity(1, 'text'), activity(2, 'compaction')])).toBe(true)
    expect(compactedLast([])).toBe(false)
  })

  it('hides the theme\'s Host compaction button in Claude sessions only', () => {
    expect(HOST_CHROME_CSS).toContain('body[data-dsh-claude-session] .dsh-claude-panel-compact{display:none!important}')
  })

  it('hides the empty answer blocks a settled live block leaves, in Claude sessions only', () => {
    expect(HOST_CHROME_CSS).toContain('body[data-dsh-claude-session] [data-chat-flow-kind="assistant-step"] [data-text-interaction-source]:empty{display:none!important}')
  })

  it('hides claude-style\'s empty context card in Claude sessions only', () => {
    expect(HOST_CHROME_CSS).toContain('body[data-dsh-claude-session] [data-session-panel-section="claude-style-context"]{display:none!important}')
  })
})

describe('compact card', () => {
  let root: Root | undefined
  let host: HTMLElement | undefined
  afterEach(() => {
    act(() => { root?.unmount() })
    host?.remove()
  })

  function mount(options: { percent?: number; running?: boolean; owned?: boolean; compact?: () => Promise<void> }) {
    const projection: ClaudeClientProjection = { schemaVersion: 1, revision: 1, owned: options.owned ?? true, commands: [], activities: [activity(3, 'text')] }
    const pressure: ContextPressureView = { pressureTokens: options.percent ?? 80, contextWindow: 100 }
    const sessions = { byId: { s1: { running: options.running ?? false } } }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => {
      root!.render(<ClaudeCompactCard
        sessionId="s1"
        t={t}
        {...(options.compact === undefined ? {} : { compact: options.compact })}
        useProjection={() => pressure}
        useClaudeProjection={(<T,>(select: (value: ClaudeClientProjection) => T) => select(projection)) as never}
        useSessions={(<T,>(select: (value: typeof sessions) => T) => select(sessions)) as never}
      />)
    })
    return host
  }

  const buttons = (element: HTMLElement) => [...element.querySelectorAll('button')]

  it('shows the percent, Compact and a close button, and sends /compact once', async () => {
    const compact = vi.fn(async () => undefined)
    const element = mount({ percent: 82, compact })
    expect(element.textContent).toBe('Context 82%Compact×')
    // Floats over the foot of the chat: its seat takes no height.
    expect((element.firstElementChild as HTMLElement).style.height).toBe('0px')
    expect(element.querySelector<HTMLElement>('[data-claude-compact-card]')!.style.position).toBe('absolute')
    await act(async () => { buttons(element)[0]!.click(); await Promise.resolve() })
    expect(compact).toHaveBeenCalledTimes(1)
    expect(element.innerHTML).toBe('')
  })

  it('forgets a dismissal when the dock switches to another session', () => {
    const projection: ClaudeClientProjection = { schemaVersion: 1, revision: 1, owned: true, commands: [], activities: [] }
    const sessions = { byId: { s1: { running: false }, s2: { running: false } } }
    const draw = (sessionId: string) => <ClaudeCompactCard sessionId={sessionId} t={t} compact={async () => undefined}
      useProjection={() => ({ pressureTokens: 80, contextWindow: 100 })}
      useClaudeProjection={(<T,>(select: (value: ClaudeClientProjection) => T) => select(projection)) as never}
      useSessions={(<T,>(select: (value: typeof sessions) => T) => select(sessions)) as never} />
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => { root!.render(draw('s1')) })
    act(() => { buttons(host!)[1]!.click() })
    expect(host.innerHTML).toBe('')
    act(() => { root!.render(draw('s2')) })
    expect(host.textContent).toContain('Compact')
  })

  it('comes back when the send fails', async () => {
    const element = mount({ percent: 82, compact: async () => { throw new Error('offline') } })
    await act(async () => { buttons(element)[0]!.click(); await Promise.resolve(); await Promise.resolve() })
    expect(element.textContent).toContain('Compact')
  })

  it('goes away on close', () => {
    const element = mount({ percent: 82, compact: async () => undefined })
    act(() => { buttons(element)[1]!.click() })
    expect(element.innerHTML).toBe('')
  })

  it('draws nothing while a turn runs, under the threshold, or in a session this plugin does not own', () => {
    expect(mount({ percent: 90, running: true, compact: async () => undefined }).innerHTML).toBe('')
    act(() => { root?.unmount() }); host?.remove()
    expect(mount({ percent: 60, compact: async () => undefined }).innerHTML).toBe('')
    act(() => { root?.unmount() }); host?.remove()
    expect(mount({ percent: 90, owned: false, compact: async () => undefined }).innerHTML).toBe('')
  })
})
