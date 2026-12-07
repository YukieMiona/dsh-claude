import { afterEach, describe, expect, it, vi } from 'vitest'
import { teammateOfTab } from '../src/client/sidebar-tabs.tsx'

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => { values.clear() },
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key) },
    setItem: (key, value) => { values.set(key, value) },
  }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('teammateOfTab', () => {
  it('gives back the teammate a tab showed when a reload restores it without params', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    expect(teammateOfTab('tab-1', 'agent-7')).toBe('agent-7')
    expect(teammateOfTab('tab-1', undefined)).toBe('agent-7')
    expect(teammateOfTab('tab-2', undefined)).toBe('')
    expect(teammateOfTab('tab-1', 'agent-9')).toBe('agent-9')
    expect(teammateOfTab('tab-1', undefined)).toBe('agent-9')
  })
})
