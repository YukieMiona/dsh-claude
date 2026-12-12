/**
 * The `clean` settings layout, built to the dsh-plugin-ui standard
 * (~/.dsh/skills/dsh-plugin-ui): quiet group labels and hairline rows, no
 * cards (U2); the control follows the value (U3); dependent rows hang under
 * their parent and say why they cannot act (U4); one-sentence descriptions
 * (U5). Colours come only from DSH alias tokens (U1).

 *
 * Prototype measurements that chose this form (cards, dropdowns and
 * tooltips each measured against it) are in
 * Desktop/Project/active/workspace/dsh-claude/notes/settings-redo/clean/.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular, Input, Menu, SegmentedControl, SegmentedTabs, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { GlobalSettingView } from './ClaudeCodeSettings.tsx'
import type { SettingRowSpec } from './settings-manifest.ts'

const P = '.dsh-claude-clean'
const CSS = [
  `${P}{display:flex;flex-direction:column;min-width:0;padding:8px 0 24px;color:var(--dsw-alias-label-primary)}`,
  `${P}-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:8px 0 0}`,
  `${P}-head>${P}-title{flex:1 1 auto}`,
  `${P} h2${P}-title{margin:0;padding:0;font-family:var(--dsw-font-family);font-size:15px;line-height:24px;font-weight:600;letter-spacing:0;color:var(--dsw-alias-label-primary)}`,
  `${P}-group{display:flex;flex-direction:column;min-width:0}`,
  `${P} h3${P}-label{font-family:var(--dsw-font-family)}`,
  `${P}-label{display:flex;align-items:center;gap:8px;margin:0;padding:24px 0 4px;border-top:0.5px solid var(--dsw-alias-border-l2);font-size:12px;line-height:18px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary)}`,
  `${P}-head+${P}-group>${P}-label{border-top:none;padding-top:16px}`,
  `${P}-group-desc{margin:0 0 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}`,
  `${P}-panel>${P}-group:first-child>${P}-label{border-top:none;padding-top:16px}`,
  `${P}-section{scroll-margin-top:64px}`,
  `${P} h3${P}-section-title{margin:0;padding:16px 0 0;font-family:var(--dsw-font-family);font-size:14px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary)}`,
  `${P}-section+${P}-section>${P}-section-title{margin-top:32px;padding-top:24px;border-top:1px solid var(--dsw-alias-border-l1)}`,
  `${P}-section-title+${P}-group>${P}-label{border-top:none;padding-top:8px}`,
  `${P}-jump{position:sticky;top:0;z-index:1;display:flex;margin-top:12px;padding:8px 0;background:var(--dshc-surface,var(--dsw-alias-bg-layer-2))}`,
  `${P}-label>span{flex:1;min-width:0}`,
  `${P}-label>${P}-label-meta{flex:none;font-size:12px;font-weight:400;letter-spacing:0;color:var(--dsw-alias-label-tertiary)}`,
  `${P}-quota{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 24px;padding:12px 0 4px}`,
  `${P}-quota-item{display:flex;flex-direction:column;gap:6px;min-width:0}`,
  `${P}-quota-name{font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
  `${P}-quota-item ${P}-track{width:100%}`,
  `${P}-rows{display:flex;flex-direction:column;min-width:0}`,
  `${P}-row{display:flex;align-items:center;flex-wrap:wrap;gap:12px 8px;padding:16px 0;border-top:0.5px solid var(--dsw-alias-border-l2)}`,
  `${P}-rows>${P}-row:first-child{border-top:none}`,
  `${P}-row[data-dense]{padding:10px 0}`,
  `${P}-rows[data-columns]{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));column-gap:32px}`,
  `${P}-rows[data-columns]>${P}-row:first-child{border-top:0.5px solid var(--dsw-alias-border-l2)}`,
  `${P}-text{flex:1 1 140px;min-width:0;display:flex;flex-direction:column;gap:4px}`,
  `${P}-row[data-control=segmented]>${P}-text{flex-basis:220px}`,
  `${P}-row-title{display:flex;align-items:center;gap:4px;font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary)}`,
  `${P}-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}`,
  `${P}-note{display:block;margin-top:2px;font-size:12px;line-height:18px;color:var(--dsw-alias-state-business-primary)}`,
  `${P}-row[data-sub]{border-top:none;padding:6px 0 12px 14px;margin-left:8px;border-left:1.5px solid var(--dsw-alias-border-l1)}`,
  `${P}-row[data-disabled]>${P}-control{opacity:.5}`,
  `${P}-control{flex:none;display:flex;align-items:center;gap:8px;max-width:100%}`,
  `${P}-value{flex:none;max-width:100%;font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;text-align:right}`,
  `${P}-pill{display:inline-flex;align-items:center;gap:12px;height:32px;padding:0 12px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}`,
  `@media (hover:hover){${P}-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}`,
  `${P}-pill:disabled{cursor:default}`,
  `${P}-input{width:160px;flex:none}`,
  `${P}-meter{display:inline-flex;align-items:center;gap:10px;flex:none;max-width:100%}`,
  `${P}-track{position:relative;width:120px;height:4px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);overflow:hidden}`,
  `${P}-fill{position:absolute;inset:0 auto 0 0;border-radius:inherit;background:var(--dsw-alias-brand-primary)}`,
  `${P}-fill[data-level=warn]{background:var(--dsw-alias-state-warn-primary)}`,
  `${P}-fill[data-level=high]{background:var(--dsw-alias-state-error-primary)}`,
  `${P}-meter-text{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}`,
  `${P}-tabs{margin:20px 0 0}`,
  `${P}-input[data-wide]{width:260px}`,
  `@media (max-width:767px){${P}-input[data-wide]{width:100%}}`,
  `${P}-footnote{margin:0;padding:24px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}`,
  `${P}-failure{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}`,
  `@media (prefers-reduced-motion:reduce){${P} *{transition:none!important;animation:none!important}}`,
].join('')

let cssInjected = false
function ensureCss(): void {
  if (cssInjected || typeof document === 'undefined') return
  cssInjected = true
  const element = document.createElement('style')
  element.dataset.dshClaudeSettingsClean = ''
  element.textContent = CSS
  document.head.appendChild(element)
}

/** The page. `bare` drops the title, for a block that follows a page. */
export function CleanPage({ title, bare, aside, children }: { title: string; bare?: boolean; aside?: ReactNode; children: ReactNode }) {
  ensureCss()
  return (
    <div className="dsh-claude-clean" data-settings-clean="">
      {bare === true ? null : <div className="dsh-claude-clean-head"><h2 className="dsh-claude-clean-title">{title}</h2>{aside}</div>}
      {children}
    </div>
  )
}

/** A group: a quiet label, an optional action at its right end, and rows. */
export function CleanGroup({ label, meta, aside, description, columns, children }: {
  label: string
  /** Short read-only text at the right of the label, before the action. */
  meta?: string | undefined
  aside?: ReactNode
  description?: string | undefined
  /** Lay short rows (a list of switches) out in columns where there is room. */
  columns?: boolean
  children: ReactNode
}) {
  return (
    <section className="dsh-claude-clean-group" data-group={label}>
      <h3 className="dsh-claude-clean-label"><span>{label}</span>{meta === undefined ? null : <small className="dsh-claude-clean-label-meta">{meta}</small>}{aside}</h3>
      {description === undefined ? null : <p className="dsh-claude-clean-group-desc">{description}</p>}
      <div className="dsh-claude-clean-rows" data-columns={columns === true ? '' : undefined}>{children}</div>
    </section>
  )
}

export function CleanRow({ title, description, note, sub, disabled, control, controlKind, rowKey, dense }: {
  title: string
  description?: string | undefined
  note?: string | undefined
  sub?: boolean
  disabled?: boolean
  control?: ReactNode
  controlKind?: string
  rowKey?: string
  dense?: boolean
}) {
  return (
    <div
      className="dsh-claude-clean-row"
      data-setting={rowKey}
      data-control={controlKind}
      data-sub={sub === true ? '' : undefined}
      data-disabled={disabled === true ? '' : undefined}
      data-dense={dense === true ? '' : undefined}
    >
      <div className="dsh-claude-clean-text">
        <div className="dsh-claude-clean-row-title">{title}</div>
        {description === undefined ? null : <div className="dsh-claude-clean-desc">{description}</div>}
        {note === undefined ? null : <span className="dsh-claude-clean-note">{note}</span>}
      </div>
      {control === undefined ? null : <div className="dsh-claude-clean-control">{control}</div>}
    </div>
  )
}

/** A read-only row: a label and its value. */
export function CleanValueRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="dsh-claude-clean-row" data-dense="">
      <div className="dsh-claude-clean-text"><div className="dsh-claude-clean-row-title">{label}</div></div>
      <div className="dsh-claude-clean-value">{value}</div>
    </div>
  )
}

/** The control a row spec asks for (ADR U3). */
export function CleanControl({ spec, setting, label, disabled, optionLabel, onChange }: {
  spec: SettingRowSpec
  setting: GlobalSettingView
  label: string
  disabled: boolean
  optionLabel: (value: string) => string
  onChange: (value: string) => void
}) {
  if (setting.kind === 'text') return <CleanInput setting={setting} label={label} disabled={disabled} onChange={onChange} />
  const options = setting.options.map(option => ({ value: option.value, label: optionLabel(option.value) }))
  if (spec.control === 'switch' && spec.switchValues !== undefined) {
    const pair = spec.switchValues
    return <Switch checked={setting.value === pair.on} label={label} disabled={disabled} onChange={next => { onChange(next ? pair.on : pair.off) }} />
  }
  if (spec.control === 'segmented') {
    return <CleanSegmented value={setting.value} options={options} label={label} disabled={disabled} onChange={onChange} />
  }
  return <CleanMenu value={setting.value} options={options} label={label} disabled={disabled} onChange={onChange} />
}

/** The page's tab strip (DSH SegmentedTabs); panels are the caller's. */
export function CleanTabs<V extends string>({ tabs, value, label, onChange }: {
  tabs: readonly [{ value: V; label: string }, ...{ value: V; label: string }[]]
  value: V
  label: string
  onChange: (value: V) => void
}) {
  const items = tabs.map(tab => ({ value: tab.value, label: tab.label, id: `dshc-settings-tab-${tab.value}`, panelId: `dshc-settings-panel-${tab.value}` }))
  return <SegmentedTabs className="dsh-claude-clean-tabs" items={items as [typeof items[number], ...typeof items]} value={value} onChange={onChange} label={label} size="sm" />
}

/** The one-page layout: a jump control, then every section under its own
 *  heading. The control follows the section at the top of the view. */
export function CleanSections<V extends string>({ sections, label }: {
  sections: readonly { value: V; label: string; content: ReactNode }[]
  label: string
}) {
  const [active, setActive] = useState<V | undefined>(sections[0]?.value)
  const nodes = useRef(new Map<V, HTMLElement>())
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The sticky bar covers rows as they scroll under it, so it takes the
    // colour of the surface it sits on; DSH draws the desktop panel and the
    // phone sheet in different colours, and a theme can re-map both.
    const node = bar.current
    if (node === null || typeof getComputedStyle !== 'function') return
    for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
      const colour = getComputedStyle(parent).backgroundColor
      if (colour !== '' && colour !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(colour)) { node.style.setProperty('--dshc-surface', colour); return }
    }
  }, [])
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(entries => {
      const top = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      const value = top === undefined ? undefined : [...nodes.current].find(([, node]) => node === top.target)?.[0]
      if (value !== undefined) setActive(value)
    }, { rootMargin: '-64px 0px -60% 0px' })
    for (const node of nodes.current.values()) observer.observe(node)
    return () => { observer.disconnect() }
  }, [sections.length])
  const jump = (value: string): void => {
    const node = nodes.current.get(value as V)
    if (node === undefined) return
    setActive(value as V)
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  }
  return (
    <>
      <div ref={bar} className="dsh-claude-clean-jump">
        <CleanSegmented value={active ?? ''} options={sections.map(section => ({ value: section.value, label: section.label }))} label={label} disabled={false} onChange={jump} />
      </div>
      {sections.map(section => (
        <section
          key={section.value}
          className="dsh-claude-clean-section"
          id={`dshc-settings-section-${section.value}`}
          aria-label={section.label}
          ref={node => { if (node === null) nodes.current.delete(section.value); else nodes.current.set(section.value, node) }}
        >
          <h3 className="dsh-claude-clean-section-title">{section.label}</h3>
          {section.content}
        </section>
      ))}
    </>
  )
}

/** A text or number field saved on blur or Enter and restored on Escape. */
export function CleanTextField({ value, label, placeholder, disabled, wide, numeric, onCommit }: {
  value: string
  label: string
  placeholder?: string
  disabled?: boolean
  wide?: boolean
  numeric?: boolean
  /** Returns false to refuse the draft; the field then shows the saved value again. */
  onCommit: (value: string) => boolean | void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  const save = (): void => { if (draft !== value && onCommit(draft) === false) setDraft(value) }
  return (
    <Input
      className="dsh-claude-clean-input"
      data-wide={wide === true ? '' : undefined}
      type="text"
      inputMode={numeric === true ? 'numeric' : undefined}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      onChange={event => { setDraft(event.currentTarget.value) }}
      onBlur={save}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        else if (event.key === 'Escape') { setDraft(value); event.currentTarget.blur() }
      }}
    />
  )
}

/** A switch outside the settings declaration (plugin config, tool list). */
export function CleanSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return <Switch checked={checked} label={label} disabled={disabled === true} onChange={onChange} />
}

/** A segmented choice outside the settings declaration. */
export function CleanChoice({ value, options, label, onChange }: {
  value: string
  options: readonly { value: string; label: string }[]
  label: string
  onChange: (value: string) => void
}) {
  return <CleanSegmented value={value} options={options} label={label} disabled={false} onChange={onChange} />
}

function CleanSegmented({ value, options, label, disabled, onChange }: {
  value: string
  options: readonly { value: string; label: string }[]
  label: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = useId().replace(/:/g, '')
  return <SegmentedControl id={`dshc-${id}`} value={value} options={options} label={label} disabled={disabled} onChange={onChange} />
}

function CleanMenu({ value, options, label, disabled, onChange }: {
  value: string
  options: readonly { value: string; label: string }[]
  label: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const pill = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => { setOpen(false) }, [])
  const select = useCallback((id: string) => {
    pill.current?.focus({ preventScroll: true })
    setOpen(false)
    if (id !== value) onChange(id)
  }, [onChange, value])
  const current = options.find(option => option.value === value)?.label ?? value
  const anchor = (
    <button ref={pill} type="button" className="dsh-claude-clean-pill" aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled} onClick={() => { setOpen(state => !state) }}>
      {current}
      <IconChevronDownOutlineRegular />
    </button>
  )
  return <Menu open={open} onClose={close} items={options.map(option => ({ id: option.value, label: option.label }))} selectedId={value} onSelect={select} align="end" portal anchor={anchor} />
}

function CleanInput({ setting, label, disabled, onChange }: {
  setting: Extract<GlobalSettingView, { kind: 'text' }>
  label: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [draft, setDraft] = useState(setting.value)
  useEffect(() => { setDraft(setting.value) }, [setting.value])
  const save = (): void => { if (draft !== setting.value) onChange(draft) }
  return (
    <Input
      className="dsh-claude-clean-input"
      type="text"
      aria-label={label}
      value={draft}
      maxLength={setting.maxLength}
      disabled={disabled}
      onChange={event => { setDraft(event.currentTarget.value) }}
      onBlur={save}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        else if (event.key === 'Escape') { setDraft(setting.value); event.currentTarget.blur() }
      }}
    />
  )
}

/** A usage bar coloured by level from alias tokens: under 70 % brand, under 90 % warning, else error. */
export function CleanMeter({ used, text }: { used: number | undefined; text: string }) {
  const level = used === undefined || used < 70 ? 'ok' : used < 90 ? 'warn' : 'high'
  return (
    <span className="dsh-claude-clean-meter">
      <span className="dsh-claude-clean-track"><span className="dsh-claude-clean-fill" data-level={level} style={{ width: `${Math.max(0, Math.min(100, used ?? 0))}%` }} /></span>
      <span className="dsh-claude-clean-meter-text">{text}</span>
    </span>
  )
}

/** One usage window in the quota strip: its name, a bar, the figure. */
export function CleanQuota({ label, used, text }: { label: string; used: number | undefined; text: string }) {
  const level = used === undefined || used < 70 ? 'ok' : used < 90 ? 'warn' : 'high'
  return (
    <div className="dsh-claude-clean-quota-item" data-quota={label}>
      <span className="dsh-claude-clean-quota-name">{label}</span>
      <span className="dsh-claude-clean-track"><span className="dsh-claude-clean-fill" data-level={level} style={{ width: `${Math.max(0, Math.min(100, used ?? 0))}%` }} /></span>
      <span className="dsh-claude-clean-meter-text">{text}</span>
    </div>
  )
}

export function CleanFailure({ text }: { text: string }) {
  return <p className="dsh-claude-clean-failure" role="alert">{text}</p>
}

export function CleanFootnote({ children }: { children: ReactNode }) {
  return <p className="dsh-claude-clean-footnote">{children}</p>
}
