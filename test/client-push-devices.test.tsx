// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SessionNoticesCard,
  deviceLabel,
  fromBase64Url,
  isPushDevicesState,
  pushServer,
  pushSubscription,
  type NoticeBrowser,
  type PushDevicesState,
  type PushServer,
} from '../src/client/push-devices.tsx'
import { __resetPluginTransport, __setPluginFetch } from '../src/client/plugin-transport.ts'
import { NOTICES_STORAGE_KEY } from '../src/client/session-notices.ts'
import { en, type ClaudeCodeSettingsKey } from '../src/client/locales.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const t = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string =>
  en[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params?.[name] ?? ''))

let mounted: Root | undefined

afterEach(() => {
  const root = mounted
  mounted = undefined
  if (root !== undefined) act(() => { root.unmount() })
  document.body.replaceChildren()
  __resetPluginTransport()
})

function fakeServer(initial: PushDevicesState): PushServer & { state: PushDevicesState } {
  const server = {
    state: initial,
    load: vi.fn(async () => server.state),
    publicKey: vi.fn(async () => 'AQID'),
    add: vi.fn(async (subscription: { endpoint: string; label?: string }) => {
      server.state = { ...server.state, devices: [...server.state.devices, { id: 'new', added: 1, label: subscription.label ?? '' }] }
    }),
    remove: vi.fn(async (id: string) => {
      server.state = { ...server.state, devices: server.state.devices.filter(device => device.id !== id) }
    }),
    removeEndpoint: vi.fn(async () => {}),
    setDelay: vi.fn(async () => {}),
    test: vi.fn(async () => {}),
  }
  return server
}

function fakeBrowser(permission = 'default', answer = 'granted', replaced?: string): NoticeBrowser & { store: Map<string, string> } {
  const store = new Map<string, string>()
  let current = permission
  return {
    store,
    permission: () => current,
    requestPermission: vi.fn(async () => { current = answer; return answer }),
    pushSupported: () => true,
    subscribe: vi.fn(async () => ({
      subscription: { endpoint: 'https://push.invalid/e', keys: { p256dh: 'p', auth: 'a' }, label: 'Chrome · Linux' },
      ...(replaced === undefined ? {} : { replaced }),
    })),
    storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } },
  }
}

async function mount(server: PushServer, browser: NoticeBrowser, push = true): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  mounted = createRoot(host)
  await act(async () => { mounted?.render(<SessionNoticesCard t={t} server={server} browser={browser} push={push} />) })
  return host
}

function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(element => element.textContent === label)
  if (found === undefined) throw new Error(`no button ${label}`)
  return found
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click() })
}

async function choose(host: HTMLElement, index: number, label: string): Promise<void> {
  const trigger = host.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')[index]
  if (trigger === undefined) throw new Error('no select')
  await click(trigger)
  const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(element => element.textContent?.includes(label))
  if (option === undefined) throw new Error(`no option ${label}`)
  await click(option)
}

describe('SessionNoticesCard', () => {
  it('draws only the desktop switch while Web Push is off', async () => {
    const server = fakeServer({ devices: [], delayMs: 60_000 })
    const host = await mount(server, fakeBrowser(), false)
    // The desktop on/off select is the only control.
    expect([...host.querySelectorAll('button')].map(element => element.textContent)).toEqual([t('noticesOff')])
    for (const key of ['pushDelay', 'pushDevices', 'pushTest', 'pushSubscribe'] as const) expect(host.textContent).not.toContain(t(key))
    expect(server.load).not.toHaveBeenCalled()
  })

  it('lists devices and removes one', async () => {
    const server = fakeServer({ devices: [{ id: 'd1', added: 1, label: 'Firefox · Android' }], delayMs: 60_000 })
    const host = await mount(server, fakeBrowser())
    expect(host.textContent).toContain('Firefox · Android')
    await click(button(host, 'Remove'))
    expect(server.remove).toHaveBeenCalledWith('d1')
    expect(host.textContent).not.toContain('Firefox · Android')
    expect(host.textContent).toContain('None')
  })

  it('subscribes this browser with the server key', async () => {
    const server = fakeServer({ devices: [], delayMs: 60_000 })
    const browser = fakeBrowser()
    const host = await mount(server, browser)
    await click(button(host, 'Add this browser'))
    expect(browser.requestPermission).toHaveBeenCalled()
    expect(browser.subscribe).toHaveBeenCalledWith('AQID')
    expect(server.add).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://push.invalid/e', label: 'Chrome · Linux' }))
    expect(host.textContent).toContain('Chrome · Linux')
    expect(server.removeEndpoint).not.toHaveBeenCalled()
  })

  it('drops the replaced endpoint only after the new one is saved', async () => {
    const server = fakeServer({ devices: [], delayMs: 60_000 })
    const order: string[] = []
    server.add.mockImplementationOnce(async () => { order.push('add') })
    vi.mocked(server.removeEndpoint).mockImplementationOnce(async (endpoint: string) => { order.push(`remove ${endpoint}`) })
    const host = await mount(server, fakeBrowser('granted', 'granted', 'https://push.invalid/old'))
    await click(button(host, 'Add this browser'))
    expect(order).toEqual(['add', 'remove https://push.invalid/old'])
  })

  it('keeps the old endpoint when saving the new one fails', async () => {
    const server = fakeServer({ devices: [], delayMs: 60_000 })
    server.add.mockRejectedValueOnce(new Error('offline'))
    const host = await mount(server, fakeBrowser('granted', 'granted', 'https://push.invalid/old'))
    await click(button(host, 'Add this browser'))
    expect(server.removeEndpoint).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('offline')
  })

  it('subscribes nothing when the owner refuses the permission', async () => {
    const server = fakeServer({ devices: [], delayMs: 60_000 })
    const browser = fakeBrowser('default', 'denied')
    const host = await mount(server, browser)
    await click(button(host, 'Add this browser'))
    expect(browser.subscribe).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('This browser blocks notices')
  })

  it('sets the push delay and sends a test', async () => {
    const server = fakeServer({ devices: [{ id: 'd1', added: 1, label: 'x' }], delayMs: 60_000 })
    const host = await mount(server, fakeBrowser())
    await choose(host, 1, '5 min')
    expect(server.setDelay).toHaveBeenCalledWith(300_000)
    await click(button(host, 'Send test'))
    expect(server.test).toHaveBeenCalled()
  })

  it('asks for notice permission only from the desktop switch and stores it', async () => {
    const browser = fakeBrowser()
    const host = await mount(fakeServer({ devices: [], delayMs: 0 }), browser)
    expect(browser.requestPermission).not.toHaveBeenCalled()
    await choose(host, 0, 'On')
    expect(browser.requestPermission).toHaveBeenCalledTimes(1)
    expect(browser.store.get(NOTICES_STORAGE_KEY)).toBe('on')
    await choose(host, 0, 'Off')
    expect(browser.store.get(NOTICES_STORAGE_KEY)).toBe('off')
  })
})

describe('pushSubscription', () => {
  const key = 'AQID'
  function manager(existing: { key: number[] | null; endpoint: string } | null) {
    const old = existing === null ? null : {
      endpoint: existing.endpoint,
      options: { applicationServerKey: existing.key === null ? null : new Uint8Array(existing.key).buffer },
      unsubscribe: vi.fn(async () => true),
    }
    const fresh = { endpoint: 'https://push.invalid/new' }
    return {
      old,
      getSubscription: vi.fn(async () => old),
      subscribe: vi.fn(async () => fresh),
    } as unknown as Pick<PushManager, 'getSubscription' | 'subscribe'> & { old: typeof old; subscribe: ReturnType<typeof vi.fn> }
  }

  it('reuses a subscription made with the same server key', async () => {
    const m = manager({ key: [1, 2, 3], endpoint: 'https://push.invalid/same' })
    const result = await pushSubscription(m, key)
    expect(result).toEqual({ subscription: m.old })
    expect(m.old?.unsubscribe).not.toHaveBeenCalled()
    expect(m.subscribe).not.toHaveBeenCalled()
  })

  it('replaces a subscription made with another key and names the old endpoint', async () => {
    const m = manager({ key: [9, 9, 9], endpoint: 'https://push.invalid/old' })
    const result = await pushSubscription(m, key)
    expect(m.old?.unsubscribe).toHaveBeenCalled()
    expect(m.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array([1, 2, 3]) })
    expect(result).toEqual({ subscription: { endpoint: 'https://push.invalid/new' }, replaced: 'https://push.invalid/old' })
  })

  it('subscribes anew when the browser has none', async () => {
    const m = manager(null)
    expect(await pushSubscription(m, key)).toEqual({ subscription: { endpoint: 'https://push.invalid/new' } })
  })
})

describe('push server routes', () => {
  it('posts, patches and deletes through the plugin transport', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = []
    __setPluginFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
      const body = String(input).endsWith('/key') ? { publicKey: 'k' } : { devices: [], delayMs: 0 }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch)
    expect(await pushServer.publicKey()).toBe('k')
    await pushServer.add({ endpoint: 'e', keys: { p256dh: 'p', auth: 'a' } })
    await pushServer.remove('d1')
    await pushServer.removeEndpoint('https://push.invalid/old')
    await pushServer.setDelay(30_000)
    await pushServer.test()
    expect(await pushServer.load()).toEqual({ devices: [], delayMs: 0 })
    expect(calls.map(call => `${call.method} ${call.url}`)).toEqual([
      'GET /plugins/dsh-claude/push/key',
      'POST /plugins/dsh-claude/push/devices',
      'DELETE /plugins/dsh-claude/push/devices',
      'DELETE /plugins/dsh-claude/push/devices',
      'PATCH /plugins/dsh-claude/push/devices',
      'POST /plugins/dsh-claude/push/test',
      'GET /plugins/dsh-claude/push/devices',
    ])
    expect(calls[2]?.body).toEqual({ id: 'd1' })
    expect(calls[3]?.body).toEqual({ endpoint: 'https://push.invalid/old' })
    expect(calls[4]?.body).toEqual({ delayMs: 30_000 })
  })
})

describe('helpers', () => {
  it('reads the server device list shape', () => {
    expect(isPushDevicesState({ devices: [{ id: 'a', added: 1, label: 'x' }], delayMs: 0 })).toBe(true)
    expect(isPushDevicesState({ devices: [{ id: 'a' }], delayMs: 0 })).toBe(false)
    expect(isPushDevicesState(null)).toBe(false)
  })

  it('decodes a base64url key and names a device', () => {
    expect([...fromBase64Url('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit Chrome/130 Mobile Safari/537')).toBe('Chrome · Android')
  })
})
