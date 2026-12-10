/** Side tasks (session titles, Timeline reports) on the OpenCode Go
 *  subscription instead of the Claude plan (owner, 2026-12-10: Claude leads,
 *  cheaper models do the routine work).
 *
 *  The route is the one `claude-go` uses: the local magpie gateway holds the
 *  Go sign-in, and its key can reach Go models only, so a side task on this
 *  route cannot spend the Claude plan. Undefined when the key file cannot be
 *  read (another host): the caller then stays on the Claude route. */
import { readFileSync } from 'node:fs'

export const GO_KEY_FILE = '/root/.dsh/secrets/magpie-claude-go.key'
export const GO_GATEWAY = 'http://127.0.0.1:3425'

export interface GoRoute {
  readonly model: string
  readonly env: Record<string, string | undefined>
}

export function goRoute(
  model: string,
  env: NodeJS.ProcessEnv = process.env,
  readKey: (path: string) => string = path => readFileSync(path, 'utf8'),
): GoRoute | undefined {
  let key: string
  try {
    key = readKey(env.CLAUDE_GO_KEY_FILE ?? GO_KEY_FILE).replace(/\s+/gu, '')
  } catch {
    return undefined
  }
  if (key.length === 0) return undefined
  const routed = model.includes('/') ? model : `opencode-go/${model}`
  const { ANTHROPIC_API_KEY: _apiKey, ...rest } = env
  return {
    model: routed,
    env: {
      ...rest,
      ANTHROPIC_BASE_URL: env.CLAUDE_GO_GATEWAY ?? GO_GATEWAY,
      ANTHROPIC_AUTH_TOKEN: key,
      // Claude Code's own background helpers must stay on a model Go serves.
      ANTHROPIC_MODEL: routed,
      ANTHROPIC_SMALL_FAST_MODEL: routed,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: routed,
      ANTHROPIC_DEFAULT_SONNET_MODEL: routed,
      ANTHROPIC_DEFAULT_OPUS_MODEL: routed,
      OPENVIKING_MEMORY_ENABLED: '0',
    },
  }
}

/** One attempt's abort controller: ends with the whole request, and on the Go
 *  route after `budgetMs` too, so a gateway that accepts and then stalls still
 *  leaves time for the Claude route. */
export function attemptController(lifetime: AbortSignal, budgetMs: number | undefined): { controller: AbortController; done: () => void } {
  const controller = new AbortController()
  const stop = (): void => { controller.abort() }
  lifetime.addEventListener('abort', stop, { once: true })
  const timer = budgetMs === undefined ? undefined : setTimeout(stop, budgetMs)
  timer?.unref?.()
  return {
    controller,
    done: () => {
      if (timer !== undefined) clearTimeout(timer)
      lifetime.removeEventListener('abort', stop)
    },
  }
}
