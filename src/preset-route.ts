import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-jobs'
import { CLAUDE_COMMANDS_SERVICE } from './command-bridge.ts'
import { claudePresenterDefinitions } from './presenters.ts'
import { ClaudeOnlyToolRegistry } from './claude-only-tools.ts'

export const name = 'claude-code-preset-route'
export const inject = ['tools', 'commands']

// No `agent/request` listener: the Host seeds that waterfall with the step's
// selection and refuses any other provider, model or effort ("proposed ...
// after step preparation fixed ..."), so a rewrite here could only fail the
// turn. It did, for every model picked from another provider (2026-12-04).
// The preset's model is chosen with agent.model.select() (preset-model-sync).

export function apply(ctx: Context): void {
  // Expose the effective Host command names for collision-safe projection.
  // Claude Skills are not registered as Host commands: the Client slash source
  // submits them as ordinary messages, so no command lifecycle row is created.
  ctx.provide(CLAUDE_COMMANDS_SERVICE, {
    list: agent => ctx.commands.list(agent as never),
  })
  // Presentation-only tool mirrors, scoped to this preset's agents: they let
  // the host compute native render intents for the mirrored Claude tool
  // events. Claude Code owns execution; the stub `execute` never runs.
  // Seen only by steps on a Claude route (claude-only-tools.ts).
  const presenters = new ClaudeOnlyToolRegistry<ReturnType<typeof claudePresenterDefinitions>[number]>()
  for (const definition of claudePresenterDefinitions()) presenters.register(definition)
  ctx.effect(() => ctx.tools.include(presenters as never), 'dsh-claude: presentation mirrors')
  // `ctx.jobs.start` refuses an owner no attached controller serves. The
  // shipped presets get theirs from dsh-tool-jobs, which this preset does not
  // load (Claude Code owns job collection); attach one for this preset's
  // agents so mirrored tasks (host-jobs.ts) can register. Optional: a Host
  // without a job registry runs as before.
  ctx.inject(['jobs'], jobsCtx => {
    jobsCtx.effect(() => jobsCtx.jobs.attachController('dsh-claude'), 'dsh-claude: job controller')
  })
}
