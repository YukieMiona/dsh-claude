import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { CLAUDE_DOCTOR_PATH, CLAUDE_GLOBAL_SETTINGS_PATH, CLAUDE_UPDATE_CHECK_PATH, CLAUDE_UPDATE_PATH, CLAUDE_USAGE_PATH, DEFAULT_BRIDGED_DSH_TOOLS, DEFAULT_CLAUDE_PROSE_MODE, isClaudeProseMode, type ClaudeProseMode } from '../constants.ts'
import type { PlanUsageReport, PlanUsageWindow } from '../plan-usage.ts'
import { applyClaudeMarkdownTheme } from './markdown-theme.ts'
import { applyLinkedRepositoriesMode, linkedRepositoriesModeOf } from './linked-repositories-mode.ts'
import { applyDisplaySwitches } from './display-switches.ts'
import type { ClaudeCodeSettingsKey } from './locales.ts'
import { connectJira, disconnectJira, loadJiraStatus, type JiraStatus } from './jira-api.ts'
import { PluginRequestError, pluginRead, pluginWrite } from './plugin-transport.ts'
import { SETTING_OPTION_COPY } from './settings-copy.ts'
import { CleanChoice, CleanControl, CleanFailure, CleanFootnote, CleanGroup, CleanMeter, CleanPage, CleanQuota, CleanRow, CleanSections, CleanSwitch, CleanTabs, CleanTextField, CleanValueRow } from './SettingsClean.tsx'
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
  options: readonly GlobalSettingOption[]
  effect: 'immediate' | 'new-session' | 'next-turn' | 'next-worktree' | 'restart'
} | {
  key: string
  kind: 'text'
  value: string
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

/**
 * These four cards are the ones that fail together when the connection pool
 * saturates, so the failure line has to say which kind of failure this was.
 * `starved` means the plugin is holding every connection it may hold and this
 * read never left the browser — a transient local condition the user can retry,
 * which is why it carries the meter's pressure tone rather than the error tone.
 * Every other reason is a Host that answered badly or not at all.
 *
 * The detail stays the failing route's own sentence, exactly as before; this
 * branch fixes a fault and ships no new user-facing copy.
 */
export interface CardFailure {
  detail: string
  starved: boolean
}

export function cardFailure(cause: unknown): CardFailure {
  return {
    detail: cause instanceof Error ? cause.message : String(cause),
    starved: cause instanceof PluginRequestError && cause.reason === 'starved',
  }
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
  error: CardFailure | undefined
  request: (refresh: boolean) => Promise<void>
} {
  const [report, setReport] = useState<PlanUsageReport>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CardFailure>()

  const request = useCallback(async (refresh: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      setReport(await load(refresh))
    } catch (cause) {
      setError(cardFailure(cause))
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

/** Tabs or one page: a per-device prototype choice while the owner compares them. */
export type SettingsLayout = 'tabs' | 'scroll'
const LAYOUT_KEY = 'dsh-claude.settings-layout'
function storedLayout(): SettingsLayout {
  return globalThis.localStorage?.getItem(LAYOUT_KEY) === 'scroll' ? 'scroll' : 'tabs'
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
  const [layout, setLayoutState] = useState<SettingsLayout>(storedLayout)
  const setLayout = (next: SettingsLayout): void => {
    setLayoutState(next)
    globalThis.localStorage?.setItem(LAYOUT_KEY, next)
  }
  const [report, setReport] = useState<DoctorReport>()
  const [error, setError] = useState<CardFailure>()
  const [busy, setBusy] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<PluginUpdateStatus>()
  const [updateError, setUpdateError] = useState<CardFailure>()
  const [updateBusy, setUpdateBusy] = useState<'check' | 'update'>()
  const [globalSettings, setGlobalSettings] = useState<GlobalSettingsView>()
  const [globalSettingsError, setGlobalSettingsError] = useState<CardFailure>()
  const [globalSettingsBusy, setGlobalSettingsBusy] = useState(false)
  const [jiraStatus, setJiraStatus] = useState<JiraStatus>()
  const [jiraError, setJiraError] = useState<CardFailure>()
  const [jiraBusy, setJiraBusy] = useState(false)
  const [jiraSite, setJiraSite] = useState('')
  const [jiraEmail, setJiraEmail] = useState('')
  const [jiraToken, setJiraToken] = useState('')
  const [configError, setConfigError] = useState(false)
  const usage = usePlanUsage(loadPlanUsage)
  const config = usePluginConfig(pluginConfig)

  useEffect(() => {
    const controller = new AbortController()
    void loadJiraStatus(controller.signal).then(setJiraStatus, (reason: unknown) => {
      if (!controller.signal.aborted) setJiraError(cardFailure(reason))
    })
    return () => { controller.abort() }
  }, [])
  const connectJiraNow = async (): Promise<void> => {
    setJiraBusy(true)
    setJiraError(undefined)
    try {
      setJiraStatus(await connectJira({ siteUrl: jiraSite, email: jiraEmail, apiToken: jiraToken }))
      setJiraToken('')
    } catch (cause) {
      setJiraError(cardFailure(cause))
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
      setJiraError(cardFailure(cause))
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
      setError(cardFailure(cause))
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  const requestGlobalSettings = useCallback(async (changes?: Record<string, string>) => {
    setGlobalSettingsBusy(true)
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
      setGlobalSettingsError(cardFailure(cause))
    } finally {
      setGlobalSettingsBusy(false)
    }
  }, [])
  useEffect(() => { void requestGlobalSettings() }, [requestGlobalSettings])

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
      setUpdateError(cardFailure(cause))
    } finally {
      setUpdateBusy(undefined)
    }
  }, [])

  const setConfig = (field: keyof PluginConfigValue, next: unknown): void => {
    setConfigError(false)
    // An emptied field clears the override, so the schema default applies again.
    const write = next === '' ? pluginConfig?.unset(field) : pluginConfig?.set(field, next)
    void write?.then(accepted => { if (!accepted) setConfigError(true) }, () => { setConfigError(true) })
  }

  const signIn = report === undefined ? undefined
    : value(report.authentication.status, [report.authentication.method, report.authentication.subscription].filter(Boolean).join(' · ') || report.authentication.message)
  // The sign-in state rides in the quota label; the diagnostics group lists the rest.
  const statusRows = report === undefined ? [] : [
    [t('executable'), report.executable.status === 'found' ? report.executable.path ?? t('unknown') : `${t('missing')} · ${report.executable.searched.join(', ')}`],
    [t('version'), value(report.version.status, report.version.value ?? report.version.message)],
    [t('handshake'), report.handshake],
    ...(report.initialization === undefined ? [] : [[t('initialization'), `${t('failed')} · ${report.initialization.message}`]]),
    [t('processes'), t('processSummary', { total: report.processes.count, active: report.processes.active })],
  ]

  const settingByKey = new Map((globalSettings?.settings ?? []).map(setting => [setting.key, setting]))
  const changeSetting = (key: string, nextValue: string): void => { void requestGlobalSettings({ [key]: nextValue }) }
  const settingRows = (group: RowGroup) => SETTING_ROWS.filter(spec => spec.group === group).map(spec => {
    const setting = settingByKey.get(spec.key)
    if (setting === undefined) return null
    const parent = spec.parent === undefined ? undefined : settingByKey.get(spec.parent)
    const blocked = spec.disabledWhen !== undefined && parent !== undefined && spec.disabledWhen.values.includes(parent.value)
    const title = t(spec.title)
    const optionLabel = (optionValue: string): string => {
      const short = spec.optionLabels?.[optionValue]
      if (short !== undefined) return t(short)
      const option = setting.kind === 'select' ? setting.options.find(entry => entry.value === optionValue) : undefined
      return option === undefined ? optionValue : settingOptionLabel(setting.key, option, t)
    }
    return (
      <CleanRow
        key={spec.key}
        rowKey={spec.key}
        title={title}
        note={blocked && spec.disabledWhen !== undefined ? t(spec.disabledWhen.note) : undefined}
        sub={spec.parent !== undefined}
        disabled={blocked}
        controlKind={spec.control}
        control={<CleanControl spec={spec} setting={setting} label={title} disabled={blocked || globalSettingsBusy} optionLabel={optionLabel} onChange={nextValue => { changeSetting(spec.key, nextValue) }} />}
      />
    )
  })
  const settingsGroup = (group: RowGroup, extra?: ReactNode) => (
    <CleanGroup label={t(ROW_GROUP_TITLES[group])}>
      {globalSettings === undefined ? <CleanRow title={t('globalSettingsLoading')} /> : settingRows(group)}
      {extra}
      {globalSettingsError === undefined ? null : <CleanFailure text={`${t('globalSettingsError')}: ${globalSettingsError.detail}`} />}
    </CleanGroup>
  )

  const configValue = config.value
  const configReady = config.status === 'ready' && configValue !== undefined
  const configDisabled = !configReady || config.writable === false
  const configUnavailable = config.status === 'unavailable' ? <CleanRow title={t('configUnavailable')} /> : null
  const configFailure = configError ? <CleanFailure text={t('globalSettingsError')} /> : null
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
  const bashMinutes = configValue?.foregroundBashBackgroundMs === undefined ? '' : String(Math.round(configValue.foregroundBashBackgroundMs / 60_000))

  const configRows = (rows: ReactNode): ReactNode => <>{configUnavailable ?? rows}{configFailure}</>
  const modelRow = <CleanRow title={t('configModel')} control={<CleanTextField value={configValue?.model ?? ''} label={t('configModel')} placeholder="default" disabled={configDisabled} onCommit={next => { setConfig('model', next.trim()) }} />} />
  const bashRow = <CleanRow title={t('configBashBackground')} control={<CleanTextField numeric value={bashMinutes} label={t('configBashBackground')} disabled={configDisabled} onCommit={next => {
    if (next.trim() === '') { setConfig('foregroundBashBackgroundMs', ''); return true }
    const minutes = Number(next.trim())
    if (!Number.isFinite(minutes) || minutes < 0) return false
    setConfig('foregroundBashBackgroundMs', Math.min(MAX_TIMER_MS, Math.round(minutes * 60_000)))
    return true
  }} />} />
  const keeperRow = <CleanRow title={t('configKeeper')} description={t('reloadsPlugin')} control={<CleanSwitch checked={configValue?.keeper !== false} label={t('configKeeper')} disabled={configDisabled} onChange={on => { setConfig('keeper', on) }} />} />
  const executableRow = <CleanRow title={t('configExecutablePath')} description={t('reloadsPlugin')} control={<CleanTextField wide value={configValue?.executablePath ?? ''} label={t('configExecutablePath')} placeholder={t('configExecutableAuto')} disabled={configDisabled} onCommit={next => { setConfig('executablePath', next.trim()) }} />} />

  const conversation = (
    <>
      {settingsGroup('permissions')}
      {settingsGroup('sessionDefaults', configRows(<>{modelRow}{bashRow}</>))}
      <CleanFootnote>{t('securityBody')}</CleanFootnote>
    </>
  )

  const display = <>{settingsGroup('output')}{settingsGroup('conversationView')}</>

  const jiraConnectedNow = jiraStatus?.connected === true
  const connections = (
    <>
      <CleanGroup label={t('groupDshTools')} description={t('configReloadNote')} columns>
        {configUnavailable ?? toolNames.map(name => (
          <CleanRow
            key={name}
            dense
            title={toolLabel(name)}
            control={<CleanSwitch checked={tools.includes(name)} label={toolLabel(name)} disabled={configDisabled} onChange={on => { toggleTool(name, on) }} />}
          />
        ))}
      </CleanGroup>
      <CleanGroup label={t('groupGateway')} description={t('configReloadNote')}>
        {configRows(<>
          <CleanRow title={t('configGatewayUrl')} control={<CleanTextField wide value={configValue?.gatewayUrl ?? ''} label={t('configGatewayUrl')} placeholder="http://127.0.0.1:3425" disabled={configDisabled} onCommit={next => { setConfig('gatewayUrl', next.trim()) }} />} />
          <CleanRow title={t('configGatewayKeyFile')} control={<CleanTextField wide value={configValue?.gatewayKeyFile ?? ''} label={t('configGatewayKeyFile')} disabled={configDisabled} onCommit={next => { setConfig('gatewayKeyFile', next.trim()) }} />} />
        </>)}
      </CleanGroup>
      <CleanUsageGroup t={t} usage={usage} part="other" account={undefined} />
      <CleanGroup
        label={t('jiraTitle')}
        aside={jiraConnectedNow ? <Button size="sm" variant="outline" disabled={jiraBusy} onClick={() => { void disconnectJiraNow() }}>{t('jiraDisconnect')}</Button> : undefined}
      >
        {jiraStatus === undefined && jiraError === undefined ? <CleanRow title={t('jiraLoading')} /> : null}
        {jiraConnectedNow
          ? <CleanValueRow label={t('jiraConnected')} value={`${jiraStatus.siteUrl} · ${jiraStatus.displayName ?? jiraStatus.email}`} />
          : jiraStatus === undefined ? null : <>
            <CleanRow title={t('jiraSite')} control={<Input className="dsh-claude-clean-input" type="url" aria-label={t('jiraSite')} value={jiraSite} placeholder={t('jiraSitePlaceholder')} disabled={jiraBusy} onChange={event => { setJiraSite(event.currentTarget.value) }} />} />
            <CleanRow title={t('jiraEmail')} control={<Input className="dsh-claude-clean-input" type="email" aria-label={t('jiraEmail')} value={jiraEmail} disabled={jiraBusy} onChange={event => { setJiraEmail(event.currentTarget.value) }} />} />
            <CleanRow title={t('jiraToken')} control={<Input className="dsh-claude-clean-input" type="password" autoComplete="off" aria-label={t('jiraToken')} value={jiraToken} disabled={jiraBusy} onChange={event => { setJiraToken(event.currentTarget.value) }} />} />
            <CleanRow
              title={t('jiraTokenHelp')}
              control={<>
                <Button size="sm" variant="ghost" onClick={() => { window.open('https://id.atlassian.com/manage-profile/security/api-tokens', '_blank', 'noopener,noreferrer') }}>{t('jiraTokenOpen')}</Button>
                <Button size="sm" variant="primary" disabled={jiraBusy || jiraSite.trim() === '' || jiraEmail.trim() === '' || jiraToken.trim() === ''} onClick={() => { void connectJiraNow() }}>{jiraBusy ? t('jiraConnecting') : t('jiraConnect')}</Button>
              </>}
            />
          </>}
        {jiraError === undefined ? null : <CleanFailure text={`${t('jiraError')}: ${jiraError.detail}`} />}
      </CleanGroup>
    </>
  )

  // Settings first, then the read-only status of what runs (ADR U2).
  const runtime = (
    <>
      {settingsGroup('processes', configRows(keeperRow))}
      {settingsGroup('program', configRows(executableRow))}
      <CleanGroup label={t('diagnostics')} aside={<Button size="sm" variant="outline" disabled={busy} onClick={() => { void refresh() }}>{busy ? t('refreshing') : t('doctor')}</Button>}>
        {statusRows.length === 0 ? <CleanRow title={t('diagnosticsLoading')} /> : statusRows.map(([label, rowValue]) => <CleanValueRow key={label} label={label!} value={rowValue} />)}
        {error === undefined ? null : <CleanFailure text={`${t('error')}: ${error.detail}`} />}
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
        {updateError === undefined ? null : <CleanFailure text={`${t('updateError')}: ${updateError.detail}`} />}
      </CleanGroup>
    </>
  )

  const panels: Readonly<Record<SettingsTab, ReactNode>> = { conversation, display, connections, runtime }
  const tabs = SETTINGS_TABS.map(value => ({ value, label: t(TAB_LABELS[value]) })) as [{ value: SettingsTab; label: string }, ...{ value: SettingsTab; label: string }[]]
  const layoutChoice = (
    <CleanChoice
      value={layout}
      options={[{ value: 'tabs', label: t('layoutTabs') }, { value: 'scroll', label: t('layoutScroll') }]}
      label={t('layoutLabel')}
      onChange={next => { setLayout(next === 'scroll' ? 'scroll' : 'tabs') }}
    />
  )
  return (
    <div data-settings-tab={layout === 'tabs' ? tab : 'all'} data-settings-layout={layout}>
      <CleanPage title={t('title')} aside={layoutChoice}>
        {/* Sign-in and Claude's own quota stay above the tabs (ADR U2). */}
        <CleanUsageGroup t={t} usage={usage} part="claude" account={signIn} />
        {layout === 'tabs'
          ? <>
            <CleanTabs tabs={tabs} value={tab} label={t('title')} onChange={setTab} />
            <div id={`dshc-settings-panel-${tab}`} className="dsh-claude-clean-panel" role="tabpanel" aria-labelledby={`dshc-settings-tab-${tab}`}>
              {panels[tab]}
            </div>
          </>
          : <CleanSections sections={tabs.map(entry => ({ ...entry, content: panels[entry.value] }))} label={t('title')} />}
      </CleanPage>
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
    return <CleanGroup label={t('planUsageOther')}>{windows.map(windowView).map(view => <CleanValueRow key={view.id} label={view.label} value={<CleanMeter used={view.used} text={view.text} />} />)}</CleanGroup>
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
