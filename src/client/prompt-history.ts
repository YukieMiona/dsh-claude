/** Prompt history for Claude composers: Up/Down recall and the Ctrl+R search.
 *
 *  The list is every prompt typed in a DSH session that shares this session's
 *  working directory, the way the Claude Code CLI keeps one history per
 *  project. It comes from the Host's own log: a typed prompt is a
 *  `user/message` event with `source.kind === 'user'` (the same record the
 *  Host's own recall reads, `loadedPrompts` in the conversation facade).
 *
 *  Ported in part from oh-my-claude (MIT, lcestou): recall.ts, history-search.tsx. */

import { SUPERVISOR_TURN_LABELS } from '../turn-labels.ts'

/** Upper bounds: sessions read per refresh, messages per session page, prompts kept. */
export const HISTORY_SESSION_LIMIT = 30
export const HISTORY_PAGE_MESSAGES = 60
export const HISTORY_PROMPT_LIMIT = 200

export interface HistoryPrompt {
  readonly text: string
  readonly time: number
  readonly sessionId: string
}

interface RecordLike {
  readonly type?: unknown
  readonly event?: { readonly type?: unknown; readonly time?: unknown; readonly data?: unknown }
}

/** The typed prompts of one page of log records, oldest first. */
export function promptsOfRecords(sessionId: string, records: readonly unknown[]): HistoryPrompt[] {
  const prompts: HistoryPrompt[] = []
  for (const raw of records) {
    const record = raw as RecordLike
    if (record?.type !== 'event' || record.event?.type !== 'user/message') continue
    const data = record.event.data as { source?: { kind?: unknown }; content?: unknown } | undefined
    if (data?.source?.kind !== 'user' || !Array.isArray(data.content)) continue
    const text = data.content
      .map(block => {
        const item = block as { type?: unknown; text?: unknown }
        return item?.type === 'text' && typeof item.text === 'string' ? item.text : ''
      })
      .join('')
    if (text.trim() === '' || SUPERVISOR_TURN_LABELS.has(text)) continue
    prompts.push({ text, time: typeof record.event.time === 'number' ? record.event.time : 0, sessionId })
  }
  return prompts
}

/** Newest first; the current session wins a tie so its own last prompt comes
 *  back first; a prompt sent twice in a row is kept once, as a shell does. */
export function mergeHistory(prompts: readonly HistoryPrompt[], currentSessionId: string | undefined, limit = HISTORY_PROMPT_LIMIT): string[] {
  const sorted = prompts
    .map((prompt, index) => ({ prompt, index }))
    .sort((left, right) => right.prompt.time - left.prompt.time
      || Number(right.prompt.sessionId === currentSessionId) - Number(left.prompt.sessionId === currentSessionId)
      // Same session and time: later in the log is newer.
      || right.index - left.index)
  const texts: string[] = []
  for (const { prompt } of sorted) {
    if (texts.at(-1) === prompt.text) continue
    texts.push(prompt.text)
    if (texts.length >= limit) break
  }
  return texts
}

/** Walk state: `index` -1 means the user's own draft is shown, saved in `draft`. */
export interface RecallWalk {
  readonly entries: readonly string[]
  readonly index: number
  readonly draft: string
  /** The text last written into the composer; any other draft ends the walk. */
  readonly shown: string | undefined
}

export const IDLE_WALK: RecallWalk = { entries: [], index: -1, draft: '', shown: undefined }

export interface RecallMove {
  readonly walk: RecallWalk
  /** New composer text; undefined leaves the key to the editor. */
  readonly set?: string
}

/** One Up or Down. A walk that was edited (the draft differs from what it
 *  wrote) restarts from the current draft, as the CLI does. */
export function recallStep(walk: RecallWalk, key: 'up' | 'down', draft: string, entries: readonly string[]): RecallMove {
  const live = walk.shown !== undefined && walk.shown === draft && walk.index >= 0
  const current: RecallWalk = live ? walk : { entries, index: -1, draft, shown: undefined }
  if (key === 'up') {
    const index = current.index + 1
    const text = current.entries[index]
    if (text === undefined) return { walk: current }
    return { walk: { ...current, index, shown: text }, set: text }
  }
  if (current.index < 0) return { walk: current }
  if (current.index === 0) return { walk: { ...current, index: -1, shown: undefined }, set: current.draft }
  const index = current.index - 1
  const text = current.entries[index] ?? ''
  return { walk: { ...current, index, shown: text }, set: text }
}

/** A walk read from the first batch of a list that has since filled: move
 *  it onto the fuller list, at the entry it shows, so Up goes on to the
 *  older prompts. The walk is returned unchanged when `latest` is no longer
 *  or does not hold the entry shown. */
export function extendWalk(walk: RecallWalk, latest: readonly string[] | undefined): RecallWalk {
  if (latest === undefined || latest.length <= walk.entries.length || walk.shown === undefined) return walk
  const index = latest.indexOf(walk.shown)
  return index < 0 ? walk : { ...walk, entries: latest, index }
}

/** Substring match, case-insensitive, order kept (newest first). */
export function searchHistory(entries: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase()
  return needle === '' ? [...entries] : entries.filter(entry => entry.toLowerCase().includes(needle))
}

/** Whether a press is the second of a double press: same target, within the interval. */
export function doublePress(first: { at: number; target: string } | undefined, at: number, target: string, intervalMs: number): boolean {
  return first !== undefined && first.target === target && at - first.at <= intervalMs
}

/** Hard line breaks in a slice of the composer DOM. Lexical draws a hard
 *  line as a `<br>` or as a new block, so the text alone cannot answer it. */
function breaksIn(fragment: DocumentFragment): number {
  let breaks = 0
  let blocks = 0
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      breaks += ((node.textContent ?? '').match(/\n/gu) ?? []).length
      return
    }
    const tag = (node as Element).tagName
    if (tag === 'BR') breaks += 1
    else if (tag !== undefined && /^(P|DIV|LI|BLOCKQUOTE|PRE|H[1-6])$/u.test(tag)) blocks += 1
    for (const child of Array.from(node.childNodes)) visit(child)
  }
  visit(fragment)
  // A slice that crosses blocks holds part of each; the gaps are the breaks.
  return breaks + Math.max(0, blocks - 1)
}

/** Whether the caret is on the first or last line of the draft. Logical
 *  breaks decide first; a wrapped line is then checked against the layout,
 *  where the browser gives one (jsdom does not). */
export function caretEdge(root: Element, selection: Selection | null): { first: boolean; last: boolean } {
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) return { first: false, last: false }
  const node = selection.focusNode
  if (node === null || !root.contains(node)) return { first: false, last: false }
  const document = root.ownerDocument
  const head = document.createRange()
  head.setStart(root, 0)
  head.setEnd(node, selection.focusOffset)
  const tail = document.createRange()
  tail.setStart(node, selection.focusOffset)
  tail.setEnd(root, root.childNodes.length)
  return {
    first: breaksIn(head.cloneContents()) === 0 && !wraps(head),
    last: breaksIn(tail.cloneContents()) === 0 && !wraps(tail),
  }
}

/** Whether a range spans more than one visual row (a soft-wrapped line). */
function wraps(range: Range): boolean {
  if (typeof range.getClientRects !== 'function') return false
  const rects = Array.from(range.getClientRects()).filter(rect => rect.height > 0)
  if (rects.length < 2) return false
  const height = Math.min(...rects.map(rect => rect.height))
  const tops = rects.map(rect => rect.top)
  return Math.max(...tops) - Math.min(...tops) > height / 2
}

export interface HistorySessionRow {
  readonly sessionId: string
  readonly updatedAt: number
  readonly cwd?: string
  readonly parentSessionId?: string
}

export interface PromptHistoryDeps {
  /** Top-level sessions with their working directory. */
  rows(): readonly HistorySessionRow[]
  /** One page of a session's log, newest messages. */
  page(sessionId: string, maxMessages: number): Promise<readonly unknown[]>
}

/** Prompt lists cached per working directory; refreshed on demand, never on a timer. */
export class PromptHistory {
  readonly #cache = new Map<string, { entries: readonly string[]; stale: boolean; read?: boolean; loading?: Promise<readonly string[]> }>()

  constructor(private readonly deps: PromptHistoryDeps) {}

  /** A session list change: every list may hold a new prompt now. The read
   *  waits for the next use, so a busy list costs nothing. */
  markStale(): void {
    for (const entry of this.#cache.values()) entry.stale = true
  }

  /** The cached list right away (maybe stale), or undefined before the first read. */
  peek(cwd: string): readonly string[] | undefined {
    return this.#cache.get(cwd)?.entries
  }

  /** The list. A stale one that was read before answers at once and is read
   *  again behind it, so a recall right after a send does not wait on up to
   *  30 session pages; only the first read of a directory is waited for.
   *  Concurrent callers share one read. */
  load(cwd: string, currentSessionId: string | undefined): Promise<readonly string[]> {
    const cached = this.#cache.get(cwd)
    if (cached !== undefined && !cached.stale) return Promise.resolve(cached.entries)
    if (cached?.read === true) {
      if (cached.loading === undefined) void this.#refresh(cwd, currentSessionId, cached)
      return Promise.resolve(cached.entries)
    }
    if (cached?.loading !== undefined) return cached.loading
    const entry = cached ?? { entries: [], stale: true }
    this.#cache.set(cwd, entry)
    return this.#refresh(cwd, currentSessionId, entry)
  }

  #refresh(cwd: string, currentSessionId: string | undefined, entry: { entries: readonly string[]; stale: boolean; read?: boolean; loading?: Promise<readonly string[]> }): Promise<readonly string[]> {
    // A list change during the read leaves the result stale: it may lack
    // the prompt that caused the change.
    entry.stale = false
    // The first batch (this session and the two newest others) answers the
    // caller; the older sessions fill the list behind it. Reading all 30
    // first took over 10 s live (2026-12-06).
    let first: ((entries: readonly string[]) => void) | undefined
    const answered = new Promise<readonly string[]>(resolve => { first = resolve })
    const partial = (entries: readonly string[]): void => {
      if (entry.loading !== loading) return
      entry.entries = entries
      entry.read = true
      first?.(entries)
      first = undefined
    }
    const loading: Promise<readonly string[]> = this.#read(cwd, currentSessionId, partial).then(entries => {
      if (entry.loading === loading) {
        entry.entries = entries
        entry.read = true
        delete entry.loading
      }
      first?.(entries)
      return entries
    }, () => {
      if (entry.loading === loading) {
        entry.stale = true
        delete entry.loading
      }
      first?.(entry.entries)
      return entry.entries
    })
    entry.loading = loading
    return answered
  }

  async #read(cwd: string, currentSessionId: string | undefined, partial: (entries: readonly string[]) => void): Promise<readonly string[]> {
    const rows = this.deps.rows()
      .filter(row => row.cwd === cwd && row.parentSessionId === undefined)
      .sort((left, right) => Number(right.sessionId === currentSessionId) - Number(left.sessionId === currentSessionId)
        || right.updatedAt - left.updatedAt)
      .slice(0, HISTORY_SESSION_LIMIT)
    const prompts: HistoryPrompt[] = []
    // Three reads at a time keeps the Host responsive on a small box.
    for (let start = 0; start < rows.length; start += 3) {
      const pages = await Promise.all(rows.slice(start, start + 3).map(row =>
        this.deps.page(row.sessionId, HISTORY_PAGE_MESSAGES).then(records => promptsOfRecords(row.sessionId, records), () => [])))
      for (const page of pages) prompts.push(...page)
      if (start + 3 < rows.length) partial(mergeHistory(prompts, currentSessionId))
    }
    return mergeHistory(prompts, currentSessionId)
  }
}

/** The list snapshot as the Host's directory rule reads it. */
export interface DirectoryListState {
  readonly byId: Readonly<Record<string, { readonly id?: string; readonly sessionId?: string; readonly updatedAt: number; readonly parentSessionId?: string; readonly cwd?: string; readonly projectionValues?: object }>>
  readonly projectionsBySession?: Readonly<Record<string, { readonly values?: object } | undefined>>
}

/** A session's directory from the list snapshot: the Host's selectSessionDirectory, inlined. */
export function listedDirectory(state: DirectoryListState, sessionId: string): string | undefined {
  const projected = (values: object | undefined): string | undefined => {
    const value: unknown = values === undefined ? undefined : Reflect.get(values, 'workingDirectory')
    return typeof value === 'string' ? value : undefined
  }
  return projected(state.projectionsBySession?.[sessionId]?.values)
    ?? projected(state.byId[sessionId]?.projectionValues)
    ?? state.byId[sessionId]?.cwd
}

/** The history rows of the list snapshot. The client list keys its rows by
 *  `id` (seen live 2026-12-06: no `sessionId` field), so reading
 *  `sessionId` sent every page read out with no session. */
export function historyRows(state: DirectoryListState): HistorySessionRow[] {
  return Object.entries(state.byId).map(([key, row]) => {
    const cwd = listedDirectory(state, key)
    return {
      sessionId: row.id ?? row.sessionId ?? key,
      updatedAt: row.updatedAt,
      ...(row.parentSessionId === undefined ? {} : { parentSessionId: row.parentSessionId }),
      ...(cwd === undefined ? {} : { cwd }),
    }
  })
}
