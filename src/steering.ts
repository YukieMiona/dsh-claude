import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import { resolveDirectUserPrompt, resolveInputs } from './adapter.ts'
import { isNoticeMessage, isPromptMessage } from './prompt-sources.ts'
import type { ClaudeSupervisor } from './supervisor.ts'

/** What this bridge needs from the supervisor: the entry point that reaches the
 *  process running the turn. */
interface SteeringTarget {
  canSteer: ClaudeSupervisor['canSteer']
  deliverSteering: ClaudeSupervisor['deliverSteering']
}

type SteeringAttachments = Parameters<typeof resolveDirectUserPrompt>[1]

/** Carry a steered message into the Claude turn that is already running.
 *
 *  DSH steers by putting the message in the agent's next-step inbox, which its
 *  own driver claims at the next step boundary. This preset has no such
 *  boundary: one DSH step is one whole Claude Code turn, so an unclaimed
 *  steered message waits for the turn to end and arrives as an ordinary
 *  follow-up — the opposite of what the reader asked for by typing during the
 *  turn.
 *
 *  Claude Code's own steering is a message pushed into the CLI's input stream,
 *  which it reads at its next model step without restarting the turn. So the
 *  message is taken out of the inbox here and handed to the process that owns
 *  the running turn. Anything this bridge cannot deliver goes back where it
 *  came from, unchanged, and the turn boundary delivers it as before.
 */
export function mountClaudeSteering(
  ctx: Context,
  supervisor: SteeringTarget,
  attachments: AttachmentStore,
  /** Whether DSH draws this session itself; the plugin transcript is not drawn
   *  then, so the steered message needs a node on DSH’s own surface. */
  nativeRenderer: () => Promise<boolean> | boolean,
  onError: (message: string) => void,
): () => void {
  /** Put the steered message on DSH's own surface — for the renderer that has
   *  nowhere else to draw it.
   *
   *  The Host logs a message when its driver claims it out of the inbox, and
   *  this bridge claims it instead, so nothing else will. The plugin transcript
   *  draws its own row where the message arrived, which is where the reader
   *  typed it; DSH's surface can only take it as a node ahead of the turn's
   *  prose, which settles as one node at the end — so the whole answer would
   *  read as the reply to the steered message. That is still better than not
   *  showing it at all, so it is what the native renderer gets. */
  const record = async (agent: Agent, message: UserMessage): Promise<void> => {
    try {
      if (!await nativeRenderer()) return
      agent.session.append('user/message', message, { surfaceOp: 'append' })
    } catch (error) {
      onError(`dsh-claude: steered message was delivered but not recorded for ${agent.id as string}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Messages this bridge gave back to the inbox. Giving one back inserts it
   *  again, so trying again would loop on a message that cannot be resolved;
   *  the turn boundary takes it instead. Bounded, oldest out. */
  const kept = new Set<string>()
  const keep = (id: string): void => {
    kept.add(id)
    if (kept.size > 200) kept.delete(kept.values().next().value!)
  }

  const deliver = async (agent: Agent, message: UserMessage): Promise<void> => {
    const sessionId = agent.id as string
    // One microtask first: the other listeners of this insert see the message
    // pending before it leaves. DSH's wait_agent wakes on exactly that, and a
    // Claude lead waiting on its subagent otherwise slept to the timeout while
    // the notice was already in its turn (2026-12-10, 300 s).
    await Promise.resolve()
    // Taken out first: a message that is still pending when the turn's next
    // step boundary arrives would be delivered twice, once by each path. The
    // inbox is restored below for every message this bridge does not deliver.
    if (!agent.inbox.remove(message.id)) return
    let restored = false
    const restore = (): void => {
      if (restored) return
      restored = true
      keep(message.id as string)
      agent.inbox.append('next-step', message)
    }
    try {
      // The same builder an ordinary send uses, so image limits and the wording
      // a file arrives with cannot drift between a steered message and a turn.
      const prompt = await resolveDirectUserPrompt([message], attachments as SteeringAttachments)
      if (supervisor.deliverSteering(sessionId, prompt, [message.id as string]) === 'delivered') {
        await record(agent, message)
        return
      }
      restore()
    } catch (error) {
      restore()
      onError(`dsh-claude: steered message kept for the next turn for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const steerable = (agent: Agent, message: UserMessage): boolean =>
    message.role === 'user'
    && !kept.has(message.id as string)
    // The owner's words and DSH notices (a subagent finished) both reach the
    // running turn; a sentinel wakeup still waits for the turn boundary.
    && (message.source.kind === 'user' || isNoticeMessage(message))
    && supervisor.canSteer(agent.id as string)
    && agent.inbox.nextStep.some(pending => pending.id === message.id)

  return ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    // A session with no running Claude turn is left alone: `deliverSteering`
    // would refuse it anyway, and taking it out of the inbox would strand it.
    if (!steerable(agent, message)) return
    void deliver(agent, message)
  })
}

/** What the step hook needs: the supervisor's steering, and whether the
 *  adapter holds more of a Claude turn for the step (adapter `holdsSteps`). */
interface LateInputTarget extends SteeringTarget {
  wasSteered: ClaudeSupervisor['wasSteered']
  holdsSteps(sessionId: string): boolean
}

/** Decide, before DSH opens a step, where the input it claimed for the next
 *  step of a Claude turn goes.
 *
 *  With native steps one Claude turn spans several DSH steps, and DSH claims
 *  queued input at every step boundary. A running Claude turn takes that
 *  input as steering, and DSH draws it where it arrived. A turn that ended,
 *  or takes no more steering, cannot: its rest, the closing answer too, is
 *  still to be drawn. The input then leaves the step for the next DSH turn,
 *  which starts a Claude turn for it. Taken as a new prompt in the step, it
 *  dropped the queued answer (2026-12-15); put back after the step opened,
 *  DSH showed it twice, the first time above the answer it came after (PR
 *  #10 review, 2026-12-17).
 *
 *  DSH looks at the queue again only after a turn that ends without an error
 *  (dsh-agent-loop `kick`). Input left for a turn that failed is sent again
 *  once the agent is idle, which opens that turn. */
export function mountLateStepInputs(
  ctx: Context,
  target: LateInputTarget,
  attachments: AttachmentStore,
  onError: (message: string) => void,
): () => void {
  /** Input this hook left for the next turn, by session, until the agent is
   *  idle again. */
  const left = new Map<string, Set<string>>()
  /** Sessions with input left whose last turn a restart or a disposal cut
   *  short: the next Host, not this hook, picks up their queue. */
  const cutShort = new Set<string>()

  const leave = (agent: Agent, messages: readonly UserMessage[]): void => {
    const sessionId = agent.id as string
    const ids = left.get(sessionId) ?? new Set<string>()
    for (const message of messages) {
      try {
        agent.inbox.append('next-turn', message)
        ids.add(message.id as string)
      } catch (error) {
        onError(`dsh-claude: input for the next turn of ${sessionId} was not queued: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (ids.size > 0) left.set(sessionId, ids)
  }

  /** An idle agent with input left in its queue: send the first again, which
   *  opens a turn; DSH's own loop takes what follows it. */
  const wake = (agent: Agent): void => {
    const sessionId = agent.id as string
    const ids = left.get(sessionId)
    const ended = cutShort.delete(sessionId)
    left.delete(sessionId)
    if (ids === undefined || ended || agent.status !== 'idle') return
    const first = agent.inbox.nextTurn.find(message => ids.has(message.id as string))
    if (first === undefined || !agent.inbox.remove(first.id)) return
    try {
      agent.followup(first)
    } catch (error) {
      onError(`dsh-claude: queued input of ${sessionId} could not open its turn: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const stopStep = ctx.on('agent/pre-step', async (event, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const { agent } = event
    const sessionId = agent.id as string
    // Step 1 opens a turn: input claimed for it is that turn's prompt. A later
    // step follows a step of the same turn, so the steps the adapter holds
    // are this turn's.
    if (event.step <= 1 || !target.holdsSteps(sessionId)) return decision
    const late = event.messages.filter(message => isPromptMessage(message) && !target.wasSteered(sessionId, message.id as string))
    if (late.length === 0) return decision
    if (target.canSteer(sessionId)) {
      try {
        const prompt = await resolveInputs(late, attachments as SteeringAttachments, event.signal)
        if (target.deliverSteering(sessionId, prompt, late.map(message => message.id as string)) === 'delivered') return decision
      } catch (error) {
        if (event.signal.aborted) throw error
        onError(`dsh-claude: input kept for the next turn of ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    leave(agent, late)
    const moved = new Set(late.map(message => message.id))
    return { ...decision, messages: decision.messages.filter(message => !moved.has(message.id)) }
  })

  const stopTurn = ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const sessionId = session.id as string
    if (!left.has(sessionId)) return
    const reason = (event.data as { reason?: { kind?: string; reason?: { kind?: string } } }).reason
    if (reason?.kind === 'interrupted' || (reason?.kind === 'aborted' && reason.reason?.kind === 'disposed')) cutShort.add(sessionId)
    else cutShort.delete(sessionId)
  })

  const stopStatus = ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle' || !left.has(agent.id as string)) return
    // After the driver's own exit: it may still start the next turn itself.
    queueMicrotask(() => { wake(agent) })
  })

  return () => {
    stopStep()
    stopTurn()
    stopStatus()
    left.clear()
    cutShort.clear()
  }
}
