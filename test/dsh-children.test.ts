import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dshChildren, dshChildrenHook } from '../src/client/dsh-children.ts'

const list = {
  projectionsBySession: {
    lead: { values: { subagentCatalog: [
      { id: 'c-old', mode: 'continuable', label: '审查任务树同步提交', createdAt: 1 },
      { id: 'c-ext', mode: 'external', label: 'outside', createdAt: 2 },
      { id: 'c-new', mode: 'continuable', createdAt: 3 },
      { mode: 'continuable', createdAt: 4 },
    ] } },
  },
  byId: {
    'c-old': { title: 'old', running: false, projectionValues: { subagentTiming: { lastTurnCompleted: true } } },
    'c-new': { title: 'muse-ping', running: false },
  },
}

describe('DSH subagents for the Team tab', () => {
  it('lists the direct local children newest first, by the Host catalog rules', () => {
    // The live status table wins over the list row, as the Host section reads it.
    const statuses = new Map([['c-new', { running: true }]])
    expect(dshChildren(list, statuses, 'lead')).toEqual([
      { id: 'c-new', label: 'muse-ping', status: 'running', mode: 'continuable' },
      { id: 'c-old', label: '审查任务树同步提交', status: 'completed', mode: 'continuable' },
    ])
    expect(dshChildren(list, undefined, 'lead').map(child => child.status)).toEqual(['inactive', 'completed'])
    expect(dshChildren(list, undefined, 'other')).toEqual([])
  })

  it('keeps the list when the status table throws, so the header row does not crash', () => {
    // 2026-12-10: reading the nested service without inject threw inside the
    // slot and the whole header action row disappeared.
    const store = { getSnapshot: () => list, subscribe: () => () => undefined }
    const useChildren = dshChildrenHook(store, () => { throw new Error('cannot get property "uiSession.sessionStatus" without inject') })
    const Probe = () => createElement('span', null, useChildren('lead').map(child => `${child.label}:${child.status}`).join(','))
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>muse-ping:inactive,审查任务树同步提交:completed</span>')
  })
})
