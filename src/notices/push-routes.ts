// Ported from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** Web Push routes. The JSON routes are owner-only plugin routes; the worker
 *  script is the one anonymous piece, since a browser fetches a worker with
 *  no app state, and it holds nothing secret. */
import type { Context } from '@deepseek-ai/cordis'
import { registerPluginRoute } from '../http.ts'
import {
  CLAUDE_PUSH_DEVICES_PATH,
  CLAUDE_PUSH_KEY_PATH,
  CLAUDE_PUSH_TEST_PATH,
  CLAUDE_PUSH_WORKER_PATH,
  type PushDeviceView,
  type PushKeyView,
  type PushPayload,
} from './contract.ts'
import type { PushReport } from './push-sender.ts'
import { DEVICES_MAX, deviceView, isPushDelay, parseDevice, type PushStore } from './push-store.ts'
import { PUSH_WORKER_SOURCE } from './push-worker.ts'
import { FALLBACK_TITLE } from './session-notices.ts'

/** Subscriptions and the test are small; a body larger than this is not one. */
const BODY_MAX = 8 * 1024

export interface PushRouteDeps {
  readonly store: PushStore
  readonly send: (payload: PushPayload) => Promise<PushReport>
}

const TEST_PAYLOAD: PushPayload = { title: FALLBACK_TITLE, body: 'Test notice', session: '', event: 'finished' }

export function registerPushRoutes(ctx: Context, deps: PushRouteDeps): void {
  const { store } = deps
  const listing = async (): Promise<{ devices: PushDeviceView[]; delayMs: number }> => {
    await store.load()
    return { devices: store.devices().map(deviceView), delayMs: store.delayMs() }
  }

  registerPluginRoute(ctx, {
    mode: 'unary',
    kind: 'exact',
    path: CLAUDE_PUSH_KEY_PATH,
    methods: ['GET'],
    budget: 'fast',
    handler: async () => {
      const view: PushKeyView = { publicKey: (await store.vapidKeys()).publicKey }
      return { status: 200, value: view }
    },
  })

  registerPluginRoute(ctx, {
    mode: 'unary',
    kind: 'exact',
    path: CLAUDE_PUSH_DEVICES_PATH,
    methods: ['GET', 'POST', 'DELETE', 'PATCH'],
    budget: 'fast',
    handler: async io => {
      if (io.method === 'GET') return { status: 200, value: await listing() }
      const body = await io.body<Record<string, unknown>>(BODY_MAX)
      if (io.method === 'POST') {
        const device = parseDevice(body)
        if (device === undefined) return { status: 400, value: { error: 'invalid-subscription' } }
        if (!await store.add(device)) return { status: 409, value: { error: 'too-many-devices', max: DEVICES_MAX } }
        return { status: 200, value: deviceView(device) }
      }
      if (io.method === 'DELETE') {
        const endpoint = typeof body['endpoint'] === 'string' ? body['endpoint'] : undefined
        const id = typeof body['id'] === 'string' ? body['id'] : undefined
        if (endpoint === undefined && id === undefined) return { status: 400, value: { error: 'endpoint-or-id-required' } }
        await store.remove({ ...(endpoint === undefined ? {} : { endpoint }), ...(id === undefined ? {} : { id }) })
        return { status: 200, value: await listing() }
      }
      const delayMs = body['delayMs']
      if (!isPushDelay(delayMs)) return { status: 400, value: { error: 'invalid-delay' } }
      await store.setDelay(delayMs)
      return { status: 200, value: await listing() }
    },
  })

  registerPluginRoute(ctx, {
    mode: 'unary',
    kind: 'exact',
    path: CLAUDE_PUSH_TEST_PATH,
    methods: ['POST'],
    // It reaches the push services.
    budget: 'remote',
    handler: async () => ({ status: 200, value: await deps.send(TEST_PAYLOAD) }),
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CLAUDE_PUSH_WORKER_PATH,
    auth: 'anonymous',
    handler: (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' })
        res.end()
        return
      }
      // no-cache: each registration checks for a newer plugin's worker.
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : PUSH_WORKER_SOURCE)
    },
  }), 'dsh-claude: push worker')
}
