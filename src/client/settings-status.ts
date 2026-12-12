/**
 * What the settings page says about state: when a change takes effect, why a
 * request failed, and the words for the sign-in and diagnostics codes. The
 * prototype switch below picks between measured variants while the owner
 * compares them (settings polish round 2, 2026-12-12).
 */

import type { ClaudeCodeSettingsKey } from './locales.ts'
import { PluginRequestError } from './plugin-transport.ts'

/** Effects as the server names them, plus a plugin config change (the plugin reloads). */
export type SettingEffect = 'immediate' | 'new-session' | 'next-turn' | 'next-worktree' | 'restart' | 'reload'

export const EFFECT_COPY: Readonly<Record<Exclude<SettingEffect, 'immediate'>, ClaudeCodeSettingsKey>> = {
  'new-session': 'effectNewSession',
  'next-turn': 'effectNextTurn',
  'next-worktree': 'effectNextWorktree',
  restart: 'effectRestart',
  reload: 'effectReload',
}

/** Development switch: variants of one choice each, compared on screen. */
export interface SettingsProto {
  /** How a non-immediate effect shows: none (old page), A inline tag, B clock icon, C group footnote. */
  effect: 'none' | 'A' | 'B' | 'C'
  /** DSH tools: A columns, B one row and a dialog, C one row that expands in place. */
  tools: 'A' | 'B' | 'C'
  /** Jira: A inline form, B one account row and a dialog. */
  jira: 'A' | 'B'
  /** Reads on open: A all at once, B settings first, Jira when its tab opens. */
  load: 'A' | 'B'
}

export const PROTO_KEY = 'dsh-claude.settings-proto'
export const DEFAULT_PROTO: SettingsProto = { effect: 'none', tools: 'A', jira: 'A', load: 'A' }

export function readProto(): SettingsProto {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PROTO_KEY) ?? '{}') as Partial<Record<keyof SettingsProto, unknown>>
    const pick = <K extends keyof SettingsProto>(key: K, allowed: readonly SettingsProto[K][]): SettingsProto[K] =>
      allowed.includes(raw[key] as SettingsProto[K]) ? raw[key] as SettingsProto[K] : DEFAULT_PROTO[key]
    return {
      effect: pick('effect', ['none', 'A', 'B', 'C']),
      tools: pick('tools', ['A', 'B', 'C']),
      jira: pick('jira', ['A', 'B']),
      load: pick('load', ['A', 'B']),
    }
  } catch {
    return DEFAULT_PROTO
  }
}

/** One failed request, said in the reader's words; the raw text stays for a tooltip. */
export interface RequestFailure {
  reason: ClaudeCodeSettingsKey
  detail: string
}

export function requestFailure(cause: unknown): RequestFailure {
  const detail = cause instanceof Error ? cause.message : String(cause)
  if (cause instanceof PluginRequestError) {
    if (cause.reason === 'starved') return { reason: 'failureBusy', detail }
    if (cause.reason === 'timeout') return { reason: 'failureTimeout', detail }
    if (cause.reason === 'route-missing') return { reason: 'failureOutdated', detail }
    if (cause.reason === 'http' && cause.status !== undefined && cause.status >= 400 && cause.status < 500 && /^Invalid value/.test(detail)) return { reason: 'failureInvalid', detail }
  }
  return { reason: 'failureServer', detail }
}

const AUTH_STATUS: Readonly<Record<string, ClaudeCodeSettingsKey>> = {
  'signed-in': 'authSignedIn',
  'signed-out': 'authSignedOut',
  unknown: 'authUnknown',
  'not-run': 'authNotRun',
}
const AUTH_METHOD: Readonly<Record<string, ClaudeCodeSettingsKey>> = {
  oauth_token: 'authMethodSubscription',
  api_key: 'authMethodApiKey',
}
const CHECK_STATUS: Readonly<Record<string, ClaudeCodeSettingsKey>> = {
  ok: 'checkOk',
  error: 'checkFailed',
  'not-run': 'checkNotRun',
  found: 'checkOk',
  missing: 'checkMissing',
}

type T = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>) => string

/** The sign-in state as words: status, then method. Unknown codes pass through. */
export function signInText(t: T, auth: { status: string; method?: string | undefined; subscription?: string | undefined }): string {
  const status = AUTH_STATUS[auth.status]
  const method = auth.method === undefined ? undefined : AUTH_METHOD[auth.method]
  return [status === undefined ? auth.status : t(status), auth.method === undefined ? undefined : method === undefined ? auth.method : t(method), auth.subscription]
    .filter((part): part is string => part !== undefined && part !== '').join(' · ')
}

/** A diagnostics status code as a word. */
export function checkText(t: T, status: string): string {
  const key = CHECK_STATUS[status]
  return key === undefined ? status : t(key)
}
