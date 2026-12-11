import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS_UI, FREQUENCY_GROUPS, FUNCTION_GROUPS, SETTINGS_PREVIEW_STORAGE_KEY, SETTINGS_UI_STORAGE_KEY,
  groupSettings, readSettingsPreview, readSettingsUi, writeLayoutChoice, type LayoutStorage,
} from '../src/client/settings-layout.ts'

function memory(initial: Record<string, string> = {}): LayoutStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return { data, getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = value } }
}

const throwing: LayoutStorage = {
  getItem: () => { throw new Error('denied') },
  setItem: () => { throw new Error('denied') },
}

const ALL_KEYS = ['outputStyle', 'permissionSelector', 'permissionMode', 'renderer', 'prose', 'linkedRepositories',
  'turnDuration', 'workingDock', 'worktreeBranchPrefix', 'maxProcesses', 'idleTimeoutMinutes']

describe('settings layout choice', () => {
  it('defaults to classic when nothing, garbage or a failing storage is there', () => {
    expect(DEFAULT_SETTINGS_UI).toBe('classic')
    expect(readSettingsUi(undefined)).toBe('classic')
    expect(readSettingsUi(memory())).toBe('classic')
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'fancy' }))).toBe('classic')
    expect(readSettingsUi(throwing)).toBe('classic')
  })

  it('reads a stored layout and the preview switch', () => {
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'frequency' }))).toBe('frequency')
    expect(readSettingsPreview(memory({ [SETTINGS_PREVIEW_STORAGE_KEY]: 'on' }))).toBe(true)
    expect(readSettingsPreview(memory({ [SETTINGS_PREVIEW_STORAGE_KEY]: 'off' }))).toBe(false)
    expect(readSettingsPreview(throwing)).toBe(false)
  })

  it('writes the choice and survives a storage that refuses', () => {
    const storage = memory()
    writeLayoutChoice(storage, SETTINGS_UI_STORAGE_KEY, 'dsh')
    expect(readSettingsUi(storage)).toBe('dsh')
    expect(() => { writeLayoutChoice(throwing, SETTINGS_UI_STORAGE_KEY, 'dsh') }).not.toThrow()
  })
})

describe('groupSettings', () => {
  const settings = ALL_KEYS.map(key => ({ key }))

  it('places every known setting exactly once in both groupings', () => {
    for (const groups of [FUNCTION_GROUPS, FREQUENCY_GROUPS]) {
      const placed = groupSettings(settings, groups).flatMap(entry => entry.settings.map(setting => setting.key))
      expect([...placed].sort()).toEqual([...ALL_KEYS].sort())
    }
  })

  it('keeps the group order and the key order of the group', () => {
    const grouped = groupSettings([...settings].reverse(), FUNCTION_GROUPS)
    expect(grouped.map(entry => entry.group.id)).toEqual(['session', 'display', 'processes'])
    expect(grouped[0]!.settings.map(setting => setting.key)).toEqual(['permissionMode', 'permissionSelector', 'outputStyle', 'worktreeBranchPrefix'])
  })

  it('puts an unknown setting in the last group and drops empty groups', () => {
    const grouped = groupSettings([{ key: 'renderer' }, { key: 'brandNew' }], FREQUENCY_GROUPS)
    expect(grouped.map(entry => [entry.group.id, entry.settings.map(setting => setting.key)])).toEqual([
      ['everyday', ['renderer']],
      ['advanced', ['brandNew']],
    ])
    expect(groupSettings([{ key: 'maxProcesses' }], FUNCTION_GROUPS).map(entry => entry.group.id)).toEqual(['processes'])
  })

  it('folds only the advanced group', () => {
    expect(FREQUENCY_GROUPS.filter(group => group.folded === true).map(group => group.id)).toEqual(['advanced'])
    expect(FUNCTION_GROUPS.some(group => group.folded === true)).toBe(false)
  })
})
