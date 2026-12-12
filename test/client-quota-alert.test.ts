import { describe, expect, it } from 'vitest'
import { quotaAlerts, quotaAlertThresholds, rateLimitWindows } from '../src/client/quota-alert.ts'

const NOW = Date.parse('2026-12-12T10:00:00Z')
const event = (info: Record<string, unknown>, ordinal = 1) => ({
  turn: 1, step: 1, ordinal, kind: 'status' as const, title: 'Claude rate limit status changed', detail: JSON.stringify(info),
})

describe('quota alert', () => {
  it('keeps the newest reading of each window from the CLI rate-limit events', () => {
    const windows = rateLimitWindows([
      event({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.81 }, 1),
      { turn: 1, step: 1, ordinal: 2, kind: 'status', title: 'Claude authentication status changed', detail: '{}' },
      event({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.93, resetsAt: NOW / 1000 + 3600 }, 3),
      event({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.4 }, 4),
      { turn: 1, step: 1, ordinal: 5, kind: 'status', title: 'Claude rate limit status changed', detail: 'not json' },
    ])
    expect(windows).toEqual([
      { id: 'seven_day', used: 93, resetsAt: NOW + 3_600_000 },
      { id: 'five_hour', used: 40 },
    ])
  })

  it('reads the level and the custom thresholds from the global settings', () => {
    const setting = (key: string, value: string) => ({ key, value })
    expect(quotaAlertThresholds([setting('quotaAlert', 'off')])).toBeUndefined()
    expect(quotaAlertThresholds([])).toEqual({ short: 20, long: 20 })
    expect(quotaAlertThresholds([setting('quotaAlert', '10')])).toEqual({ short: 10, long: 10 })
    expect(quotaAlertThresholds([setting('quotaAlert', 'custom'), setting('quotaAlertShort', '5'), setting('quotaAlertLong', '30')])).toEqual({ short: 5, long: 30 })
  })

  it('alerts on a window whose remaining share is at or under its threshold, until it resets', () => {
    const windows = [
      { id: 'five_hour', used: 85 },
      { id: 'seven_day', used: 75 },
      { id: 'seven_day_opus', used: 95, resetsAt: NOW - 1 },
    ]
    expect(quotaAlerts(windows, { short: 20, long: 20 }, NOW)).toEqual([{ id: 'five_hour', remaining: 15 }])
    expect(quotaAlerts(windows, { short: 10, long: 30 }, NOW)).toEqual([{ id: 'seven_day', remaining: 25 }])
    expect(quotaAlerts(windows, undefined, NOW)).toEqual([])
  })
})
