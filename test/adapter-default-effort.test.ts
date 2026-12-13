import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeEffortLevel } from '../src/live-settings.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

async function settingsFile(content: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-claude-effort-'))
  roots.push(root)
  const file = join(root, 'settings.json')
  await writeFile(file, content)
  return file
}

describe('default effort from Claude settings', () => {
  it('reads a valid effortLevel and ignores the rest', async () => {
    expect(claudeEffortLevel(await settingsFile(JSON.stringify({ effortLevel: 'medium' })))).toBe('medium')
    expect(claudeEffortLevel(await settingsFile(JSON.stringify({ effortLevel: 'max' })))).toBeUndefined()
    expect(claudeEffortLevel(await settingsFile(JSON.stringify({ ultracode: true, effortLevel: 'low' })))).toBe('ultracode')
    expect(claudeEffortLevel(await settingsFile(JSON.stringify({ ultracode: false, effortLevel: 'low' })))).toBe('low')
    expect(claudeEffortLevel(await settingsFile('not json'))).toBeUndefined()
    expect(claudeEffortLevel(join(tmpdir(), 'dsh-claude-missing', 'settings.json'))).toBeUndefined()
  })

})
