// Ported in part from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** Server-side triggers of a session push. They run with every tab closed:
 *  turn ends and approvals come from the Host's `session/event` (the Host
 *  logs `approval/asked` and `approval/decided` for every approval, Claude's
 *  and native ones), a question from the question service dsh-claude asks
 *  through. A native DeepSeek question logs no event, so it never pushes.
 *
 *  A push waits the box's delay and goes only if nothing settled the session
 *  meanwhile: a new turn, an answer, or a newer event for the same session
 *  (which takes the old one's place). Nothing is scheduled while no device is
 *  subscribed, so an install that never opted in has no timers at all. */
import type { UserQuestionService } from '@deepseek-ai/dsh-user-questions'
import { PUSH_TITLE_MAX, type PushPayload, type SessionNoticeEvent } from './contract.ts'

export const FALLBACK_TITLE = 'Claude Code'

/** What the notices read from a Host session. */
export interface NoticeSession {
  readonly id: string
  readonly header?: { readonly origin?: string; readonly parentSession?: string } | undefined
}

export interface SessionNoticesOptions {
  /** Read at schedule time, so a Settings change applies to the next event. */
  readonly delayMs: () => number
  readonly hasDevices: () => boolean
  readonly send: (payload: PushPayload) => Promise<unknown>
  /** The Host's current title of the session, read when the push fires. */
  readonly titleOf: (session: NoticeSession) => string | undefined
  readonly warn: (message: string) => void
}

interface Pending {
  readonly token: number
  readonly timer: ReturnType<typeof setTimeout>
  /** The open ask this push is for, if it is for one. */
  readonly ask?: string
}

interface OpenAsk {
  readonly session: NoticeSession
  readonly event: SessionNoticeEvent
  readonly at: number
  /** Set once its push went out: a re-arm must not push it a second time. */
  pushed?: true
}

/** Code points, not UTF-16 units: a cut must not split an emoji. */
export function pushTitle(title: string | undefined): string {
  const trimmed = title?.trim() ?? ''
  return trimmed.length === 0 ? FALLBACK_TITLE : Array.from(trimmed).slice(0, PUSH_TITLE_MAX).join('')
}

/** One fixed English line per event; a push carries no tool name, prompt,
 *  question or answer text, and the worker localizes nothing. */
export function pushBody(event: SessionNoticeEvent): string {
  switch (event) {
    case 'finished': return 'Finished'
    case 'failed': return 'Failed'
    case 'question': return 'Asks a question'
    case 'permission': return 'Needs permission'
  }
}

/** The push a turn end asks for: an error, a refusal (`blocked`) or a cut at
 *  the token ceiling fails; a cancellation or a turn closed after a crash or
 *  at a fork sends nothing (the user stopped it, or nobody was waiting);
 *  anything else finished. */
export function turnEndNotice(reason: unknown): SessionNoticeEvent | undefined {
  const kind = (reason as { kind?: unknown } | null | undefined)?.kind
  if (kind === 'error' || kind === 'blocked' || kind === 'max-tokens') return 'failed'
  if (kind === 'aborted' || kind === 'interrupted' || kind === 'forked') return undefined
  return 'finished'
}

/** A subagent's turn ends inside its parent's, and a side conversation is
 *  opened from a session the user is already looking at. Like the client,
 *  any session with a parent is a child and never pushes. */
const isChild = (session: NoticeSession): boolean =>
  session.header?.origin === 'subagent' || session.header?.parentSession !== undefined

const approvalAsk = (data: unknown): string | undefined => {
  const id = (data as { id?: unknown } | null | undefined)?.id
  return typeof id === 'string' ? `approval:${id}` : undefined
}

export class SessionNotices {
  readonly #options: SessionNoticesOptions
  readonly #pending = new Map<string, Pending>()
  /** Asks still open, per session, in the order they opened. */
  readonly #asks = new Map<string, Map<string, OpenAsk>>()
  #nextToken = 1
  #nextAsk = 1
  #disposed = false

  constructor(options: SessionNoticesOptions) {
    this.#options = options
  }

  /** Feed of the Host's `session/event`. Runs for every event of every
   *  session, so it returns on the type check before any other work. */
  onSessionEvent(session: NoticeSession, event: { readonly type: string; readonly data?: unknown }): void {
    switch (event.type) {
      case 'turn/start':
        this.#asks.delete(session.id)
        this.cancel(session.id)
        return
      case 'turn/end': {
        // An approval is turn-enclosed: nothing of the ended turn stays open.
        this.#asks.delete(session.id)
        const notice = turnEndNotice((event.data as { reason?: unknown } | undefined)?.reason)
        if (notice === undefined) this.cancel(session.id)
        else this.schedule(session, notice)
        return
      }
      case 'approval/asked': {
        const ask = approvalAsk(event.data)
        if (ask !== undefined) this.openAsk(session, ask, 'permission')
        return
      }
      case 'approval/decided': {
        const ask = approvalAsk(event.data)
        if (ask !== undefined) this.settleAsk(session.id, ask)
        return
      }
    }
  }

  /**
   * Wait `delayMs`, then push `event` for `session` unless it is settled.
   * Returns the token that `cancel` takes to settle only this one, or
   * undefined when nothing was scheduled.
   */
  schedule(session: NoticeSession, event: SessionNoticeEvent, ask?: string, delayMs = this.#options.delayMs()): number | undefined {
    if (this.#disposed || isChild(session) || !this.#options.hasDevices()) return undefined
    this.cancel(session.id)
    const token = this.#nextToken++
    const timer = setTimeout(() => {
      if (this.#pending.get(session.id)?.token !== token) return
      this.#pending.delete(session.id)
      if (ask !== undefined) {
        const open = this.#asks.get(session.id)?.get(ask)
        if (open !== undefined) open.pushed = true
      }
      this.#fire(session, event)
    }, Math.max(0, delayMs))
    // A pending push must not keep the process alive on shutdown.
    timer.unref?.()
    this.#pending.set(session.id, { token, timer, ...ask === undefined ? {} : { ask } })
    return token
  }

  /** Settle the session's pending push; with a token, only if it is still
   *  that one (an answer must not cancel a newer event). */
  cancel(sessionId: string, token?: number): void {
    const pending = this.#pending.get(sessionId)
    if (pending === undefined || (token !== undefined && pending.token !== token)) return
    clearTimeout(pending.timer)
    this.#pending.delete(sessionId)
  }

  /** An ask (permission or question) opened: it takes the session's push. */
  openAsk(session: NoticeSession, ask: string, event: SessionNoticeEvent): void {
    if (this.#disposed || isChild(session) || !this.#options.hasDevices()) return
    let open = this.#asks.get(session.id)
    if (open === undefined) this.#asks.set(session.id, open = new Map())
    open.set(ask, { session, event, at: Date.now() })
    this.schedule(session, event, ask)
  }

  /** An ask was answered or withdrawn. If the pending push was its own and
   *  an older ask of the session is still open, the push goes on for that
   *  one, at the time it would have gone had the newer ask not replaced it. */
  settleAsk(sessionId: string, ask: string): void {
    const open = this.#asks.get(sessionId)
    open?.delete(ask)
    if (open?.size === 0) this.#asks.delete(sessionId)
    if (this.#pending.get(sessionId)?.ask !== ask) return
    this.cancel(sessionId)
    const last = open === undefined ? undefined : [...open.entries()].filter(([, entry]) => entry.pushed !== true).at(-1)
    if (last === undefined) return
    const [key, still] = last
    this.schedule(still.session, still.event, key, still.at + this.#options.delayMs() - Date.now())
  }

  pendingCount(): number {
    return this.#pending.size
  }

  /** The question service as dsh-claude asks it, with a push while the
   *  question stays open. A question drawn as an approval card is a
   *  permission ask (Claude's "always allow" path); the question text must
   *  not leave the box. Approvals need no wrapper: their Host events drive
   *  the push. */
  wrapQuestions(questions: Pick<UserQuestionService, 'ask'>): Pick<UserQuestionService, 'ask'> {
    return {
      ask: async request => {
        // A question with no agent belongs to no session a push could open.
        const session = request.agent?.session as unknown as NoticeSession | undefined
        const asPermission = request.questions.some(question => question.intent?.kind === 'approval')
        const ask = `question:${this.#nextAsk++}`
        if (session !== undefined) this.openAsk(session, ask, asPermission ? 'permission' : 'question')
        try {
          return await questions.ask(request)
        } finally {
          if (session !== undefined) this.settleAsk(session.id, ask)
        }
      },
    }
  }

  dispose(): void {
    this.#disposed = true
    for (const pending of this.#pending.values()) clearTimeout(pending.timer)
    this.#pending.clear()
    this.#asks.clear()
  }

  #fire(session: NoticeSession, event: SessionNoticeEvent): void {
    let title: string | undefined
    try {
      title = this.#options.titleOf(session)
    } catch {
      title = undefined
    }
    const payload: PushPayload = { title: pushTitle(title), body: pushBody(event), session: session.id, event }
    void this.#options.send(payload).catch((error: unknown) => {
      this.#options.warn(`dsh-claude: session push failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
}
