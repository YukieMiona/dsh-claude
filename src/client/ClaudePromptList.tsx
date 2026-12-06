import { useEffect, useId, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import * as styles from './styles.ts'

/** Which session a plugin overlay is open for; owned by the plugin, so a key
 *  handler can open it without a window event or a global. */
export interface OverlayChannel {
  getSnapshot(): string | undefined
  subscribe(listener: () => void): () => void
  open(sessionId: string): void
  close(): void
}

export function createOverlayChannel(): OverlayChannel {
  let current: string | undefined
  const listeners = new Set<() => void>()
  const set = (next: string | undefined): void => {
    if (next === current) return
    current = next
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => current,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    open: sessionId => { set(sessionId) },
    close: () => { set(undefined) },
  }
}

export function useOverlayOpen(channel: OverlayChannel | undefined): string | undefined {
  return useSyncExternalStore(
    channel?.subscribe ?? NO_SUBSCRIBE,
    channel?.getSnapshot ?? NOTHING,
    channel?.getSnapshot ?? NOTHING,
  )
}

const NO_SUBSCRIBE = (): (() => void) => () => {}
const NOTHING = (): undefined => undefined

/** Next highlighted row for one arrow key; clamps at both ends. */
export function moveHighlight(index: number, count: number, key: 'ArrowUp' | 'ArrowDown'): number {
  if (count === 0) return 0
  return key === 'ArrowDown' ? Math.min(count - 1, index + 1) : Math.max(0, index - 1)
}

export interface ClaudePromptListProps {
  readonly title: string
  readonly closeLabel: string
  readonly items: readonly string[]
  readonly onPick: (index: number) => void
  readonly onClose: () => void
  /** With a field: the rows are filtered by the caller as the query changes. */
  readonly search?: { readonly label: string; readonly query: string; readonly onQuery: (query: string) => void }
}

/** A compact keyboard list of prompts: Up/Down move, Enter picks, Esc closes (Modal). */
export function ClaudePromptList({ title, closeLabel, items, onPick, onClose, search }: ClaudePromptListProps) {
  const [highlight, setHighlight] = useState(0)
  const id = useId()
  // A new query starts at the newest match.
  useEffect(() => { setHighlight(0) }, [search?.query])
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlight(index => moveHighlight(index, items.length, event.key as 'ArrowUp' | 'ArrowDown'))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (items[highlight] !== undefined) onPick(highlight)
    }
  }
  useEffect(() => {
    if (typeof document === 'undefined') return
    document.getElementById(`${id}-${highlight}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, highlight])
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      closeLabel={closeLabel}
      className="dshClaudeRepositoryActionModal dshClaudeUtilityDialog"
      contentClassName="dshClaudeRepositoryActionModalContent dshClaudeUtilityContent"
      onKeyDownCapture={onKeyDownCapture}
    >
      <style data-dsh-claude-prompt-list-styles>{styles.diffModalCss}</style>
      {search === undefined ? null : (
        <input
          data-modal-autofocus
          type="search"
          aria-label={search.label}
          placeholder={search.label}
          value={search.query}
          style={styles.promptListSearch}
          onChange={event => { search.onQuery(event.currentTarget.value) }}
          aria-activedescendant={items.length === 0 ? undefined : `${id}-${highlight}`}
          aria-controls={`${id}-list`}
        />
      )}
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={title}
        tabIndex={search === undefined ? 0 : -1}
        {...(search === undefined ? { 'data-modal-autofocus': '' } : {})}
        aria-activedescendant={items.length === 0 ? undefined : `${id}-${highlight}`}
        style={styles.promptList}
      >
        {items.map((text, index) => (
          <div
            key={index}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === highlight}
            data-dsh-claude-prompt-row=""
            style={index === highlight ? { ...styles.promptListRow, ...styles.promptListRowActive } : styles.promptListRow}
            onMouseEnter={() => { setHighlight(index) }}
            onClick={() => { onPick(index) }}
          >
            {text}
          </div>
        ))}
      </div>
    </Modal>
  )
}
