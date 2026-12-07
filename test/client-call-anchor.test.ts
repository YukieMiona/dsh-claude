import { describe, expect, it } from 'vitest'
import type { ClaudeActivityEvent } from '../src/events.ts'
import { anchoredCalls, anchoredRows, claudeCallDefinition, itemsForCall, itemsForRow, transcriptItemsForStep, withoutAnchored } from '../src/client/conversation-sidecar.ts'
import { placeRow, rowIdentity } from '../src/supervisor.ts'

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
      .toMatchObject({ kind: 'claude-call', anchorSeq: 41, groupTree: 'turn', data: { turn: 2, step: 1, toolUseId: 'toolu_a' } })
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

  it('draws a row at its record by the ordinal that first showed it, and not in the step group', () => {
    const event = { type: 'plugin:dsh-claude/call', seq: 50, time: 50, data: { turn: 2, step: 1, ordinal: 4 } }
    const state = claudeCallDefinition.start({} as never, { event } as never)
    expect(claudeCallDefinition.buildViewNode({ state, key: 'k', id: 'call:50', start: { location: { kind: 'unresolved' } } } as never))
      .toMatchObject({ kind: 'claude-call', anchorSeq: 50, data: { turn: 2, step: 1, ordinal: 4 } })
    const base = ordinal
    const activities = [
      act({ kind: 'subagent', taskId: 'bg1', title: 'Run the probe', anchored: true }),
      act({ kind: 'subagent', phase: 'updated', taskId: 'bg1', title: 'Run the probe' }),
      act({ kind: 'warning', title: 'Late warning' }),
    ]
    const items = transcriptItemsForStep(activities, 2, 1, [{ taskId: 'bg1', backgrounded: true } as never])
    const rows = anchoredRows(activities)
    expect([...rows]).toEqual([base])
    expect(itemsForRow(items, base)).toHaveLength(1)
    const rest = withoutAnchored(items, new Set(), rows)
    expect(rest.map(item => item.ordinal)).toEqual([base + 2])
    expect(itemsForRow(items, 999)).toEqual([])
  })

  it('gives one row identity per task, retry run or single warning', () => {
    expect(rowIdentity({ kind: 'subagent', taskId: 't1' } as never, 1, 5)).toBe('1:task:t1')
    expect(rowIdentity({ kind: 'subagent', taskId: 't1', phase: 'updated' } as never, 1, 9)).toBe('1:task:t1')
    expect(rowIdentity({ kind: 'subagent', parentToolUseId: 'a', taskId: 't1' } as never, 1, 5)).toBeUndefined()
    expect(rowIdentity({ kind: 'warning', title: 'Claude API retry' } as never, 1, 5)).toBe('1:retry')
    expect(rowIdentity({ kind: 'warning', title: 'x' } as never, 1, 5)).toBe('1:5')
    expect(rowIdentity({ kind: 'thinking', summary: 'x' } as never, 1, 5)).toBeUndefined()
    expect(rowIdentity({ kind: 'tool-call', toolUseId: 'u' } as never, 1, 5)).toBeUndefined()
  })

  it('keeps the flag on every ping that reuses a placed row ordinal, even when an update came first', () => {
    const placed = new Map<string, number>()
    let records = 0
    const anchor = () => { records += 1; return true }
    // A task that runs on into a new step: its first record there is a ping.
    expect(placeRow(placed, '3:task:T', 12, anchor)).toBe(true)
    expect(placeRow(placed, '3:task:T', 12, anchor)).toBe(true)
    expect(placeRow(placed, '3:task:T', 12, anchor)).toBe(true)
    expect(records).toBe(1)
    // Another record of the same row at a new ordinal is not the placed one.
    expect(placeRow(placed, '3:task:T', 15, anchor)).toBe(false)
    expect(placeRow(placed, undefined, 16, anchor)).toBe(false)
    expect(placeRow(new Map(), 'x', 1, () => false)).toBe(false)
  })
})
