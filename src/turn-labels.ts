/** Prompts that the supervisor writes into a session for turns that Claude
 *  Code started by itself. DSH stores them as user messages, so the client
 *  needs the same texts to keep them out of the prompt history. */

/** A turn Claude Code started by itself. The CLI does not pass on the text
 *  that started it, so this says where it came from and nothing more. */
export const FOREIGN_TURN_LABEL = 'Claude Code started this turn itself, most often to answer a message from another Claude session.'
export const TASK_REACTION_LABEL = 'A background task finished after the last turn; Claude Code is reacting to it.'
export const REATTACHED_TURN_LABEL = 'DSH restarted while Claude Code was working; this turn shows the rest of its work.'

/** The answer of a turn whose inputs Claude already has: nothing is sent.
 *  An answer, not a label: the Host draws a turn with an empty answer blank. */
export const ALREADY_SENT_TO_CLAUDE = '_Claude Code already has this input; its work is shown in an earlier turn._'

/** The labels above: never a prompt the owner typed. */
export const SUPERVISOR_TURN_LABELS: ReadonlySet<string> = new Set([FOREIGN_TURN_LABEL, TASK_REACTION_LABEL, REATTACHED_TURN_LABEL])
