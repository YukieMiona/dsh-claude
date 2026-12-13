/** The repository is public: it holds material for outside users and
 *  contributors only. This test fails on host paths, private host names and
 *  dated notes that cite one person's decisions. */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')

// Split so that this file does not match itself.
const join2 = (a: string, b: string): string => a + b
const PATTERNS: readonly (string | RegExp)[] = [
  join2('/root/', 'Desktop'),
  join2('/root/', '.dsh'),
  join2('/root/', '.claude'),
  join2('/tmp/', 'claude-0'),
  // A host path wrapped over two comment lines loses its /root/ prefix.
  join2('Desktop/', 'Project/active'),
  join2('~/.dsh/', 'skills'),
  new RegExp(join2('\\(owner,? ', '20\\d\\d-\\d\\d-\\d\\d'), 'i'),
  new RegExp(join2('\\(20\\d\\d-\\d\\d-\\d\\d,? ', 'owner\\)'), 'i'),
  new RegExp(join2("\\bowner'?s? ", '(pick|choice|decision)'), 'i'),
]
const PRIVATE = privatePatterns()

/** Names that must never appear here (host names, people, agent personas)
 *  cannot be listed in a public file without publishing them. A maintainer
 *  keeps them in an untracked file, one literal per line, and points
 *  DSH_CLAUDE_PRIVATE_PATTERNS at it; without it only the patterns above run. */
function privatePatterns(): RegExp[] {
  const file = process.env.DSH_CLAUDE_PRIVATE_PATTERNS
  if (!file) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'))
    .map(line => new RegExp(line.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'i'))
}

const SKIP = [/^lib\//u, /^node_modules\//u, /(^|\/)pnpm-lock\.yaml$/u]

/** Tracked files, or undefined outside a git checkout (an npm tarball, an
 *  archive). Inside a checkout a git failure fails the test: a skip there
 *  would let a private note through. */
export function trackedFiles(root: string = ROOT): string[] | undefined {
  if (!existsSync(join(root, '.git'))) return undefined
  const listing = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  return listing
    .split('\0')
    .filter(file => file.length > 0 && !SKIP.some(skip => skip.test(file)))
}

export function findPrivateContent(files: readonly string[], read: (file: string) => string): string[] {
  const hits: string[] = []
  for (const file of files) {
    let text: string
    try {
      text = read(file)
    } catch {
      continue
    }
    if (text.includes('\0')) continue
    text.split('\n').forEach((line, index) => {
      for (const pattern of PATTERNS) {
        const found = typeof pattern === 'string' ? line.includes(pattern) : pattern.test(line)
        if (found) hits.push(`${file}:${index + 1}: ${String(pattern)}`)
      }
      // A private literal is not printed: the output can end up in a public CI log.
      PRIVATE.forEach((pattern, n) => {
        if (pattern.test(line)) hits.push(`${file}:${index + 1}: private pattern ${n + 1} of DSH_CLAUDE_PRIVATE_PATTERNS`)
      })
    })
  }
  return hits
}

describe('public content', () => {
  it('finds a host path in a sample line', () => {
    const sample = `// see ${join2('/root/', '.dsh')}/x (${join2('owner, ', '2026-12-10')})`
    expect(findPrivateContent(['a.ts'], () => sample)).toHaveLength(2)
  })

  it('matches a capitalised owner note, not a word that ends in owner', () => {
    expect(findPrivateContent(['a.ts'], () => `// (${join2('Owner, ', '2026-12-10')})`)).toHaveLength(1)
    expect(findPrivateContent(['a.ts'], () => `// a home${join2("owner's ", 'decision')} to renovate`)).toEqual([])
  })

  it('skips only outside a git checkout, and fails when git fails inside one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'public-content-'))
    try {
      expect(trackedFiles(dir)).toBeUndefined()
      writeFileSync(join(dir, '.git'), 'gitdir: /nonexistent\n')
      expect(() => trackedFiles(dir)).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // Host and person names run only where DSH_CLAUDE_PRIVATE_PATTERNS is set.
  it('has no host paths or private notes in tracked files', ({ skip }) => {
    const files = trackedFiles()
    if (files === undefined) return skip()
    const hits = findPrivateContent(files, file => readFileSync(join(ROOT, file), 'utf8'))
    expect(
      hits,
      `Move internal notes to the private notes folder; write comments for outside readers.\n${hits.join('\n')}`,
    ).toEqual([])
  })
})
