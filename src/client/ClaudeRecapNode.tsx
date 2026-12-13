import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { ensureActivityCss } from './ClaudeActivityNode.tsx'
import type { ClaudeCodeSettingsKey } from './locales.ts'

type Translate = (key: ClaudeCodeSettingsKey) => string

export type ClaudeRecapNodeProps = Omit<ChatNodeViewProps<'claude-recap'>, 't'> & { t: Translate }

/** The away recap (claudeRecapDefinition): one quiet line, label and text. */
export function ClaudeRecapNode({ node, t }: ClaudeRecapNodeProps) {
  ensureActivityCss()
  return (
    <div className="dsh-claude-recap">
      <span className="dsh-claude-recap-label">{t('recapLabel')}</span>
      {node.data.text}
    </div>
  )
}
