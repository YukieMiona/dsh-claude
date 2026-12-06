// Ported from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** The box's Web Push state: the VAPID pair, the subscribed devices and the
 *  push delay. Box-wide on purpose: the phone that subscribes and the desktop
 *  that changes the delay are different browsers looking at one list.
 *
 *  Each endpoint is a bearer address anyone holding it can push to, so the
 *  files are 0600 in a 0700 folder and the list never shows an endpoint. */
import { createHash, type JsonWebKey } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_PUSH_DELAY_MS, PUSH_DELAYS_MS, type PushDeviceView } from './contract.ts'
import { newVapidKeys, type VapidKeys } from './web-push.ts'

export interface PushDevice {
  readonly endpoint: string
  readonly p256dh: string
  readonly auth: string
  readonly added: number
  readonly label: string
}

/** Each notice costs one request per device; a longer list is stale
 *  subscriptions nobody removed. */
export const DEVICES_MAX = 20
const ENDPOINT_MAX = 2000
const LABEL_MAX = 80

/** Host suffixes of the browser push services. Any other host would make the
 *  box an HTTPS client of whatever address a signed-in caller named. */
const PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.googleapis.com',
  '.mozilla.com',
  '.notify.windows.com',
] as const

/** Whether `host` is a push service: the bare `fcm.googleapis.com` or any
 *  subdomain of an allowed suffix (`push.services.mozilla.com` falls under
 *  `.mozilla.com`). */
export function pushHostAllowed(host: string): boolean {
  const dotted = `.${host.toLowerCase()}`
  return PUSH_HOST_SUFFIXES.some(suffix => dotted.endsWith(suffix) && dotted !== suffix)
}

/** First 16 hex of the endpoint's SHA-256: names a device without handing the
 *  endpoint to every tab. */
export const deviceId = (endpoint: string): string =>
  createHash('sha256').update(endpoint).digest('hex').slice(0, 16)

export const deviceView = (device: PushDevice): PushDeviceView =>
  ({ id: deviceId(device.endpoint), added: device.added, label: device.label })

const fieldsOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const decodedLength = (value: unknown): number =>
  typeof value === 'string' ? Buffer.from(value, 'base64url').length : 0

/** Control characters out, length capped: the label is echoed into the UI. */
function cleanLabel(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, LABEL_MAX)
}

/** A subscription a browser sent, checked: an `https:` endpoint on a push
 *  service, and keys at the sizes the encryption needs (a 65-byte P-256 point,
 *  a 16-byte secret). Undefined when any part is off. */
export function parseDevice(body: unknown, now = Date.now()): PushDevice | undefined {
  const input = fieldsOf(body)
  const keys = fieldsOf(input['keys'])
  const endpoint = input['endpoint']
  if (typeof endpoint !== 'string' || endpoint.length > ENDPOINT_MAX) return undefined
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || !pushHostAllowed(url.hostname)) return undefined
  if (decodedLength(keys['p256dh']) !== 65 || decodedLength(keys['auth']) !== 16) return undefined
  return { endpoint, p256dh: String(keys['p256dh']), auth: String(keys['auth']), added: now, label: cleanLabel(input['label']) }
}

function storedDevice(value: unknown): PushDevice | undefined {
  const row = fieldsOf(value)
  if (typeof row['endpoint'] !== 'string' || typeof row['p256dh'] !== 'string' || typeof row['auth'] !== 'string' || typeof row['added'] !== 'number') return undefined
  return { endpoint: row['endpoint'], p256dh: row['p256dh'], auth: row['auth'], added: row['added'], label: cleanLabel(row['label']) }
}

export const isPushDelay = (value: unknown): value is (typeof PUSH_DELAYS_MS)[number] =>
  PUSH_DELAYS_MS.some(delay => delay === value)

export class PushStore {
  readonly dir: string
  #devices: readonly PushDevice[] = []
  #delayMs: number = DEFAULT_PUSH_DELAY_MS
  #loaded: Promise<void> | undefined
  #vapid: Promise<VapidKeys> | undefined
  /** Every write runs after the one before: two phones subscribing at once,
   *  or an add inside a prune, would otherwise drop each other's row. */
  #chain: Promise<unknown> = Promise.resolve()

  constructor(dir: string) {
    this.dir = dir
  }

  /** Read the device file once; a missing or broken file is an empty list. */
  load(): Promise<void> {
    this.#loaded ??= (async () => {
      const file = await readJson(join(this.dir, 'devices.json'))
      const rows = Array.isArray(file['devices']) ? file['devices'] : []
      this.#devices = rows.map(storedDevice).filter((row): row is PushDevice => row !== undefined).slice(0, DEVICES_MAX)
      if (isPushDelay(file['delayMs'])) this.#delayMs = file['delayMs']
    })()
    return this.#loaded
  }

  /** In memory, so the notifier can decide synchronously on every turn end. */
  devices(): readonly PushDevice[] {
    return this.#devices
  }

  delayMs(): number {
    return this.#delayMs
  }

  /** Add or refresh one device (same endpoint: newer keys win). False when
   *  the box already holds DEVICES_MAX other devices. */
  add(device: PushDevice): Promise<boolean> {
    return this.#write(() => {
      const others = this.#devices.filter(row => row.endpoint !== device.endpoint)
      if (others.length >= DEVICES_MAX) return false
      this.#devices = [...others, device]
      return true
    })
  }

  /** Remove by endpoint or id; true when a row went. */
  remove(match: { readonly endpoint?: string; readonly id?: string }): Promise<boolean> {
    return this.#write(() => {
      const kept = this.#devices.filter(row => row.endpoint !== match.endpoint && deviceId(row.endpoint) !== match.id)
      if (kept.length === this.#devices.length) return false
      this.#devices = kept
      return true
    })
  }

  /** Drop devices whose push service answered 404 or 410: the browser
   *  unsubscribed or the subscription expired. */
  removeEndpoints(endpoints: ReadonlySet<string>): Promise<boolean> {
    return this.#write(() => {
      const kept = this.#devices.filter(row => !endpoints.has(row.endpoint))
      if (kept.length === this.#devices.length) return false
      this.#devices = kept
      return true
    })
  }

  setDelay(delayMs: number): Promise<boolean> {
    return this.#write(() => {
      if (!isPushDelay(delayMs)) return false
      this.#delayMs = delayMs
      return true
    })
  }

  /** The box's VAPID pair, made and saved the first time it is asked for.
   *  Memoised so two first calls share one pair instead of each writing its
   *  own and orphaning the other's subscription; a failed write retries.
   *
   *  Only a missing file makes a new pair. A file that is there but cannot be
   *  read or parsed rejects and stays as it is: a new pair would make every
   *  subscribed device fail with 403 for good, while the old file may still
   *  be repaired. */
  vapidKeys(): Promise<VapidKeys> {
    if (this.#vapid === undefined) {
      const pending = this.#run(async () => {
        const file = join(this.dir, 'vapid.json')
        let text: string | undefined
        try {
          text = await readFile(file, 'utf8')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`push key file ${file} unreadable: ${String(error)}`)
        }
        if (text === undefined) {
          const keys = newVapidKeys()
          await this.#writeFile(file, keys)
          return keys
        }
        let stored: Record<string, unknown>
        try {
          stored = fieldsOf(JSON.parse(text) as unknown)
        } catch {
          stored = {}
        }
        const jwk = fieldsOf(stored['privateJwk'])
        if (typeof stored['publicKey'] !== 'string' || typeof jwk['d'] !== 'string') {
          throw new Error(`push key file ${file} is damaged; repair or remove it (removing it unsubscribes every device)`)
        }
        return { publicKey: stored['publicKey'], privateJwk: jwk as JsonWebKey }
      })
      pending.catch(() => { if (this.#vapid === pending) this.#vapid = undefined })
      this.#vapid = pending
    }
    return this.#vapid
  }

  /** Apply `change` to memory and, when it changed something, write the file;
   *  serialized with every other write. */
  #write(change: () => boolean): Promise<boolean> {
    return this.#run(async () => {
      await this.load()
      if (!change()) return false
      await this.#writeFile(join(this.dir, 'devices.json'), { devices: this.#devices, delayMs: this.#delayMs })
      return true
    })
  }

  #run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(job, job)
    this.#chain = next.catch(() => undefined)
    return next
  }

  async #writeFile(file: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    // mkdir's mode does not apply to a folder that already exists.
    await chmod(this.dir, 0o700)
    const temporary = `${file}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600)
    await rename(temporary, file)
  }
}

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    return fieldsOf(JSON.parse(await readFile(file, 'utf8')) as unknown)
  } catch {
    return {}
  }
}
