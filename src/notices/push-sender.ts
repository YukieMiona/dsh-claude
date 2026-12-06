// Ported from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
import type { PushPayload } from './contract.ts'
import type { PushStore } from './push-store.ts'
import { encryptPayload, vapidAuthorization } from './web-push.ts'

export interface PushReport {
  sent: number
  failed: number
  removed: number
}

/** No push may hold a notice longer than this. */
const SEND_TIMEOUT_MS = 10_000

/** RFC 8030 `Topic`: a later notice for the same session replaces one the
 *  device has not fetched yet. At most 32 base64url characters. */
const topicOf = (session: string): string =>
  session.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'dshc'

/**
 * Send `payload` to every device at once. Never throws. A device whose push
 * service answers 404 or 410 has unsubscribed or expired and is dropped; any
 * other failure keeps it, since a 5xx or a timeout says nothing about the
 * subscription. Redirects are not followed: the allow-listed host is the only
 * one this box posts to.
 */
export async function deliverPush(
  store: PushStore,
  payload: PushPayload,
  warn: (message: string) => void,
  fetchImpl: typeof fetch = fetch,
  error: (message: string) => void = warn,
): Promise<PushReport> {
  const report: PushReport = { sent: 0, failed: 0, removed: 0 }
  await store.load()
  const devices = store.devices()
  if (devices.length === 0) return report
  let keys
  try {
    keys = await store.vapidKeys()
  } catch (cause) {
    // An unreadable key file: no request can be signed, so none is sent.
    error(`dsh-claude: push not sent: ${cause instanceof Error ? cause.message : String(cause)}`)
    report.failed = devices.length
    return report
  }
  const plain = Buffer.from(JSON.stringify(payload))
  const gone = new Set<string>()
  await Promise.all(devices.map(async device => {
    try {
      const response = await fetchImpl(device.endpoint, {
        method: 'POST',
        headers: {
          authorization: vapidAuthorization(device.endpoint, keys),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: '3600',
          urgency: payload.event === 'finished' ? 'normal' : 'high',
          topic: topicOf(payload.session),
        },
        body: new Uint8Array(encryptPayload(plain, device.p256dh, device.auth)),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        redirect: 'manual',
      })
      if (response.ok) report.sent++
      else if (response.status === 404 || response.status === 410) gone.add(device.endpoint)
      else {
        report.failed++
        warn(`dsh-claude: push to ${new URL(device.endpoint).host} answered ${response.status}`)
      }
    } catch (error) {
      report.failed++
      warn(`dsh-claude: push failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }))
  if (gone.size > 0) {
    await store.removeEndpoints(gone).catch(() => false)
    report.removed = gone.size
  }
  return report
}
