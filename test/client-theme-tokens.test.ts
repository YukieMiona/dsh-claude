// Every DSH design token the client reads must exist in the DSH theme. An
// unknown `var(--dsw-*)` falls back silently: `var(--dsw-static-white)` left
// the primary button text in the inherited colour (found 2026-12-11).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const themeDir = join(root, 'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles')

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return /\.(ts|tsx)$/u.test(entry.name) ? [path] : []
  })
}

describe('client theme tokens', () => {
  it('reads only --dsw tokens that the DSH theme defines', () => {
    const defined = new Set<string>()
    for (const name of readdirSync(themeDir).filter(file => file.endsWith('.css'))) {
      for (const match of readFileSync(join(themeDir, name), 'utf8').matchAll(/(--dsw-[\w-]+)\s*:/gu)) defined.add(match[1]!)
    }
    for (const file of files(join(root, 'src/client'))) {
      for (const match of readFileSync(file, 'utf8').matchAll(/(--dsw-[\w-]+)\s*:/gu)) defined.add(match[1]!)
    }
    expect(defined.size).toBeGreaterThan(100)
    const unknown = new Set<string>()
    for (const file of files(join(root, 'src/client'))) {
      for (const match of readFileSync(file, 'utf8').matchAll(/var\((--dsw-[\w-]+)/gu)) {
        if (!defined.has(match[1]!)) unknown.add(`${match[1]!} in ${file.slice(root.length + 1)}`)
      }
    }
    expect([...unknown].sort()).toEqual([])
  })
})
