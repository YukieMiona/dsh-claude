import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkflowTranscripts } from '../src/workflow-transcripts.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

async function layout(): Promise<{ root: string; run: string }> {
  const root = join(tmpdir(), `dsh-claude-wf-${randomUUID()}`)
  roots.push(root)
  const run = join(root, 'projects', '-some-project', 'session-1', 'subagents', 'workflows', 'wf_abc')
  await mkdir(run, { recursive: true })
  return { root, run }
}

describe('WorkflowTranscripts', () => {
  it('hands back only the lines added since the last read, and holds a line the CLI has not finished', async () => {
    const { root, run } = await layout()
    const file = join(run, 'agent-a1.jsonl')
    await writeFile(file, `${JSON.stringify({ n: 1 })}\n{"n":`)
    const reader = new WorkflowTranscripts(root)
    expect(await reader.read('session-1', ['a1'])).toEqual(new Map([['a1', [{ n: 1 }]]]))
    expect(await reader.read('session-1', ['a1'])).toEqual(new Map())
    await appendFile(file, `2}\n${JSON.stringify({ n: 3 })}\n`)
    expect(await reader.read('session-1', ['a1'])).toEqual(new Map([['a1', [{ n: 2 }, { n: 3 }]]]))
  })

  it('leaves out an agent whose file is not there yet and finds it on a later read', async () => {
    const { root, run } = await layout()
    const reader = new WorkflowTranscripts(root)
    expect(await reader.read('session-1', ['a2'])).toEqual(new Map())
    expect(await reader.read('other-session', ['a2'])).toEqual(new Map())
    await writeFile(join(run, 'agent-a2.jsonl'), `${JSON.stringify({ n: 1 })}\n`)
    expect(await reader.read('session-1', ['a2'])).toEqual(new Map([['a2', [{ n: 1 }]]]))
  })
})
