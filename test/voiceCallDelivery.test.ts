// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeliveryReceipt } from '../src/renderer/src/state/classicDelivery'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let spoken = ''
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => ({ recording: true, elapsed: 0, error: null, start: async () => true, stop: async () => ({ blob: new Blob(['x']), mime: 'audio/webm' }), onLevel: () => () => undefined })
}))
vi.mock('../src/renderer/src/state/voice', () => ({
  blobToBase64: async () => 'x',
  transcribe: async () => spoken,
  speak: async () => 'blob:x',
  spokenText: (s: string) => s
}))
vi.mock('../src/renderer/src/state/classicVoice', () => ({ afterReply: () => 'ready', continuousConversation: () => false, pushToTalk: () => true }))

import { VoiceCall } from '../src/renderer/src/components/VoiceCall'

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })

async function run(words: string, receipt: DeliveryReceipt, turns = { before: 3, after: 4 }) {
  spoken = words
  const onSayOnce = vi.fn(async () => receipt)
  const root = createRoot(document.createElement('div'))
  const props = (turnsDone: number) => ({ onSay: vi.fn(), onSayOnce, running: false, turnsDone, lastReply: 'ok', onStop: () => undefined, onEnd: () => undefined })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const r = createRoot(host)
  act(() => r.render(createElement(VoiceCall, props(turns.before))))
  await flush()
  // Finish a held turn: the mic button's release path.
  const buttons = Array.from(host.querySelectorAll('button'))
  const talk = host.querySelector('button[aria-label="Hold to talk"]') as HTMLButtonElement
  const ptr = (type: string) => new (globalThis as any).MouseEvent(type, { bubbles: true, button: 0, clientX: 0, clientY: 0 })
  await act(async () => { talk.dispatchEvent(ptr('pointerdown')) })
  await flush()
  await act(async () => { talk.dispatchEvent(ptr('pointerup')) })
  await flush()
  await flush()
  return { host, r, onSayOnce, props, buttons, root }
}

const phase = (host: HTMLElement) => /phase-(\w+)/.exec(host.querySelector('.voice-call')?.className ?? '')?.[1]

describe('VoiceCall Classic receipts', () => {
  beforeEach(() => { document.body.innerHTML = '' })
  for (const words of ['next', 'yes']) {
    it(`"${words}": accepted goes to thinking after exactly one submit`, async () => {
      const { host, onSayOnce } = await run(words, { kind: 'accepted', id: 'cv-1', phase: 'running', persisted: false, admissionId: null })
      expect(onSayOnce).toHaveBeenCalledTimes(1)
      expect(phase(host)).toBe('thinking')
    })
    it(`"${words}": a refused submit does not strand the call in Thinking and says nothing was sent`, async () => {
      const { host, onSayOnce } = await run(words, { kind: 'refused', id: 'cv-1', reason: 'x' })
      expect(onSayOnce).toHaveBeenCalledTimes(1)
      expect(phase(host)).not.toBe('thinking')
      expect(host.textContent).toMatch(/Nothing was sent/)
    })
  }
  it('delivery unknown says to check the chat, not Thinking, and offers no resend', async () => {
    const { host, onSayOnce } = await run('next', { kind: 'unknown', id: 'cv-2' })
    expect(onSayOnce).toHaveBeenCalledTimes(1)
    expect(phase(host)).not.toBe('thinking')
    expect(host.textContent).toMatch(/Check the chat/)
  })
  it('an unrelated turn that finishes before acceptance is not this answer', async () => {
    let accept!: (r: DeliveryReceipt) => void
    spoken = 'next'
    const onSayOnce = vi.fn(() => new Promise<DeliveryReceipt>(resolve => (accept = resolve)))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const r = createRoot(host)
    const props = (turnsDone: number) => ({ onSay: vi.fn(), onSayOnce, running: false, turnsDone, lastReply: 'other', onStop: () => undefined, onEnd: () => undefined })
    act(() => r.render(createElement(VoiceCall, props(3))))
    await flush()
    const talk = host.querySelector('button[aria-label="Hold to talk"]') as HTMLButtonElement
    const ptr = (type: string) => new (globalThis as any).MouseEvent(type, { bubbles: true, button: 0 })
    await act(async () => { talk.dispatchEvent(ptr('pointerdown')) })
    await flush()
    await act(async () => { talk.dispatchEvent(ptr('pointerup')) })
    await flush()
    act(() => r.render(createElement(VoiceCall, props(4)))) // someone else's turn ends while the submit is out
    await flush()
    await act(async () => accept({ kind: 'accepted', id: 'cv-3', phase: 'queued', persisted: false, admissionId: 'a' }))
    await flush()
    expect(phase(host)).toBe('thinking') // not spoken: only a turn after acceptance answers it
  })
})
