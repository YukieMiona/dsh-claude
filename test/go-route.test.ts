import { describe, expect, it } from 'vitest'
import { goRoute } from '../src/go-route.ts'

describe('OpenCode Go route for side tasks', () => {
  it('routes through the magpie gateway with the key file and drops the plan key', () => {
    const route = goRoute('claude-haiku-5-5', { ANTHROPIC_API_KEY: 'plan', PATH: '/bin' }, () => ' k-1 \n')
    expect(route?.model).toBe('opencode-go/claude-haiku-5-5')
    expect(route?.env).toMatchObject({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425', ANTHROPIC_AUTH_TOKEN: 'k-1', ANTHROPIC_SMALL_FAST_MODEL: 'opencode-go/claude-haiku-5-5', PATH: '/bin', OPENVIKING_MEMORY_ENABLED: '0' })
    expect(route?.env.ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('is off when the key cannot be read or is empty', () => {
    expect(goRoute('x', {}, () => { throw new Error('ENOENT') })).toBeUndefined()
    expect(goRoute('x', {}, () => '  ')).toBeUndefined()
  })
})
