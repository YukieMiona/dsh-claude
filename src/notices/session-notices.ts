// Ported in part from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** Server-side triggers of a session push. They run with every tab closed:
 *  a turn end comes from the Host's `session/event`, a permission or a
 *  question from the services dsh-claude asks through.
 *
 *  A push waits the box's delay and goes only if nothing settled the session
 *  meanwhile: a new turn, an answer, or a newer event for the same session
 *  (which takes the old one's place). Nothing is scheduled while no device is
 *  subscribed, so an install that never opted in has no timers at all. */
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import type { UserQuestionService } from '@deepseek-ai/dsh-user-questions'
import { PUSH_TITLE_MAX, type PushPayload, type SessionNoticeEvent } from './contract.ts'

export const FALLBACK_TITLE = 'Claude Code'
const TOOL_NAME_MAX = 64

/** What the notices read from a Host session. */
export interface NoticeSession {
  readonly id: string
  readonly header?: { readonly origin?: string } | undefined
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
}

/** Code points, not UTF-16 units: a cut must not split an emoji. */
export function pushTitle(title: string | undefined): string {
  const trimmed = title?.trim() ?? ''
  return trimmed.length === 0 ? FALLBACK_TITLE : Array.from(trimmed).slice(0, PUSH_TITLE_MAX).join('')
}

/** One fixed English line per event; a push carries no prompt, question or
 *  answer text, and the worker localizes nothing. */
export function pushBody(event: SessionNoticeEvent, tool?: string): string {
  switch (event) {
    case 'finished': return 'Finished'
    case 'failed': return 'Failed'
    case 'question': return 'Asks a question'
    case 'permission': {
      const name = tool?.replace(/[^\w.:-]/g, '').slice(0, TOOL_NAME_MAX) ?? ''
      return name.length === 0 ? 'Needs permission' : `Needs permission: ${name}`
    }
  }
}

/** The push a turn end asks for: an error fails, a cancellation or a turn
 *  closed after a crash or at a fork sends nothing (the user stopped it, or
 *  nobody was waiting), anything else finished. */
export function turnEndNotice(reason: unknown): SessionNoticeEvent | undefined {
  const kind = (reason as { kind?: unknown } | null | undefined)?.kind
  if (kind === 'error') return 'failed'
  if (kind === 'aborted' || kind === 'interrupted' || kind === 'forked') return undefined
  return 'finished'
}

/** A subagent's turn ends inside its parent's; the parent's end is the one
 *  the user waits for. */
const isChild = (session: NoticeSession): boolean => session.header?.origin === 'subagent'

export class SessionNotices {
  readonly #options: SessionNoticesOptions
  readonly #pending = new Map<string, Pending>()
  #nextToken = 1
  #disposed = false

  constructor(options: SessionNoticesOptions) {
    this.#options = options
  }

  /** Feed of the Host's `session/event`. Runs for every event of every
   *  session, so it returns on the type check before any other work. */
  onSessionEvent(session: NoticeSession, event: { readonly type: string; readonly data?: unknown }): void {
    if (event.type === 'turn/start') {
      this.cancel(session.id)
      return
    }
    if (event.type !== 'turn/end') return
    const notice = turnEndNotice((event.data as { reason?: unknown } | undefined)?.reason)
    if (notice === undefined) this.cancel(session.id)
    else this.schedule(session, notice)
  }

  /**
   * Wait the delay, then push `event` for `session` unless it is settled.
   * Returns the token that `cancel` takes to settle only this one, or
   * undefined when nothing was scheduled.
   */
  schedule(session: NoticeSession, event: SessionNoticeEvent, tool?: string): number | undefined {
    if (this.#disposed || isChild(session) || !this.#options.hasDevices()) return undefined
    this.cancel(session.id)
    const token = this.#nextToken++
    const timer = setTimeout(() => {
      if (this.#pending.get(session.id)?.token !== token) return
      this.#pending.delete(session.id)
      this.#fire(session, event, tool)
    }, Math.max(0, this.#options.delayMs()))
    // A pending push must not keep the process alive on shutdown.
    timer.unref?.()
    this.#pending.set(session.id, { token, timer })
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

  pendingCount(): number {
    return this.#pending.size
  }

  /** The approval service as dsh-claude asks it, with a push while the
   *  request stays open. */
  wrapApproval(approval: Pick<ApprovalService, 'request'>): Pick<ApprovalService, 'request'> {
    return {
      request: async request => {
        const session = request.agent.session as unknown as NoticeSession
        const token = this.schedule(session, 'permission', request.toolName)
        try {
          return await approval.request(request)
        } finally {
          if (token !== undefined) this.cancel(session.id, token)
        }
      },
    }
  }

  /** The question service, likewise. A question drawn as an approval card is
   *  a permission ask (the "always allow" path); its tool name is not on the
   *  request, and the question text must not leave the box. */
  wrapQuestions(questions: Pick<UserQuestionService, 'ask'>): Pick<UserQuestionService, 'ask'> {
    return {
      ask: async request => {
        // A question with no agent belongs to no session a push could open.
        const session = request.agent?.session as unknown as NoticeSession | undefined
        const asPermission = request.questions.some(question => question.intent?.kind === 'approval')
        const token = session === undefined ? undefined : this.schedule(session, asPermission ? 'permission' : 'question')
        try {
          return await questions.ask(request)
        } finally {
          if (session !== undefined && token !== undefined) this.cancel(session.id, token)
        }
      },
    }
  }

  dispose(): void {
    this.#disposed = true
    for (const pending of this.#pending.values()) clearTimeout(pending.timer)
    this.#pending.clear()
  }

  #fire(session: NoticeSession, event: SessionNoticeEvent, tool: string | undefined): void {
    let title: string | undefined
    try {
      title = this.#options.titleOf(session)
    } catch {
      title = undefined
    }
    const payload: PushPayload = { title: pushTitle(title), body: pushBody(event, tool), session: session.id, event }
    void this.#options.send(payload).catch((error: unknown) => {
      this.#options.warn(`dsh-claude: session push failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
}
