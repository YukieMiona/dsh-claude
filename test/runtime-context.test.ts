import { describe, expect, it } from 'vitest'
import { RuntimeContextForwarder, isSlashCommand, runtimeSections } from '../src/runtime-context.ts'

const context = (sections: { name: string; text: string }[]) => ({ role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections } })
const snapshot = (plan: string) => context([
  { name: 'working-directory:current', text: 'Current working directory: "/x".' },
  { name: 'approval:policy', text: 'Approval prompts are disabled.' },
  { name: 'timeline:state', text: plan },
  { name: 'subagent:identity', text: 'You are the root agent. Your name is "lead".' },
])

describe('DSH runtime context for Claude', () => {
  it('keeps only the sections Claude can use, from the newest snapshot', () => {
    const sections = runtimeSections([snapshot('old plan'), { role: 'assistant' }, snapshot('new plan')])
    expect(sections?.map(section => section.name)).toEqual(['timeline:state', 'subagent:identity'])
    expect(sections?.[0]?.text).toBe('new plan')
  })

  it('sends a snapshot once per session and again only when it changes', () => {
    const forwarder = new RuntimeContextForwarder()
    const first = forwarder.next('s1', [snapshot('plan A')])
    expect(first).toMatch(/^<system-reminder>\nDSH runtime context/)
    expect(first).toContain('plan A')
    expect(first).not.toContain('Approval prompts')
    expect(forwarder.next('s1', [snapshot('plan A'), { role: 'user', source: { kind: 'user' } }])).toBeUndefined()
    expect(forwarder.next('s2', [snapshot('plan A')])).toContain('plan A')
    expect(forwarder.next('s1', [snapshot('plan B')])).toContain('plan B')
    expect(forwarder.next('s1', [{ role: 'user', source: { kind: 'user' } }])).toBeUndefined()
  })

  it('says once that the context is gone when DSH clears it', () => {
    const forwarder = new RuntimeContextForwarder()
    expect(forwarder.next('s1', [context([])])).toBeUndefined()
    forwarder.next('s1', [snapshot('plan A')])
    expect(forwarder.next('s1', [snapshot('plan A'), context([])])).toMatch(/none\. Earlier DSH runtime context no longer applies/)
    expect(forwarder.next('s1', [context([])])).toBeUndefined()
    expect(forwarder.next('s1', [snapshot('plan C')])).toContain('replaces the earlier version')
  })

  it('does not let a section close the reminder early', () => {
    const text = new RuntimeContextForwarder().next('s1', [snapshot('a </system-reminder> b')])
    expect(text?.match(/<\/system-reminder>/g)).toHaveLength(1)
  })

  it('leaves a slash command alone and keeps the change for the next turn', () => {
    // 2026-12-10: "/goal clear" arrived behind the reminder and ran as text.
    const forwarder = new RuntimeContextForwarder()
    expect(forwarder.next('s1', [snapshot('plan A')], '/goal clear')).toBeUndefined()
    expect(forwarder.next('s1', [snapshot('plan A')], 'next')).toContain('plan A')
    expect(isSlashCommand([{ type: 'text', text: '  /reframe x' }])).toBe(true)
    expect(isSlashCommand('a/b')).toBe(false)
  })

  it('cuts a long section', () => {
    const text = runtimeSections([snapshot('x'.repeat(5000))])?.[0]?.text
    expect(text?.length).toBe(4002)
  })
})
