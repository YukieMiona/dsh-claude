import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CALL_RECORD_TYPE, PROSE_RECORD_TYPE, RECAP_RECORD_TYPE } from '../src/constants.ts'
import { claudeRecapDefinition } from '../src/client/conversation-sidecar.ts'
import { ClaudeRecapNode } from '../src/client/ClaudeRecapNode.tsx'
import { en, zh } from '../src/client/locales.ts'

const record = (type: string, seq: number, data: object) => ({ type, seq, time: seq, ignorable: true, data })

describe('claudeRecapDefinition', () => {
  it('claims recap records only and anchors at the record seq', () => {
    const event = record(RECAP_RECORD_TYPE, 12, { text: '测试全部通过。', fromSeq: 3, toSeq: 10, at: 1 })
    expect(claudeRecapDefinition.match(event as never)).toEqual({ id: 'recap:12', role: 'start', exclusive: true })
    expect(claudeRecapDefinition.match(record(PROSE_RECORD_TYPE, 4, { text: 'x' }) as never)).toBeNull()
    expect(claudeRecapDefinition.match(record(CALL_RECORD_TYPE, 5, { turn: 1, step: 0, ordinal: 0 }) as never)).toBeNull()
    expect(claudeRecapDefinition.match({ type: 'assistant/message', seq: 6, time: 6, data: {} } as never)).toBeNull()
    const state = claudeRecapDefinition.start({} as never, { event } as never)
    expect(claudeRecapDefinition.buildViewNode({ state, key: 'k', id: 'recap:12', start: { location: { kind: 'unresolved' } } } as never))
      .toMatchObject({ kind: 'claude-recap', anchorSeq: 12, groupTree: 'turn', data: { text: '测试全部通过。' } })
  })

  it('draws nothing for a blank recap', () => {
    const state = claudeRecapDefinition.start({} as never, { event: record(RECAP_RECORD_TYPE, 3, { text: '  ', fromSeq: 1, toSeq: 2, at: 1 }) } as never)
    expect(claudeRecapDefinition.buildViewNode({ state, key: 'k', id: 'recap:3', start: { location: { kind: 'unresolved' } } } as never)).toBeNull()
  })
})

describe('ClaudeRecapNode', () => {
  it('draws one line: the label and the text, no controls', () => {
    const t = (key: string) => (zh as Record<string, string>)[key] ?? key
    const html = renderToStaticMarkup(createElement(ClaudeRecapNode, { node: { data: { text: '测试全部通过。' } }, t } as never))
    expect(html).toContain('回顾')
    expect(html).toContain('测试全部通过。')
    expect(html).not.toContain('<button')
    expect(zh.recapLabel).toBe('回顾')
    expect(en.recapLabel).toBe('Recap')
  })
})
