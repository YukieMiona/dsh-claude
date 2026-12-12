import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { durationLabel, isPlanUsageReport } from '../src/client/ClaudeCodeSettings.tsx'
import { CleanMeter } from '../src/client/SettingsClean.tsx'

describe('durationLabel', () => {
  it('drops to minutes under an hour and clamps a passed deadline', () => {
    expect(durationLabel(45 * 60_000)).toBe('45m')
    expect(durationLabel(-90 * 60_000)).toBe('0m')
    expect(durationLabel(2 * 3_600_000 + 14 * 60_000)).toBe('2h 14m')
    expect(durationLabel(3 * 3_600_000)).toBe('3h')
    expect(durationLabel(50 * 3_600_000)).toBe('2d')
  })
})

describe('isPlanUsageReport', () => {
  it('accepts the server shape and rejects everything else', () => {
    expect(isPlanUsageReport({ available: true, windows: [{ id: 'five_hour' }], fetchedAt: 1 })).toBe(true)
    expect(isPlanUsageReport({ available: true, windows: [{}], fetchedAt: 1 })).toBe(false)
    expect(isPlanUsageReport({ available: true, fetchedAt: 1 })).toBe(false)
    expect(isPlanUsageReport(null)).toBe(false)
    expect(isPlanUsageReport([])).toBe(false)
  })
})

describe('CleanMeter', () => {
  const render = (used: number | undefined): string => renderToStaticMarkup(<CleanMeter label="OpenCode Go · 5 hours" used={used} text="x" />)

  it('draws the bar to the utilization and clamps it', () => {
    expect(render(41.6)).toContain('width:41.6%')
    expect(render(140)).toContain('width:100%')
    expect(render(undefined)).toContain('width:0%')
  })

  it('names the progress bar after its window', () => {
    expect(render(10)).toContain('role="progressbar" aria-label="OpenCode Go · 5 hours"')
  })

  it('escalates the level as a window fills', () => {
    expect(render(50)).toContain('data-level="ok"')
    expect(render(80)).toContain('data-level="warn"')
    expect(render(95)).toContain('data-level="high"')
  })
})

describe('isClaudeWindow', () => {
  it('keeps Claude windows on top and moves other gateway providers down', async () => {
    const { isClaudeWindow } = await import('../src/client/ClaudeCodeSettings.tsx')
    expect(isClaudeWindow({ id: 'five_hour' })).toBe(true)
    expect(isClaudeWindow({ id: 'model:Fable', label: 'Fable' })).toBe(true)
    expect(isClaudeWindow({ id: 'magpie:claude:7 days · Fable', label: 'Fable' })).toBe(true)
    expect(isClaudeWindow({ id: 'magpie:opencode-go:5 hours', label: 'OpenCode Go · 5 hours' })).toBe(false)
  })
})
