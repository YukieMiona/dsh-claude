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
  it('defaults to clean when nothing, garbage, a removed prototype or a failing storage is there', () => {
    expect(DEFAULT_SETTINGS_UI).toBe('clean')
    expect(readSettingsUi(undefined)).toBe('clean')
    expect(readSettingsUi(memory())).toBe('clean')
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'fancy' }))).toBe('clean')
    expect(readSettingsUi(memory({ [SETTINGS_UI_STORAGE_KEY]: 'frequency' }))).toBe('clean')
    expect(readSettingsUi(throwing)).toBe('clean')
  })

  it('reads and writes the classic rollback, and survives a storage that refuses', () => {
    const storage = memory()
    writeLayoutChoice(storage, SETTINGS_UI_STORAGE_KEY, 'classic')
    expect(readSettingsUi(storage)).toBe('classic')
    expect(() => { writeLayoutChoice(throwing, SETTINGS_UI_STORAGE_KEY, 'classic') }).not.toThrow()
  })
})
