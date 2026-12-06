import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PushPayload } from '../src/notices/contract.ts'
import { deliverPush } from '../src/notices/push-sender.ts'
import { parseDevice, PushStore } from '../src/notices/push-store.ts'

const P256DH = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg'
const payload: PushPayload = { title: 'Fix the build', body: 'Finished', session: 'ses_1', event: 'finished' }

let root: string
let store: PushStore

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dshc-push-'))
  store = new PushStore(join(root, 'push'))
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

async function addDevice(endpoint: string): Promise<void> {
  await store.add(parseDevice({ endpoint, keys: { p256dh: P256DH, auth: AUTH } })!)
}

describe('deliverPush', () => {
  it('sends nothing and makes no key while no device is subscribed', async () => {
    const fetchImpl = vi.fn()
    expect(await deliverPush(store, payload, vi.fn(), fetchImpl as unknown as typeof fetch)).toEqual({ sent: 0, failed: 0, removed: 0 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('posts an encrypted aes128gcm body with VAPID auth, no redirects', async () => {
    await addDevice('https://fcm.googleapis.com/fcm/send/a')
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }))
    expect(await deliverPush(store, payload, vi.fn(), fetchImpl as unknown as typeof fetch)).toEqual({ sent: 1, failed: 0, removed: 0 })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }]
    expect(url).toBe('https://fcm.googleapis.com/fcm/send/a')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    expect(init.headers['content-encoding']).toBe('aes128gcm')
    expect(init.headers.authorization).toMatch(/^vapid t=.+, k=.+$/)
    expect(init.headers.topic).toBe('ses_1')
    const body = Buffer.from(init.body as Uint8Array)
    // The title must not travel in the clear.
    expect(body.includes(Buffer.from('Fix the build'))).toBe(false)
    expect(body.readUInt32BE(16)).toBe(4096)
  })

  it('drops a device on 404 or 410 and keeps it on other failures', async () => {
    await addDevice('https://fcm.googleapis.com/fcm/send/gone')
    await addDevice('https://web.push.apple.com/expired')
    await addDevice('https://updates.push.services.mozilla.com/busy')
    const status: Record<string, number> = {
      'https://fcm.googleapis.com/fcm/send/gone': 410,
      'https://web.push.apple.com/expired': 404,
      'https://updates.push.services.mozilla.com/busy': 503,
    }
    const fetchImpl = vi.fn(async (url: string) => new Response(null, { status: status[url] }))
    const warn = vi.fn()
    expect(await deliverPush(store, payload, warn, fetchImpl as unknown as typeof fetch)).toEqual({ sent: 0, failed: 1, removed: 2 })
    expect(store.devices().map(row => row.endpoint)).toEqual(['https://updates.push.services.mozilla.com/busy'])
    expect(warn).toHaveBeenCalledOnce()
  })

  it('counts a thrown fetch as a failure and keeps the device', async () => {
    await addDevice('https://fcm.googleapis.com/fcm/send/a')
    const fetchImpl = vi.fn(async () => { throw new Error('offline') })
    expect(await deliverPush(store, payload, vi.fn(), fetchImpl as unknown as typeof fetch)).toEqual({ sent: 0, failed: 1, removed: 0 })
    expect(store.devices()).toHaveLength(1)
  })

  it('logs an error and sends nothing when the key file is damaged', async () => {
    await addDevice('https://fcm.googleapis.com/fcm/send/a')
    await writeFile(join(root, 'push', 'vapid.json'), 'garbage')
    const fetchImpl = vi.fn()
    const error = vi.fn()
    expect(await deliverPush(store, payload, vi.fn(), fetchImpl as unknown as typeof fetch, error)).toEqual({ sent: 0, failed: 1, removed: 0 })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/damaged/))
    expect(await readFile(join(root, 'push', 'vapid.json'), 'utf8')).toBe('garbage')
  })
})
