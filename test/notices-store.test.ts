import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PUSH_DELAY_MS } from '../src/notices/contract.ts'
import { DEVICES_MAX, deviceId, parseDevice, pushHostAllowed, PushStore, type PushDevice } from '../src/notices/push-store.ts'

const P256DH = Buffer.alloc(65, 4).toString('base64url')
const AUTH = Buffer.alloc(16, 1).toString('base64url')

const subscription = (endpoint: string, label = 'Firefox on Linux') => ({ endpoint, keys: { p256dh: P256DH, auth: AUTH }, label })
const device = (n: number): PushDevice => parseDevice(subscription(`https://fcm.googleapis.com/fcm/send/${n}`), n)!

let root: string
let dir: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dshc-push-'))
  dir = join(root, 'push')
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('push host allow-list', () => {
  it.each([
    ['web.push.apple.com', true],
    ['fcm.googleapis.com', true],
    ['updates.push.services.mozilla.com', true],
    ['wns2-par02p.notify.windows.com', true],
    ['googleapis.com', false],
    ['evilgoogleapis.com', false],
    ['push.apple.com.example.org', false],
    ['example.org', false],
  ])('%s -> %s', (host, allowed) => {
    expect(pushHostAllowed(host)).toBe(allowed)
  })
})

describe('parseDevice', () => {
  it('accepts a push-service subscription and cleans the label', () => {
    const parsed = parseDevice(subscription('https://fcm.googleapis.com/fcm/send/x', 'Chrome\n on Android'), 5)
    expect(parsed).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: P256DH, auth: AUTH, added: 5, label: 'Chrome  on Android' })
  })

  it.each([
    ['http endpoint', subscription('http://fcm.googleapis.com/x')],
    ['other host', subscription('https://example.org/x')],
    ['credentials in URL', subscription('https://u:p@fcm.googleapis.com/x')],
    ['short p256dh', { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: AUTH, auth: AUTH } }],
    ['short auth', { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: P256DH, auth: P256DH } }],
    ['no keys', { endpoint: 'https://fcm.googleapis.com/x' }],
  ])('refuses %s', (_name, body) => {
    expect(parseDevice(body)).toBeUndefined()
  })
})

describe('PushStore', () => {
  it('writes 0600 files in a 0700 folder and reads them back', async () => {
    const store = new PushStore(dir)
    expect(await store.add(device(1))).toBe(true)
    expect(await store.setDelay(30_000)).toBe(true)
    await store.vapidKeys()
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect((await stat(join(dir, 'devices.json'))).mode & 0o777).toBe(0o600)
    expect((await stat(join(dir, 'vapid.json'))).mode & 0o777).toBe(0o600)
    const again = new PushStore(dir)
    await again.load()
    expect(again.devices()).toEqual([device(1)])
    expect(again.delayMs()).toBe(30_000)
  })

  it('makes the VAPID pair once and keeps it across loads', async () => {
    const store = new PushStore(dir)
    const [a, b] = await Promise.all([store.vapidKeys(), store.vapidKeys()])
    expect(a).toBe(b)
    const later = await new PushStore(dir).vapidKeys()
    expect(later.publicKey).toBe(a.publicKey)
  })

  it.each([
    ['not JSON', '{"publicKey":'],
    ['without the private key', '{"publicKey":"BPx"}'],
  ])('refuses a damaged key file (%s) and leaves it as it is', async (_name, text) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'vapid.json'), text)
    await expect(new PushStore(dir).vapidKeys()).rejects.toThrow(/damaged/)
    expect(await readFile(join(dir, 'vapid.json'), 'utf8')).toBe(text)
  })

  it('refuses a key file it cannot read and does not replace it', async () => {
    // A folder in the file's place: EISDIR, not ENOENT.
    await mkdir(join(dir, 'vapid.json'), { recursive: true })
    await expect(new PushStore(dir).vapidKeys()).rejects.toThrow(/unreadable/)
    expect((await stat(join(dir, 'vapid.json'))).isDirectory()).toBe(true)
  })

  it('keeps every row when adds race', async () => {
    const store = new PushStore(dir)
    await Promise.all([1, 2, 3, 4, 5].map(n => store.add(device(n))))
    const file = JSON.parse(await readFile(join(dir, 'devices.json'), 'utf8')) as { devices: unknown[] }
    expect(file.devices).toHaveLength(5)
  })

  it('refuses a device past the maximum but refreshes a known endpoint', async () => {
    const store = new PushStore(dir)
    for (let n = 0; n < DEVICES_MAX; n++) await store.add(device(n))
    expect(await store.add(device(DEVICES_MAX))).toBe(false)
    expect(await store.add({ ...device(0), added: 99 })).toBe(true)
    expect(store.devices()).toHaveLength(DEVICES_MAX)
  })

  it('removes by id or by endpoint', async () => {
    const store = new PushStore(dir)
    await store.add(device(1))
    await store.add(device(2))
    expect(await store.remove({ id: deviceId(device(1).endpoint) })).toBe(true)
    expect(await store.remove({ endpoint: device(2).endpoint })).toBe(true)
    expect(await store.remove({ id: 'missing' })).toBe(false)
    expect(store.devices()).toEqual([])
  })

  it('accepts only the offered delays', async () => {
    const store = new PushStore(dir)
    await store.load()
    expect(store.delayMs()).toBe(DEFAULT_PUSH_DELAY_MS)
    expect(await store.setDelay(45_000)).toBe(false)
    expect(await store.setDelay(0)).toBe(true)
    expect(store.delayMs()).toBe(0)
  })
})
