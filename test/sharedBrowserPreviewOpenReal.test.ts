import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../src/shared/ipc'
import { browserKey } from '../src/shared/sharedBrowser'

// The REAL SharedBrowser state machine; only the Electron boundary is stubbed.
const handlers = new Map<string, (...args: never[]) => unknown>()
const sent: { id: number; channel: string; payload: unknown }[] = []
// mode: what the page showing a chat does when asked to reveal: confirm it, never answer, or answer from another chat.
const live = vi.hoisted(() => ({ visible: true, docks: [] as { id: number; visible: boolean; listeners: Map<string, () => void> }[], ids: new Set<number>(), mode: 'confirm' as 'confirm' | 'silent' | 'other', onAsk: null as null | ((id: number, ask: { nonce: string; key: string; sessionId: string }) => void) }))

const page = () =>
  new Proxy({ id: 99, isDestroyed: () => false, getURL: () => '', loadURL: () => Promise.resolve(), setWindowOpenHandler: () => undefined, close: () => undefined } as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : () => undefined)
  })

const anything = (): never => new Proxy(function () {} as never, { get: () => anything(), apply: () => undefined }) as never

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [...[...live.ids].map(id => ({ id, dock: null as null | (typeof live.docks)[number] })), ...live.docks.map(d => ({ id: d.id, dock: d }))].map(({ id, dock }) => ({ isDestroyed: () => false, isVisible: () => (dock ? dock.visible : live.visible), focus: () => undefined, once: (e: string, f: () => void) => { dock?.listeners.set(e, f) }, removeListener: () => undefined, contentView: { addChildView: () => undefined, removeChildView: () => undefined }, webContents: { id, getZoomFactor: () => 1, isDestroyed: () => false, send: (c: string, p: unknown) => { sent.push({ id, channel: c, payload: p }); if (c === 'conduit:browser-reveal-ask') queueMicrotask(() => live.onAsk?.(id, p as never)) } } })), fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {
    webContents = Object.assign(page(), { navigationHistory: { canGoBack: () => false, canGoForward: () => false } })
    setBackgroundColor() {}
    setBounds() {}
    setBorderRadius() {}
    setVisible() {}
  },
  app: { getPath: () => '/tmp/conduit-t19-real', getName: () => 'Conduit', on: vi.fn() },
  clipboard: {},
  ipcMain: {
    handle: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h),
    on: (c: string, h: (...a: never[]) => unknown) => handlers.set(c, h)
  },
  session: { fromPartition: () => new Proxy({} as Record<string, unknown>, { get: (_t, k) => (k === 'getUserAgent' ? () => 'Mozilla/5.0 Chrome/130 Electron/40' : anything()) }) },
  shell: {},
  webContents: { fromId: (id: number) => (live.ids.has(id) ? { id, isDestroyed: () => false, send: (c: string, p: unknown) => { sent.push({ id, channel: c, payload: p }); if (c === 'conduit:browser-reveal-ask') queueMicrotask(() => live.onAsk?.(id, p as never)) } } : null) }
}))
vi.mock('../src/main/sharedBrowserWindows', () => ({
  createBrowserWindow: vi.fn(() => {
    const dock = { id: 50, visible: false, listeners: new Map<string, () => void>() }
    live.docks.push(dock)
    return { isDestroyed: () => false, isVisible: () => dock.visible, focus: () => undefined, once: (e: string, f: () => void) => { dock.listeners.set(e, f) }, removeListener: () => undefined, webContents: { id: dock.id } }
  })
}))

import { installSharedBrowser } from '../src/main/sharedBrowserApp'

const host = 'https://hermes.example.com'
const key = browserKey(host, 'default')
let app: ReturnType<typeof installSharedBrowser>
const show = (id: number, sessionId: string) => handlers.get(IPC.browserChat)!({ sender: { id, once: vi.fn() } } as never, { sessionId, key } as never)
const present = (id: number, on = true) => handlers.get(IPC.browserPresent)!({ sender: { id, on: vi.fn(), once: vi.fn() } } as never, key as never, (on ? { x: 0, y: 0, width: 600, height: 400, covered: false } : null) as never)
const open = (params: Record<string, unknown>) => app.request(host, 'preview.open', params, 'r1')
const body = async (r: unknown) => JSON.parse(((await r) as { value: string }).value)

beforeEach(() => {
  handlers.clear()
  sent.length = 0
  live.ids = new Set([1])
  live.docks = []
  live.visible = true
  app = installSharedBrowser()
  live.mode = 'confirm'
  show(1, 's-1')
  present(1)
  // The renderer: shows the panel for the chat it shows and says so; or stays silent; or reports it shows another chat.
  live.onAsk = (id, ask) => {
    if (live.mode === 'silent') return
    handlers.get(IPC.browserRevealed)!({ sender: { id } } as never, { ...ask, shown: live.mode === 'confirm' } as never)
  }
})

describe('preview.open on the real browser state', () => {
  it('creates a tab, then reuses it, and reveals only to the window showing that chat', async () => {
    const first = await body(open({ session_id: 's-1', url: 'https://example.com/a' }))
    expect(first).toMatchObject({ success: true, opened: true })
    expect(sent.filter(m => m.channel === IPC.browserRevealAsk)).toEqual([{ id: 1, channel: IPC.browserRevealAsk, payload: expect.objectContaining({ key, sessionId: 's-1' }) }])
    const again = await body(open({ session_id: 's-1', url: 'https://example.com/a' }))
    expect(again.tabId).toBe(first.tabId)
  })

  it('a stale owner (window gone) is a failure and no reveal is claimed', async () => {
    live.ids = new Set()
    const reply = await body(open({ session_id: 's-1', url: 'https://example.com/b' }))
    expect(reply.success).toBe(false)
    expect(sent.filter(m => m.channel !== 'conduit:browser-here')).toEqual([])
  })

  it('wrong session or invalid address: declined or failed, no tab, nothing deferred', async () => {
    expect(open({ session_id: 'someone-else', url: 'https://example.com/c' })).toBeNull()
    expect((await body(open({ session_id: 's-1', url: 'javascript:alert(1)' }))).success).toBe(false)
    expect(sent.filter(m => m.channel !== 'conduit:browser-here')).toEqual([])
    // Showing the other chat later opens nothing that was asked earlier.
    show(2, 'someone-else')
    live.ids.add(2)
    expect(sent.filter(m => m.channel !== 'conduit:browser-here')).toEqual([])
  })

  it('a renderer that never answers is a failure, not an opened tab', async () => {
    vi.useFakeTimers()
    live.mode = 'silent'
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/d' }))
    await vi.advanceTimersByTimeAsync(3500)
    expect((await pending).success).toBe(false)
    vi.useRealTimers()
  })

  it('a renderer that shows another chat does not confirm', async () => {
    live.mode = 'other'
    expect((await body(open({ session_id: 's-1', url: 'https://example.com/e' }))).success).toBe(false)
  })

  it('a same-window chat switch while revealing fails the open and defers nothing', async () => {
    live.mode = 'silent'
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/f' }))
    show(1, 's-2')
    expect((await pending).success).toBe(false)
    live.mode = 'confirm'
    show(1, 's-1')
    expect(sent.filter(m => m.channel === IPC.browserReveal)).toEqual([])
  })

  it('an answer from a different page or a forged nonce is ignored', async () => {
    live.mode = 'silent'
    live.ids.add(2)
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/g' }))
    const ask = (sent.find(m => m.channel === IPC.browserRevealAsk)!.payload) as { nonce: string; key: string; sessionId: string }
    handlers.get(IPC.browserRevealed)!({ sender: { id: 2 } } as never, { ...ask, shown: true } as never)
    handlers.get(IPC.browserRevealed)!({ sender: { id: 1 } } as never, { ...ask, nonce: 'forged', shown: true } as never)
    live.mode = 'confirm'
    handlers.get(IPC.browserRevealed)!({ sender: { id: 1 } } as never, { ...ask, shown: true } as never)
    expect((await pending).success).toBe(true)
  })

  it('a tab closed while the reveal is pending is not reported opened', async () => {
    live.onAsk = (id, ask) => {
      const state = handlers.get(IPC.browserState)!({} as never, key as never) as unknown as { tabs: { id: string }[] }
      void Promise.resolve(state).then(() => undefined)
      handlers.get(IPC.browserRevealed)!({ sender: { id } } as never, { ...ask, shown: true } as never)
    }
    const real = live.onAsk
    live.onAsk = (id, ask) => {
      real(id, ask)
      // the tab was just made on confirmation; the user closes it before settlement
      void (async () => {
        const st = (await handlers.get(IPC.browserState)!({} as never, key as never)) as { tabs: { id: string }[] }
        for (const t of st.tabs) handlers.get(IPC.browserCommand)!({} as never, key as never, { kind: 'close', tabId: t.id } as never)
      })()
    }
    expect((await body(open({ session_id: 's-1', url: 'https://example.com/h' }))).success).toBe(false)
  })

  it('another tab selected while the reveal is pending: the requested tab is not shown, so not opened', async () => {
    const real = live.onAsk
    live.onAsk = (id, ask) => {
      real?.(id, ask)
      handlers.get(IPC.browserCommand)!({} as never, key as never, { kind: 'new', url: 'https://example.com/other' } as never)
    }
    expect((await body(open({ session_id: 's-1', url: 'https://example.com/i' }))).success).toBe(false)
  })

  it('a stale chat is rejected by the renderer before any tab is created or selected', async () => {
    live.mode = 'other'
    const before = ((await handlers.get(IPC.browserState)!({} as never, key as never)) as { tabs: unknown[] }).tabs.length
    expect((await body(open({ session_id: 's-1', url: 'https://example.com/stale' }))).success).toBe(false)
    const after = ((await handlers.get(IPC.browserState)!({} as never, key as never)) as { tabs: unknown[] }).tabs.length
    expect(after).toBe(before)
  })

  it('a covered panel hides the native view: not reported opened', async () => {
    handlers.get(IPC.browserPresent)!({ sender: { id: 1, on: vi.fn(), once: vi.fn() } } as never, key as never, { x: 0, y: 0, width: 600, height: 400, covered: true } as never)
    vi.useFakeTimers()
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/covered' }))
    await vi.advanceTimersByTimeAsync(4500)
    expect((await pending).success).toBe(false)
    vi.useRealTimers()
  })

  it('a renderer that confirms while no window presents the browser is not opened', async () => {
    present(1, false)
    vi.useFakeTimers()
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/j' }))
    await vi.advanceTimersByTimeAsync(4500)
    expect((await pending).success).toBe(false)
    vi.useRealTimers()
  })

  it('docked: a window that is shown but presents nothing is not opened', async () => {
    live.mode = 'silent'
    vi.useFakeTimers()
    present(1, false)
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/k' }))
    const ask = sent.find(m => m.channel === IPC.browserRevealAsk)!.payload as { nonce: string; key: string; sessionId: string }
    handlers.get(IPC.browserRevealed)!({ sender: { id: 1 } } as never, { ...ask, shown: true, window: true } as never)
    await vi.advanceTimersByTimeAsync(4500)
    expect((await pending).success).toBe(false)
    vi.useRealTimers()
  })

  it('embedded: a presenter with no native window to attach the tab is not opened', async () => {
    live.ids = new Set([1])
    live.visible = false
    vi.useFakeTimers()
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/m' }))
    await vi.advanceTimersByTimeAsync(4500)
    expect((await pending).success).toBe(false)
    vi.useRealTimers()
  })

  const dockOpen = async (finish: (dock: (typeof live.docks)[number]) => void) => {
    live.mode = 'silent'
    handlers.get(IPC.browserOpenWindow)!({} as never, { host, profile: 'default' } as never)
    const dock = live.docks[0]
    const pending = body(open({ session_id: 's-1', url: 'https://example.com/d' }))
    const ask = sent.find(m => m.channel === IPC.browserRevealAsk)!.payload as { nonce: string; key: string; sessionId: string }
    handlers.get(IPC.browserRevealed)!({ sender: { id: 1 } } as never, { ...ask, shown: true, window: true } as never)
    finish(dock)
    return pending
  }

  it('docked window visible and placed there: opened', async () => {
    vi.useFakeTimers()
    const result = dockOpen(dock => { dock.visible = true; dock.listeners.get('show')?.(); present(50) })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await result).success).toBe(true)
    vi.useRealTimers()
  })

  it('docked window visible but nothing placed in it: not opened', async () => {
    vi.useFakeTimers()
    const result = dockOpen(dock => { dock.visible = true; dock.listeners.get('show')?.() })
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    vi.useRealTimers()
  })

  it('docked window shown, then hidden before placement: not opened', async () => {
    vi.useFakeTimers()
    const result = dockOpen(dock => { dock.visible = true; dock.listeners.get('show')?.(); dock.visible = false; present(50) })
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    vi.useRealTimers()
  })

  const tabCount = () => app.browser.state(key).tabs.length

  it('docked: a chat switch after the reply, before the window shows, makes no tab', async () => {
    vi.useFakeTimers()
    const result = dockOpen(() => { show(1, 's-2') })
    await vi.advanceTimersByTimeAsync(100)
    const dock = live.docks[0]
    dock.visible = true; dock.listeners.get('show')?.(); present(50)
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    expect(tabCount()).toBe(0)
    vi.useRealTimers()
  })

  it('docked: the window shows only after the open timed out: no tab', async () => {
    vi.useFakeTimers()
    const result = dockOpen(() => undefined)
    await vi.advanceTimersByTimeAsync(3600)
    expect((await result).success).toBe(false)
    const dock = live.docks[0]
    dock.visible = true; dock.listeners.get('show')?.(); present(50)
    await vi.advanceTimersByTimeAsync(1000)
    expect(tabCount()).toBe(0)
    vi.useRealTimers()
  })

  it('docked: a matching request.cancel stops the open; another host\'s does not', async () => {
    vi.useFakeTimers()
    const result = dockOpen(() => { app.event('https://other.example.com', { type: 'request.cancel', payload: { id: 'r1' } } as never) })
    await vi.advanceTimersByTimeAsync(10)
    app.event(host, { type: 'request.cancel', payload: { id: 'r1' } } as never)
    const dock = live.docks[0]
    dock.visible = true; dock.listeners.get('show')?.(); present(50)
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    expect(tabCount()).toBe(0)
    vi.useRealTimers()
  })

  it('docked: an unmount then re-register of the same chat does not revive the old open', async () => {
    vi.useFakeTimers()
    const result = dockOpen(() => {
      handlers.get(IPC.browserChat)!({ sender: { id: 1, once: vi.fn() } } as never, { sessionId: null, key: null } as never)
      show(1, 's-1')
    })
    await vi.advanceTimersByTimeAsync(100)
    const dock = live.docks[0]
    dock.visible = true; dock.listeners.get('show')?.(); present(50)
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    expect(tabCount()).toBe(0)
    vi.useRealTimers()
  })

  it('docked: a late dock callback after the monotonic deadline, with the timer not yet dispatched, makes no tab', async () => {
    vi.useFakeTimers()
    const base = performance.now()
    const result = dockOpen(() => undefined)
    // The clock is past the bound but no timer callback has run yet.
    const spy = vi.spyOn(performance, 'now').mockReturnValue(base + 3600)
    const dock = live.docks[0]
    dock.visible = true; dock.listeners.get('show')?.(); present(50)
    await Promise.resolve(); await Promise.resolve()
    expect(tabCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(4500)
    expect((await result).success).toBe(false)
    expect(tabCount()).toBe(0)
    spy.mockRestore()
    vi.useRealTimers()
  })
})
