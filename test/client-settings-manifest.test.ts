import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readGlobalSettings } from '../src/global-settings.ts'
import { en, zh } from '../src/client/locales.ts'
import { SETTING_ROWS, rowSpec } from '../src/client/settings-manifest.ts'

type View = Awaited<ReturnType<typeof readGlobalSettings>>
let view: View
let folder: string

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'manifest-test-'))
  view = await readGlobalSettings({ paths: { settingsFile: join(folder, 's.json'), outputStylesDir: join(folder, 'styles'), pluginSettingsFile: join(folder, 'p.json') } })
})
afterAll(() => { rmSync(folder, { recursive: true, force: true }) })

describe('settings manifest', () => {
  it('declares every global setting exactly once', () => {
    const declared = SETTING_ROWS.map(row => row.key)
    expect(new Set(declared).size).toBe(declared.length)
    expect([...declared].sort()).toEqual(view.settings.map(setting => setting.key).sort())
  })

  it('matches each control to the kind of its setting', () => {
    for (const row of SETTING_ROWS) {
      const setting = view.settings.find(entry => entry.key === row.key)!
      expect(row.control === 'input', row.key).toBe(setting.kind === 'text')
    }
  })

  it('gives a switch two real values and a segmented control a label for every value', () => {
    for (const row of SETTING_ROWS) {
      const setting = view.settings.find(entry => entry.key === row.key)!
      const values = setting.kind === 'select' ? setting.options.map(option => option.value) : []
      if (row.control === 'switch') {
        expect(row.switchValues, row.key).toBeDefined()
        expect([...values].sort(), row.key).toEqual([row.switchValues!.on, row.switchValues!.off].sort())
      }
      if (row.control === 'segmented') {
        expect(values.length, row.key).toBeGreaterThanOrEqual(2)
        expect(values.length, row.key).toBeLessThanOrEqual(4)
        for (const value of values) expect(row.optionLabels?.[value], `${row.key}:${value}`).toBeDefined()
      }
    }
  })

  it('names real parents, and only parent values that exist', () => {
    for (const row of SETTING_ROWS) {
      if (row.parent === undefined) continue
      const parent = view.settings.find(entry => entry.key === row.parent)
      expect(parent, row.key).toBeDefined()
      const values = parent!.kind === 'select' ? parent!.options.map(option => option.value) : []
      for (const value of row.disabledWhen?.values ?? []) expect(values, row.key).toContain(value)
    }
  })

  it('has copy in both languages', () => {
    for (const row of SETTING_ROWS) {
      for (const key of [row.title, row.description, row.disabledWhen?.note, ...Object.values(row.optionLabels ?? {})]) {
        if (key === null || key === undefined) continue
        expect(zh[key], key).toBeTruthy()
        expect(en[key], key).toBeTruthy()
      }
    }
  })

  it('puts the away recap switch in the conversation view, Beta, without a description', () => {
    expect(rowSpec('awaySummary')).toEqual({ key: 'awaySummary', control: 'switch', group: 'conversationView', title: 'awaySummarySetting', description: null, beta: true, switchValues: { on: 'on', off: 'off' } })
    expect(zh.awaySummarySetting).toBe('离开后回顾')
    expect(en.awaySummarySetting).toBe('Recap after away')
  })

  it('finds a row by key', () => {
    expect(rowSpec('renderer')?.control).toBe('segmented')
    expect(rowSpec('nope')).toBeUndefined()
  })
})
