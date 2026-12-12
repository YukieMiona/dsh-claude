import { useSyncExternalStore } from 'react'
import type { ClaudeActivityEvent } from '../events.ts'

/** Plan quota alerts in the composer (global setting `quotaAlert`).
 *
 *  The numbers come from the `rate_limit_event` records the CLI pushes into
 *  each session after API activity (sdk-messages.ts keeps them as status
 *  activities with the raw info as JSON detail). So an alert costs no request
 *  and shows only fresh data: a session that has not talked to the API yet
 *  has nothing to warn about. `utilization` there is a 0-1 share (read in
 *  session logs on 2026-12-12: 0.93, 0.95), unlike the 0-100 of /usage. */

export const QUOTA_WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'] as const
export type QuotaWindowId = typeof QUOTA_WINDOWS[number]

export interface QuotaReading {
  readonly id: QuotaWindowId
  /** Percent used, 0-100. */
  readonly used: number
  /** Epoch ms of the reset, when the CLI said. */
  readonly resetsAt?: number
}

export interface QuotaThresholds {
  /** Percent remaining that triggers the alert for the 5-hour window. */
  readonly short: number
  /** The same for the weekly windows. */
  readonly long: number
}

export interface QuotaAlert {
  readonly id: QuotaWindowId
  readonly remaining: number
}

const RATE_LIMIT_TITLE = /^Claude rate limit /u

function parse(detail: string | undefined): Record<string, unknown> | undefined {
  if (detail === undefined) return undefined
  try {
    const value: unknown = JSON.parse(detail)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** The newest reading of each window, in the order the windows first appeared. */
export function rateLimitWindows(activities: readonly Pick<ClaudeActivityEvent, 'kind' | 'title' | 'detail'>[]): QuotaReading[] {
  const latest = new Map<QuotaWindowId, QuotaReading>()
  for (const activity of activities) {
    if (activity.kind !== 'status' || activity.title === undefined || !RATE_LIMIT_TITLE.test(activity.title)) continue
    const info = parse(activity.detail)
    const id = info?.rateLimitType
    const share = info?.utilization
    if (typeof id !== 'string' || !(QUOTA_WINDOWS as readonly string[]).includes(id)) continue
    if (typeof share !== 'number' || !Number.isFinite(share)) continue
    const resetsAt = typeof info?.resetsAt === 'number' && Number.isFinite(info.resetsAt) ? info.resetsAt * 1_000 : undefined
    const used = Math.round(Math.min(1, Math.max(0, share)) * 100)
    latest.set(id as QuotaWindowId, { id: id as QuotaWindowId, used, ...(resetsAt === undefined ? {} : { resetsAt }) })
  }
  return [...latest.values()]
}

/** The thresholds the settings ask for, or undefined when alerts are off. */
export function quotaAlertThresholds(settings: readonly { readonly key: string; readonly value: string | readonly string[] }[]): QuotaThresholds | undefined {
  const value = (key: string): string | undefined => { const found = settings.find(setting => setting.key === key)?.value; return typeof found === 'string' ? found : undefined }
  const level = value('quotaAlert') ?? '20'
  if (level === 'off') return undefined
  if (level === 'custom') {
    const percent = (key: string): number => {
      const parsed = Number(value(key))
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : 20
    }
    return { short: percent('quotaAlertShort'), long: percent('quotaAlertLong') }
  }
  const preset = level === '10' ? 10 : 20
  return { short: preset, long: preset }
}

/** Windows at or under their threshold that have not reset yet. */
export function quotaAlerts(readings: readonly QuotaReading[], thresholds: QuotaThresholds | undefined, now: number): QuotaAlert[] {
  if (thresholds === undefined) return []
  return readings
    .filter(reading => reading.resetsAt === undefined || reading.resetsAt > now)
    .map(reading => ({ id: reading.id, remaining: 100 - reading.used, limit: reading.id === 'five_hour' ? thresholds.short : thresholds.long }))
    .filter(entry => entry.remaining <= entry.limit)
    .map(({ id, remaining }) => ({ id, remaining }))
}

// The page loads the global settings at boot and after each change; the
// composer reads the thresholds from here instead of asking again.
let current: QuotaThresholds | undefined = { short: 20, long: 20 }
const listeners = new Set<() => void>()

export function setQuotaAlertSettings(settings: readonly { readonly key: string; readonly value: string | readonly string[] }[]): void {
  const next = quotaAlertThresholds(settings)
  if (next?.short === current?.short && next?.long === current?.long) return
  current = next
  for (const listener of listeners) listener()
}

export function useQuotaAlertThresholds(): QuotaThresholds | undefined {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => current,
    () => current,
  )
}
