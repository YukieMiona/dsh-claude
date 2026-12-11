// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { applyDisplaySwitches } from '../src/client/display-switches.ts'
import { HIDE_TURN_DURATION_ATTRIBUTE, HIDE_WORKING_DOCK_ATTRIBUTE, HOST_CHROME_CSS } from '../src/client/host-chrome.ts'

describe('applyDisplaySwitches', () => {
  it('hides each switch unless it is set to shown (hidden by default since 2026-12-10)', () => {
    applyDisplaySwitches([{ key: 'turnDuration', kind: 'select', value: 'shown', options: [], effect: 'immediate' }])
    expect(document.body.hasAttribute(HIDE_TURN_DURATION_ATTRIBUTE)).toBe(false)
    expect(document.body.hasAttribute(HIDE_WORKING_DOCK_ATTRIBUTE)).toBe(true)
    applyDisplaySwitches([])
    expect(document.body.hasAttribute(HIDE_TURN_DURATION_ATTRIBUTE)).toBe(true)
    expect(HOST_CHROME_CSS).toContain(`body[${HIDE_TURN_DURATION_ATTRIBUTE}] .dsh-claude-turn-closing{display:none!important}`)
    expect(HOST_CHROME_CSS).toContain(`body[${HIDE_WORKING_DOCK_ATTRIBUTE}] [data-claude-working-dock]{display:none!important}`)
  })
})
