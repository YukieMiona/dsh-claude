// Push subscribe flow adapted from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
import { useCallback, useEffect, useState } from 'react'
import {
  CLAUDE_PUSH_DEVICES_PATH,
  CLAUDE_PUSH_KEY_PATH,
  CLAUDE_PUSH_TEST_PATH,
  CLAUDE_PUSH_WORKER_PATH,
  CLAUDE_PUSH_WORKER_SCOPE,
  DEFAULT_PUSH_DELAY_MS,
  PUSH_DELAYS_MS,
  type PushDeviceView,
  type PushKeyView,
  type PushSubscriptionInput,
  WEB_PUSH_ENABLED,
} from '../notices/contract.ts'
import { GlobalSettingSelect, type ClaudeCodeSettingsInjected } from './ClaudeCodeSettings.tsx'
import { desktopNoticesOn, setDesktopNotices } from './session-notices.ts'
import { pluginRead, pluginWrite } from './plugin-transport.ts'
import * as styles from './styles.ts'

type T = ClaudeCodeSettingsInjected['t']

export interface PushDevicesState {
  readonly devices: readonly PushDeviceView[]
  readonly delayMs: number
}

export function isPushDevicesState(value: unknown): value is PushDevicesState {
  if (typeof value !== 'object' || value === null) return false
  const { devices, delayMs } = value as Record<string, unknown>
  return typeof delayMs === 'number' && Array.isArray(devices) && devices.every(device =>
    typeof device === 'object' && device !== null
    && typeof (device as Record<string, unknown>).id === 'string'
    && typeof (device as Record<string, unknown>).added === 'number'
    && typeof (device as Record<string, unknown>).label === 'string')
}

/** The routes this card calls; a seam so tests never reach a network. */
export interface PushServer {
  load(): Promise<PushDevicesState>
  publicKey(): Promise<string>
  add(subscription: PushSubscriptionInput): Promise<void>
  remove(id: string): Promise<void>
  /** Drop a subscription this browser replaced, by its endpoint. */
  removeEndpoint(endpoint: string): Promise<void>
  setDelay(delayMs: number): Promise<void>
  test(): Promise<void>
}

export const pushServer: PushServer = {
  async load() {
    const payload = await pluginRead<unknown>(CLAUDE_PUSH_DEVICES_PATH, 'fast')
    if (!isPushDevicesState(payload)) throw new Error('Invalid push devices response')
    return payload
  },
  async publicKey() {
    return (await pluginRead<PushKeyView>(CLAUDE_PUSH_KEY_PATH, 'fast')).publicKey
  },
  async add(subscription) { await pluginWrite(CLAUDE_PUSH_DEVICES_PATH, 'fast', undefined, { json: subscription }) },
  async remove(id) { await pluginWrite(CLAUDE_PUSH_DEVICES_PATH, 'fast', undefined, { method: 'DELETE', json: { id } }) },
  async removeEndpoint(endpoint) { await pluginWrite(CLAUDE_PUSH_DEVICES_PATH, 'fast', undefined, { method: 'DELETE', json: { endpoint } }) },
  async setDelay(delayMs) { await pluginWrite(CLAUDE_PUSH_DEVICES_PATH, 'fast', undefined, { method: 'PATCH', json: { delayMs } }) },
  async test() { await pluginWrite(CLAUDE_PUSH_TEST_PATH, 'remote') },
}

/** The browser half: notice permission and the push subscription. */
export interface NoticeBrowser {
  permission(): string | undefined
  requestPermission(): Promise<string>
  pushSupported(): boolean
  /** Subscribe under the worker's scope with the server key. */
  subscribe(publicKey: string): Promise<BrowserSubscription>
  storage: Parameters<typeof desktopNoticesOn>[0]
}

/** A base64url string as bytes, the form `applicationServerKey` takes. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const padded = text.replaceAll('-', '+').replaceAll('_', '/')
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}

export interface BrowserSubscription {
  readonly subscription: PushSubscriptionInput
  /** Endpoint of an older subscription (other server key) this one replaced. */
  readonly replaced?: string
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (current === null || current.byteLength !== wanted.byteLength) return false
  const bytes = new Uint8Array(current)
  return bytes.every((byte, index) => byte === wanted[index])
}

/**
 * Reuse the browser's subscription when it carries the server key, so adding
 * the same browser again keeps one endpoint and never drops working push.
 * Only a key change forces a new one: subscribe() throws while a subscription
 * with another key exists, and that old one can no longer receive pushes.
 */
export async function pushSubscription(
  manager: Pick<PushManager, 'getSubscription' | 'subscribe'>,
  publicKey: string,
): Promise<{ subscription: PushSubscription; replaced?: string }> {
  const key = fromBase64Url(publicKey)
  const existing = await manager.getSubscription()
  if (existing !== null && sameKey(existing.options.applicationServerKey, key)) return { subscription: existing }
  await existing?.unsubscribe()
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  return existing === null ? { subscription } : { subscription, replaced: existing.endpoint }
}

/** Resolve once the registration has an active worker. `serviceWorker.ready`
 *  waits for a worker that controls this page, and this scope controls none. */
function activeWorker(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active !== null) return Promise.resolve()
  const worker = registration.installing ?? registration.waiting
  if (worker === null) return Promise.reject(new Error('push worker did not install'))
  return new Promise((resolve, reject) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve()
      else if (worker.state === 'redundant') reject(new Error('push worker did not install'))
    })
  })
}

/** Short device name from the user agent, so the list tells devices apart. */
export function deviceLabel(userAgent: string): string {
  const browser = /Edg\//u.test(userAgent) ? 'Edge'
    : /Firefox\//u.test(userAgent) ? 'Firefox'
      : /Chrome\//u.test(userAgent) ? 'Chrome'
        : /Safari\//u.test(userAgent) ? 'Safari' : 'Browser'
  const system = /Android/u.test(userAgent) ? 'Android'
    : /iPhone|iPad/u.test(userAgent) ? 'iOS'
      : /Windows/u.test(userAgent) ? 'Windows'
        : /Mac OS X/u.test(userAgent) ? 'macOS'
          : /Linux/u.test(userAgent) ? 'Linux' : ''
  return system === '' ? browser : `${browser} · ${system}`
}

export function browserNotices(): NoticeBrowser {
  return {
    permission: () => typeof Notification === 'undefined' ? undefined : Notification.permission,
    requestPermission: async () => typeof Notification === 'undefined' ? 'denied' : await Notification.requestPermission(),
    pushSupported: () => typeof window !== 'undefined' && window.isSecureContext
      && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined',
    async subscribe(publicKey) {
      const registration = await navigator.serviceWorker.register(CLAUDE_PUSH_WORKER_PATH, { scope: CLAUDE_PUSH_WORKER_SCOPE })
      await activeWorker(registration)
      const { subscription, replaced } = await pushSubscription(registration.pushManager, publicKey)
      const json = subscription.toJSON()
      const p256dh = json.keys?.p256dh
      const auth = json.keys?.auth
      if (json.endpoint === undefined || p256dh === undefined || auth === undefined) throw new Error('push subscription has no keys')
      return {
        subscription: { endpoint: json.endpoint, keys: { p256dh, auth }, label: deviceLabel(navigator.userAgent) },
        ...(replaced === undefined ? {} : { replaced }),
      }
    },
    storage: (() => { try { return window.localStorage } catch { return undefined } })(),
  }
}

export function delayLabel(delayMs: number, t: T): string {
  if (delayMs === 0) return t('pushDelayNone')
  return delayMs < 60_000 ? t('pushDelaySeconds', { s: delayMs / 1000 }) : t('pushDelayMinutes', { m: delayMs / 60_000 })
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function SessionNoticesCard({ t, server = pushServer, browser: injected, push = WEB_PUSH_ENABLED }: {
  t: T
  server?: PushServer
  browser?: NoticeBrowser
  /** Draw the Web Push controls; off with the feature (contract.ts). */
  push?: boolean
}) {
  const [browser] = useState(() => injected ?? browserNotices())
  const [desktopOn, setDesktopOn] = useState(() => desktopNoticesOn(browser.storage, browser.permission()))
  const [state, setState] = useState<PushDevicesState>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!push) return
    void run(async () => { setState(await server.load()) })
  }, [run, server, push])

  const toggleDesktop = (on: boolean): void => {
    void run(async () => {
      // The only place that asks: a prompt nobody invited is the one people refuse for good.
      const granted = !on || browser.permission() === 'granted' || await browser.requestPermission() === 'granted'
      if (!granted) throw new Error(t('noticesBlocked'))
      setDesktopNotices(browser.storage, on)
      setDesktopOn(on)
    })
  }

  const addThis = (): void => {
    void run(async () => {
      if (browser.permission() !== 'granted' && await browser.requestPermission() !== 'granted') throw new Error(t('noticesBlocked'))
      const { subscription, replaced } = await browser.subscribe(await server.publicKey())
      // The server dedupes by endpoint, so posting a reused one again is safe.
      await server.add(subscription)
      // Drop the old endpoint only once the new one is saved.
      if (replaced !== undefined && replaced !== subscription.endpoint) await server.removeEndpoint(replaced)
      setState(await server.load())
    })
  }

  const remove = (id: string): void => {
    void run(async () => {
      await server.remove(id)
      setState(await server.load())
    })
  }

  const setDelay = (delayMs: number): void => {
    void run(async () => {
      await server.setDelay(delayMs)
      setState(current => current === undefined ? current : { ...current, delayMs })
    })
  }

  const onOff = (key: string, value: boolean) => ({
    key,
    kind: 'select' as const,
    value: value ? 'on' : 'off',
    options: [
      { value: 'on', label: t('noticesOn'), source: 'built-in' as const },
      { value: 'off', label: t('noticesOff'), source: 'built-in' as const },
    ],
    effect: 'immediate' as const,
  })
  const delay = state?.delayMs ?? DEFAULT_PUSH_DELAY_MS

  return (
    <section style={styles.settingsCard}>
      <h3 style={styles.settingsSectionHeading}>{t('noticesTitle')}</h3>
      <div style={styles.diagnosticGrid}>
        <span style={styles.diagnosticLabel}>{t('noticesDesktop')}</span>
        <GlobalSettingSelect
          setting={onOff('desktop', desktopOn)}
          disabled={busy || browser.permission() === undefined}
          onChange={next => { toggleDesktop(next === 'on') }}
        />
        {push ? <>
        <span style={styles.diagnosticLabel}>{t('pushDelay')}</span>
        <GlobalSettingSelect
          setting={{
            key: 'pushDelay',
            kind: 'select',
            value: String(delay),
            options: PUSH_DELAYS_MS.map(ms => ({ value: String(ms), label: delayLabel(ms, t), source: 'built-in' as const })),
            effect: 'immediate',
          }}
          disabled={busy || state === undefined}
          onChange={next => { setDelay(Number(next)) }}
        />
        <span style={styles.diagnosticLabel}>{t('pushDevices')}</span>
        <span style={styles.diagnosticValue}>{state === undefined || state.devices.length > 0 ? '' : t('pushNoDevices')}</span>
        {state?.devices.map(device => [
          <span key={`${device.id}-label`} style={styles.diagnosticValue}>{device.label}</span>,
          <span key={`${device.id}-action`}>
            <button type="button" style={styles.button} disabled={busy} onClick={() => { remove(device.id) }}>{t('pushRemove')}</button>
          </span>,
        ])}
        </> : null}
      </div>
      {error === undefined ? null : <p role="alert" style={styles.notice}>{error}</p>}
      {push ? <div style={styles.settingsActions}>
        <button type="button" style={styles.button} disabled={busy || state === undefined || state.devices.length === 0} onClick={() => { void run(() => server.test()) }}>
          {t('pushTest')}
        </button>
        <button type="button" style={styles.primaryButton} disabled={busy || !browser.pushSupported()} onClick={addThis}>
          {t('pushSubscribe')}
        </button>
      </div> : null}
    </section>
  )
}
