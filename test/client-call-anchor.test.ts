import { describe, expect, it } from 'vitest'
import type { ClaudeActivityEvent } from '../src/events.ts'
import { anchoredCalls, claudeCallDefinition, itemsForCall, transcriptItemsForStep, withoutAnchored } from '../src/client/conversation-sidecar.ts'

let ordinal = 0
const act = (fields: Partial<ClaudeActivityEvent>): ClaudeActivityEvent =>
  ({ turn: 2, step: 1, ordinal: ordinal++, phase: 'started', ...fields }) as ClaudeActivityEvent

describe('plugin-drawn calls in call order', () => {
  it('anchors a call card at its call record', () => {
    const event = { type: 'plugin:dsh-claude/call', seq: 41, time: 41, data: { turn: 2, step: 1, toolUseId: 'toolu_a' } }
    expect(claudeCallDefinition.match(event as never)).toEqual({ id: 'call:41', role: 'start', exclusive: true })
    expect(claudeCallDefinition.match({ ...event, type: 'plugin:dsh-claude/prose' } as never)).toBeNull()
    const state = claudeCallDefinition.start({} as never, { event } as never)
    // The anchor is fixed at creation; an update leaves it where it is.
    expect(claudeCallDefinition.update({ state } as never, { event } as never)).toBe(state)
    expect(claudeCallDefinition.buildViewNode({ state, key: 'k', id: 'call:41', start: { location: { kind: 'unresolved' } } } as never))
      .toMatchObject({ kind: 'claude-call', anchorSeq: 41, data: { turn: 2, step: 1, toolUseId: 'toolu_a' } })
  })

  it('draws an anchored card at its record only, and the rest in the step group', () => {
    const activities = [
      act({ kind: 'tool-call', toolUseId: 'toolu_a', toolName: 'Agent', anchored: true, detail: '{"description":"scout"}' }),
      act({ kind: 'tool-call', toolUseId: 'toolu_q', toolName: 'AskUserQuestion' }),
      act({ kind: 'tool-call', toolUseId: 'toolu_w', toolName: 'Workflow', anchored: true }),
    ]
    const items = transcriptItemsForStep(activities, 2, 1)
    const anchored = anchoredCalls(activities)
    expect([...anchored]).toEqual(['toolu_a', 'toolu_w'])
    const rest = withoutAnchored(items, anchored)
    expect(rest.flatMap(item => item.kind === 'tools' ? item.tools.map(tool => tool.toolUseId) : [])).toEqual(['toolu_q'])
    expect(itemsForCall(items, 'toolu_w').flatMap(item => item.kind === 'tools' ? item.tools.map(tool => tool.toolUseId) : [])).toEqual(['toolu_w'])
    expect(itemsForCall(items, 'toolu_none')).toEqual([])
    // A step written before call records keeps every card in its group.
    expect(withoutAnchored(items, new Set())).toBe(items)
  })
})
