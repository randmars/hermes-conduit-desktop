import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../src/shared/ipc'
import { browserKey } from '../src/shared/sharedBrowser'

// The REAL SharedBrowser state machine; only the Electron boundary is stubbed.
const handlers = new Map<string, (...args: never[]) => unknown>()
const sent: { id: number; channel: string; payload: unknown }[] = []
const live = vi.hoisted(() => ({ ids: new Set<number>() }))

const page = () =>
  new Proxy({ id: 99, isDestroyed: () => false, getURL: () => '', loadURL: () => Promise.resolve(), setWindowOpenHandler: () => undefined, close: () => undefined } as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : () => undefined)
  })

const anything = (): never => new Proxy(function () {} as never, { get: () => anything(), apply: () => undefined }) as never

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {
    webContents = Object.assign(page(), { navigationHistory: { canGoBack: () => false, canGoForward: () => false } })
    setBackgroundColor() {}
    setBounds() {}
  },
  app: { getPath: () => '/tmp/conduit-t19-real', getName: () => 'Conduit', on: vi.fn() },
  clipboard: {},
  ipcMain: {
    handle: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h),
    on: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h)
  },
  session: { fromPartition: () => new Proxy({} as Record<string, unknown>, { get: (_t, k) => (k === 'getUserAgent' ? () => 'Mozilla/5.0 Chrome/130 Electron/40' : anything()) }) },
  shell: {},
  webContents: { fromId: (id: number) => (live.ids.has(id) ? { id, isDestroyed: () => false, send: (c: string, p: unknown) => sent.push({ id, channel: c, payload: p }) } : null) }
}))
vi.mock('../src/main/sharedBrowserWindows', () => ({ createBrowserWindow: vi.fn() }))

import { installSharedBrowser } from '../src/main/sharedBrowserApp'

const host = 'https://hermes.example.com'
const key = browserKey(host, 'default')
let app: ReturnType<typeof installSharedBrowser>
const show = (id: number, sessionId: string) => handlers.get(IPC.browserChat)!({ sender: { id, once: vi.fn() } } as never, { sessionId, key } as never)
const open = (params: Record<string, unknown>) => app.request(host, 'preview.open', params, 'r1')
const body = async (r: unknown) => JSON.parse(((await r) as { value: string }).value)

beforeEach(() => {
  handlers.clear()
  sent.length = 0
  live.ids = new Set([1])
  app = installSharedBrowser()
  show(1, 's-1')
})

describe('preview.open on the real browser state', () => {
  it('creates a tab, then reuses it, and reveals only to the window showing that chat', async () => {
    const first = await body(open({ session_id: 's-1', url: 'https://example.com/a' }))
    expect(first).toMatchObject({ success: true, opened: true })
    expect(sent).toEqual([{ id: 1, channel: IPC.browserReveal, payload: key }])
    const again = await body(open({ session_id: 's-1', url: 'https://example.com/a' }))
    expect(again.tabId).toBe(first.tabId)
  })

  it('a stale owner (window gone) is a failure and no reveal is claimed', async () => {
    live.ids = new Set()
    const reply = await body(open({ session_id: 's-1', url: 'https://example.com/b' }))
    expect(reply.success).toBe(false)
    expect(sent).toEqual([])
  })

  it('wrong session or invalid address: declined or failed, no tab, nothing deferred', async () => {
    expect(open({ session_id: 'someone-else', url: 'https://example.com/c' })).toBeNull()
    expect((await body(open({ session_id: 's-1', url: 'javascript:alert(1)' }))).success).toBe(false)
    expect(sent).toEqual([])
    // Showing the other chat later opens nothing that was asked earlier.
    show(2, 'someone-else')
    live.ids.add(2)
    expect(sent).toEqual([])
  })
})
