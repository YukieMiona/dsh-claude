import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import { isClaudeProvider } from '../src/constants.ts'
import {
  canonicalClaudeSelection,
  claudeLineupProviders,
  claudeModelUpstream,
  claudeModelsOf,
  familyOrder,
  claudeProviderName,
  claudeProviderRoutes,
  latestClaudeModels,
  onClaudeLineup,
  recordClaudeModels,
  recordGatewayModels,
  resetClaudeModels,
  setClaudeProviderRoutes,
} from '../src/model-catalog.ts'
import { initialClaudeProviderRoutes, syncClaudeProviderRoutes } from '../src/provider-routes.ts'

const row = (value: string, displayName: string): ModelInfo => ({ value, displayName, description: 'via magpie' }) as ModelInfo

/** The shape a gateway in front of Claude Code reports, next to the CLI's own rows. */
const GATEWAY = [
  row('default', 'Default (recommended)'),
  row('opus', 'Opus'),
  row('auto/claude-fable-5-2[1m]', 'Claude Fable 5.2 · routing group'),
  row('opencode-go/step-5[1m]', 'Step 5 · OpenCode Go'),
  row('opencode-go/big-pickle', 'Big Pickle · OpenCode Go'),
  row('codex/gpt-6-astra', 'GPT-6-Astra · ChatGPT'),
  row('claude/claude-opus-5-5[1m]', 'Claude Opus 5.5 · Claude Code'),
  row('claude-haiku-5-5', 'Claude Haiku 5.5 · Claude Code'),
]
const NATIVE = [row('default', 'Default (recommended)'), row('opus', 'Opus'), row('claude-fable-5-2[1m]', 'Fable')]

afterEach(() => { resetClaudeModels() })

describe('a lineup from the CLI and a gateway', () => {
  it('adds the gateway rows after the CLI reported its own, and keeps the CLI row of the same id', () => {
    const seen = vi.fn()
    const dispose = onClaudeLineup(seen)
    recordGatewayModels([row('opencode-go/step-5[1m]', 'Step 5 · OpenCode Go'), row('opus', 'Opus via gateway')])
    // Before the CLI answers, the selector shows the seed alone.
    expect(latestClaudeModels().map(model => model.value)).not.toContain('opencode-go/step-5[1m]')
    recordClaudeModels([row('default', 'Default (recommended)'), row('opus', 'Opus')])
    expect(latestClaudeModels().map(model => [model.value, model.name]).slice(0, 3)).toEqual([
      ['default', 'Default (recommended)'], ['opus', 'Opus'], ['opencode-go/step-5[1m]', 'Step 5 · OpenCode Go'],
    ])
    expect(claudeLineupProviders()).toEqual(['claude', 'claude:opencode-go'])
    // A subscription id saved from magpie's picker maps to the direct row.
    expect(canonicalClaudeSelection({ provider: 'claude', model: 'claude/opus' })).toEqual({ provider: 'claude', model: 'opus' })
    // A gateway list without the upstream takes its rows away again.
    recordGatewayModels([])
    expect(claudeLineupProviders()).toEqual(['claude'])
    // Told twice: the gateway list that came before the CLI announced nothing.
    expect(seen).toHaveBeenCalledTimes(2)
    dispose()
  })
})

describe('the provider predicate', () => {
  it('accepts claude and every id that starts with claude:', () => {
    expect(['claude', 'claude:opencode-go', 'claude:codex'].every(isClaudeProvider)).toBe(true)
    expect(['claudette', 'claude-code', 'deepseek-official', '', 'Claude', undefined, 7].some(isClaudeProvider)).toBe(false)
  })
})

describe('the upstream of a lineup row', () => {
  it('reads the route from the id and the heading from the label', () => {
    expect(claudeModelUpstream('opencode-go/step-5[1m]', 'Step 5 · OpenCode Go')).toEqual({ provider: 'claude:opencode-go', name: 'OpenCode Go' })
    expect(claudeModelUpstream('auto/claude-fable-5-2[1m]', 'Claude Fable 5.2 · routing group')).toEqual({ provider: 'claude:auto', name: 'routing group' })
    // An upstream nobody listed here gets its route the same way.
    expect(claudeModelUpstream('newcomer/model-x', 'Model X · Newcomer')).toEqual({ provider: 'claude:newcomer', name: 'Newcomer' })
    expect(claudeModelUpstream('newcomer/model-x', 'model-x')).toEqual({ provider: 'claude:newcomer', name: 'newcomer' })
  })

  it('leaves a row under claude when it names no upstream', () => {
    expect(claudeModelUpstream('opus[1m]', 'Opus (1M context)')).toBeUndefined()
    expect(claudeModelUpstream('claude-haiku-5-5', 'Claude Haiku 5.5 · Claude Code')).toBeUndefined()
    // A heading "Claude Code · Claude Code" would repeat the provider's own.
    expect(claudeModelUpstream('claude/claude-opus-5-5[1m]', 'Claude Opus 5.5 · Claude Code')).toBeUndefined()
    expect(claudeModelUpstream('/model', 'Odd')).toBeUndefined()
    expect(claudeModelUpstream('a b/model', 'Odd · Thing')).toBeUndefined()
  })
})

describe('provider routes of a lineup', () => {
  it('asks for one route when no row names an upstream', () => {
    recordClaudeModels(NATIVE)
    expect(claudeLineupProviders()).toEqual(['claude'])
    const replace = vi.fn()
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(replace).not.toHaveBeenCalled()
    expect(claudeProviderRoutes()).toEqual(['claude'])
    // The same rows, one family's rows together.
    expect(claudeModelsOf('claude').map(model => model.id)).toEqual(familyOrder(latestClaudeModels()).map(model => model.id))
  })

  it('asks for one route per upstream, in lineup order', () => {
    recordClaudeModels(GATEWAY)
    expect(claudeLineupProviders()).toEqual(['claude', 'claude:auto', 'claude:opencode-go', 'claude:codex'])
  })

  it('registers the upstream routes through the registration handle and lists each row once', () => {
    recordClaudeModels(GATEWAY)
    const names: Record<string, string> = {}
    // The Host names each route while it validates the new set.
    const replace = vi.fn((providers: string[]) => { for (const provider of providers) names[provider] = claudeProviderName(provider) })
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(replace).toHaveBeenCalledWith(['claude', 'claude:auto', 'claude:opencode-go', 'claude:codex'])
    expect(names).toEqual({
      'claude': 'Claude Code',
      'claude:auto': 'Claude Code · routing group',
      'claude:opencode-go': 'Claude Code · OpenCode Go',
      'claude:codex': 'Claude Code · ChatGPT',
    })
    expect(claudeModelsOf('claude').map(model => model.id)).toEqual([
      'default', 'opus', 'opus[1m]', 'claude/claude-opus-5-5[1m]', 'claude-haiku-5-5', 'haiku', 'fable', 'sonnet',
    ])
    expect(claudeModelsOf('claude:opencode-go').map(model => [model.id, model.name])).toEqual([
      ['opencode-go/step-5[1m]', 'Step 5'],
      ['opencode-go/big-pickle', 'Big Pickle'],
    ])
    const listed = claudeProviderRoutes().flatMap(provider => claudeModelsOf(provider).map(model => model.id))
    expect([...listed].sort()).toEqual(latestClaudeModels().map(model => model.id).sort())
    // A second lineup with the same upstreams changes nothing.
    recordClaudeModels(GATEWAY)
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it('tells two rows of one name apart by what differs, and by id only when that is not enough', () => {
    recordClaudeModels([row('default', 'Default (recommended)'), row('fable[1m]', 'Fable'), row('fable', 'Fable'), row('sonnet', 'Fable'), row('opus[1m]', 'Opus (1M context)')])
    const names = claudeModelsOf('claude').map(model => model.name)
    // `fable[1m]` says what it is; `fable` and `sonnet` still share "Fable", so they show their ids.
    expect(names.filter(name => name.startsWith('Fable'))).toEqual(['Fable (1M context)', 'Fable (fable)', 'Fable (sonnet)'])
    expect(new Set(names).size).toBe(names.length)
  })

  it('keeps a route the next lineup no longer lists', () => {
    recordClaudeModels(GATEWAY)
    const replace = vi.fn()
    syncClaudeProviderRoutes({ replace }, () => undefined)
    recordClaudeModels(NATIVE)
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(replace).toHaveBeenCalledTimes(1)
    expect(claudeProviderRoutes()).toContain('claude:opencode-go')
    expect(claudeModelsOf('claude:opencode-go')).toEqual([])
    expect(claudeProviderName('claude:opencode-go')).toBe('Claude Code · opencode-go')
  })

  it('keeps one provider on a Host whose handle cannot replace routes', () => {
    recordClaudeModels(GATEWAY)
    syncClaudeProviderRoutes({}, () => undefined)
    expect(claudeProviderRoutes()).toEqual(['claude'])
    expect(claudeModelsOf('claude').map(model => model.name)).toContain('Step 5 · OpenCode Go')
  })

  it('keeps one provider and reports it when the Host refuses the routes', () => {
    recordClaudeModels(GATEWAY)
    const warn = vi.fn()
    syncClaudeProviderRoutes({ replace: () => { throw new Error('an adapter for provider "claude:codex" is already registered') } }, warn)
    expect(claudeProviderRoutes()).toEqual(['claude'])
    expect(claudeModelsOf('claude')).toHaveLength(latestClaudeModels().length)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('claude:codex'))
  })

  it('registers the upstream route of the profile default before the lineup is known', () => {
    expect(initialClaudeProviderRoutes('claude:opencode-go')).toEqual(['claude', 'claude:opencode-go'])
    expect(initialClaudeProviderRoutes('claude:')).toEqual(['claude'])
    expect(initialClaudeProviderRoutes('claude')).toEqual(['claude'])
  })

  it('gives the Host the lineup name of a route that was registered before the lineup', () => {
    initialClaudeProviderRoutes('claude:opencode-go')
    expect(claudeProviderName('claude:opencode-go')).toBe('Claude Code · opencode-go')
    // The only upstream is the one already registered: no route is new.
    recordClaudeModels([row('default', 'Default (recommended)'), row('opencode-go/step-5[1m]', 'Step 5 · OpenCode Go')])
    const names: Record<string, string> = {}
    const replace = vi.fn((providers: string[]) => { for (const provider of providers) names[provider] = claudeProviderName(provider) })
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(names['claude:opencode-go']).toBe('Claude Code · OpenCode Go')
    syncClaudeProviderRoutes({ replace }, () => undefined)
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it('keeps claude/ rows under claude, drops the repeated heading and tells same-named rows apart', () => {
    // Seen live 2026-12-03 behind a gateway that points two aliases at one model.
    recordClaudeModels([
      row('default', 'Default (recommended)'),
      row('fable', 'Fable 5.2'),
      row('sonnet', 'Fable 5.2'),
      row('claude/claude-fable-5-2', 'Fable 5.2'),
      row('claude/claude-opus-5-5[1m]', 'Claude Opus 5.5 · Claude Code'),
    ])
    expect(claudeLineupProviders()).toEqual(['claude'])
    expect(claudeModelsOf('claude').map(model => model.name).slice(0, 5)).toEqual([
      'Default (recommended)', 'Fable 5.2 (fable)', 'Fable 5.2 (sonnet)', 'Fable 5.2 (claude/claude-fable-5-2)', 'Claude Opus 5.5',
    ])
  })

  it('tells a listener about each recorded lineup until it is disposed', () => {
    const listener = vi.fn()
    const dispose = onClaudeLineup(listener)
    recordClaudeModels(GATEWAY)
    dispose()
    recordClaudeModels(NATIVE)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('a selection saved before the routes were split', () => {
  it('moves to the route that lists its model once that route is registered', () => {
    recordClaudeModels(GATEWAY)
    const saved = { provider: 'claude', model: 'opencode-go/step-5[1m]', reasoningEffort: 'high' }
    expect(canonicalClaudeSelection(saved)).toEqual(saved)
    setClaudeProviderRoutes(['claude', 'claude:opencode-go'])
    expect(canonicalClaudeSelection(saved)).toEqual({ provider: 'claude:opencode-go', model: 'opencode-go/step-5[1m]', reasoningEffort: 'high' })
  })

  it('keeps a stable alias under claude and a model the lineup does not cover where it is', () => {
    recordClaudeModels(GATEWAY)
    setClaudeProviderRoutes(['claude', 'claude:opencode-go'])
    expect(canonicalClaudeSelection({ provider: 'claude', model: 'fable' })).toEqual({ provider: 'claude', model: 'fable' })
    expect(canonicalClaudeSelection({ provider: 'claude:opencode-go', model: 'opus' })).toEqual({ provider: 'claude', model: 'opus' })
    const gone = { provider: 'claude:opencode-go', model: 'opencode-go/retired' }
    expect(canonicalClaudeSelection(gone)).toBe(gone)
  })
})
