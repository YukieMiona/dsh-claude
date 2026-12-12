import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, IconChevronRightOutlineRegular, Input, Modal, RiskConfirmation } from '@deepseek-ai/dsh-client-ui-primitives'
import { CLAUDE_DOCTOR_PATH, CLAUDE_GLOBAL_SETTINGS_PATH, CLAUDE_UPDATE_CHECK_PATH, CLAUDE_UPDATE_PATH, CLAUDE_USAGE_PATH, DEFAULT_BRIDGED_DSH_TOOLS, DEFAULT_CLAUDE_PROSE_MODE, RESTART_FIELDS, isClaudeProseMode, type ClaudeProseMode } from '../constants.ts'
import type { PlanUsageReport, PlanUsageWindow } from '../plan-usage.ts'
import { applyClaudeMarkdownTheme } from './markdown-theme.ts'
import { applyLinkedRepositoriesMode, linkedRepositoriesModeOf } from './linked-repositories-mode.ts'
import { applyDisplaySwitches } from './display-switches.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import { connectJira, disconnectJira, loadJiraStatus, type JiraStatus } from './jira-api.ts'
import { pluginRead, pluginWrite } from './plugin-transport.ts'
import { EFFECT_COPY, checkText, readProto, requestFailure, signInText, type RequestFailure, type SettingEffect, type SettingsProto } from './settings-status.ts'
import { SETTING_OPTION_COPY } from './settings-copy.ts'
import { CleanControl, CleanEffect, CleanFailure, CleanFootnote, CleanGroup, CleanMeter, CleanPage, CleanQuota, CleanRow, CleanSwitch, CleanTabs, CleanTextField, CleanValueRow } from './SettingsClean.tsx'
import { ROW_GROUP_TITLES, SETTING_ROWS, type RowGroup } from './settings-manifest.ts'

interface DoctorReport {
  executable: { status: 'found' | 'missing'; path?: string; searched: readonly string[] }
  version: { status: 'ok' | 'error' | 'not-run'; value?: string; message?: string }
  authentication: { status: 'signed-in' | 'signed-out' | 'unknown' | 'not-run'; method?: string; provider?: string; subscription?: string; message?: string }
  handshake: 'not-run' | 'ok' | 'error'
  initialization?: { status: 'failed'; message: string }
  limits: { idleTimeoutMs: number; maxProcesses: number }
  processes: { count: number; active: number }
}

export interface PluginUpdateStatus {
  currentVersion: string
  latestVersion?: string
  source: 'registry' | 'link' | 'unsupported' | 'unknown'
  state: 'current' | 'available' | 'linked' | 'unsupported' | 'unavailable' | 'error'
  canUpdate: boolean
  restartRequired: boolean
  message?: string
}

export function isPluginUpdateStatus(value: unknown): value is PluginUpdateStatus {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const status = value as Record<string, unknown>
  return typeof status.currentVersion === 'string'
    && (status.latestVersion === undefined || typeof status.latestVersion === 'string')
    && ['registry', 'link', 'unsupported', 'unknown'].includes(String(status.source))
    && ['current', 'available', 'linked', 'unsupported', 'unavailable', 'error'].includes(String(status.state))
    && typeof status.canUpdate === 'boolean'
    && typeof status.restartRequired === 'boolean'
    && (status.message === undefined || typeof status.message === 'string')
}

export interface GlobalSettingOption {
  value: string
  label: string
  source: 'built-in' | 'user' | 'configured'
}

export type GlobalSettingView = {
  key: string
  kind: 'select'
  value: string
  /** Absent from servers older than the modified marks. */
  defaultValue?: string
  options: readonly GlobalSettingOption[]
  effect: 'immediate' | 'new-session' | 'next-turn' | 'next-worktree' | 'restart'
} | {
  key: string
  kind: 'text'
  value: string
  defaultValue?: string
  maxLength: number
  effect: 'immediate' | 'new-session' | 'next-turn' | 'next-worktree' | 'restart'
}

interface GlobalSettingsView {
  settings: readonly GlobalSettingView[]
}

export function isGlobalSettingsView(value: unknown): value is GlobalSettingsView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const settings = (value as { settings?: unknown }).settings
  return Array.isArray(settings) && settings.every(setting => {
    if (typeof setting !== 'object' || setting === null || Array.isArray(setting)) return false
    const item = setting as Record<string, unknown>
    if (typeof item.key !== 'string'
      || typeof item.value !== 'string'
      || (item.defaultValue !== undefined && typeof item.defaultValue !== 'string')
      || !['immediate', 'new-session', 'next-turn', 'next-worktree', 'restart'].includes(String(item.effect))) return false
    if (item.kind === 'text') return typeof item.maxLength === 'number' && item.maxLength > 0
    return item.kind === 'select'
      && Array.isArray(item.options)
      && item.options.every(option => typeof option === 'object' && option !== null
        && typeof (option as Record<string, unknown>).value === 'string'
        && typeof (option as Record<string, unknown>).label === 'string'
        && ['built-in', 'user', 'configured'].includes(String((option as Record<string, unknown>).source)))
  })
}


function value(status: string, detail?: string): string {
  return detail === undefined ? status : `${status} · ${detail}`
}


/** Fixed windows carry a translated label; server-named model buckets (e.g.
 *  'Fable') arrive with their own `label` and are shown verbatim. */
export const TRANSLATED_WINDOWS = new Set(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'])


export function proseModeOf(settings: readonly GlobalSettingView[]): ClaudeProseMode {
  const value = settings.find(setting => setting.key === 'prose')?.value
  return isClaudeProseMode(value) ? value : DEFAULT_CLAUDE_PROSE_MODE
}


export function settingOptionLabel(
  settingKey: string,
  option: GlobalSettingOption,
  t: ClaudeCodeSettingsInjected['t'],
): string {
  const key = SETTING_OPTION_COPY[`${settingKey}:${option.value}`]
  return key === undefined ? option.label : t(key)
}

export function isPlanUsageReport(value: unknown): value is PlanUsageReport {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  return typeof report.available === 'boolean'
    && typeof report.fetchedAt === 'number'
    && Array.isArray(report.windows)
    && report.windows.every(entry => typeof entry === 'object' && entry !== null
      && typeof (entry as Record<string, unknown>).id === 'string')
}

export function durationLabel(milliseconds: number): string {
  const minutes = Math.max(0, Math.round(milliseconds / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d`
}

export async function loadPlanUsage(refresh: boolean): Promise<PlanUsageReport> {
  const payload = refresh
    ? await pluginWrite(CLAUDE_USAGE_PATH, 'remote')
    : await pluginRead(CLAUDE_USAGE_PATH, 'git')
  if (!isPlanUsageReport(payload)) throw new Error('Invalid plan usage response')
  return payload
}

/** The plan usage report, loaded once and on demand; shared by both page layouts. */
export function usePlanUsage(load: (refresh: boolean) => Promise<PlanUsageReport>, enabled = true): {
  report: PlanUsageReport | undefined
  busy: boolean
  error: RequestFailure | undefined
  request: (refresh: boolean) => Promise<void>
} {
  const [report, setReport] = useState<PlanUsageReport>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<RequestFailure>()

  const request = useCallback(async (refresh: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      setReport(await load(refresh))
    } catch (cause) {
      setError(requestFailure(cause))
    } finally {
      setBusy(false)
    }
  }, [load])

  useEffect(() => { if (enabled) void request(false) }, [request, enabled])
  return { report, busy, error, request }
}


/** Claude's own usage windows. The gateway names other providers' windows
 *  `magpie:<provider>:<window>` (magpie.ts); Claude's model buckets there are
 *  `magpie:claude:…`, and the direct read uses fixed ids or `model:<name>`. */
export function isClaudeWindow(usageWindow: PlanUsageWindow): boolean {
  return !usageWindow.id.startsWith('magpie:') || usageWindow.id.startsWith('magpie:claude:')
}


/** The plugin's own config entry (`llm-claude` in the profile), edited through
 *  the Host's config forms. A change reloads the plugin (`applies: 'live'`). */
export interface PluginConfigValue {
  executablePath?: string
  model?: string
  foregroundBashBackgroundMs?: number
  dshTools?: string[]
  gatewayUrl?: string
  gatewayKeyFile?: string
  keeper?: boolean
}

/** The part of the Host's ConfigForm this page uses. */
export interface PluginConfigForm {
  getSnapshot(): { status: 'loading' | 'ready' | 'unavailable'; value: PluginConfigValue | undefined; writable?: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
  unset(field: string): Promise<boolean>
}

export interface ClaudeCodeSettingsInjected {
  t: (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string
  /** Absent where the Host has no config forms (no settings service). */
  pluginConfig?: PluginConfigForm | undefined
}

/** Tabs name the thing the owner looks at (card sort draft, 2026-12-12). */
export const SETTINGS_TABS = ['conversation', 'display', 'connections', 'runtime'] as const
export type SettingsTab = typeof SETTINGS_TABS[number]
const TAB_LABELS: Readonly<Record<SettingsTab, ClaudeCodeSettingsKey>> = {
  conversation: 'tabConversation',
  display: 'tabDisplay',
  connections: 'tabConnections',
  runtime: 'tabRuntime',
}

/** The schema's limit for a timer in milliseconds (setTimeout's maximum). */
const MAX_TIMER_MS = 2_147_483_647

const NO_CONFIG: ReturnType<PluginConfigForm['getSnapshot']> = { status: 'unavailable', value: undefined }
function usePluginConfig(form: PluginConfigForm | undefined): ReturnType<PluginConfigForm['getSnapshot']> {
  return useSyncExternalStore(
    form === undefined ? () => () => {} : listener => form.subscribe(listener),
    () => form?.getSnapshot() ?? NO_CONFIG,
    () => form?.getSnapshot() ?? NO_CONFIG,
  )
}

export function ClaudeCodeSettings({ t, pluginConfig }: ClaudeCodeSettingsInjected) {
  const [tab, setTab] = useState<SettingsTab>('conversation')
  const [proto] = useState<SettingsProto>(readProto)
  const [report, setReport] = useState<DoctorReport>()
  const [error, setError] = useState<RequestFailure>()
  const [busy, setBusy] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<PluginUpdateStatus>()
  const [updateError, setUpdateError] = useState<RequestFailure>()
  const [updateBusy, setUpdateBusy] = useState<'check' | 'update'>()
  const [globalSettings, setGlobalSettings] = useState<GlobalSettingsView>()
  // Making 'skip permissions' the default for new sessions waits for the same risk confirmation as the composer menu.
  const [bypassPending, setBypassPending] = useState(false)
  const [bypassAcknowledged, setBypassAcknowledged] = useState(false)
  /** A failed read belongs to the page; a failed write belongs to its row. */
  const [globalSettingsError, setGlobalSettingsError] = useState<{ key: string | undefined; failure: RequestFailure }>()
  const [pendingKey, setPendingKey] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [jiraStatus, setJiraStatus] = useState<JiraStatus>()
  const [jiraError, setJiraError] = useState<RequestFailure>()
  const [jiraBusy, setJiraBusy] = useState(false)
  const [jiraSite, setJiraSite] = useState('')
  const [jiraEmail, setJiraEmail] = useState('')
  const [jiraToken, setJiraToken] = useState('')
  const [jiraSheet, setJiraSheet] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [configError, setConfigError] = useState<keyof PluginConfigValue>()
  const usage = usePlanUsage(loadPlanUsage)
  const config = usePluginConfig(pluginConfig)
  const lazy = proto.load === 'B'

  // Prototype B of the load choice reads Jira only when its tab opens.
  const jiraWanted = !lazy || tab === 'connections'
  useEffect(() => {
    if (!jiraWanted) return undefined
    const controller = new AbortController()
    void loadJiraStatus(controller.signal).then(setJiraStatus, (reason: unknown) => {
      if (!controller.signal.aborted) setJiraError(requestFailure(reason))
    })
    return () => { controller.abort() }
  }, [jiraWanted])
  const connectJiraNow = async (): Promise<void> => {
    setJiraBusy(true)
    setJiraError(undefined)
    try {
      setJiraStatus(await connectJira({ siteUrl: jiraSite, email: jiraEmail, apiToken: jiraToken }))
      setJiraToken('')
      setJiraSheet(false)
    } catch (cause) {
      setJiraError(requestFailure(cause))
    } finally {
      setJiraBusy(false)
    }
  }
  const disconnectJiraNow = async (): Promise<void> => {
    setJiraBusy(true)
    setJiraError(undefined)
    try {
      await disconnectJira()
      setJiraStatus({ connected: false })
    } catch (cause) {
      setJiraError(requestFailure(cause))
    } finally {
      setJiraBusy(false)
    }
  }

  const refresh = useCallback(async () => {
    setBusy(true)
    setError(undefined)
    setReport(undefined)
    try {
      setReport(await pluginRead<DoctorReport>(CLAUDE_DOCTOR_PATH, 'git'))
    } catch (cause) {
      setError(requestFailure(cause))
    } finally {
      setBusy(false)
    }
  }, [])

  const requestGlobalSettings = useCallback(async (changes?: Record<string, string>) => {
    const key = changes === undefined ? undefined : Object.keys(changes)[0]
    setPendingKey(key)
    setGlobalSettingsError(undefined)
    try {
      const payload = changes === undefined
        ? await pluginRead(CLAUDE_GLOBAL_SETTINGS_PATH, 'fast')
        : await pluginWrite(CLAUDE_GLOBAL_SETTINGS_PATH, 'fast', undefined, { method: 'PATCH', json: { changes } })
      if (!isGlobalSettingsView(payload)) throw new Error('Invalid global settings response')
      setGlobalSettings(payload)
      // Presentation-only settings land by rewriting one global sheet. Covers
      // the initial read as well as the write, so opening the page re-syncs a
      // stylesheet that boot could not reach.
      applyClaudeMarkdownTheme(proseModeOf(payload.settings))
      applyLinkedRepositoriesMode(linkedRepositoriesModeOf(payload.settings))
      applyDisplaySwitches(payload.settings)
    } catch (cause) {
      setGlobalSettingsError({ key, failure: requestFailure(cause) })
      // A refused text value goes back to the saved one.
      if (key !== undefined) setRevision(value => value + 1)
    } finally {
      setPendingKey(undefined)
    }
  }, [])
  useEffect(() => { void requestGlobalSettings() }, [requestGlobalSettings])
  // Prototype B of the load choice starts the doctor after the settings read.
  const settingsSettled = globalSettings !== undefined || globalSettingsError !== undefined
  const doctorWanted = !lazy || settingsSettled
  useEffect(() => { if (doctorWanted) void refresh() }, [refresh, doctorWanted])

  const requestUpdate = useCallback(async (action: 'check' | 'update') => {
    setUpdateBusy(action)
    setUpdateError(undefined)
    try {
      const payload = action === 'check'
        ? await pluginRead(CLAUDE_UPDATE_CHECK_PATH, 'remote')
        : await pluginWrite(CLAUDE_UPDATE_PATH, 'remote')
      if (!isPluginUpdateStatus(payload)) throw new Error('Invalid update response')
      setUpdateStatus(payload)
    } catch (cause) {
      setUpdateError(requestFailure(cause))
    } finally {
      setUpdateBusy(undefined)
    }
  }, [])

  const setConfig = (field: keyof PluginConfigValue, next: unknown): void => {
    setConfigError(undefined)
    // An emptied field clears the override, so the schema default applies again.
    const write = next === '' || next === undefined ? pluginConfig?.unset(field) : pluginConfig?.set(field, next)
    void write?.then(accepted => { if (!accepted) setConfigError(field) }, () => { setConfigError(field) })
  }

  const failureText = (verb: ClaudeCodeSettingsKey, failure: RequestFailure): string => t('failureLine', { verb: t(verb), reason: t(failure.reason) })
  const effectFor = (effect: SettingEffect): string | undefined => effect === 'immediate' ? undefined : t(EFFECT_COPY[effect])
  const effectNode = (effect: SettingEffect): ReactNode => {
    const text = effectFor(effect)
    if (text === undefined || proto.effect === 'none' || proto.effect === 'C') return undefined
    return <CleanEffect variant={proto.effect} text={text} />
  }
  // Prototype C: one line per effect under the group, naming its rows.
  const effectFootnote = (rows: readonly { title: string; effect: SettingEffect }[]): ReactNode => {
    if (proto.effect !== 'C') return undefined
    const byEffect = new Map<string, string[]>()
    for (const row of rows) {
      const text = effectFor(row.effect)
      if (text !== undefined) byEffect.set(text, [...byEffect.get(text) ?? [], row.title])
    }
    if (byEffect.size === 0) return undefined
    return [...byEffect].map(([effect, titles]) => t('effectFootnote', { effect, rows: titles.join('、') })).join('　')
  }
  const configEffect = (field: keyof PluginConfigValue): SettingEffect => RESTART_FIELDS.has(field) ? 'reload' : 'new-session'
  /** The old page's reload description, kept while no effect prototype is on. */
  const reloadDescription = (field: keyof PluginConfigValue): string | undefined => proto.effect === 'none' && RESTART_FIELDS.has(field) ? t('reloadsPlugin') : undefined

  const signIn = report === undefined ? undefined : signInText(t, report.authentication)
  // The sign-in state rides in the quota label; the diagnostics group lists the rest.
  const statusRows = report === undefined ? [] : [
    [t('executable'), report.executable.status === 'found' ? report.executable.path ?? t('unknown') : `${checkText(t, 'missing')} · ${report.executable.searched.join(', ')}`],
    [t('version'), report.version.status === 'ok' && report.version.value !== undefined ? report.version.value : checkText(t, report.version.status)],
    [t('handshake'), checkText(t, report.handshake)],
    ...(report.initialization === undefined ? [] : [[t('initialization'), t('failed')]]),
    [t('processes'), t('processSummary', { total: report.processes.count, active: report.processes.active })],
  ]

  const settingByKey = new Map((globalSettings?.settings ?? []).map(setting => [setting.key, setting]))
  const changeSetting = (key: string, nextValue: string): void => {
    if (key === 'permissionMode' && nextValue === 'bypassPermissions') { setBypassAcknowledged(false); setBypassPending(true); return }
    void requestGlobalSettings({ [key]: nextValue })
  }
  const closeBypass = (): void => { setBypassPending(false); setBypassAcknowledged(false) }
  const groupSpecs = (group: RowGroup) => SETTING_ROWS.filter(spec => spec.group === group && settingByKey.has(spec.key))
  const settingRows = (group: RowGroup) => groupSpecs(group).map(spec => {
    const setting = settingByKey.get(spec.key)!
    const parent = spec.parent === undefined ? undefined : settingByKey.get(spec.parent)
    const blocked = spec.disabledWhen !== undefined && parent !== undefined && spec.disabledWhen.values.includes(parent.value)
    const title = t(spec.title)
    const optionLabel = (optionValue: string): string => {
      const short = spec.optionLabels?.[optionValue]
      if (short !== undefined) return t(short)
      const option = setting.kind === 'select' ? setting.options.find(entry => entry.value === optionValue) : undefined
      return option === undefined ? optionValue : settingOptionLabel(setting.key, option, t)
    }
    const modified = setting.defaultValue !== undefined && setting.value !== setting.defaultValue
    const failure = globalSettingsError?.key === spec.key ? globalSettingsError.failure : undefined
    return (
      <CleanRow
        key={spec.key}
        rowKey={spec.key}
        title={title}
        effect={effectNode(setting.effect)}
        modified={modified}
        reset={setting.defaultValue === undefined ? undefined : { label: t('resetDefault'), onReset: () => { changeSetting(spec.key, setting.defaultValue!) } }}
        note={blocked && spec.disabledWhen !== undefined ? t(spec.disabledWhen.note) : undefined}
        sub={spec.parent !== undefined}
        disabled={blocked}
        controlKind={spec.control}
        failure={failure === undefined ? undefined : <span title={failure.detail}>{failureText('saveFailed', failure)}</span>}
        control={<CleanControl spec={spec} setting={setting} label={title} disabled={blocked || pendingKey === spec.key} revision={revision} optionLabel={optionLabel} onChange={nextValue => { changeSetting(spec.key, nextValue) }} />}
      />
    )
  })
  const loadFailure = globalSettingsError !== undefined && globalSettingsError.key === undefined ? globalSettingsError.failure : undefined
  const settingsGroup = (group: RowGroup, extra?: ReactNode, extraEffects: readonly { title: string; effect: SettingEffect }[] = []) => (
    <CleanGroup
      label={t(ROW_GROUP_TITLES[group])}
      footnote={effectFootnote([...groupSpecs(group).map(spec => ({ title: t(spec.title), effect: settingByKey.get(spec.key)!.effect })), ...extraEffects])}
    >
      {globalSettings === undefined
        ? loadFailure === undefined
          ? <CleanRow title={t('globalSettingsLoading')} />
          : <CleanFailure text={failureText('loadFailed', loadFailure)} detail={loadFailure.detail} action={{ label: t('retry'), onClick: () => { void requestGlobalSettings() } }} />
        : settingRows(group)}
      {extra}
    </CleanGroup>
  )

  const configValue = config.value
  const configReady = config.status === 'ready' && configValue !== undefined
  const configDisabled = !configReady || config.writable === false
  const configNotice = config.status === 'unavailable'
    ? <CleanRow title={t('configUnavailable')} />
    : config.writable === false ? <CleanRow title={t('configReadOnly')} /> : null
  const configFailure = (fields: readonly (keyof PluginConfigValue)[]): ReactNode =>
    configError !== undefined && fields.includes(configError) ? <CleanFailure text={t('failureLine', { verb: t('saveFailed'), reason: t('failureServer') })} /> : null
  const configReset = (field: keyof PluginConfigValue) => ({ label: t('resetDefault'), onReset: () => { setConfig(field, undefined) } })
  const tools = configValue?.dshTools ?? [...DEFAULT_BRIDGED_DSH_TOOLS]
  // Writes queue in order but the snapshot changes only once the Host accepts
  // one, so a second toggle builds on the list the first one asked for.
  const pendingTools = useRef<readonly string[] | undefined>(undefined)
  useEffect(() => { pendingTools.current = undefined }, [configValue?.dshTools])
  const toggleTool = (name: string, on: boolean): void => {
    const base = pendingTools.current ?? tools
    const next = on ? [...base.filter(entry => entry !== name), name] : base.filter(entry => entry !== name)
    pendingTools.current = next
    setConfig('dshTools', next)
  }
  const toolNames = [...new Set([...DEFAULT_BRIDGED_DSH_TOOLS, ...tools])]
  const toolLabel = (name: string): string => {
    const key = `dshTool_${name}` as ClaudeCodeSettingsKey
    const text = t(key)
    return text === key ? name : text
  }
  const toolsModified = configValue?.dshTools !== undefined
    && (configValue.dshTools.length !== DEFAULT_BRIDGED_DSH_TOOLS.length || !DEFAULT_BRIDGED_DSH_TOOLS.every(name => configValue.dshTools!.includes(name)))
  const bashMinutes = configValue?.foregroundBashBackgroundMs === undefined ? '' : String(Math.round(configValue.foregroundBashBackgroundMs / 60_000))

  const configRows = (fields: readonly (keyof PluginConfigValue)[], rows: ReactNode): ReactNode => <>{configNotice ?? rows}{configFailure(fields)}</>
  const configRow = (field: keyof PluginConfigValue, title: string, control: ReactNode): ReactNode => (
    <CleanRow
      title={title}
      rowKey={`config:${field}`}
      description={reloadDescription(field)}
      effect={effectNode(configEffect(field))}
      modified={configValue?.[field] !== undefined}
      reset={configReset(field)}
      disabled={configDisabled}
      control={control}
    />
  )
  const modelRow = configRow('model', t('configModel'), <CleanTextField value={configValue?.model ?? ''} label={t('configModel')} placeholder="default" disabled={configDisabled} onCommit={next => { setConfig('model', next.trim()) }} />)
  const bashRow = configRow('foregroundBashBackgroundMs', t('configBashBackground'), <CleanTextField numeric value={bashMinutes} label={t('configBashBackground')} disabled={configDisabled} onCommit={next => {
    if (next.trim() === '') { setConfig('foregroundBashBackgroundMs', ''); return true }
    const minutes = Number(next.trim())
    if (!Number.isFinite(minutes) || minutes < 0) return false
    setConfig('foregroundBashBackgroundMs', Math.min(MAX_TIMER_MS, Math.round(minutes * 60_000)))
    return true
  }} />)
  const keeperRow = configRow('keeper', t('configKeeper'), <CleanSwitch checked={configValue?.keeper !== false} label={t('configKeeper')} disabled={configDisabled} onChange={on => { setConfig('keeper', on) }} />)
  const executableRow = configRow('executablePath', t('configExecutablePath'), <CleanTextField wide value={configValue?.executablePath ?? ''} label={t('configExecutablePath')} placeholder={t('configExecutableAuto')} disabled={configDisabled} onCommit={next => { setConfig('executablePath', next.trim()) }} />)

  const conversation = (
    <>
      {settingsGroup('permissions')}
      {settingsGroup('sessionDefaults', configRows(['model', 'foregroundBashBackgroundMs'], <>{modelRow}{bashRow}</>), [
        { title: t('configModel'), effect: configEffect('model') },
        { title: t('configBashBackground'), effect: configEffect('foregroundBashBackgroundMs') },
      ])}
      <CleanFootnote>{t('securityBody')}</CleanFootnote>
    </>
  )

  const display = <>{settingsGroup('output')}{settingsGroup('conversationView')}</>

  const toolSwitches = (
    <div className="dsh-claude-clean-rows" data-columns="">
      {toolNames.map(name => (
        <CleanRow
          key={name}
          dense
          title={toolLabel(name)}
          control={<CleanSwitch checked={tools.includes(name)} label={toolLabel(name)} disabled={configDisabled} onChange={on => { toggleTool(name, on) }} />}
        />
      ))}
    </div>
  )
  const toolsOn = toolNames.filter(name => tools.includes(name)).length
  const toolsSummary = t('toolsSummary', { on: toolsOn, total: toolNames.length })
  // The tool list is read at each session start (not a restart field), so no reload note here.
  const toolsDescription = undefined
  const toolsGroup = proto.tools === 'A'
    ? (
      <CleanGroup label={t('groupDshTools')} description={toolsDescription} columns footnote={effectFootnote([{ title: t('groupDshTools'), effect: configEffect('dshTools') }])}>
        {configNotice ?? toolNames.map(name => (
          <CleanRow
            key={name}
            dense
            title={toolLabel(name)}
            control={<CleanSwitch checked={tools.includes(name)} label={toolLabel(name)} disabled={configDisabled} onChange={on => { toggleTool(name, on) }} />}
          />
        ))}
        {configFailure(['dshTools'])}
      </CleanGroup>
    )
    : (
      <CleanGroup label={t('groupDshTools')} description={toolsDescription} footnote={effectFootnote([{ title: t('groupDshTools'), effect: configEffect('dshTools') }])}>
        {configNotice ?? <>
          <CleanRow
            rowKey="config:dshTools"
            title={toolsSummary}
            effect={effectNode(configEffect('dshTools'))}
            modified={toolsModified}
            reset={configReset('dshTools')}
            control={(
              <button
                type="button"
                className="dsh-claude-clean-drill"
                aria-label={`${t('toolsManage')}: ${t('groupDshTools')}`}
                aria-expanded={proto.tools === 'C' ? toolsOpen : undefined}
                aria-haspopup={proto.tools === 'B' ? 'dialog' : undefined}
                onClick={() => { setToolsOpen(open => !open) }}
              >
                {t('toolsManage')}
                <IconChevronRightOutlineRegular />
              </button>
            )}
          />
          {proto.tools === 'C' && toolsOpen ? toolSwitches : null}
        </>}
        {configFailure(['dshTools'])}
        {proto.tools === 'B' ? (
          <Modal open={toolsOpen} onClose={() => { setToolsOpen(false) }} title={t('groupDshTools')} closeLabel={t('close')}>
            <div className="dsh-claude-clean dsh-claude-clean-sheet">{toolSwitches}</div>
          </Modal>
        ) : null}
      </CleanGroup>
    )

  const jiraConnectedNow = jiraStatus?.connected === true
  const jiraReady = !jiraBusy && jiraSite.trim() !== '' && jiraEmail.trim() !== '' && jiraToken.trim() !== ''
  const jiraFields = (
    <>
      <CleanRow title={t('jiraSite')} control={<Input className="dsh-claude-clean-input" type="url" aria-label={t('jiraSite')} value={jiraSite} placeholder={t('jiraSitePlaceholder')} disabled={jiraBusy} onChange={event => { setJiraSite(event.currentTarget.value) }} />} />
      <CleanRow title={t('jiraEmail')} control={<Input className="dsh-claude-clean-input" type="email" aria-label={t('jiraEmail')} value={jiraEmail} disabled={jiraBusy} onChange={event => { setJiraEmail(event.currentTarget.value) }} />} />
      <CleanRow title={t('jiraToken')} control={<Input className="dsh-claude-clean-input" type="password" autoComplete="off" aria-label={t('jiraToken')} value={jiraToken} disabled={jiraBusy} onChange={event => { setJiraToken(event.currentTarget.value) }} onKeyDown={event => { if (event.key === 'Enter' && jiraReady) void connectJiraNow() }} />} />
    </>
  )
  const jiraOpenToken = <Button size="sm" variant="ghost" onClick={() => { window.open('https://id.atlassian.com/manage-profile/security/api-tokens', '_blank', 'noopener,noreferrer') }}>{t('jiraTokenOpen')}</Button>
  const jiraConnectButton = <Button size="sm" variant="primary" disabled={!jiraReady} onClick={() => { void connectJiraNow() }}>{jiraBusy ? t('jiraConnecting') : t('jiraConnect')}</Button>
  const jiraFailure = jiraError === undefined ? null : <CleanFailure text={failureText('jiraError', jiraError)} detail={jiraError.detail} />
  const jiraGroup = (
    <CleanGroup
      label={t('jiraTitle')}
      aside={jiraConnectedNow ? <Button size="sm" variant="outline" disabled={jiraBusy} onClick={() => { void disconnectJiraNow() }}>{t('jiraDisconnect')}</Button> : undefined}
    >
      {jiraStatus === undefined && jiraError === undefined ? <CleanRow title={t('jiraLoading')} /> : null}
      {jiraConnectedNow
        ? <CleanValueRow label={t('jiraConnected')} value={`${jiraStatus.siteUrl} · ${jiraStatus.displayName ?? jiraStatus.email}`} />
        : jiraStatus === undefined ? null : proto.jira === 'A'
          ? <>
            {jiraFields}
            <CleanRow title={t('jiraTokenHelp')} control={<>{jiraOpenToken}{jiraConnectButton}</>} />
          </>
          : <CleanRow rowKey="jira" title={t('jiraNotConnected')} control={<Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => { setJiraSheet(true) }}>{t('jiraConnect')}</Button>} />}
      {proto.jira === 'A' ? jiraFailure : null}
      {proto.jira === 'B' ? (
        <Modal open={jiraSheet} onClose={() => { setJiraSheet(false) }} title={t('jiraTitle')} closeLabel={t('close')} footer={<>{jiraOpenToken}{jiraConnectButton}</>}>
          <div className="dsh-claude-clean dsh-claude-clean-sheet">
            <div className="dsh-claude-clean-rows">{jiraFields}</div>
            {jiraFailure}
          </div>
        </Modal>
      ) : null}
    </CleanGroup>
  )

  const connections = (
    <>
      {toolsGroup}
      <CleanGroup
        label={t('groupGateway')}
        description={proto.effect === 'none' ? t('configReloadNote') : undefined}
        footnote={effectFootnote([{ title: t('configGatewayUrl'), effect: configEffect('gatewayUrl') }, { title: t('configGatewayKeyFile'), effect: configEffect('gatewayKeyFile') }])}
      >
        {configRows(['gatewayUrl', 'gatewayKeyFile'], <>
          <CleanRow title={t('configGatewayUrl')} rowKey="config:gatewayUrl" effect={effectNode(configEffect('gatewayUrl'))} modified={configValue?.gatewayUrl !== undefined} reset={configReset('gatewayUrl')} disabled={configDisabled} control={<CleanTextField wide value={configValue?.gatewayUrl ?? ''} label={t('configGatewayUrl')} placeholder="http://127.0.0.1:3425" disabled={configDisabled} onCommit={next => { setConfig('gatewayUrl', next.trim()) }} />} />
          <CleanRow title={t('configGatewayKeyFile')} rowKey="config:gatewayKeyFile" effect={effectNode(configEffect('gatewayKeyFile'))} modified={configValue?.gatewayKeyFile !== undefined} reset={configReset('gatewayKeyFile')} disabled={configDisabled} control={<CleanTextField wide value={configValue?.gatewayKeyFile ?? ''} label={t('configGatewayKeyFile')} disabled={configDisabled} onCommit={next => { setConfig('gatewayKeyFile', next.trim()) }} />} />
        </>)}
      </CleanGroup>
      <CleanUsageGroup t={t} usage={usage} part="other" account={undefined} />
      {jiraGroup}
    </>
  )

  // Settings first, then the read-only status of what runs (ADR U2).
  const runtime = (
    <>
      {settingsGroup('processes', configRows(['keeper'], keeperRow), [{ title: t('configKeeper'), effect: configEffect('keeper') }])}
      {settingsGroup('program', configRows(['executablePath'], executableRow), [{ title: t('configExecutablePath'), effect: configEffect('executablePath') }])}
      <CleanGroup label={t('diagnostics')} aside={<Button size="sm" variant="outline" disabled={busy} onClick={() => { void refresh() }}>{busy ? t('refreshing') : t('doctor')}</Button>}>
        {statusRows.length === 0 && error === undefined ? <CleanRow title={t('diagnosticsLoading')} /> : statusRows.map(([label, rowValue]) => <CleanValueRow key={label} label={label!} value={rowValue} />)}
        {error === undefined ? null : <CleanFailure text={failureText('error', error)} detail={error.detail} action={{ label: t('retry'), onClick: () => { void refresh() } }} />}
      </CleanGroup>
      <CleanGroup
        label={t('pluginUpdate')}
        aside={<>
          <Button size="sm" variant="outline" disabled={updateBusy !== undefined} onClick={() => { void requestUpdate('check') }}>{updateBusy === 'check' ? t('checkingUpdates') : t('checkUpdates')}</Button>
          {updateStatus?.canUpdate === true ? <Button size="sm" variant="primary" disabled={updateBusy !== undefined} onClick={() => { void requestUpdate('update') }}>{updateBusy === 'update' ? t('updatingPlugin') : t('updatePlugin')}</Button> : null}
        </>}
      >
        {updateStatus === undefined ? <CleanRow title={t('updateNotChecked')} /> : <>
          <CleanValueRow label={t('installedVersion')} value={updateStatus.currentVersion} />
          <CleanValueRow label={t('installSource')} value={t(`updateSource_${updateStatus.source}`)} />
          <CleanValueRow label={t('updateStatus')} value={t(`updateState_${updateStatus.state}`)} />
          {updateStatus.latestVersion === undefined ? null : <CleanValueRow label={t('latestVersion')} value={updateStatus.latestVersion} />}
        </>}
        {updateStatus?.message === undefined ? null : <CleanRow title={updateStatus.message} />}
        {updateStatus?.restartRequired !== true ? null : <CleanRow title={t('restartRequired')} />}
        {updateError === undefined ? null : <CleanFailure text={failureText('updateError', updateError)} detail={updateError.detail} />}
      </CleanGroup>
    </>
  )

  const panels: Readonly<Record<SettingsTab, ReactNode>> = { conversation, display, connections, runtime }
  const tabs = SETTINGS_TABS.map(value => ({ value, label: t(TAB_LABELS[value]) })) as [{ value: SettingsTab; label: string }, ...{ value: SettingsTab; label: string }[]]
  return (
    <div data-settings-tab={tab} data-settings-proto={`${proto.effect}${proto.tools}${proto.jira}${proto.load}`}>
      <CleanPage title={t('title')}>
        {/* Sign-in and Claude's own quota stay above the tabs (ADR U2). */}
        <CleanUsageGroup t={t} usage={usage} part="claude" account={signIn} />
        <CleanTabs tabs={tabs} value={tab} label={t('title')} onChange={setTab} />
        <div id={`dshc-settings-panel-${tab}`} className="dsh-claude-clean-panel" role="tabpanel" aria-labelledby={`dshc-settings-tab-${tab}`}>
          {panels[tab]}
        </div>
      </CleanPage>
      <RiskConfirmation
        open={bypassPending}
        title={t('permissionBypassTitle')}
        description={t('permissionBypassDescription')}
        acknowledgeLabel={t('permissionBypassAcknowledge')}
        cancelLabel={t('permissionBypassCancel')}
        closeLabel={t('permissionBypassClose')}
        confirmLabel={t('permissionBypassConfirm')}
        acknowledged={bypassAcknowledged}
        disabled={pendingKey !== undefined}
        onAcknowledgedChange={setBypassAcknowledged}
        onCancel={closeBypass}
        onConfirm={() => {
          if (!bypassAcknowledged) return
          closeBypass()
          void requestGlobalSettings({ permissionMode: 'bypassPermissions' })
        }}
      />
    </div>
  )
}

/** Plan usage on the clean page. `claude`: first on the page, the sign-in
 *  state and Claude's own windows, refresh in the label. `other`: the
 *  gateway's windows, after the settings; nothing when there are none. */
function CleanUsageGroup({ t, usage, part, account }: {
  t: ClaudeCodeSettingsInjected['t']
  usage: ReturnType<typeof usePlanUsage>
  part: 'claude' | 'other'
  account: string | undefined
}) {
  const { report, busy, error, request } = usage
  const now = Date.now()
  const windows = (report?.windows ?? []).filter(usageWindow => isClaudeWindow(usageWindow) === (part === 'claude'))
  if (part === 'other' && windows.length === 0) return null
  const windowView = (usageWindow: PlanUsageWindow) => {
    const resetsIn = usageWindow.resetsAt === undefined ? undefined : Date.parse(usageWindow.resetsAt)
    const used = usageWindow.utilization
    const text = (used === undefined ? '—' : t('planUsageUsed', { percent: Math.round(used) }))
      + (resetsIn === undefined || !Number.isFinite(resetsIn) ? '' : ` · ${t('planUsageResets', { age: durationLabel(resetsIn - now) })}`)
    const label = usageWindow.label ?? (TRANSLATED_WINDOWS.has(usageWindow.id) ? t(`planWindow_${usageWindow.id}` as ClaudeCodeSettingsKey) : usageWindow.id)
    return { id: usageWindow.id, label, used, text }
  }
  if (part === 'other') {
    return <CleanGroup label={t('planUsageOther')}>{windows.map(windowView).map(view => <CleanValueRow key={view.id} label={view.label} value={<CleanMeter label={view.label} used={view.used} text={view.text} />} />)}</CleanGroup>
  }
  // Claude's own windows sit side by side in one strip, and the sign-in state
  // rides in the label, so the first screen keeps room for settings (ADR U2).
  const rows = <div className="dsh-claude-clean-quota">{windows.map(windowView).map(view => <CleanQuota key={view.id} label={view.label} used={view.used} text={view.text} />)}</div>
  return (
    <CleanGroup
      label={t('planUsage')}
      meta={account}
      aside={<Button size="sm" variant="outline" disabled={busy} onClick={() => { void request(true) }}>{busy ? t('planUsageRefreshing') : t('planUsageRefresh')}</Button>}
    >
      {report === undefined
        ? <CleanRow title={busy ? t('planUsageLoading') : t('planUsageNever')} />
        : windows.length === 0
          ? <CleanRow title={report.fetchedAt === 0 ? t('planUsageNever') : t('planUsageUnavailable')} />
          : rows}
      {error === undefined ? null : <CleanFailure text={`${t('planUsageError')}: ${error.detail}`} />}
    </CleanGroup>
  )
}
