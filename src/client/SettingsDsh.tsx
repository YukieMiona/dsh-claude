/**
 * DSH-rendered rows and groups for the settings layout prototypes
 * (`settings-layout.ts`). The row copies DSH's own preference row
 * (`dsh-client-ui-chat` `PreferenceRow`): title and hint on the left, a
 * `Menu` pill or a `Switch` on the right; the group copies the General page
 * card (`--dsw-alias-settings-card-*`). Colours come only from alias tokens.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, IconChevronDownOutlineRegular, IconInfoOutlineRegular, Input, Menu, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { CLAUDE_MARKDOWN_SCOPE } from './markdown-theme.ts'
import { SWITCH_VALUES } from './settings-layout.ts'
import type { GlobalSettingView } from './ClaudeCodeSettings.tsx'

const CSS = [
  '.dsh-claude-set-group{display:flex;flex-direction:column;gap:10px;min-width:0}',
  '.dsh-claude-set-group-title{margin:0;font-size:13px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dsh-claude-set-card{min-width:0;padding:0 16px;border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}',
  '.dsh-claude-set-row{display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}',
  '.dsh-claude-set-card>.dsh-claude-set-row:last-child{border-bottom:none}',
  '.dsh-claude-set-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}',
  '@media (max-width:767px){.dsh-claude-set-text{padding-right:16px}}',
  '.dsh-claude-set-title{display:flex;align-items:center;gap:4px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}',
  '.dsh-claude-set-info{flex:none;width:20px;height:20px;padding:0;color:var(--dsw-alias-label-caption)}',
  '.dsh-claude-set-pill{display:inline-flex;align-items:center;gap:12px;height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}',
  '@media (hover:hover){.dsh-claude-set-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dsh-claude-set-pill:disabled{cursor:default;opacity:.6}',
  '.dsh-claude-set-input{width:160px;flex:none}',
  '.dsh-claude-set-fold{border:none;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px}',
  '.dsh-claude-set-fold[aria-expanded=true] svg{transform:rotate(180deg)}',
  '.dsh-claude-set-preview{display:flex;flex-direction:column;gap:8px;padding:12px 0 16px;border-top:0.5px solid var(--dsw-alias-border-l2);font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}',
  '.dsh-claude-set-preview-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
].join('')

let cssInjected = false
function ensureCss(): void {
  if (cssInjected || typeof document === 'undefined') return
  cssInjected = true
  const element = document.createElement('style')
  element.dataset.dshClaudeSettingsDsh = ''
  element.textContent = CSS
  document.head.appendChild(element)
}

export interface DshRowCopy {
  label: (key: string) => string
  hint: (key: string) => string | undefined
  option: (setting: GlobalSettingView, value: string) => string
}

export function DshSettingRow({ setting, disabled, copy, onChange }: {
  setting: GlobalSettingView
  disabled: boolean
  copy: DshRowCopy
  onChange: (value: string) => void
}) {
  ensureCss()
  const label = copy.label(setting.key)
  const hint = copy.hint(setting.key)
  return (
    <div className="dsh-claude-set-row" data-setting={setting.key}>
      <div className="dsh-claude-set-text">
        <div className="dsh-claude-set-title">
          {label}
          {hint === undefined ? null : (
            <Tooltip label={hint} side="bottom" delayMs={300} maxWidth={320} portal openOnClick>
              <Button variant="ghost" size="sm" className="dsh-claude-set-info" aria-label={`${label}: ${hint}`}>
                <IconInfoOutlineRegular size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
      {setting.kind === 'text'
        ? <DshText setting={setting} disabled={disabled} label={label} onChange={onChange} />
        : <DshChoice setting={setting} disabled={disabled} label={label} copy={copy} onChange={onChange} />}
    </div>
  )
}

function DshChoice({ setting, disabled, label, copy, onChange }: {
  setting: Extract<GlobalSettingView, { kind: 'select' }>
  disabled: boolean
  label: string
  copy: DshRowCopy
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const pill = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => { setOpen(false) }, [])
  const select = useCallback((id: string) => {
    pill.current?.focus({ preventScroll: true })
    setOpen(false)
    if (id !== setting.value) onChange(id)
  }, [onChange, setting.value])
  const pair = SWITCH_VALUES[setting.key]
  const values = setting.options.map(option => option.value)
  if (pair !== undefined && values.length === 2 && values.includes(pair.on) && values.includes(pair.off)) {
    return <Switch checked={setting.value === pair.on} label={label} disabled={disabled} onChange={next => { onChange(next ? pair.on : pair.off) }} />
  }
  const anchor = (
    <button ref={pill} type="button" className="dsh-claude-set-pill" aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled} onClick={() => { setOpen(value => !value) }}>
      {copy.option(setting, setting.value)}
      <IconChevronDownOutlineRegular />
    </button>
  )
  return (
    <Menu
      open={open}
      onClose={close}
      items={setting.options.map(option => ({ id: option.value, label: copy.option(setting, option.value) }))}
      selectedId={setting.value}
      onSelect={select}
      align="end"
      portal
      anchor={anchor}
    />
  )
}

function DshText({ setting, disabled, label, onChange }: {
  setting: Extract<GlobalSettingView, { kind: 'text' }>
  disabled: boolean
  label: string
  onChange: (value: string) => void
}) {
  const [draft, setDraft] = useState(setting.value)
  useEffect(() => { setDraft(setting.value) }, [setting.value])
  const save = (): void => { if (draft !== setting.value) onChange(draft) }
  return (
    <Input
      className="dsh-claude-set-input"
      type="text"
      aria-label={label}
      value={draft}
      maxLength={setting.maxLength}
      disabled={disabled}
      onChange={event => { setDraft(event.currentTarget.value) }}
      onBlur={save}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); save(); event.currentTarget.blur() }
        else if (event.key === 'Escape') { setDraft(setting.value); event.currentTarget.blur() }
      }}
    />
  )
}

export function DshSettingsGroup({ title, children, folded }: {
  title: string
  children: ReactNode
  /** Start folded; the group title opens it. */
  folded?: boolean
}) {
  ensureCss()
  const [open, setOpen] = useState(folded !== true)
  return (
    <section className="dsh-claude-set-group" data-group={title}>
      <h3 className="dsh-claude-set-group-title">
        {folded === true
          ? <button type="button" className="dsh-claude-set-fold" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
              {title}<IconChevronDownOutlineRegular />
            </button>
          : title}
      </h3>
      {open ? <div className="dsh-claude-set-card">{children}</div> : null}
    </section>
  )
}

/**
 * A sample of what the display settings change, drawn with the same classes
 * the chat uses, so the live switches and the prose sheet repaint it without
 * any state of its own.
 */
export function SettingsPreview({ t }: { t: (key: 'previewTurnDuration' | 'previewWorkingDock' | 'previewProse' | 'previewProseLink' | 'settingsPreview') => string }) {
  ensureCss()
  return (
    <div className="dsh-claude-set-preview" aria-label={t('settingsPreview')} data-settings-preview="">
      <div data-claude-working-dock="" className="dsh-claude-set-preview-meta">{t('previewWorkingDock')}</div>
      <div className={CLAUDE_MARKDOWN_SCOPE}>
        <p style={{ margin: 0 }}><strong>{t('previewProse')}</strong> <code>src/index.ts</code> · <a href="#" onClick={event => { event.preventDefault() }}>{t('previewProseLink')}</a></p>
      </div>
      <div className="dsh-claude-turn-closing dsh-claude-set-preview-meta">{t('previewTurnDuration')}</div>
    </div>
  )
}
