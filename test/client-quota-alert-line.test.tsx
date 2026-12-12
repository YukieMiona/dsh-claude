// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { ClaudeQuotaAlert } from '../src/client/ClaudeQuotaAlert.tsx'
import { EMPTY_CLAUDE_PROJECTION, type ClaudeClientProjection } from '../src/client/projection.ts'
import { en, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'
import { setQuotaAlertSettings } from '../src/client/quota-alert.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const t = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name] ?? ''))

let mounted: Root | undefined
afterEach(() => {
  const root = mounted
  mounted = undefined
  if (root !== undefined) act(() => { root.unmount() })
  document.body.replaceChildren()
  setQuotaAlertSettings([])
})

function mount(projection: Partial<ClaudeClientProjection>): HTMLElement {
  const snapshot: ClaudeClientProjection = { ...EMPTY_CLAUDE_PROJECTION, owned: true, ...projection }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted = root
  const useClaudeProjection = <T,>(select: (value: ClaudeClientProjection) => T): T => select(snapshot)
  act(() => { root.render(<ClaudeQuotaAlert t={t} useClaudeProjection={useClaudeProjection as never} />) })
  return host
}

const reading = (utilization: number) => ({
  turn: 1, step: 1, ordinal: 1, kind: 'status' as const, title: 'Claude rate limit status changed',
  detail: JSON.stringify({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization }),
})

describe('composer quota alert', () => {
  it('names the window and what is left once it is under the threshold', () => {
    const host = mount({ activities: [reading(0.93)] })
    expect(host.querySelector('[role="status"]')?.textContent).toBe('All models · weekly quota: 7% left')
  })

  it('stays silent above the threshold, when alerts are off, and outside Claude sessions', () => {
    expect(mount({ activities: [reading(0.5)] }).textContent).toBe('')
    act(() => { setQuotaAlertSettings([{ key: 'quotaAlert', value: 'off' }]) })
    expect(mount({ activities: [reading(0.99)] }).textContent).toBe('')
    act(() => { setQuotaAlertSettings([]) })
    expect(mount({ owned: false, activities: [reading(0.99)] }).textContent).toBe('')
  })
})
