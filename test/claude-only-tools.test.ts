import { describe, expect, it } from 'vitest'
import { ClaudeOnlyToolRegistry, seesClaudeTools } from '../src/claude-only-tools.ts'

const agentOn = (provider: string | undefined) => ({
  model: { current: () => (provider === undefined ? undefined : { provider, model: 'm' }) },
})

describe('ClaudeOnlyToolRegistry', () => {
  it('shows its tools to Claude steps, catalogs and agents with no selection', () => {
    const registry = new ClaudeOnlyToolRegistry<{ name: string }>()
    registry.register({ name: 'bash' })
    expect(registry.getAll().map(tool => tool.name)).toEqual(['bash'])
    expect(registry.getAll(agentOn('claude')).map(tool => tool.name)).toEqual(['bash'])
    expect(registry.get('bash', agentOn('claude:opencode-go'))).toEqual({ name: 'bash' })
    expect(seesClaudeTools(agentOn(undefined))).toBe(true)
  })

  // A non-Claude agent in the Claude preset saw the mirrors and every call failed.
  it('hides them from the steps of another provider, so its own tools resolve', () => {
    const registry = new ClaudeOnlyToolRegistry<{ name: string }>()
    registry.register({ name: 'Read' })
    expect(registry.getAll(agentOn('magpie-responses'))).toEqual([])
    expect(registry.get('Read', agentOn('magpie-responses'))).toBeUndefined()
  })

  it('refuses a second tool of one name and forgets a disposed one', () => {
    const registry = new ClaudeOnlyToolRegistry<{ name: string }>()
    const dispose = registry.register({ name: 'edit' })
    expect(() => registry.register({ name: 'edit' })).toThrow(/already registered/)
    dispose()
    expect(registry.getAll()).toEqual([])
  })
})
