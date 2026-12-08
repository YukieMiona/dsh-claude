// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { applyDisplaySwitches } from '../src/client/display-switches.ts'
import { HIDE_TURN_DURATION_ATTRIBUTE, HIDE_WORKING_DOCK_ATTRIBUTE, HOST_CHROME_CSS } from '../src/client/host-chrome.ts'

describe('applyDisplaySwitches', () => {
  it('marks the body for each hidden switch and clears it when shown again', () => {
    applyDisplaySwitches([{ key: 'turnDuration', kind: 'select', value: 'hidden', options: [], effect: 'immediate' }])
    expect(document.body.hasAttribute(HIDE_TURN_DURATION_ATTRIBUTE)).toBe(true)
    expect(document.body.hasAttribute(HIDE_WORKING_DOCK_ATTRIBUTE)).toBe(false)
    applyDisplaySwitches([])
    expect(document.body.hasAttribute(HIDE_TURN_DURATION_ATTRIBUTE)).toBe(false)
    expect(HOST_CHROME_CSS).toContain(`body[${HIDE_TURN_DURATION_ATTRIBUTE}] .dsh-claude-turn-closing{display:none!important}`)
    expect(HOST_CHROME_CSS).toContain(`body[${HIDE_WORKING_DOCK_ATTRIBUTE}] [data-claude-working-dock]{display:none!important}`)
  })
})
