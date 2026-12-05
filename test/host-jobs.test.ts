import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JobHooks, JobOutcome, JobSpec } from '@deepseek-ai/dsh-jobs'
import { ClaudeHostJobs, HOST_JOB_SETTLE_GRACE_MS, hostJobDetail, hostJobKind, hostJobProgress } from '../src/host-jobs.ts'

interface Started {
  spec: JobSpec
  hooks: JobHooks
  progress: string[]
}

function registry() {
  const started: Started[] = []
  const start = vi.fn((spec: JobSpec) => {
    const progress: string[] = []
    const hooks = spec.run({ id: `claude-${started.length + 1}` as never, append: () => undefined, updateProgress: line => { progress.push(line) } })
    started.push({ spec, hooks, progress })
    return `claude-${started.length}` as never
  })
  return { start, started }
}

const roots: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function outputFile(taskId: string): string {
  const root = join(tmpdir(), `dsh-claude-host-jobs-${randomUUID()}`)
  roots.push(root)
  mkdirSync(join(root, 'tasks'), { recursive: true })
  return join(root, 'tasks', `${taskId}.output`)
}

function read(job: Started, from: number) {
  return job.spec.output![0]!.read(from)
}

describe('ClaudeHostJobs', () => {
  // A Workflow run names no output file while it works; the plugin writes
  // its job log itself, and the CLI's JSON record at the end is not read.
  // Seen live 2026-12-05: task_updated (status) came before task_notification
  // (output file), so the job closed with no output and opened empty.
  it('waits for the notification after a bare status, and reads the file it names', async () => {
    vi.useFakeTimers()
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.started('dsh-1', 'b1', 'bash', 'sleep 45', vi.fn(async () => undefined))
    const job = jobs.started[0]!
    const done = vi.fn((outcome: JobOutcome) => outcome)
    void job.hooks.done.then(done)
    mirror.settleSoon('dsh-1', 'b1', 'killed')
    await vi.advanceTimersByTimeAsync(HOST_JOB_SETTLE_GRACE_MS / 2)
    expect(done).not.toHaveBeenCalled()
    const path = outputFile('b1')
    writeFileSync(path, '[killed]\n')
    mirror.settled('dsh-1', 'b1', 'killed', 'stopped', path)
    await vi.advanceTimersByTimeAsync(HOST_JOB_SETTLE_GRACE_MS)
    expect(done).toHaveBeenCalledTimes(1)
    expect(read(job, 0).text).toBe('[killed]\n')
  })

  it('settles a bare status after the grace period when no notification comes', async () => {
    vi.useFakeTimers()
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.started('dsh-1', 'b2', 'bash', 'true', vi.fn(async () => undefined))
    const done = vi.fn((outcome: JobOutcome) => outcome)
    void jobs.started[0]!.hooks.done.then(done)
    mirror.settleSoon('dsh-1', 'b2', 'failed', 'exit code 2')
    await vi.advanceTimersByTimeAsync(HOST_JOB_SETTLE_GRACE_MS + 10)
    expect(done).toHaveBeenCalledWith({ status: 'failed', detail: 'exit code: 2' })
  })

  it('streams a Workflow log written before and after the job registered, and keeps it at settle', async () => {
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.log('dsh-1', 'wf1', ['● Count / count:a'])
    mirror.started('dsh-1', 'wf1', 'claude', 'review', vi.fn(async () => undefined))
    const job = jobs.started[0]!
    expect(read(job, 0).text).toBe('● Count / count:a\n')
    const first = read(job, 0).nextOffset
    mirror.log('dsh-1', 'wf1', ['✓ Count / count:a', '', '{"total":1}'])
    expect(read(job, first).text).toBe('✓ Count / count:a\n\n{"total":1}\n')
    const record = outputFile('wf1')
    writeFileSync(record, '{"summary":"json record"}')
    mirror.settled('dsh-1', 'wf1', 'completed', 'done', record)
    expect(read(job, 0).text).not.toContain('json record')
  })

  it('registers a detached task under its session and streams the output file named by the tool result', async () => {
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    const path = outputFile('bx48f9')
    writeFileSync(path, 'first line\n')
    // The structured tool_use_result carries no path; the block content does.
    mirror.noteOutput('dsh-1', [
      { stdout: '', stderr: '', backgroundTaskId: 'bx48f9' },
      `Command running in background with ID: bx48f9. Output is being written to: ${path}. You will be notified.`,
    ])
    const stop = vi.fn(async () => undefined)
    mirror.started('dsh-1', 'bx48f9', 'bash', 'sleep 30 && echo done', stop)
    mirror.started('dsh-1', 'bx48f9', 'bash', 'sleep 30 && echo done', stop) // level snapshots repeat; one job

    expect(jobs.start).toHaveBeenCalledTimes(1)
    const job = jobs.started[0]!
    expect(job.spec).toMatchObject({ kind: 'bash', label: 'sleep 30 && echo done', owner: 'dsh-1' })

    const head = read(job, 0)
    expect(head).toMatchObject({ text: 'first line\n', nextOffset: 11, lossy: false, spillPath: path })
    appendFileSync(path, 'second\n')
    expect(read(job, head.nextOffset)).toMatchObject({ text: 'second\n', nextOffset: 18 })

    mirror.progress('dsh-1', 'bx48f9', 'waiting on CI')
    expect(job.progress).toEqual(['waiting on CI'])

    job.hooks.cancel('user')
    expect(stop).toHaveBeenCalledTimes(1)

    mirror.settled('dsh-1', 'bx48f9', 'stopped', 'Background command stopped')
    await expect(job.hooks.done).resolves.toEqual({ status: 'killed' })
  })

  it('falls back to the notification output file when no path was seen while running', async () => {
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.started('dsh-1', 't1', 'subagent', 'deploy', async () => undefined)
    const job = jobs.started[0]!
    expect(read(job, 0)).toEqual({ text: '', nextOffset: 0, lossy: false })

    const path = outputFile('t1')
    writeFileSync(path, 'all of it\n')
    mirror.settled('dsh-1', 't1', 'failed', 'Background command "deploy" failed (exit code 1)', path)
    // The registry drains sources once more before settlement closes the ring.
    expect(read(job, 0)).toMatchObject({ text: 'all of it\n', nextOffset: 10 })
    await expect(job.hooks.done).resolves.toEqual({ status: 'failed', detail: 'exit code: 1' })
  })

  it('settles a task that left the live set unless its notification arrives within the grace period', async () => {
    vi.useFakeTimers()
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.started('dsh-1', 'a', 'subagent', 'a', async () => undefined)
    mirror.started('dsh-1', 'b', 'subagent', 'b', async () => undefined)
    mirror.removed('dsh-1', 'a')
    mirror.removed('dsh-1', 'b')
    mirror.settled('dsh-1', 'b', 'failed', 'exit code 3')
    vi.advanceTimersByTime(HOST_JOB_SETTLE_GRACE_MS)
    await expect(jobs.started[0]!.hooks.done).resolves.toEqual({ status: 'completed' })
    await expect(jobs.started[1]!.hooks.done).resolves.toEqual({ status: 'failed', detail: 'exit code: 3' })
  })

  it('fails the session\'s live jobs when its CLI process is gone', async () => {
    const jobs = registry()
    const mirror = new ClaudeHostJobs(() => jobs, () => undefined)
    mirror.started('dsh-1', 'a', 'subagent', 'a', async () => undefined)
    mirror.started('dsh-2', 'b', 'subagent', 'b', async () => undefined)
    mirror.abandon('dsh-1')
    await expect(jobs.started[0]!.hooks.done).resolves.toEqual({ status: 'failed', detail: 'Claude Code exited' })
    const other = await Promise.race([jobs.started[1]!.hooks.done, Promise.resolve('live' as const)])
    expect(other).toBe('live')
  })

  it('warns once and keeps going when the Host refuses the registration', () => {
    const warnings: string[] = []
    const start = vi.fn((_spec: JobSpec): never => { throw new Error('no attached job controller serves dsh-1') })
    const mirror = new ClaudeHostJobs(() => ({ start }), message => { warnings.push(message) })
    mirror.started('dsh-1', 'a', 'subagent', 'a', async () => undefined)
    mirror.started('dsh-1', 'b', 'subagent', 'b', async () => undefined)
    mirror.progress('dsh-1', 'a', 'ignored')
    mirror.settled('dsh-1', 'a', 'completed')
    expect(start).toHaveBeenCalledTimes(2)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('no attached job controller')
  })

  it('does nothing without a registry', () => {
    const mirror = new ClaudeHostJobs(() => undefined, () => { throw new Error('unexpected') })
    mirror.started('dsh-1', 'a', 'subagent', 'a', async () => undefined)
    mirror.settled('dsh-1', 'a', 'completed')
  })

  it('maps task types onto Host job kinds and composes the progress line', () => {
    expect(['local_bash', 'local_agent', 'in_process_teammate', 'local_workflow', undefined].map(hostJobKind)).toEqual(['bash', 'subagent', 'subagent', 'claude', 'claude'])
    expect(hostJobProgress({ summary: 'Reading the router', lastToolName: 'Read' })).toBe('Reading the router')
    expect(hostJobProgress({ lastToolName: 'Read', usage: { toolUses: 12, totalTokens: 8_120 } })).toBe('Read · 12 tools · 8.1k tok')
    expect(hostJobProgress({ usage: { totalTokens: 640 } })).toBe('640 tok')
    expect(hostJobProgress({})).toBeUndefined()
  })

  it('derives the row detail from the summary', () => {
    expect(hostJobDetail('completed', 'Background command "x" completed (exit code 0)')).toBe('exit code: 0')
    expect(hostJobDetail('completed', 'Agent finished its report')).toBeUndefined()
    expect(hostJobDetail('failed', 'Agent hit an error')).toBe('Agent hit an error')
    expect(hostJobDetail('killed', undefined)).toBeUndefined()
  })
})

// Type-level check: the outcome shape this file asserts on is the registry's.
const _outcome: JobOutcome = { status: 'completed' }
void _outcome
