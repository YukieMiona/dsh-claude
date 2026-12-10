import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/preset-route.ts'

function capture(jobs?: { attachController(name: string): () => void }): { ctx: Context; events: () => readonly string[]; registered: () => readonly string[]; provided: () => { name: string; value: unknown } | undefined } {
  const events: string[] = []
  const names: string[] = []
  let service: { name: string; value: unknown } | undefined
  const ctx = {
    on: (event: string) => { events.push(event) },
    effect: (setup: () => unknown) => { setup() },
    // Optional-service inject: the callback runs only when the Host has it.
    inject: (names: readonly string[], setup: (scoped: unknown) => void) => {
      expect(names).toEqual(['jobs'])
      if (jobs !== undefined) setup({ jobs, effect: (run: () => unknown) => { run() } })
    },
    provide: (name: string, value: unknown) => { service = { name, value } },
    tools: {
      // The mirrors come as one included registry that answers by the
      // viewing agent's provider (claude-only-tools.ts).
      include: (registry: { getAll(scope?: unknown): readonly { name: string }[] }) => {
        names.push(...registry.getAll().map(tool => tool.name))
        return () => undefined
      },
    },
  } as unknown as Context
  return { ctx, events: () => events, registered: () => names, provided: () => service }
}

describe('Claude preset route', () => {
  // The Host refuses any route an agent/request listener changes, so a model
  // picked from another provider (oh-my-claude's claude-code) failed every turn.
  it('leaves the request route to the Host selection', () => {
    const captured = capture()
    apply(captured.ctx)
    expect(captured.events()).not.toContain('agent/request')
  })

  it('registers presentation-only tool mirrors into the preset scope', () => {
    const captured = capture()
    apply(captured.ctx)
    expect(captured.registered()).toEqual([
      'Bash', 'PowerShell', 'Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit',
      'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Task', 'ExitPlanMode', 'TodoWrite',
    ])
  })

  it('hides the mirrors from an agent on another provider', () => {
    let included: { getAll(scope?: unknown): readonly unknown[] } | undefined
    const captured = capture()
    ;(captured.ctx as unknown as { tools: { include(registry: typeof included): () => void } }).tools.include = registry => {
      included = registry
      return () => undefined
    }
    apply(captured.ctx)
    const on = (provider: string) => ({ model: { current: () => ({ provider, model: 'm' }) } })
    expect(included?.getAll(on('claude'))).toHaveLength(14)
    expect(included?.getAll(on('magpie-responses'))).toEqual([])
  })

  it('provides only the agent-scope command directory for collision checks', () => {
    const captured = capture()
    apply(captured.ctx)
    const service = captured.provided()
    expect(service?.name).toBe('claudeCommands')
    expect(typeof (service?.value as { list?: unknown }).list).toBe('function')
    expect((service?.value as { register?: unknown }).register).toBeUndefined()
  })

  it('attaches a job controller for its agents when the Host has a job registry', () => {
    const attached: string[] = []
    apply(capture({ attachController: name => { attached.push(name); return () => undefined } }).ctx)
    expect(attached).toEqual(['dsh-claude'])
  })

})
