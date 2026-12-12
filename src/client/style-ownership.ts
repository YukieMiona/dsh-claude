import { useSyncExternalStore } from 'react'

/** Claude Style marks the body while it draws its own permission control
 *  (`data-dsh-claude-permissions`, set by its permissions feature and removed
 *  when that feature stops). Settings both plugins offer belong to Claude
 *  Style (owner, 2026-12-12), so this plugin's selector steps aside then. */
const STYLE_ATTRIBUTE = 'data-dsh-claude-style'
const PERMISSIONS_ATTRIBUTE = 'data-dsh-claude-permissions'

export function styleOwnsPermissions(): boolean {
  const body = globalThis.document?.body
  return body !== undefined && body !== null && body.hasAttribute(STYLE_ATTRIBUTE) && body.hasAttribute(PERMISSIONS_ATTRIBUTE)
}

function subscribe(listener: () => void): () => void {
  const body = globalThis.document?.body
  if (body === undefined || body === null || typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(listener)
  observer.observe(body, { attributes: true, attributeFilter: [STYLE_ATTRIBUTE, PERMISSIONS_ATTRIBUTE] })
  return () => { observer.disconnect() }
}

/** Whether Claude Style's permission control is on, live. */
export function useStyleOwnsPermissions(): boolean {
  return useSyncExternalStore(subscribe, styleOwnsPermissions, () => false)
}
