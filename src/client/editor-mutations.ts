/** Whether a batch of DOM changes touched anything outside a text editor.
 *
 *  The plugin's page-wide observers look for Host chrome (preset seats, hero
 *  controls, rewind seats) that never lives inside an editor. Without this
 *  filter every keystroke in the composer woke all of them, and each ran a
 *  document-wide `querySelectorAll`: measured at about 22 ms a key on a CPU
 *  slowed ten times, on a page where typing already cost far more than that. */
export function touchesOutsideEditors(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    const node = record.target
    const element = node.nodeType === 1 ? node as Element : node.parentElement
    if (element === null || element.closest('[contenteditable="true"]') === null) return true
  }
  return false
}
