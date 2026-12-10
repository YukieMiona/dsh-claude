/** DSH's runtime context, the part of it Claude can use.
 *
 *  Before each step DSH adds a `runtime-context` message with named sections
 *  (working directory, file policy, Timeline plan, subagent identity, …) when
 *  they change. The prompt filter kept all of it from Claude (2026-12-10:
 *  26 snapshots in one session, none read). Claude Code has its own working
 *  directory and permission mode, so those sections would only mislead it;
 *  the ones below tell it what only DSH knows. */

/** Sections Claude reads. */
export const FORWARDED_SECTIONS: readonly string[] = ['timeline:state', 'subagent:identity', 'harness:source', 'app:web-surface']

/** Longest text kept from one section. */
const MAX_SECTION_CHARS = 4000

interface Section { readonly name: string; readonly text: string }
interface ContextMessage { readonly role: string; readonly source?: unknown }

/** The forwarded sections of the newest runtime-context message, or undefined when there is none. */
export function runtimeSections(messages: readonly ContextMessage[]): Section[] | undefined {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const source = messages[at]!.source as { kind?: unknown; sections?: unknown } | undefined
    if (messages[at]!.role !== 'user' || source?.kind !== 'runtime-context') continue
    if (!Array.isArray(source.sections)) return undefined
    return (source.sections as unknown[])
      .filter((section): section is Section => typeof (section as Section)?.name === 'string' && typeof (section as Section)?.text === 'string')
      .filter(section => FORWARDED_SECTIONS.includes(section.name))
      .map(section => ({ name: section.name, text: section.text.length > MAX_SECTION_CHARS ? `${section.text.slice(0, MAX_SECTION_CHARS)} …` : section.text }))
  }
  return undefined
}

/** Remembers, per session, what Claude last read, and gives only a change. */
export class RuntimeContextForwarder {
  readonly #sent = new Map<string, string>()

  /** The reminder to put ahead of this turn's prompt, or undefined when nothing
   *  changed. A prompt that is a slash command gets none and keeps the change
   *  for the next turn: Claude Code runs a command only when the prompt starts
   *  with "/" (2026-12-10: "/goal clear" arrived as text behind the reminder). */
  next(sessionId: string, messages: readonly ContextMessage[], prompt?: unknown): string | undefined {
    if (isSlashCommand(prompt)) return undefined
    const sections = runtimeSections(messages)
    if (sections === undefined) return undefined
    const key = JSON.stringify(sections)
    const before = this.#sent.get(sessionId)
    if (before === key) return undefined
    this.#sent.delete(sessionId)
    this.#sent.set(sessionId, key)
    if (this.#sent.size > 500) this.#sent.delete(this.#sent.keys().next().value!)
    // Emptied (DSH's CLEARED snapshot, or none of these sections left): say
    // so once, or Claude keeps acting on the last plan it read.
    if (sections.length === 0) {
      return before === undefined ? undefined : '<system-reminder>\nDSH runtime context: none. Earlier DSH runtime context no longer applies.\n</system-reminder>'
    }
    // As DSH does: a closing tag inside a section must not end the reminder.
    const body = sections.map(section => section.text).join('\n\n').replace(/<\/system-reminder\s*>/gi, tag => `<\\${tag.slice(1)}`)
    const intro = before === undefined
      ? 'DSH runtime context for this session (state at turn start, not a request):'
      : 'DSH runtime context for this session (state at turn start, not a request). It replaces the earlier version:'
    return `<system-reminder>\n${intro}\n${body}\n</system-reminder>`
  }
}

/** Whether a Claude prompt is a slash command: text that starts with "/". */
export function isSlashCommand(prompt: unknown): boolean {
  const text = typeof prompt === 'string' ? prompt
    : Array.isArray(prompt) ? (prompt.find(block => (block as { type?: unknown })?.type === 'text') as { text?: string } | undefined)?.text ?? ''
      : ''
  return text.trimStart().startsWith('/')
}
