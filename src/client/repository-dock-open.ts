import { useCallback, useSyncExternalStore } from 'react'

// The repository line sits under the composer and the panel it opens sits
// above it: two Host slots, so the open state lives here, per session.
const opened = new Map<string, boolean>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The user's choice for this session; `undefined` until the line is clicked. */
export function repositoryDockOpen(sessionId: string): boolean | undefined {
  return opened.get(sessionId)
}

export function setRepositoryDockOpen(sessionId: string, open: boolean): void {
  if (opened.get(sessionId) === open) return
  opened.set(sessionId, open)
  for (const listener of [...listeners]) listener()
}

/** Forget every session's choice (tests, and a Host reload in effect). */
export function clearRepositoryDockOpen(): void {
  if (opened.size === 0) return
  opened.clear()
  for (const listener of [...listeners]) listener()
}

/** The session's open state, `fallback` until the user picks one. */
export function useRepositoryDockOpen(sessionId: string, fallback: boolean): readonly [boolean, (open: boolean) => void] {
  const chosen = useSyncExternalStore(subscribe, () => opened.get(sessionId), () => opened.get(sessionId))
  const set = useCallback((open: boolean) => { setRepositoryDockOpen(sessionId, open) }, [sessionId])
  return [chosen ?? fallback, set]
}
