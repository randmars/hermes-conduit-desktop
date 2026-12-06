import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../src/shared/ipc'
import { browserKey } from '../src/shared/sharedBrowser'

const fake = vi.hoisted(() => ({ browser: null as null | Record<string, ReturnType<typeof vi.fn>> }))
const handlers = new Map<string, (...args: never[]) => unknown>()
const sent: { channel: string; payload: unknown }[] = []

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-t19', getName: () => 'Conduit', on: vi.fn() },
  clipboard: {},
  ipcMain: {
    handle: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h),
    on: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h)
  },
  session: { fromPartition: () => ({}) },
  shell: {},
  webContents: { fromId: (id: number) => (id === 1 ? { isDestroyed: () => false, send: (c: string, p: unknown) => { sent.push({ channel: c, payload: p }); if (c === 'conduit:browser-reveal-ask') queueMicrotask(() => handlers.get('conduit:browser-revealed')?.({ sender: { id: 1 } } as never, { ...(p as object), shown: true } as never)) } } : null) }
}))
vi.mock('../src/main/sharedBrowserWindows', () => ({ createBrowserWindow: vi.fn() }))
vi.mock('../src/main/sharedBrowser', () => ({
  SharedBrowser: class {
    state = vi.fn()
    hasPanel = vi.fn()
    presents = vi.fn()
    presentedTab = vi.fn()
    openForBot = vi.fn()
    active = vi.fn()
    paused = vi.fn(() => false)
    marking = vi.fn(() => false)
    closeAll = vi.fn()
    setWorking = vi.fn()
    setAsking = vi.fn()
    focusRequests: unknown
    constructor() {
      fake.browser = this as unknown as Record<string, ReturnType<typeof vi.fn>>
    }
  }
}))

import { installSharedBrowser } from '../src/main/sharedBrowserApp'

const host = 'https://hermes.example.com'
const key = browserKey(host, 'default')
let app: ReturnType<typeof installSharedBrowser>

beforeEach(() => {
  handlers.clear()
  sent.length = 0
  app = installSharedBrowser()
  handlers.get(IPC.browserChat)!({ sender: { id: 1, once: vi.fn() } } as never, { sessionId: 's-1', key } as never)
  fake.browser!.state.mockReturnValue({ key, tabs: [{ id: 't1', url: 'https://example.com/' }], activeId: 't1' })
})

const open = (params: Record<string, unknown>) => app.request(host, 'preview.open', params, 'r1')

describe('acknowledged preview.open', () => {
  it('confirms only once the tab exists, and reveals the panel', async () => {
    fake.browser!.openForBot.mockReturnValue({ tabId: 't1', url: 'https://example.com/' })
    fake.browser!.presentedTab.mockReturnValue({ tabId: 't1', contentsId: 1 })
    const reply = await open({ session_id: 's-1', url: 'https://example.com/' })
    expect(JSON.parse((reply as { value: string }).value)).toMatchObject({ success: true, opened: true, tabId: 't1' })
    expect(sent).toContainEqual({ channel: IPC.browserRevealAsk, payload: expect.objectContaining({ key, sessionId: 's-1' }) })
  })

  it('refuses an invalid target and never reveals', async () => {
    fake.browser!.openForBot.mockReturnValue(null)
    const reply = await open({ session_id: 's-1', url: 'javascript:alert(1)' })
    expect(JSON.parse((reply as { value: string }).value)).toMatchObject({ success: false })
    expect(sent).toEqual([])
  })

  it('refuses when the tab does not actually exist afterwards', async () => {
    fake.browser!.openForBot.mockReturnValue({ tabId: 'ghost', url: 'https://example.com/' })
    const reply = await open({ session_id: 's-1', url: 'https://example.com/' })
    expect(JSON.parse((reply as { value: string }).value).success).toBe(false)
    expect(sent).toEqual([])
  })

  it('declines (null) for a session no window shows: no tab, nothing queued', () => {
    expect(open({ session_id: 'other', url: 'https://example.com/' })).toBeNull()
    expect(fake.browser!.openForBot).not.toHaveBeenCalled()
  })

  it('declines for the same session on another host', () => {
    expect(app.request('https://other.example.com', 'preview.open', { session_id: 's-1', url: 'https://example.com/' }, 'r2')).toBeNull()
    expect(fake.browser!.openForBot).not.toHaveBeenCalled()
  })
})
