// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook } from './hookHarness'
import { useChatBrowser } from '../src/renderer/src/state/sharedBrowser'
import { browserKey } from '../src/shared/sharedBrowser'

// The REAL useChatBrowser in a real React root; only the preload bridge is stubbed.
const bot = { host: 'https://h.example.com', profile: 'default' }
const key = browserKey(bot.host, bot.profile)
let askListener: (a: { nonce: string; key: string; sessionId: string }) => void
const revealed = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  revealed.mockClear()
  ;(window as unknown as { conduit: unknown }).conduit = {
    browser: {
      noteChat: vi.fn(), onReveal: () => () => undefined, onAsk: () => () => undefined, onGoAhead: () => () => undefined, onClosed: () => () => undefined,
      onRevealAsk: (l: typeof askListener) => { askListener = l; return () => undefined }, revealed,
      state: () => Promise.resolve(null), onState: () => () => undefined
    }
  }
})
afterEach(() => vi.useRealTimers())

const props = (over: Record<string, unknown> = {}, onReveal = vi.fn()) => ({ bot, sessionId: 's-1', panelShown: false, onReveal, onAsk: vi.fn(), ...over }) as never
const ask = { nonce: 'n1', key, sessionId: 's-1' }

describe('acknowledged reveal waits for the committed panel', () => {
  it('no success before the panel commits; success once it does', async () => {
    const h = renderHook(useChatBrowser as never, props())
    act(() => askListener(ask))
    expect(revealed).not.toHaveBeenCalled()
    h.rerender(props({ panelShown: true }))
    expect(revealed).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'n1', shown: true }))
  })
  it('a panel that never commits fails after the bound', () => {
    renderHook(useChatBrowser as never, props())
    act(() => askListener(ask))
    act(() => { vi.advanceTimersByTime(2500) })
    expect(revealed).toHaveBeenCalledWith(expect.objectContaining({ shown: false }))
    expect(revealed).toHaveBeenCalledTimes(1)
  })
  it('another chat is refused at once', () => {
    renderHook(useChatBrowser as never, props())
    act(() => askListener({ ...ask, sessionId: 's-2' }))
    expect(revealed).toHaveBeenCalledWith(expect.objectContaining({ shown: false }))
  })
  it('a panel already committed confirms immediately', () => {
    renderHook(useChatBrowser as never, props({ panelShown: true }))
    act(() => askListener(ask))
    expect(revealed).toHaveBeenCalledWith(expect.objectContaining({ shown: true }))
  })
  it('docked: asks for its own window and says so for main to confirm', () => {
    const onReveal = vi.fn()
    renderHook(useChatBrowser as never, props({ docked: true }, onReveal))
    act(() => askListener(ask))
    expect(onReveal).toHaveBeenCalled()
    expect(revealed).toHaveBeenCalledWith(expect.objectContaining({ shown: true, window: true }))
  })
})
