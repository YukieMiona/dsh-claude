import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import { canonicalClaudeModelId, claudeModelRow, latestClaudeModels, recordClaudeModels, resetClaudeModels } from '../src/model-catalog.ts'

/** Real `/model` lineups, one per Claude Code release, recorded by
 *  scripts/capture-model-lineup.mts after each CLI upgrade. */
const DIRECTORY = new URL('./fixtures/claude-lineups/', import.meta.url)
const releases = readdirSync(DIRECTORY)
  .filter(name => name.endsWith('.json'))
  .map(name => ({
    version: name.slice(0, -'.json'.length),
    models: JSON.parse(readFileSync(new URL(name, DIRECTORY), 'utf8')) as ModelInfo[],
  }))
  .sort((left, right) => left.version.localeCompare(right.version, undefined, { numeric: true }))

function catalogOf(models: readonly ModelInfo[]): readonly string[] {
  resetClaudeModels()
  recordClaudeModels(models)
  return latestClaudeModels().map(row => row.id)
}

describe('Claude model lineup drift', () => {
  afterEach(() => { resetClaudeModels() })

  it('has recorded lineups to check', () => {
    expect(releases.length).toBeGreaterThanOrEqual(2)
  })

  // A session holds its row id across an upgrade. Every id an earlier release
  // advertised must still be a row, be rewritten to one, or resolve as a
  // stable alias, which dispatches unchanged.
  it.each(releases.slice(1).map((release, index) => [release.version, index + 1] as const))(
    'keeps every id an earlier release advertised resolvable on %s',
    (_version, index) => {
      const earlier = new Set(releases.slice(0, index).flatMap(release => catalogOf(release.models)))
      const current = new Set(catalogOf(releases[index]!.models))
      const stranded = [...earlier].filter(id => !current.has(id) && !current.has(canonicalClaudeModelId(id)) && claudeModelRow(id)?.id !== id)
      expect(stranded).toEqual([])
    },
  )
})

describe('aliasing a lineup id this plugin did not derive', () => {
  afterEach(() => { resetClaudeModels() })

  const row = (value: string): ModelInfo => ({
    value,
    displayName: value,
    description: '',
  }) as ModelInfo

  it('advertises every gateway model by the id the CLI gave it', () => {
    const gateway = ['codex/gpt-6.1-terra', 'codex/gpt-6.1-sol', 'codex/gpt-6-astra', 'workbuddy/kimi-k3.1-pro', 'auto/deepseek-v4.1-flash']
    const ids = catalogOf(gateway.map(row))
    for (const id of gateway) expect(ids).toContain(id)
    expect(ids).not.toContain('codex/gpt')
    expect(ids).not.toContain('workbuddy/kimi')
    expect(ids).not.toContain('auto/deepseek')
  })

  it('supports case-insensitive [1M] wide route', () => {
    const ids = catalogOf([row('claude-3-7-sonnet[1M]'), row('claude-fable-5-2[1m]')])
    expect(ids).toContain('sonnet[1m]')
    expect(ids).toContain('fable[1m]')
  })
})
