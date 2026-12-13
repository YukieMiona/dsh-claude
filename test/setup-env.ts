import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Tests must not read the developer's own Claude setup. A real
// ~/.claude/settings.json or an exported ANTHROPIC_* variable changes what
// the plugin reads and makes results depend on the machine. This global
// setup runs once in the main process before the workers start, so every
// worker inherits an empty home and no Claude routing variables; a test that
// needs one sets it itself. (A per-file setup file cannot do this: client
// tests load in browser mode, where node:fs is an empty module.)
const ISOLATED_PREFIXES = ['ANTHROPIC_', 'CLAUDE_CODE_USE_']

export default function setup(): () => void {
  const saved = new Map<string, string | undefined>()
  for (const key of Object.keys(process.env)) {
    if (ISOLATED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      saved.set(key, process.env[key])
      delete process.env[key]
    }
  }
  const home = mkdtempSync(join(tmpdir(), 'dshc-test-home-'))
  saved.set('HOME', process.env.HOME)
  saved.set('USERPROFILE', process.env.USERPROFILE)
  process.env.HOME = home
  process.env.USERPROFILE = home
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(home, { recursive: true, force: true })
  }
}
