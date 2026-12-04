import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'

import { touchesOutsideEditors } from '../src/client/editor-mutations.ts'

describe('editor mutation filter', () => {
  it('ignores changes inside a contenteditable editor, and passes every other change', () => {
    const { document } = new JSDOM('<div id="header"><span>Claude</span></div><div contenteditable="true"><p id="line">ab</p></div>').window
    const editor = document.querySelector('[contenteditable="true"]')!
    const line = document.getElementById('line')!
    const record = (target: Node) => ({ target }) as unknown as MutationRecord
    // Typing: the text node, its paragraph, and the editor root itself.
    expect(touchesOutsideEditors([record(line.firstChild!), record(line), record(editor)])).toBe(false)
    // Anything else in the batch is a change the observers must see.
    expect(touchesOutsideEditors([record(line.firstChild!), record(document.getElementById('header')!)])).toBe(true)
    expect(touchesOutsideEditors([record(document.querySelector('span')!.firstChild!)])).toBe(true)
  })
})
