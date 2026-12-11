import { describe, expect, it } from 'vitest'
import { Config, configValue, needsRestart } from '../src/plugin-config.ts'

describe('plugin config', () => {
  it('reads a field the Host wrapped in a volatile reference and a plain one alike', () => {
    let current = 'opus'
    const wrapped = { model: Object.freeze({ get: () => current }) } as unknown as Config
    expect(configValue(wrapped, 'model')).toBe('opus')
    current = 'sonnet'
    expect(configValue(wrapped, 'model')).toBe('sonnet')
    expect(configValue({ model: 'haiku' }, 'model')).toBe('haiku')
    expect(configValue({ dshTools: ['subagent'] }, 'dshTools')).toEqual(['subagent'])
    expect(configValue({}, 'keeper')).toBeUndefined()
  })

  it('restarts only for the fields read at start', () => {
    expect(needsRestart([['gatewayUrl']])).toBe(true)
    expect(needsRestart([['model'], ['keeper']])).toBe(true)
    expect(needsRestart([['model'], ['dshTools'], ['foregroundBashBackgroundMs']])).toBe(false)
    expect(needsRestart([])).toBe(false)
  })

  it('keeps its defaults', () => {
    const parsed = Config({}) as Required<Config>
    expect(configValue(parsed, 'model')).toBe('default')
    expect(configValue(parsed, 'keeper')).toBe(true)
    expect(configValue(parsed, 'dshTools')?.length).toBeGreaterThan(0)
  })
})
