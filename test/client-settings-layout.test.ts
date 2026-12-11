import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS_UI, SETTINGS_UI_STORAGE_KEY, readSettingsUi, writeLayoutChoice, type LayoutStorage } from '../src/client/settings-layout.ts'

function memory(initial: Record<string, string> = {}): LayoutStorage {
  const data = { ...initial }
  return { getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = value } }
}

const throwing: LayoutStorage = {
  getItem: () => { throw new Error('denied') },
  setItem: () => { throw new Error('denied') },
}

describe('settings layout choice', () => {
  it('defaults to classic when nothing, garbage, a removed prototype or a failing storage is there', () => {
    expect(DEFAULT_SETTINGS_UI).toBe('classic')
    expect(readSettingsUi(undefined)).toBe('classic')
    expect(readSettingsUi(memory())).toBe('classic')
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'fancy' }))).toBe('classic')
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'frequency' }))).toBe('classic')
    expect(readSettingsUi(throwing)).toBe('classic')
  })

  it('reads and writes the clean layout, and survives a storage that refuses', () => {
    const storage = memory()
    writeLayoutChoice(storage, SETTINGS_UI_STORAGE_KEY, 'clean')
    expect(readSettingsUi(storage)).toBe('clean')
    expect(() => { writeLayoutChoice(throwing, SETTINGS_UI_STORAGE_KEY, 'clean') }).not.toThrow()
  })
})
