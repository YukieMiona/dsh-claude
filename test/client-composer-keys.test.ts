// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  caretEdge, doublePress, extendWalk, IDLE_WALK, mergeHistory, PromptHistory, promptsOfRecords, recallStep, searchHistory,
  HISTORY_SESSION_LIMIT, type HistorySessionRow,
} from '../src/client/prompt-history.ts'
import { REATTACHED_TURN_LABEL, SUPERVISOR_TURN_LABELS } from '../src/turn-labels.ts'
import { installComposerKeys, registerFixedRows, watchEscapeSequence, type FixedInput } from '../src/client/composer-keys.ts'

const userEvent = (text: string, time: number, kind = 'user') => ({
  type: 'event',
  event: { type: 'user/message', seq: time, time, data: { role: 'user', source: { kind }, content: [{ type: 'text', text }] } },
})

describe('prompt history rules', () => {
  it('reads only typed prompts from the Host log', () => {
    const records = [
      userEvent('fix the bug', 1),
      userEvent('agent note', 2, 'agent'),
      { type: 'event', event: { type: 'assistant/message', seq: 3, time: 3, data: {} } },
      userEvent('   ', 4),
    ]
    expect(promptsOfRecords('s', records)).toEqual([{ text: 'fix the bug', time: 1, sessionId: 's' }])
  })

  it('leaves out the prompts the supervisor writes for turns Claude Code started', () => {
    const records = [userEvent('fix the bug', 1), ...[...SUPERVISOR_TURN_LABELS].map((label, index) => userEvent(label, index + 2))]
    expect(promptsOfRecords('s', records).map(prompt => prompt.text)).toEqual(['fix the bug'])
    expect(SUPERVISOR_TURN_LABELS.has(REATTACHED_TURN_LABEL)).toBe(true)
  })

  it('moves a walk from the first batch onto the filled list at the entry it shows', () => {
    const first = recallStep(IDLE_WALK, 'up', '', ['mine'])
    expect(recallStep(first.walk, 'up', 'mine', first.walk.entries).set).toBeUndefined()
    const extended = extendWalk(first.walk, ['other newer', 'mine', 'older'])
    expect(extended.index).toBe(1)
    expect(recallStep(extended, 'up', 'mine', extended.entries).set).toBe('older')
    expect(extendWalk(first.walk, ['mine'])).toBe(first.walk)
    expect(extendWalk(first.walk, undefined)).toBe(first.walk)
    expect(extendWalk(first.walk, ['a', 'b'])).toBe(first.walk)
  })

  it('merges newest first, the current session first on a tie, repeats folded, bounded', () => {
    const merged = mergeHistory([
      { text: 'old', time: 1, sessionId: 'b' },
      // Listed first, so only the tie rule puts it ahead.
      { text: 'mine', time: 5, sessionId: 'a' },
      { text: 'other', time: 5, sessionId: 'b' },
      { text: 'again', time: 6, sessionId: 'a' },
      { text: 'again', time: 7, sessionId: 'a' },
    ], 'a')
    expect(merged).toEqual(['again', 'mine', 'other', 'old'])
    expect(mergeHistory([{ text: 'x', time: 1, sessionId: 'a' }, { text: 'y', time: 2, sessionId: 'a' }], 'a', 1)).toEqual(['y'])
  })

  it('walks like the CLI: the unsent draft comes back past the newest entry', () => {
    const entries = ['newest', 'older']
    let move = recallStep(IDLE_WALK, 'up', 'my draft', entries)
    expect(move.set).toBe('newest')
    move = recallStep(move.walk, 'up', 'newest', entries)
    expect(move.set).toBe('older')
    expect(recallStep(move.walk, 'up', 'older', entries).set).toBeUndefined()
    move = recallStep(move.walk, 'down', 'older', entries)
    expect(move.set).toBe('newest')
    move = recallStep(move.walk, 'down', 'newest', entries)
    expect(move.set).toBe('my draft')
    expect(recallStep(move.walk, 'down', 'my draft', entries).set).toBeUndefined()
  })

  it('restarts the walk from an edited recall', () => {
    const first = recallStep(IDLE_WALK, 'up', '', ['a', 'b'])
    const edited = recallStep(first.walk, 'up', 'a!', ['a', 'b'])
    expect(edited.set).toBe('a')
    expect(edited.walk.draft).toBe('a!')
  })

  it('searches by substring, case-insensitive, order kept', () => {
    expect(searchHistory(['Fix tests', 'add docs', 'fix lint'], 'FIX')).toEqual(['Fix tests', 'fix lint'])
    expect(searchHistory(['a', 'b'], '  ')).toEqual(['a', 'b'])
  })

  it('counts a double press only inside the interval and on the same target', () => {
    expect(doublePress(undefined, 100, 's', 500)).toBe(false)
    expect(doublePress({ at: 100, target: 's' }, 600, 's', 500)).toBe(true)
    expect(doublePress({ at: 100, target: 's' }, 601, 's', 500)).toBe(false)
    expect(doublePress({ at: 100, target: 's' }, 200, 't', 500)).toBe(false)
  })
})

function caretIn(root: Element, node: Node, offset: number): Selection {
  const selection = document.getSelection()!
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  void root
  return selection
}

describe('caret edge', () => {
  it('finds the first and last line across <br> and blocks', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p><span>ab</span><br><span>cd</span></p><p><span>ef</span></p>'
    document.body.appendChild(root)
    const [ab, cd, ef] = [...root.querySelectorAll('span')].map(span => span.firstChild!)
    expect(caretEdge(root, caretIn(root, ab!, 1))).toEqual({ first: true, last: false })
    expect(caretEdge(root, caretIn(root, cd!, 1))).toEqual({ first: false, last: false })
    expect(caretEdge(root, caretIn(root, ef!, 2))).toEqual({ first: false, last: true })
    root.innerHTML = '<p><span>one line</span></p>'
    expect(caretEdge(root, caretIn(root, root.querySelector('span')!.firstChild!, 3))).toEqual({ first: true, last: true })
    root.remove()
  })
})

interface Harness {
  input: HTMLElement
  drafts: Map<string, string>
  hostKeys: string[]
  setDraft: ReturnType<typeof vi.fn>
  openSearch: ReturnType<typeof vi.fn>
  page: ReturnType<typeof vi.fn>
  dispose: () => void
}

function harness(options: { owned?: boolean; searchBound?: boolean; draft?: string; editable?: boolean } = {}): Harness {
  document.body.innerHTML = '<div data-conversation-session="s1"><div data-composer-card><div data-composer-input contenteditable="true"><p><span>x</span></p></div></div></div>'
  const input = document.querySelector<HTMLElement>('[data-composer-input]')!
  const drafts = new Map([['s1', options.draft ?? '']])
  const span = input.querySelector('span')!
  span.textContent = options.draft === undefined || options.draft === '' ? '' : options.draft
  if (span.firstChild === null) span.appendChild(document.createTextNode(''))
  caretIn(input, span.firstChild!, 0)
  const hostKeys: string[] = []
  // The Host's own recall listens on the editor root (Lexical), below the capture.
  input.addEventListener('keydown', event => { hostKeys.push(event.key) })
  const setDraft = vi.fn((sessionId: string, text: string) => { drafts.set(sessionId, text) })
  const openSearch = vi.fn()
  const page = vi.fn(async (sessionId: string) => sessionId === 's1' ? [userEvent('first', 1), userEvent('second', 2)] : [])
  const history = new PromptHistory({ rows: () => [{ sessionId: 's1', updatedAt: 1, cwd: '/repo' }], page })
  const dispose = installComposerKeys({
    document,
    owns: () => options.owned ?? true,
    draft: sessionId => ({ text: drafts.get(sessionId) ?? '', editable: options.editable ?? true }),
    setDraft,
    cwd: () => '/repo',
    history,
    openSearch,
    searchBound: () => options.searchBound ?? true,
  })
  return { input, drafts, hostKeys, setDraft, openSearch, page, dispose }
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

describe('composer keys', () => {
  let current: Harness | undefined
  afterEach(() => { current?.dispose(); current = undefined; document.body.innerHTML = '' })

  it('recalls the newest prompt on Up and keeps the Host recall out', async () => {
    current = harness()
    const event = press(current.input, 'ArrowUp')
    expect(event.defaultPrevented).toBe(true)
    expect(current.hostKeys).toEqual([])
    await vi.waitFor(() => { expect(current!.setDraft).toHaveBeenCalledWith('s1', 'second') })
    // The walk goes on from the shown entry, then Down gives back the draft.
    press(current.input, 'ArrowUp')
    expect(current.setDraft).toHaveBeenLastCalledWith('s1', 'first')
    press(current.input, 'ArrowDown')
    press(current.input, 'ArrowDown')
    expect(current.setDraft).toHaveBeenLastCalledWith('s1', '')
  })

  it('leaves a session it does not own to the Host', () => {
    current = harness({ owned: false })
    const event = press(current.input, 'ArrowUp')
    expect(event.defaultPrevented).toBe(false)
    expect(current.hostKeys).toEqual(['ArrowUp'])
    expect(current.page).not.toHaveBeenCalled()
  })

  it('leaves the arrows to an open composer menu', () => {
    current = harness()
    document.querySelector('[data-composer-card]')!.insertAdjacentHTML('beforeend', '<div data-trigger-menu></div>')
    press(current.input, 'ArrowUp')
    expect(current.hostKeys).toEqual(['ArrowUp'])
  })

  it('moves the caret instead of recalling when it is not on the first line', () => {
    current = harness()
    current.input.innerHTML = '<p><span>ab</span><br><span>cd</span></p>'
    caretIn(current.input, current.input.querySelectorAll('span')[1]!.firstChild!, 1)
    const event = press(current.input, 'ArrowUp')
    expect(event.defaultPrevented).toBe(false)
    expect(current.page).not.toHaveBeenCalled()
  })

  it('opens the search on Ctrl+R and stops the browser reload, except where the app owns it', () => {
    current = harness()
    const event = press(current.input, 'r', { code: 'KeyR', ctrlKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(current.openSearch).toHaveBeenCalledWith('s1')
    current.dispose()
    current = harness({ searchBound: false })
    const desktop = press(current.input, 'r', { code: 'KeyR', ctrlKey: true })
    expect(desktop.defaultPrevented).toBe(false)
    expect(current.openSearch).not.toHaveBeenCalled()
    current.dispose()
    // A draft being sent, or one with chips: no search, no recall.
    current = harness({ editable: false })
    press(current.input, 'r', { code: 'KeyR', ctrlKey: true })
    expect(current.openSearch).not.toHaveBeenCalled()
  })
})

describe('prompt history cache', () => {
  it('reads at most the bounded sessions of one cwd, once until marked stale', async () => {
    const rows: HistorySessionRow[] = [
      ...Array.from({ length: 40 }, (_, index) => ({ sessionId: `s${index}`, updatedAt: index, cwd: '/repo' })),
      { sessionId: 'elsewhere', updatedAt: 99, cwd: '/other' },
      { sessionId: 'child', updatedAt: 99, cwd: '/repo', parentSessionId: 's1' },
    ]
    let suffix = ''
    const page = vi.fn(async (sessionId: string) => [userEvent(sessionId + suffix, Number(sessionId.slice(1)))])
    const history = new PromptHistory({ rows: () => rows, page })
    // The first batch answers: this session and the two newest others.
    const early = await history.load('/repo', 's0')
    expect(early.slice(0, 3)).toEqual(['s39', 's38', 's0'])
    await vi.waitFor(() => { expect(page).toHaveBeenCalledTimes(HISTORY_SESSION_LIMIT) })
    await vi.waitFor(() => { expect(history.peek('/repo')?.length).toBe(HISTORY_SESSION_LIMIT) })
    const entries = history.peek('/repo')!
    expect(page).toHaveBeenCalledTimes(HISTORY_SESSION_LIMIT)
    expect(page.mock.calls.map(call => call[0])).not.toContain('elsewhere')
    expect(page.mock.calls.map(call => call[0])).not.toContain('child')
    expect(page.mock.calls[0]?.[0]).toBe('s0')
    expect(entries[0]).toBe('s39')
    await history.load('/repo', 's0')
    expect(page).toHaveBeenCalledTimes(HISTORY_SESSION_LIMIT)
    history.markStale()
    suffix = ' later'
    // A stale list answers at once and is read again behind it.
    expect(await history.load('/repo', 's0')).toEqual(entries)
    await vi.waitFor(() => { expect(page).toHaveBeenCalledTimes(HISTORY_SESSION_LIMIT * 2) })
  })

  it('reads again when the list changed during a read', async () => {
    let release: (() => void) | undefined
    const rows: HistorySessionRow[] = [{ sessionId: 's1', updatedAt: 1, cwd: '/repo' }]
    let prompt = 'old'
    const page = vi.fn(async (sessionId: string) => {
      const records = [userEvent(`${sessionId} ${prompt}`, 1)]
      if (page.mock.calls.length === 2) await new Promise<void>(resolve => { release = resolve })
      return records
    })
    const history = new PromptHistory({ rows: () => rows, page })
    await history.load('/repo', 's1')
    history.markStale()
    prompt = 'new'
    void history.load('/repo', 's1')
    await vi.waitFor(() => { expect(release).toBeDefined() })
    // A send lands while that read runs.
    history.markStale()
    release!()
    await vi.waitFor(() => { expect(history.peek('/repo')?.[0]).toBe('s1 new') })
    await history.load('/repo', 's1')
    await vi.waitFor(() => { expect(page).toHaveBeenCalledTimes(3) })
  })
})

describe('Esc Esc rewind menu', () => {
  const setup = (state: { idle?: boolean; draft?: string; owned?: boolean } = {}) => {
    document.body.innerHTML = '<div data-conversation-session="s1"><div data-composer-input contenteditable="true"></div></div>'
    const target = document.querySelector('[data-composer-input]')!
    let listener: ((input: FixedInput) => void) | undefined
    let clock = 0
    const open = vi.fn()
    const dispose = watchEscapeSequence({
      document,
      owns: () => state.owned ?? true,
      draft: () => ({ text: state.draft ?? '', editable: true }),
      idle: () => state.idle ?? true,
      openRewindMenu: open,
      stopSequenceMs: () => 500,
      observeFixedInput: next => { listener = next; return () => { listener = undefined } },
      now: () => clock,
    })
    const consume = vi.fn()
    const escape = (at: number): void => {
      clock = at
      press(target, 'Escape')
      listener?.({
        type: 'keydown',
        gesture: { code: 'Escape', control: false, alt: false, shift: false, meta: false, repeat: false, composing: false, defaultPrevented: false },
        context: { modal: null, target },
        consume,
      } as FixedInput)
    }
    return { escape, open, consume, dispose, reset: () => listener?.({ type: 'reset' }) }
  }

  it('opens on two presses inside the interval and never consumes Esc', () => {
    const run = setup()
    run.escape(0)
    run.escape(400)
    expect(run.open).toHaveBeenCalledWith('s1')
    expect(run.consume).not.toHaveBeenCalled()
    run.dispose()
  })

  it('does nothing while running, with a draft, too slow, or after a reset', () => {
    for (const state of [{ idle: false }, { draft: 'typed' }, { owned: false }]) {
      const run = setup(state)
      run.escape(0)
      run.escape(100)
      expect(run.open).not.toHaveBeenCalled()
      run.dispose()
    }
    const slow = setup()
    slow.escape(0)
    slow.escape(501)
    expect(slow.open).not.toHaveBeenCalled()
    slow.reset()
    slow.escape(600)
    expect(slow.open).not.toHaveBeenCalled()
    slow.dispose()
  })

  it('does not count the Esc that closes an open menu', () => {
    const run = setup()
    document.body.insertAdjacentHTML('beforeend', '<div data-trigger-menu></div>')
    run.escape(0)
    document.querySelector('[data-trigger-menu]')!.remove()
    run.escape(100)
    expect(run.open).not.toHaveBeenCalled()
    run.dispose()
  })
})

describe('shortcut rows', () => {
  it('lists each gesture as a fixed input row and reports a refused one', () => {
    const registered: string[] = []
    const report = vi.fn()
    const dispose = registerFixedRows({
      registerFixed: command => {
        if (command.id === 'bad') throw new Error('duplicate')
        registered.push(`${command.id}:${command.keys.join('+')}:${command.group}`)
        return () => { registered.splice(registered.indexOf(command.id), 1) }
      },
      describeBinding: binding => ({ keys: [binding.code] }),
    }, [
      { id: 'recall', label: () => 'Recall', presses: [{ code: 'ArrowUp', modifiers: [] }, { code: 'ArrowDown', modifiers: [] }] },
      { id: 'bad', label: () => 'Bad', presses: [{ code: 'KeyR', modifiers: ['control'] }] },
    ], report)
    expect(registered).toEqual(['recall:ArrowUp+ArrowDown:input'])
    expect(report).toHaveBeenCalledWith('shortcut row bad: duplicate')
    dispose()
  })
})

describe('session directory for prompt history', () => {
  it('reads the projected working directory before the list row cwd, as the Host does', async () => {
    const { listedDirectory } = await import('../src/client/prompt-history.ts')
    const state = {
      byId: {
        a: { sessionId: 'a', updatedAt: 1, cwd: '/old' },
        b: { sessionId: 'b', updatedAt: 1, projectionValues: { workingDirectory: '/repo' } },
        c: { sessionId: 'c', updatedAt: 1 },
      },
      projectionsBySession: { a: { values: { workingDirectory: '/live' } } },
    }
    expect(listedDirectory(state, 'a')).toBe('/live')
    expect(listedDirectory(state, 'b')).toBe('/repo')
    expect(listedDirectory(state, 'c')).toBeUndefined()
    expect(listedDirectory(state, 'missing')).toBeUndefined()
  })
  it('names each row by the list key the client uses, not a sessionId field', async () => {
    const { historyRows } = await import('../src/client/prompt-history.ts')
    const rows = historyRows({ byId: { 'session-a': { id: 'session-a', updatedAt: 5, cwd: '/repo' }, 'session-b': { updatedAt: 6, parentSessionId: 'session-a', cwd: '/repo' } } })
    expect(rows).toEqual([
      { sessionId: 'session-a', updatedAt: 5, cwd: '/repo' },
      { sessionId: 'session-b', updatedAt: 6, parentSessionId: 'session-a', cwd: '/repo' },
    ])
  })
})
