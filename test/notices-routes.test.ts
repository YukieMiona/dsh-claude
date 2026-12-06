import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import vm from 'node:vm'
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLAUDE_PUSH_DEVICES_PATH,
  CLAUDE_PUSH_KEY_PATH,
  CLAUDE_PUSH_TEST_PATH,
  CLAUDE_PUSH_WORKER_PATH,
} from '../src/notices/contract.ts'
import { registerPushRoutes } from '../src/notices/push-routes.ts'
import { deviceId, PushStore } from '../src/notices/push-store.ts'
import { PUSH_WORKER_SOURCE } from '../src/notices/push-worker.ts'

type Handler = (req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void> | void
interface Registered { kind: string; path: string; auth?: string; handler: Handler }

const OWNER = { principal: { kind: 'owner' } }
const P256DH = Buffer.alloc(65, 4).toString('base64url')
const AUTH = Buffer.alloc(16, 1).toString('base64url')

function context(): Context & { routes: Map<string, Registered> } {
  const routes = new Map<string, Registered>()
  return Object.assign({ routes }, {
    logger: { warn: vi.fn() },
    effect: (register: () => unknown) => { register() },
    webServer: { register: (route: Registered) => { routes.set(route.path, route); return () => {} } },
  }) as unknown as Context & { routes: Map<string, Registered> }
}

function request(method: string, path: string, body?: unknown): IncomingMessage {
  const text = body === undefined ? '' : JSON.stringify(body)
  const stream = Readable.from(text.length === 0 ? [] : [Buffer.from(text)])
  return {
    method,
    url: path,
    complete: true,
    headers: { 'content-length': String(Buffer.byteLength(text)) },
    socket: { remoteAddress: '203.0.113.9' },
    on() { return this },
    [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator](),
  } as unknown as IncomingMessage
}

function response(): ServerResponse & { statusCode: number; headers: Record<string, string>; body: string } {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    headersSent: false,
    writableEnded: false,
    on() { return this },
    writeHead(status: number, headers?: Record<string, string>) { this.statusCode = status; this.headers = headers ?? {}; this.headersSent = true; return this },
    end(body?: string) { this.writableEnded = true; if (body !== undefined) this.body += body },
  } as unknown as ServerResponse & { statusCode: number; headers: Record<string, string>; body: string }
}

let root: string
let store: PushStore
let ctx: ReturnType<typeof context>
let send: ReturnType<typeof vi.fn>

async function call(method: string, path: string, body?: unknown, peer: unknown = OWNER) {
  const res = response()
  await ctx.routes.get(path)!.handler(request(method, path, body), res, peer)
  return { status: res.statusCode, headers: res.headers, body: res.body.length === 0 ? undefined : JSON.parse(res.body) as unknown }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dshc-push-'))
  store = new PushStore(join(root, 'push'))
  ctx = context()
  send = vi.fn(async () => ({ sent: 1, failed: 0, removed: 0 }))
  registerPushRoutes(ctx, { store, send })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('push routes', () => {
  it('refuses a caller that is not the owner', async () => {
    expect((await call('GET', CLAUDE_PUSH_KEY_PATH, undefined, { principal: { kind: 'guest' } })).status).toBe(403)
    expect((await call('POST', CLAUDE_PUSH_TEST_PATH, {}, { principal: { kind: 'guest' } })).status).toBe(403)
    expect(send).not.toHaveBeenCalled()
  })

  it('serves the public key, the same on every read', async () => {
    const first = await call('GET', CLAUDE_PUSH_KEY_PATH)
    expect(first.status).toBe(200)
    expect(Buffer.from((first.body as { publicKey: string }).publicKey, 'base64url')).toHaveLength(65)
    expect((await call('GET', CLAUDE_PUSH_KEY_PATH)).body).toEqual(first.body)
  })

  it('adds, lists, re-times and removes a device without exposing its endpoint', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc'
    const added = await call('POST', CLAUDE_PUSH_DEVICES_PATH, { endpoint, keys: { p256dh: P256DH, auth: AUTH }, label: 'Chrome on Android' })
    expect(added.status).toBe(200)
    expect(added.body).toMatchObject({ id: deviceId(endpoint), label: 'Chrome on Android' })
    const listed = await call('GET', CLAUDE_PUSH_DEVICES_PATH)
    expect(listed.body).toMatchObject({ devices: [{ id: deviceId(endpoint) }], delayMs: 60_000 })
    expect(JSON.stringify(listed.body)).not.toContain(endpoint)
    expect((await call('PATCH', CLAUDE_PUSH_DEVICES_PATH, { delayMs: 300_000 })).body).toMatchObject({ delayMs: 300_000 })
    expect((await call('PATCH', CLAUDE_PUSH_DEVICES_PATH, { delayMs: 12 })).status).toBe(400)
    expect((await call('DELETE', CLAUDE_PUSH_DEVICES_PATH, { id: deviceId(endpoint) })).body).toMatchObject({ devices: [] })
  })

  it('refuses an endpoint outside the push services', async () => {
    const res = await call('POST', CLAUDE_PUSH_DEVICES_PATH, { endpoint: 'https://example.org/hook', keys: { p256dh: P256DH, auth: AUTH } })
    expect(res.status).toBe(400)
    expect(store.devices()).toEqual([])
  })

  it('sends the test push through the sender', async () => {
    const res = await call('POST', CLAUDE_PUSH_TEST_PATH, {})
    expect(res.body).toEqual({ sent: 1, failed: 0, removed: 0 })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Claude Code', body: 'Test notice' }))
  })

  it('serves the worker anonymously as uncached JavaScript', async () => {
    const route = ctx.routes.get(CLAUDE_PUSH_WORKER_PATH)!
    expect(route).toMatchObject({ kind: 'exact', auth: 'anonymous' })
    const res = response()
    await route.handler(request('GET', CLAUDE_PUSH_WORKER_PATH), res)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(res.body).toBe(PUSH_WORKER_SOURCE)
  })
})

describe('push worker', () => {
  type Listener = (event: Record<string, unknown>) => void

  function worker(windows: Array<{ url: string; focus: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }>) {
    const listeners = new Map<string, Listener>()
    const waits: Promise<unknown>[] = []
    const self = {
      location: { origin: 'https://dsh.example' },
      addEventListener: (type: string, fn: Listener) => { listeners.set(type, fn) },
      skipWaiting: vi.fn(),
      registration: { showNotification: vi.fn(async () => {}) },
      clients: {
        matchAll: vi.fn(async () => windows),
        openWindow: vi.fn(async () => {}),
      },
    }
    vm.runInNewContext(PUSH_WORKER_SOURCE, { self, URL, encodeURIComponent })
    const dispatch = async (type: string, event: Record<string, unknown>) => {
      listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => { waits.push(p) } })
      await Promise.all(waits)
    }
    return { self, dispatch }
  }

  it('shows one renotifying notice per session', async () => {
    const { self, dispatch } = worker([])
    await dispatch('push', { data: { json: () => ({ title: 'Fix', body: 'Finished', session: 'ses_1', event: 'finished' }) } })
    expect(self.registration.showNotification).toHaveBeenCalledWith('Fix', {
      body: 'Finished', tag: 'dshc:ses_1', renotify: true, data: { session: 'ses_1' },
    })
  })

  it('tags the test push dshc', async () => {
    const { self, dispatch } = worker([])
    await dispatch('push', { data: { json: () => ({ title: 'Claude Code', body: 'Test' }) } })
    expect(self.registration.showNotification).toHaveBeenCalledWith('Claude Code', {
      body: 'Test', tag: 'dshc', renotify: true, data: { session: null },
    })
  })

  it('focuses an open DSH window and asks it to open the session', async () => {
    const open = { url: 'https://dsh.example/', focus: vi.fn(async () => {}), postMessage: vi.fn() }
    const { self, dispatch } = worker([open])
    await dispatch('notificationclick', { notification: { close: vi.fn(), data: { session: 'ses_1' } } })
    expect(self.clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true })
    expect(open.focus).toHaveBeenCalled()
    expect(open.postMessage).toHaveBeenCalledWith({ dshcOpen: 'ses_1' })
    expect(self.clients.openWindow).not.toHaveBeenCalled()
  })

  it('opens a new window at /?dshc-open=<id> when none is open', async () => {
    const { self, dispatch } = worker([])
    await dispatch('notificationclick', { notification: { close: vi.fn(), data: { session: 'ses 1' } } })
    expect(self.clients.openWindow).toHaveBeenCalledWith('https://dsh.example/?dshc-open=ses%201')
  })
})
