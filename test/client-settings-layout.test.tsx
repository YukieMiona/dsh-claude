// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en } from '../src/client/locales.ts'
import { SETTING_ROWS } from '../src/client/settings-manifest.ts'

// A settings view built from the manifest: the real reader needs node:fs,
// which this jsdom suite cannot load.
const view = {
  settings: SETTING_ROWS.map(row => {
    const values = row.switchValues !== undefined ? [row.switchValues.on, row.switchValues.off] : Object.keys(row.optionLabels ?? { a: '', b: '' })
    return row.control === 'input'
      ? { key: row.key, kind: 'text', value: '', maxLength: 40, effect: 'immediate' }
      : { key: row.key, kind: 'select', value: values[0], options: values.map(value => ({ value, label: value, source: 'built-in' })), effect: 'immediate' }
  }),
}
const usage = {
  available: true,
  fetchedAt: 1,
  windows: [
    { id: 'five_hour', utilization: 4 },
    { id: 'seven_day', utilization: 45 },
    { id: 'model:fable', label: 'Fable', utilization: 0 },
    { id: 'magpie:deepseek:daily', label: 'DeepSeek daily', utilization: 10 },
  ],
}
const doctor = {
  executable: { status: 'found', path: '/usr/bin/claude', searched: [] },
  version: { status: 'ok', value: '1' },
  authentication: { status: 'signed-in', method: 'oauth_token' },
  handshake: 'ok',
  limits: { idleTimeoutMs: 1, maxProcesses: 1 },
  processes: { count: 0, active: 0 },
}
vi.mock('../src/client/plugin-transport.ts', () => ({
  PluginRequestError: class extends Error {},
  pluginRead: vi.fn(async (path: string) => {
    if (path.endsWith('/settings/global')) return view
    if (path.endsWith('/usage')) return usage
    if (path.endsWith('/doctor')) return doctor
    throw new Error('not in this test')
  }),
  pluginWrite: vi.fn(async () => view),
}))
vi.mock('../src/client/jira-api.ts', () => ({
  loadJiraStatus: vi.fn(async () => ({ connected: false })),
  connectJira: vi.fn(),
  disconnectJira: vi.fn(),
}))

const { ClaudeCodeSettings, SETTINGS_TABS } = await import('../src/client/ClaudeCodeSettings.tsx')

const t = (key: keyof typeof en, params?: Record<string, unknown>): string =>
  Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), en[key] ?? key)

// useSyncExternalStore needs the same snapshot object on every read.
const snapshot = { status: 'ready' as const, value: { keeper: true }, writable: true }
const config = {
  getSnapshot: () => snapshot,
  subscribe: () => () => {},
  set: vi.fn(async () => true),
  unset: vi.fn(async () => true),
}

let root: Root | undefined
let host: HTMLElement | undefined

async function render(layout: 'tabs' | 'scroll'): Promise<HTMLElement> {
  localStorage.setItem('dsh-claude.settings-layout', layout)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root!.render(<ClaudeCodeSettings t={t as never} pluginConfig={config} />) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  return host
}

afterEach(() => {
  act(() => { root?.unmount() })
  host?.remove()
  localStorage.clear()
})

const rowsIn = (element: HTMLElement): string[] => [...element.querySelectorAll('[data-setting]')].map(node => node.getAttribute('data-setting')!)

describe('settings page layouts', () => {
  it('shows every declared setting once across the tabs', async () => {
    const page = await render('tabs')
    const seen: string[] = []
    for (const tab of SETTINGS_TABS) {
      await act(async () => { (page.querySelector(`#dshc-settings-tab-${tab}`) as HTMLElement).click() })
      seen.push(...rowsIn(page))
    }
    expect(seen.sort()).toEqual(SETTING_ROWS.map(row => row.key).sort())
  })

  it('shows every declared setting once on the single page, under one heading per tab', async () => {
    const page = await render('scroll')
    expect(rowsIn(page).sort()).toEqual(SETTING_ROWS.map(row => row.key).sort())
    expect([...page.querySelectorAll('.dsh-claude-clean-section-title')].map(node => node.textContent))
      .toEqual(['Conversation', 'Display', 'Connections', 'Runtime'])
  })

  it('keeps the chosen layout on this device', async () => {
    const page = await render('tabs')
    const onePage = [...page.querySelectorAll('button, [role=radio]')].find(node => node.textContent === 'One page') as HTMLElement
    await act(async () => { onePage.click() })
    expect(localStorage.getItem('dsh-claude.settings-layout')).toBe('scroll')
    expect(page.querySelector('[data-settings-layout]')?.getAttribute('data-settings-layout')).toBe('scroll')
  })

  it('shows Claude\'s quota as one strip with the sign-in state in its label', async () => {
    const page = await render('tabs')
    const group = page.querySelector(`[data-group="${en.planUsage}"]`)!
    expect(group.querySelector('.dsh-claude-clean-label-meta')?.textContent).toBe('signed-in · oauth_token')
    expect([...group.querySelectorAll('[data-quota]')].map(node => node.getAttribute('data-quota'))).toEqual([en.planWindow_five_hour, en.planWindow_seven_day, 'Fable'])
    expect(group.querySelectorAll('.dsh-claude-clean-row')).toHaveLength(0)
  })

  it('puts the reload note on the rows that reload the plugin', async () => {
    const page = await render('scroll')
    const described = [...page.querySelectorAll('.dsh-claude-clean-row')]
      .filter(row => row.querySelector('.dsh-claude-clean-desc')?.textContent === en.reloadsPlugin)
      .map(row => row.querySelector('.dsh-claude-clean-row-title')?.textContent)
    expect(described).toEqual([en.configKeeper, en.configExecutablePath])
  })
})
