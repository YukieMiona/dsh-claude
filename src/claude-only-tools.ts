/** Tools only a Claude step may see: the presentation mirrors and the native
 *  step proxies.
 *
 *  Both exist for Claude Code's own calls. The Claude preset can also run
 *  another provider (a DSH-native model picked in the same session, 2026-12-10:
 *  `magpie-responses` / Muse). That model saw the mirrors (`Read` with an empty
 *  schema) and every call failed with "Claude Code owns execution of Read";
 *  with native steps on, the proxies would also shadow its `bash`, `read` and
 *  `edit` and wait for a Claude result that never comes.
 *
 *  The Host reads an included registry on every lookup and captures a step's
 *  tools with `getAll(agent)` before the step, so a registry that answers by
 *  the agent's current model selection hides them exactly for the steps of
 *  another provider; the Host's own tools of the same names then resolve. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { isClaudeProvider } from './constants.ts'

interface NamedTool { readonly name: string }

/** Whether the viewing scope may see Claude-only tools. The unscoped view (a
 *  catalog) and an agent with no selection yet keep them. */
export function seesClaudeTools(scope: unknown): boolean {
  if (scope === undefined || scope === null) return true
  const model = (scope as Partial<Pick<Agent, 'model'>>).model
  if (model === undefined || typeof model.current !== 'function') return true
  const selection = model.current()
  return selection === undefined || isClaudeProvider(selection.provider)
}

export class ClaudeOnlyToolRegistry<T extends NamedTool> {
  readonly #tools = new Map<string, T>()

  register(tool: T): () => void {
    if (this.#tools.has(tool.name)) throw new Error(`dsh-claude: tool "${tool.name}" is already registered`)
    this.#tools.set(tool.name, tool)
    return () => { if (this.#tools.get(tool.name) === tool) this.#tools.delete(tool.name) }
  }

  get(name: string, scope?: unknown): T | undefined {
    return seesClaudeTools(scope) ? this.#tools.get(name) : undefined
  }

  getAll(scope?: unknown): readonly T[] {
    return seesClaudeTools(scope) ? [...this.#tools.values()] : []
  }
}
