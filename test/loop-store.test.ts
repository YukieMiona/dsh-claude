import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LoopStore } from '../src/loop-store.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

async function file(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-claude-loops-'))
  dirs.push(dir)
  return join(dir, 'loops.json')
}

describe('LoopStore', () => {
  it('keeps what a later run must start again, and drops what can no longer fire', async () => {
    const path = await file()
    const now = Date.now()
    const store = new LoopStore({ file: path })
    store.save('a', { command: '/loop check CI', wakeup: { scheduledFor: now + 60_000, prompt: '/loop check CI' }, crons: [] })
    store.save('b', { crons: [['c1', { prompt: 'p', recurring: true, durable: false, expiresAt: now + 60_000 }], ['c2', { prompt: 'old', recurring: true, durable: false, expiresAt: now - 1 }]] })
    store.save('c', { command: '/loop done', crons: [] })
    await store.flushed()

    const loaded = await new LoopStore({ file: path }).load(now)
    expect([...loaded.keys()]).toEqual(['a', 'b'])
    expect(loaded.get('a')?.command).toBe('/loop check CI')
    expect(loaded.get('b')?.crons.map(([id]) => id)).toEqual(['c1'])
  })

  it('removes a session whose loop ended', async () => {
    const path = await file()
    const store = new LoopStore({ file: path })
    store.save('a', { wakeup: { scheduledFor: Date.now() + 60_000, prompt: 'x' }, crons: [] })
    store.save('a', undefined)
    await store.flushed()
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1, loops: {} })
  })

  it('reads a damaged file as empty', async () => {
    const path = await file()
    await writeFile(path, '{not json')
    const warnings: string[] = []
    expect((await new LoopStore({ file: path, logger: { warn: message => { warnings.push(message) } } }).load()).size).toBe(0)
    expect(warnings).toHaveLength(1)
  })
})
