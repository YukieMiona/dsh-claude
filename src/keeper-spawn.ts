import { spawn as spawnChild, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { attachKeeper, keeperSocketPath, writeKeeperSpec, type KeeperConnection } from './keeper-client.ts'
import type { KeeperSpec } from './keeper.ts'
import type { ClaudeProcess } from './spawn.ts'

/**
 * Claude Code started through a keeper (keeper.ts) instead of as a child of
 * the Host. Step 2 of the keeper plan: the process lives outside the Host's
 * service, but the plugin still ends it on every path that ended it before.
 */

/** How long a new keeper has to listen and answer the hello. */
export const KEEPER_ATTACH_TIMEOUT_MS = 10_000
/** Nobody attached and Claude silent this long: the keeper ends Claude. Step 2
 *  has no reattach, so a Host that died without unloading (crash, OOM, SIGKILL)
 *  must not leave Claude running in its own scope. Step 3 raises it. */
export const KEEPER_ORPHAN_MS = 60_000
/** The stderr kept for the failure message, as for a Host-owned process. */
const STDERR_TAIL_CHARS = 32 * 1024

export interface KeeperLaunch {
  /** Where keeper directories go; one per Claude process. */
  readonly root?: string
  /** `node` and the keeper entry; defaults to this Node and the keeper next to this file. */
  readonly node?: string
  readonly entry?: string
  /** Start the keeper in its own systemd scope. Undefined: when this host can (Linux, root, systemd-run). */
  readonly scope?: boolean
  readonly log?: (message: string) => void
  /** Overrides {@link KEEPER_ATTACH_TIMEOUT_MS} and {@link KEEPER_ORPHAN_MS}; for tests. */
  readonly attachTimeoutMs?: number
  readonly orphanMs?: number
}

export function defaultKeeperRoot(): string {
  return join(tmpdir(), 'dshc-keepers')
}

/** `lib/keeper.mjs` beside the bundled plugin; `src/keeper.ts` when run from source. */
export function defaultKeeperEntry(): string {
  const built = fileURLToPath(new URL('./keeper.mjs', import.meta.url))
  return existsSync(built) ? built : fileURLToPath(new URL('./keeper.ts', import.meta.url))
}

/** System-level scopes need root and systemd. Without them the keeper still
 *  works, but stays in the Host's cgroup, so a Host restart ends it. */
export function canUseSystemdScope(): boolean {
  return process.platform === 'linux' && process.getuid?.() === 0 && existsSync('/usr/bin/systemd-run')
}

/** The cgroup of a pid, or undefined where there is none to read. */
export function processCgroup(pid: number): string | undefined {
  try {
    return readFileSync(`/proc/${String(pid)}/cgroup`, 'utf8').trim()
  } catch {
    return undefined
  }
}

/**
 * Write the spec, start the keeper detached from the Host, and attach. The
 * keeper gets only PATH and HOME: Claude's environment travels in the spec.
 */
export function startKeeper(
  spec: Omit<KeeperSpec, 'sock' | 'orphanMs'>,
  launch: KeeperLaunch = {},
): { readonly dir: string; readonly connection: Promise<KeeperConnection> } {
  const root = launch.root ?? defaultKeeperRoot()
  mkdirSync(root, { recursive: true, mode: 0o700 })
  assertPrivateDir(root)
  const id = randomBytes(6).toString('hex')
  const dir = join(root, id)
  // Not recursive: the random id must be a new directory.
  mkdirSync(dir, { mode: 0o700 })
  writeKeeperSpec(dir, { ...spec, orphanMs: launch.orphanMs ?? KEEPER_ORPHAN_MS })
  const node = launch.node ?? process.execPath
  const entry = launch.entry ?? defaultKeeperEntry()
  const scope = launch.scope ?? canUseSystemdScope()
  const argv = scope
    ? ['systemd-run', '--scope', '--collect', '--quiet', `--unit=dshc-keeper-${id}`, node, entry, dir]
    : [node, entry, dir]
  // systemd-run's own errors (no bus, a unit name in use) land here, where the
  // attach failure can quote them.
  const launchLog = openSync(join(dir, 'launch.log'), 'a', 0o600)
  let child: ChildProcess | undefined
  try {
    child = spawnChild(argv[0]!, argv.slice(1), {
      cwd: dir,
      detached: true,
      stdio: ['ignore', launchLog, launchLog],
      env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME ?? '/root' },
    })
    child.on('error', error => { launch.log?.(`dsh-claude: keeper ${id} did not start: ${error.message}`) })
    child.unref()
  } finally {
    closeSync(launchLog)
  }
  const connection = attachKeeper(keeperSocketPath(dir, {}), launch.attachTimeoutMs ?? KEEPER_ATTACH_TIMEOUT_MS, dir).then(
    bound => {
      const cgroup = processCgroup(bound.hello.pid)
      if (cgroup !== undefined) {
        const outside = !cgroup.includes('dsh.service')
        launch.log?.(`dsh-claude: keeper ${id} pid ${String(bound.hello.pid)} ${scope ? 'in its own scope' : 'without a scope'}; ${outside ? 'outside' : 'inside'} dsh.service (${cgroup})`)
      }
      return bound
    },
    (error: unknown) => {
      // A keeper that starts late already runs Claude; nothing could reach it.
      stopUnattached(id, scope, child, launch.log)
      const tail = errorLine(join(dir, 'launch.log'))
      throw new Error(`${error instanceof Error ? error.message : String(error)}${tail === '' ? '' : `; launch: ${tail}`}`)
    },
  )
  return { dir, connection }
}

/** End a keeper the plugin never reached: its whole scope where it has one
 *  (Claude included), else the keeper itself, whose exit closes Claude's stdin. */
function stopUnattached(id: string, scope: boolean, child: ChildProcess | undefined, log: KeeperLaunch['log']): void {
  try {
    if (scope) {
      spawnChild('systemctl', ['stop', '--no-block', `dshc-keeper-${id}.scope`], { stdio: 'ignore' })
        .on('error', error => { log?.(`dsh-claude: keeper ${id} could not be stopped: ${error.message}`) })
        .unref()
    } else {
      // Through the ChildProcess, not its pid: it sends nothing once the
      // keeper has exited and its pid may belong to another process.
      child?.kill('SIGKILL')
    }
  } catch {
    // Already gone.
  }
}

/** The keeper root holds sockets and Claude's environment: it must be this
 *  user's own directory, closed to others, and not a link. */
function assertPrivateDir(path: string): void {
  const stat = lstatSync(path)
  const uid = process.getuid?.()
  if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid) || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
    throw new Error(`dsh-claude: keeper root ${path} is not a private directory of this user`)
  }
}

/** The line that names the failure: Node prints a stack and its version
 *  after the error, systemd-run prints one line. */
function errorLine(path: string): string {
  try {
    const lines = readFileSync(path, 'utf8').trim().split('\n')
    return [...lines].reverse().find(line => /error|fail/i.test(line)) ?? lines.at(-1) ?? ''
  } catch {
    return ''
  }
}

const SIGNALS = new Set(Object.keys(constants.signals))

/** The Claude process behind a keeper, in the shape the SDK and the supervisor read. */
export class KeeperClaudeProcess extends EventEmitter implements ClaudeProcess {
  readonly stdin: Writable
  readonly stdout = new PassThrough()
  readonly dir: string
  readonly #connection: Promise<KeeperConnection>
  #killed = false
  #exited = false
  #exitCode: number | null = null
  #signalCode: NodeJS.Signals | null = null
  #stderr = ''
  readonly #exitWaiters = new Set<() => void>()

  constructor(started: { readonly dir: string; readonly connection: Promise<KeeperConnection> }, signal?: AbortSignal) {
    super()
    this.dir = started.dir
    this.#connection = started.connection
    // The SDK writes before the keeper answers; each write waits for the attach.
    this.stdin = new Writable({
      write: (chunk: Buffer | string, _encoding, done) => {
        this.#connection.then(connection => {
          if (!connection.write(chunk.toString())) {
            done(new Error('dsh-claude: the keeper connection is closed'))
            return
          }
          done()
        }, (error: unknown) => { done(error instanceof Error ? error : new Error(String(error))) })
      },
      // The SDK closes stdin to end the CLI; the keeper has no half-close, so
      // this ends Claude the way a Host-owned process ended.
      final: done => {
        this.kill('SIGTERM')
        done()
      },
    })
    // A write that fails after the exit is already reported through 'exit'.
    this.stdin.on('error', () => {})
    started.connection.then(connection => {
      connection.onOut((line, n) => {
        this.stdout.write(`${line}\n`)
        connection.ack(n)
      })
      connection.onErr(line => {
        this.#stderr = `${this.#stderr}${line}\n`.slice(-STDERR_TAIL_CHARS)
      })
      connection.onExit((code, signalName) => { this.#finish(code, signalName) })
    }, (error: unknown) => {
      this.#stderr = error instanceof Error ? error.message : String(error)
      // An unheard 'error' throws; the exit below carries the failure anyway.
      if (this.listenerCount('error') > 0) this.emit('error', error instanceof Error ? error : new Error(String(error)))
      this.#finish(-1, null)
    })
    if (signal !== undefined) {
      if (signal.aborted) this.kill('SIGTERM')
      else signal.addEventListener('abort', () => { this.kill('SIGTERM') }, { once: true })
    }
  }

  #finish(code: number | null, signalName: string | null): void {
    if (this.#exited) return
    this.#exited = true
    this.#signalCode = signalName !== null && SIGNALS.has(signalName) ? signalName as NodeJS.Signals : null
    // `socket-closed`: the keeper went away without an exit, so Claude's fate is unknown.
    this.#exitCode = code ?? (this.#signalCode === null ? -1 : null)
    this.stdout.end()
    this.emit('exit', this.#exitCode, this.#signalCode)
    for (const resolve of this.#exitWaiters) resolve()
    this.#exitWaiters.clear()
    void this.#connection.then(connection => { connection.close() }, () => {})
  }

  get killed(): boolean {
    return this.#killed
  }

  get exitCode(): number | null {
    return this.#exitCode
  }

  get signalCode(): NodeJS.Signals | null {
    return this.#signalCode
  }

  kill(_signal: NodeJS.Signals): boolean {
    if (this.#exited) return false
    this.#killed = true
    void this.#connection.then(connection => { connection.kill() }, () => {})
    return true
  }

  waitForExit(signal: AbortSignal): Promise<void> {
    if (this.#exited) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const done = (): void => {
        signal.removeEventListener('abort', aborted)
        resolve()
      }
      const aborted = (): void => {
        this.#exitWaiters.delete(done)
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
      }
      if (signal.aborted) {
        aborted()
        return
      }
      this.#exitWaiters.add(done)
      signal.addEventListener('abort', aborted, { once: true })
    })
  }

  stderrTail(): string {
    return this.#stderr
  }
}
