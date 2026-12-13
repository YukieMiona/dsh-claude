import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Options, Query, SDKMessage, SDKUserMessage, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { AsyncQueue } from '../src/async-queue.ts'
import { ClaudeCodeAdapter } from '../src/adapter.ts'
import { CLAUDE_CODE_PRESET_ID } from '../src/constants.ts'
import type { ReviewComment } from '../src/review-comments.ts'
import { readKeeperInfo } from '../src/keeper-client.ts'
import { detachedKeepers, KeeperClaudeProcess } from '../src/keeper-spawn.ts'
import { ClaudeSidecarRepository } from '../src/sidecar.ts'
import { ALREADY_SENT_TO_CLAUDE } from '../src/turn-labels.ts'
import { ClaudeSupervisor, MAX_STEERED_PROMPTS_PER_TURN, type ClaudeQueryFactory, type ClaudeTurnStreamEvent } from '../src/supervisor.ts'

const KEEPER = join(import.meta.dirname, '..', 'src', 'keeper.ts')

/** Stands in for the CLI behind the keeper; the SDK side is FakeQuery. */
const FAKE_CLAUDE = `
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', () => {})
rl.on('close', () => process.exit(0))
process.on('SIGTERM', () => process.exit(143))
`

class FakeQuery extends AsyncQueue<SDKMessage> {
  readonly sent: SDKUserMessage[] = []
  readonly interrupt = vi.fn(async () => ({ still_queued: [] }))
  readonly setPermissionMode = vi.fn(async () => undefined)
  readonly initializationResult = vi.fn(async () => ({
    commands: [], agents: [], output_style: 'default', available_output_styles: [], models: [], account: {},
  }))
  readonly supportedCommands = vi.fn(async () => [])
  readonly getContextUsage = vi.fn(async () => ({ rawMaxTokens: 200_000, maxTokens: 200_000, model: 'claude-test' }))
  readonly process: KeeperClaudeProcess

  constructor(input: AsyncIterable<SDKUserMessage>, readonly options: Options, script: string) {
    super()
    // What the SDK does first: start the CLI through the plugin's spawner.
    this.process = options.spawnClaudeCodeProcess!({
      command: process.execPath, args: [script], cwd: '/', env: { PATH: process.env.PATH ?? '' }, signal: new AbortController().signal,
    } as SpawnOptions) as KeeperClaudeProcess
    void (async () => { for await (const message of input) this.sent.push(message) })()
  }

  // The SDK closes the CLI's stdin when the query closes.
  override close(): void {
    this.process.stdin.end()
    super.close()
  }
}

const roots: string[] = []
const supervisors: ClaudeSupervisor[] = []

afterEach(async () => {
  for (const supervisor of supervisors.splice(0)) await supervisor.dispose()
  // A detached keeper outlives its supervisor: end it through its scope-less pid.
  for (const root of roots.splice(0)) {
    for (const { dir } of detachedKeepers(join(root, 'keepers'))) {
      const info = readKeeperInfo(dir)
      if (info !== undefined) {
        try {
          process.kill(info.claudePid!, 'SIGKILL')
          process.kill(info.pid, 'SIGKILL')
        } catch {
          // Already gone.
        }
      }
    }
    rmSync(root, { recursive: true, force: true })
  }
})

function harness(root: string, hostStopping = false, status: 'idle' | 'running' = 'idle', hooks: { onQuery?: (query: FakeQuery) => void } = {}) {
  const script = join(root, 'fake-claude.cjs')
  writeFileSync(script, FAKE_CLAUDE)
  const queries: FakeQuery[] = []
  const create: ClaudeQueryFactory = ({ prompt, options }) => {
    const fake = new FakeQuery(prompt as AsyncIterable<SDKUserMessage>, options, script)
    queries.push(fake)
    hooks.onQuery?.(fake)
    return fake as unknown as Query
  }
  const followups: Array<{ id: string; text: string }> = []
  const agent = {
    id: 'kept-session',
    status,
    inbox: { remove: vi.fn((_id: string) => true) },
    session: {
      header: { cwd: '/workspace' },
      snapshotEvents: () => Object.freeze([{ type: 'turn/start', data: { turn: 1 }, seq: 0, time: 1 }, { type: 'step/start', data: { turn: 1, step: 1 }, seq: 1, time: 2 }]),
      append: async (type: string, data: unknown) => ({ type, data, seq: 2, time: Date.now() }),
    },
    ctx: { tools: { register: () => () => undefined } },
    followup: vi.fn((message: { id: string; content: Array<{ text: string }> }) => {
      followups.push({ id: message.id, text: message.content[0]!.text })
    }),
  } as unknown as Agent
  const warnings: string[] = []
  const supervisor = new ClaudeSupervisor({
    runtime: { spawn: () => { throw new Error('the keeper path must not use the Host runtime') } },
    approval: { request: async () => 'allowed-once' },
    userQuestions: { ask: async () => ({ answers: [] }) },
    config: {
      executablePath: process.execPath, idleTimeoutMs: 60_000, maxProcesses: 4, defaultModel: 'default', renderMode: 'plugin',
      keeper: () => ({ root: join(root, 'keepers'), entry: KEEPER, scope: false }),
    },
    queryFactory: create,
    sidecar: new ClaudeSidecarRepository({ root: join(root, 'sidecar') }),
    resolveAgent: id => (id === 'kept-session' ? agent : undefined),
    hostStopping: () => hostStopping,
    logger: { warn: message => { warnings.push(message) } },
  })
  supervisors.push(supervisor)
  return { supervisor, queries, agent, followups, warnings }
}

function fixtureRoot(): string {
  // Short: the keeper's socket path must stay under the unix limit.
  const root = join(tmpdir(), `dshc-a-${randomUUID().slice(0, 8)}`)
  mkdirSync(root, { mode: 0o700 })
  roots.push(root)
  mkdirSync(join(root, 'keepers'), { mode: 0o700 })
  return root
}

const until = async (check: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

const init = { type: 'system', subtype: 'init', session_id: 'claude-1', claude_code_version: '2.1.337', cwd: '/workspace', capabilities: ['msg_lifecycle_v1'] } as unknown as SDKMessage
const result = (text: string, promptUuid: string) => ({
  type: 'result', subtype: 'success', session_id: 'claude-1', result: text, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, user_message_uuid: promptUuid,
}) as unknown as SDKMessage

/** The Host's auto-resume as the adapter hands it over. */
const autoResumeInputs = {
  parts: [{ id: 'resume-1', autoResume: true as const, prompt: 'Continue from where you left off.' }],
  compose: (parts: readonly { prompt: SDKUserMessage['message']['content'] }[]) => parts[0]!.prompt,
}

async function drain(stream: AsyncIterable<ClaudeTurnStreamEvent>): Promise<ClaudeTurnStreamEvent[]> {
  const events: ClaudeTurnStreamEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

describe('Claude across a Host restart', { timeout: 20_000 }, () => {
  it('leaves a mid-turn Claude running on unload and records the turn for the next Host', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    const kept = first.queries[0]!.process
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    expect(kept.detached).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 300))
    const left = detachedKeepers(join(root, 'keepers'))
    expect(left).toHaveLength(1)
    expect(left[0]!.record).toMatchObject({ sessionId: 'kept-session', model: 'default', midTurn: true })
    expect(left[0]!.record.promptUuids).toContain(promptUuid)
    expect(readKeeperInfo(left[0]!.dir)).toMatchObject({ exit: null })
  })

  it('marks only a running turn in a live keeper as kept, for the idle restart', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    expect(first.supervisor.snapshots()[0]).toMatchObject({ state: 'running', keptTurn: true })
    first.queries[0]!.push(result('done', first.queries[0]!.sent[0]!.uuid!))
    await drain(await turn)
    // The keeper stays up while idle; a later turn of another agent in this
    // session must not count as held by it.
    expect(first.supervisor.snapshots()[0]!.keptTurn).toBeUndefined()
    await first.supervisor.disposeSession('kept-session')
  })

  it('ends Claude on any other end, such as a session reset', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const kept = first.queries[0]!.process
    await first.supervisor.disposeSession('kept-session')
    await drain(await turn).catch(() => undefined)
    await kept.waitForExit(AbortSignal.timeout(8_000))
    expect(kept.detached).toBe(false)
    // Ended by SIGTERM: exit 143 once the stand-in set its handler, the signal before.
    expect(kept.exitCode === 143 || kept.signalCode === 'SIGTERM').toBe(true)
    expect(detachedKeepers(join(root, 'keepers'))).toEqual([])
  })

  it('adopts the kept Claude after a restart and closes the reattached turn on the old prompt', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await until(() => readKeeperInfo(first.queries[0]!.process.dir) !== undefined)
    const claudePid = readKeeperInfo(first.queries[0]!.process.dir)!.claudePid
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    await second.supervisor.adoptKeepers(async id => (id === 'kept-session' ? second.agent : undefined), join(root, 'keepers'))
    expect(second.queries).toHaveLength(1)
    const adopted = second.queries[0]!.process
    expect(adopted.dir).toBe(first.queries[0]!.process.dir)
    // The same Claude, reached through the same keeper.
    expect(readKeeperInfo(adopted.dir)!.claudePid).toBe(claudePid)
    expect(detachedKeepers(join(root, 'keepers'))).toEqual([])

    await until(() => second.followups.length === 1)
    expect(second.followups[0]!.text).toMatch(/DSH restarted while Claude Code was working/)
    const shown = second.supervisor.runTurn({ agent: second.agent, prompt: second.followups[0]!.text, messageId: second.followups[0]!.id, model: 'default' })
    const events = drain(await shown)
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    const output = await events
    expect(output.at(-1)).toMatchObject({ type: 'complete', text: 'done after the restart' })
    // Nothing was sent: the CLI was already working on the earlier prompt.
    expect(second.queries[0]!.sent).toEqual([])
    // The Host's own auto-resume of the same turn finds it handled, once.
    expect(second.supervisor.consumeKeeperResume('kept-session')).toBe(true)
    expect(second.supervisor.consumeKeeperResume('kept-session')).toBe(false)
  })

  it('lets the reattached turn take steered messages, whatever the earlier turn owned', async () => {
    // 2026-12-10: the reattached turn inherited every prompt the process had
    // open, the bound counted those, and a subagent's notice was refused.
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    for (let index = 0; index < MAX_STEERED_PROMPTS_PER_TURN; index += 1) first.supervisor.deliverSteering(first.agent.id as string, `notice ${index}`)
    expect(first.supervisor.canSteer(first.agent.id as string)).toBe(false)
    await until(() => readKeeperInfo(first.queries[0]!.process.dir) !== undefined)
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    await second.supervisor.adoptKeepers(async id => (id === 'kept-session' ? second.agent : undefined), join(root, 'keepers'))
    await until(() => second.followups.length === 1)
    const shown = second.supervisor.runTurn({ agent: second.agent, prompt: second.followups[0]!.text, messageId: second.followups[0]!.id, model: 'default' })
    const events = drain(await shown)
    second.queries[0]!.push(init)
    await until(() => second.supervisor.canSteer(second.agent.id as string))
    expect(second.supervisor.deliverSteering(second.agent.id as string, 'subagent finished')).toBe('delivered')
    second.queries[0]!.push(result('done', first.queries[0]!.sent[0]!.uuid!))
    await events
  })

  it('shows the result Claude wrote while no Host was attached in the reattached turn', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    // The replay arrives before DSH opens the turn to draw it in.
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('finished while DSH was down', promptUuid))
    await new Promise(resolve => setTimeout(resolve, 200))
    await until(() => second.followups.length === 1)
    const shown = await drain(await second.supervisor.runTurn({ agent: second.agent, prompt: second.followups[0]!.text, messageId: second.followups[0]!.id, model: 'default' }))
    expect(shown.at(-1)).toMatchObject({ type: 'complete', text: 'finished while DSH was down' })
  })

  it('lets a user turn that comes before the adoption pass take the kept Claude over', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const oldUuid = first.queries[0]!.sent[0]!.uuid!
    const dir = first.queries[0]!.process.dir
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    const userTurn = second.supervisor.runTurn({ agent: second.agent, prompt: 'and now this', model: 'default' })
    await until(() => second.queries.length === 1)
    expect(second.queries[0]!.process.dir).toBe(dir)
    expect(detachedKeepers(join(root, 'keepers'))).toEqual([])
    await until(() => second.queries[0]!.sent.length === 1)
    const newUuid = second.queries[0]!.sent[0]!.uuid!
    const events = drain(await userTurn)
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('the old answer', oldUuid))
    second.queries[0]!.push(result('the new answer', newUuid))
    const output = await events
    expect(output.at(-1)).toMatchObject({ type: 'complete', text: 'the new answer' })
    // A mark that no auto-resume used within the window does not swallow a later one.
    expect(second.supervisor.consumeKeeperResume('kept-session', Date.now() + 11 * 60_000)).toBe(false)
    expect(second.supervisor.consumeKeeperResume('kept-session')).toBe(false)
    // The adoption pass that runs later finds nothing left to take.
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    expect(second.queries).toHaveLength(1)
  })

  it('draws the reattached turn in the Host\'s auto-resume turn, sending nothing', async () => {
    // Defect A (2026-12-13): the Host started its auto-resume turn before the
    // adoption, so no follow-up was asked for; the adapter then answered the
    // auto-resume itself and never ran a turn, and Claude's answer was lost.
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    // The Host's auto-resume turn is running; its request has not come yet.
    const second = harness(root, false, 'running')
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(second.followups).toEqual([])
    const resumed = second.supervisor.runTurn({ agent: second.agent, inputs: autoResumeInputs, messageId: 'resume-1', model: 'default' })
    const events = drain(await resumed)
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    const output = await events
    expect(output.at(-1)).toMatchObject({ type: 'complete', text: 'done after the restart' })
    expect(second.queries[0]!.sent).toEqual([])
    expect(second.warnings.filter(warning => warning.includes('its output is not shown'))).toEqual([])
  })

  it('answers a later auto-resume of a reattached turn that was already shown without Claude', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    await until(() => second.followups.length === 1)
    const shown = drain(await second.supervisor.runTurn({ agent: second.agent, prompt: second.followups[0]!.text, messageId: second.followups[0]!.id, model: 'default' }))
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    await shown
    const resumed = await drain(await second.supervisor.runTurn({ agent: second.agent, inputs: autoResumeInputs, messageId: 'resume-1', model: 'default' }))
    expect(resumed).toEqual([{ type: 'complete', text: ALREADY_SENT_TO_CLAUDE, visible: true }])
    expect(second.queries[0]!.sent).toEqual([])
  })

  it('draws the kept Claude\'s running turn when the auto-resume turn itself takes it over', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    const resumed = second.supervisor.runTurn({ agent: second.agent, inputs: autoResumeInputs, messageId: 'resume-1', model: 'default' })
    await until(() => second.queries.length === 1)
    const events = drain(await resumed)
    second.queries[0]!.push(init)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    const output = await events
    expect(output.at(-1)).toMatchObject({ type: 'complete', text: 'done after the restart' })
    expect(second.queries[0]!.sent).toEqual([])
  })

  it('sends the auto-resume when no kept Claude goes on with the turn', async () => {
    const root = fixtureRoot()
    const second = harness(root)
    const resumed = second.supervisor.runTurn({ agent: second.agent, inputs: autoResumeInputs, messageId: 'resume-1', model: 'default' })
    await until(() => second.queries.length === 1)
    second.queries[0]!.push(init)
    await until(() => second.queries[0]!.sent.length === 1)
    second.queries[0]!.push(result('went on', second.queries[0]!.sent[0]!.uuid!))
    expect((await drain(await resumed)).at(-1)).toMatchObject({ type: 'complete', text: 'went on' })
  })

  it.each([
    ['the adoption pass', true],
    ['a user turn that takes the kept Claude over', false],
  ] as const)('remembers across a restart the DSH messages the kept Claude already has (%s)', async (_name, pass) => {
    // Defect B (2026-12-13): the new Host saw 'deploy X' as unread and sent
    // it into the kept Claude a second time.
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'deploy X', messageId: 'deploy-x', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    expect(first.supervisor.deliverSteering(first.agent.id as string, 'a notice', ['notice-1'])).toBe('delivered')
    // The stand-in SDK reads the steered prompt before the Host goes.
    await until(() => first.queries[0]!.sent.length === 2)
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)
    expect(detachedKeepers(join(root, 'keepers'))[0]!.record.messageIds).toEqual(['deploy-x', 'notice-1'])

    const second = harness(root)
    expect(second.supervisor.wasSteered('kept-session', 'deploy-x')).toBe(false)
    if (pass) await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    else void second.supervisor.runTurn({ agent: second.agent, prompt: 'and now this', model: 'default' }).catch(() => undefined)
    await until(() => second.queries.length === 1)
    await until(() => second.supervisor.wasSteered('kept-session', 'deploy-x'))
    expect(second.supervisor.wasSteered('kept-session', 'notice-1')).toBe(true)
  })

  it('adopts a record an older plugin wrote without message ids', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', messageId: 'm-1', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)
    const [kept] = detachedKeepers(join(root, 'keepers'))
    const { messageIds: _ids, ...old } = kept!.record
    writeFileSync(join(kept!.dir, 'adopt.json'), JSON.stringify(old))

    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    expect(second.queries).toHaveLength(1)
    expect(second.supervisor.wasSteered('kept-session', 'm-1')).toBe(false)
  })

  it('does not end a kept mid-turn Claude when the taking-over turn asks for another model', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const dir = first.queries[0]!.process.dir
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    void second.supervisor.runTurn({ agent: second.agent, prompt: 'now on opus', model: 'opus' }).catch(() => undefined)
    await until(() => second.queries.length >= 1)
    await until(() => second.queries[0]!.sent.length === 1)
    expect(second.queries).toHaveLength(1)
    expect(second.queries[0]!.process.dir).toBe(dir)
    expect(second.queries[0]!.process.killed).toBe(false)
    expect(readKeeperInfo(dir)).toMatchObject({ exit: null })
  })

  // The Host's real order at a restart: it aborts the running turn first
  // (dsh-agent-loop teardown, reason { kind: 'disposed' }), then unloads the
  // plugin. Seen live 2026-12-05: the abort was read as a user stop and the
  // kept Claude was killed before dispose() could detach it.
  it.each([
    ['a Host stop', { kind: 'disposed' }, true, true],
    ['a subagent whose parent goes with the Host', { kind: 'parent' }, true, true],
    ['a user stop', { kind: 'user' }, true, false],
    ['an agent disposed while the Host stays up', { kind: 'disposed' }, false, false],
  ] as const)('on the turn abort of %s, keeps Claude only when the Host stops', async (_name, reason, stopping, keeps) => {
    const root = fixtureRoot()
    const first = harness(root, stopping)
    const abort = new AbortController()
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default', signal: abort.signal })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    const kept = first.queries[0]!.process
    const ready = until(() => readKeeperInfo(kept.dir)?.claudePid !== undefined)
    await ready
    abort.abort(reason)
    await drain(await turn).catch(() => undefined)
    // Ended means an exit code, or a signal when SIGTERM came before the
    // stand-in set its handler.
    await until(() => kept.detached || kept.exitCode !== null || kept.signalCode !== null)
    if (keeps) {
      expect(kept.detached).toBe(true)
      await first.supervisor.dispose()
      await new Promise(resolve => setTimeout(resolve, 300))
      const left = detachedKeepers(join(root, 'keepers'))
      expect(left).toHaveLength(1)
      expect(left[0]!.record).toMatchObject({ midTurn: true })
      expect(left[0]!.record.promptUuids).toContain(promptUuid)
      expect(readKeeperInfo(kept.dir)).toMatchObject({ exit: null })
      expect(first.queries[0]!.interrupt).not.toHaveBeenCalled()
    } else {
      await kept.waitForExit(AbortSignal.timeout(8_000))
      expect(kept.detached).toBe(false)
      expect(detachedKeepers(join(root, 'keepers'))).toEqual([])
    }
  })

  it('adopts the kept Claude when a metadata request comes before the adoption pass', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'work on it', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    const dir = first.queries[0]!.process.dir
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    // The page asks for the session's commands as it loads.
    await second.supervisor.supportedCommands(second.agent)
    expect(second.queries).toHaveLength(1)
    expect(second.queries[0]!.process.dir).toBe(dir)
    expect(detachedKeepers(join(root, 'keepers'))).toEqual([])
    await until(() => second.followups.length === 1)
    expect(second.followups[0]!.text).toMatch(/DSH restarted while Claude Code was working/)
    // The adoption pass that runs later finds nothing left to take.
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    expect(second.queries).toHaveLength(1)
  })

  it('adopts an idle Claude without opening a turn', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'hi', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    first.queries[0]!.push(result('hello', first.queries[0]!.sent[0]!.uuid!))
    await drain(await turn)
    await first.supervisor.dispose()

    const left = detachedKeepers(join(root, 'keepers'))
    expect(left[0]!.record.midTurn).toBe(false)
    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    expect(second.queries).toHaveLength(1)
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(second.followups).toEqual([])
  })

  it('adopts an idle Claude as idle although a steered prompt was folded into the last turn', async () => {
    // 2026-12-10: the steered prompt stayed in sentPrompts, the record said
    // mid-turn, and an idle Claude came back with a turn that never ended.
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'hi', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    expect(first.supervisor.deliverSteering(first.agent.id as string, 'also this')).toBe('delivered')
    await until(() => first.queries[0]!.sent.length === 2)
    first.queries[0]!.push(result('hello', first.queries[0]!.sent[0]!.uuid!))
    await drain(await turn)
    await first.supervisor.dispose()

    expect(detachedKeepers(join(root, 'keepers'))[0]!.record.midTurn).toBe(false)
    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(second.followups).toEqual([])
  })

  it('leaves a keeper of a session it cannot open to its orphan limit', async () => {
    const root = fixtureRoot()
    const first = harness(root)
    const turn = first.supervisor.runTurn({ agent: first.agent, prompt: 'hi', model: 'default' })
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    await first.supervisor.dispose()
    await drain(await turn).catch(() => undefined)

    const second = harness(root)
    await second.supervisor.adoptKeepers(async () => undefined, join(root, 'keepers'))
    expect(second.queries).toEqual([])
    expect(detachedKeepers(join(root, 'keepers'))).toHaveLength(1)
  })
})

describe('keeper adoption pass order', () => {
  /** A detached keeper on disk whose pid is a sleeping child: alive, but
   *  never attached, since every agent here resolves to undefined. */
  const sleepers: ChildProcess[] = []
  afterEach(() => { for (const child of sleepers.splice(0)) child.kill() })
  function fakeKeeper(keepers: string, name: string, sessionId: string, midTurn: boolean, startedAt: number): void {
    const dir = join(keepers, name)
    mkdirSync(dir, { mode: 0o700 })
    const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' })
    sleepers.push(sleeper)
    writeFileSync(join(dir, 'keeper.json'), JSON.stringify({ pid: sleeper.pid, claudePid: sleeper.pid, sessionId, startedAt, exit: null }))
    writeFileSync(join(dir, 'adopt.json'), JSON.stringify({ sessionId, model: 'default', midTurn, promptUuids: [] }))
  }

  it('resolves every agent at once, mid-turn keepers first, and retries a refused resume', async () => {
    const root = fixtureRoot()
    const keepers = join(root, 'keepers')
    fakeKeeper(keepers, 'a', 'idle-session', false, 3)
    fakeKeeper(keepers, 'b', 'busy-session', true, 1)
    const { supervisor } = harness(root)
    const calls: string[] = []
    let refusals = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>(done => { release = done })
    const pass = supervisor.adoptKeepers(async sessionId => {
      calls.push(sessionId)
      if (sessionId === 'busy-session' && refusals === 0) {
        refusals += 1
        throw new Error('session not loaded yet')
      }
      await gate
      return undefined
    }, keepers, { attempts: 3, delayMs: 1 })
    // Both resumes start before either finishes; the mid-turn one goes first.
    await until(() => calls.length >= 2)
    expect(calls.slice(0, 2)).toEqual(['busy-session', 'idle-session'])
    release()
    await pass
    expect(calls.filter(id => id === 'busy-session')).toHaveLength(2)
    await supervisor.dispose()
  })
})

// What the kept Claude receives when the turns come through the real adapter
// (2026-12-13, round 3). The adapter used to decide what was unread before the
// supervisor had taken the session over, so restored ids were not visible yet.
describe('inputs the kept Claude receives through the adapter after a restart', { timeout: 20_000 }, () => {
  const msg = (id: string, text: string, kind = 'user') => ({ id, role: 'user', content: [{ type: 'text', text }], source: { kind } })
  const reply = (id: string, text: string) => ({ id, role: 'assistant', content: [{ type: 'text', text }] })
  const Q = msg('q-1', 'q')
  const A = reply('a-1', 'a')
  const DEPLOY = msg('deploy-x', 'deploy X')
  const AUTO = msg('resume-1', 'Continue from where you left off.', 'session-auto-resume')
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  function adapterFor(h: ReturnType<typeof harness>, comments: ReviewComment[] = []): ClaudeCodeAdapter {
    return new ClaudeCodeAdapter(
      h.supervisor,
      { currentInitiator: () => h.agent, get: () => h.agent } as never,
      { imageLimits: { maxImageBytes: 10, maxImagesPerMessage: 2, maxMessageImageBytes: 16, maxImagePixels: 1_000_000, mediaTypes: ['image/png'] }, readImage: async () => { throw new Error('no images') }, fileHostPath: () => '/dev/null' } as never,
      () => CLAUDE_CODE_PRESET_ID,
      () => comments.splice(0),
      async () => 'plugin',
      undefined,
      undefined,
      undefined,
      () => false,
    )
  }

  function request(messages: unknown[], signal?: AbortSignal): GenerateOptions {
    return { provider: 'claude', model: 'default', messages: messages as GenerateOptions['messages'], sessionId: 'kept-session' as never, ...(signal === undefined ? {} : { signal }) }
  }

  /** Starts the stream at once: the adapter's synchronous part runs in this call. */
  async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
    const chunks: StreamChunk[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
  }

  const textOf = (message: SDKUserMessage): string => {
    const content = message.message.content
    return typeof content === 'string' ? content : content.map(block => (block.type === 'text' ? block.text : '')).join('\n')
  }

  /** The first Host sends 'deploy X' through the adapter and leaves Claude
   *  working on it in a keeper. Returns the prompt's CLI uuid. */
  async function keptDeployX(root: string, withoutIds = false): Promise<string> {
    const first = harness(root)
    const turn = collect(adapterFor(first).stream(request([Q, A, DEPLOY])))
    await until(() => first.queries.length === 1)
    first.queries[0]!.push(init)
    await until(() => first.queries[0]!.sent.length === 1)
    expect(textOf(first.queries[0]!.sent[0]!)).toContain('deploy X')
    const promptUuid = first.queries[0]!.sent[0]!.uuid!
    await first.supervisor.dispose()
    await turn.catch(() => undefined)
    const [kept] = detachedKeepers(join(root, 'keepers'))
    expect(kept!.record.messageIds).toEqual(['deploy-x'])
    if (withoutIds) {
      // A record the plugin before 2026-12-13 wrote.
      const { messageIds: _ids, ...old } = kept!.record
      writeFileSync(join(kept!.dir, 'adopt.json'), JSON.stringify(old))
    }
    return promptUuid
  }

  it.each([
    ['the auto-resume request reaches the supervisor before the adoption pass', 'before'],
    ['the adoption pass has started but has not registered its entry', 'during'],
    ['the adoption pass is done (control)', 'after'],
  ] as const)('does not send a prompt the kept Claude already has again: %s', async (_name, order) => {
    const root = fixtureRoot()
    const promptUuid = await keptDeployX(root)
    let chunks: Promise<StreamChunk[]> | undefined
    let adapter: ClaudeCodeAdapter | undefined
    const second = harness(root, false, 'running', {
      onQuery: () => {
        // Inside the adoption's process start: its entry is not registered yet.
        if (order === 'during' && chunks === undefined) chunks = collect(adapter!.stream(request([Q, A, DEPLOY, AUTO])))
      },
    })
    adapter = adapterFor(second)
    if (order === 'before') chunks = collect(adapter.stream(request([Q, A, DEPLOY, AUTO])))
    if (order !== 'before') await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    if (order === 'after') chunks = collect(adapter.stream(request([Q, A, DEPLOY, AUTO])))
    await until(() => second.queries.length === 1)
    second.queries[0]!.push(init)
    await sleep(300)
    expect(second.queries[0]!.sent.map(textOf)).toEqual([])
    second.queries[0]!.push(result('done after the restart', promptUuid))
    const output = JSON.stringify(await chunks!)
    expect(output).toContain('done after the restart')
    expect(second.queries[0]!.sent).toEqual([])
  })

  it('treats what came before the auto-resume as sent, for a record an older plugin wrote without ids', async () => {
    const root = fixtureRoot()
    const promptUuid = await keptDeployX(root, true)
    const second = harness(root, false, 'running')
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    const chunks = collect(adapterFor(second).stream(request([Q, A, DEPLOY, AUTO])))
    second.queries[0]!.push(init)
    await sleep(300)
    expect(second.queries[0]!.sent.map(textOf)).toEqual([])
    second.queries[0]!.push(result('done after the restart', promptUuid))
    expect(JSON.stringify(await chunks)).toContain('done after the restart')
  })

  it('still sends a message typed after the auto-resume, for a record without ids', async () => {
    const root = fixtureRoot()
    const promptUuid = await keptDeployX(root, true)
    const second = harness(root, false, 'running')
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    const chunks = collect(adapterFor(second).stream(request([Q, A, DEPLOY, AUTO, msg('y-1', 'and also Y')])))
    second.queries[0]!.push(init)
    await until(() => second.queries[0]!.sent.length === 1)
    await sleep(200)
    const sent = second.queries[0]!.sent.map(textOf)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('and also Y')
    expect(sent[0]).not.toContain('deploy X')
    // The kept Claude goes on with the interrupted turn: the notice is noise.
    expect(sent[0]).not.toContain('Continue from where you left off.')
    second.queries[0]!.push(result('done after the restart', promptUuid))
    second.queries[0]!.push(result('Y done', second.queries[0]!.sent[0]!.uuid!))
    expect(JSON.stringify(await chunks)).toContain('Y done')
  })

  it('keeps a queued review comment through a turn that only draws the kept Claude, for the next real prompt', async () => {
    const root = fixtureRoot()
    const promptUuid = await keptDeployX(root)
    const second = harness(root, false, 'running')
    const comments: ReviewComment[] = [{ id: 'c-1', path: 'src/x.ts', line: 3, side: 'new', text: 'rename this variable' }]
    const adapter = adapterFor(second, comments)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    const drawn = collect(adapter.stream(request([Q, A, DEPLOY, AUTO])))
    second.queries[0]!.push(init)
    await sleep(200)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    expect(JSON.stringify(await drawn)).toContain('done after the restart')
    expect(second.queries[0]!.sent).toEqual([])

    const next = collect(adapter.stream(request([Q, A, DEPLOY, AUTO, reply('a-2', 'done after the restart'), msg('n-1', 'next')])))
    await until(() => second.queries[0]!.sent.length === 1)
    const sent = textOf(second.queries[0]!.sent[0]!)
    expect(sent).toContain('next')
    expect(sent).toContain('rename this variable')
    second.queries[0]!.push(result('ok', second.queries[0]!.sent[0]!.uuid!))
    await next
  })

  it.each([
    ['a background task keeps the process', true],
    ['the interrupt ends the process', false],
  ] as const)('sends neither the auto-resume nor deploy X again after Stop: %s', async (_name, background) => {
    const root = fixtureRoot()
    await keptDeployX(root)
    const second = harness(root, false, 'running')
    const adapter = adapterFor(second)
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    const stop = new AbortController()
    const drawn = collect(adapter.stream(request([Q, A, DEPLOY, AUTO], stop.signal)))
    second.queries[0]!.push(init)
    if (background) second.queries[0]!.push({ type: 'system', subtype: 'task_started', task_id: 'task-1', description: 'sleep 600', task_type: 'local_bash', session_id: 'claude-1' } as unknown as SDKMessage)
    await sleep(300)
    expect(second.queries[0]!.sent).toEqual([])
    stop.abort()
    await drawn.catch(() => undefined)
    // Let the interrupt finish: without a background task it disposes the entry.
    await sleep(300)

    const next = collect(adapter.stream(request([Q, A, DEPLOY, AUTO, msg('n-1', 'and Y')])))
    const expected = background ? 1 : 2
    await until(() => second.queries.length === expected)
    const query = second.queries[expected - 1]!
    if (!background) query.push(init)
    await until(() => query.sent.length === 1)
    await sleep(200)
    const sent = query.sent.map(textOf)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('and Y')
    expect(sent[0]).not.toContain('deploy X')
    expect(sent[0]).not.toContain('Continue from where you left off.')
    query.push(result('Y done', query.sent[0]!.uuid!))
    await next.catch(() => undefined)
  })

  it('draws a pending reattached turn in a turn with no new input', async () => {
    const root = fixtureRoot()
    const promptUuid = await keptDeployX(root)
    const second = harness(root, false, 'running')
    await second.supervisor.adoptKeepers(async () => second.agent, join(root, 'keepers'))
    const chunks = collect(adapterFor(second).stream(request([Q, A, DEPLOY])))
    second.queries[0]!.push(init)
    await sleep(200)
    second.queries[0]!.push(result('done after the restart', promptUuid))
    const output = JSON.stringify(await chunks)
    expect(output).toContain('done after the restart')
    expect(output).not.toContain(ALREADY_SENT_TO_CLAUDE)
    expect(second.queries[0]!.sent).toEqual([])
  })
})
