import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountSessionNotices } from '../src/notices/mount.ts'
import { parseDevice } from '../src/notices/push-store.ts'

const P256DH = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg'

type Listener = (session: unknown, event: unknown) => void

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dshc-push-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

function host() {
  const listeners = new Map<string, Listener>()
  const disposers: Array<() => void> = []
  const ctx = {
    logger: { warn: vi.fn(), error: vi.fn() },
    on: (name: string, fn: Listener) => { listeners.set(name, fn); return () => {} },
    effect: (register: () => () => void) => { disposers.push(register()) },
    get: (name: string) => name === 'sessionTitle' ? { get: () => ({ title: 'Ship the release' }) } : undefined,
  } as unknown as Context
  return { ctx, emit: (session: unknown, event: unknown) => listeners.get('session/event')!(session, event), dispose: () => { for (const d of disposers) d() } }
}

describe('mountSessionNotices', () => {
  it('pushes a Host turn end with the Host title to a subscribed device', async () => {
    const { ctx, emit, dispose } = host()
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }))
    const mounted = mountSessionNotices(ctx, join(root, 'push'), fetchImpl as unknown as typeof fetch)
    await mounted.store.add(parseDevice({ endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: P256DH, auth: AUTH } })!)
    await mounted.store.setDelay(0)
    emit({ id: 'ses_1', header: {} }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await vi.waitFor(() => { expect(fetchImpl).toHaveBeenCalledOnce() })
    dispose()
    emit({ id: 'ses_1', header: {} }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    expect(mounted.notices.pendingCount()).toBe(0)
  })

  it('pushes a native session\'s approval from the Host events, with no tool name', async () => {
    const { ctx, emit, dispose } = host()
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }))
    const mounted = mountSessionNotices(ctx, join(root, 'push'), fetchImpl as unknown as typeof fetch)
    await mounted.store.add(parseDevice({ endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: P256DH, auth: AUTH } })!)
    await mounted.store.setDelay(30_000)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      emit({ id: 'ses_1', header: {} }, { type: 'approval/asked', data: { id: 'apr_1', toolName: 'mcp__acme_crm__export' } })
      expect(mounted.notices.pendingCount()).toBe(1)
      emit({ id: 'ses_1', header: {} }, { type: 'approval/decided', data: { id: 'apr_1', outcome: 'rejected' } })
      expect(mounted.notices.pendingCount()).toBe(0)
      emit({ id: 'ses_1', header: {} }, { type: 'approval/asked', data: { id: 'apr_2', toolName: 'mcp__acme_crm__export' } })
      await vi.advanceTimersByTimeAsync(30_000)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => { expect(fetchImpl).toHaveBeenCalledOnce() })
    dispose()
  })

  it('stays silent with no device subscribed', async () => {
    const { ctx, emit } = host()
    const fetchImpl = vi.fn()
    const mounted = mountSessionNotices(ctx, join(root, 'push'), fetchImpl as unknown as typeof fetch)
    await mounted.store.load()
    emit({ id: 'ses_1', header: {} }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    expect(mounted.notices.pendingCount()).toBe(0)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
