// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, expect, it, vi } from 'vitest'
import type { VoiceMode } from '../src/renderer/src/state/gptLive'
import { emptyTranscript } from '../src/renderer/src/state/transcript'
import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Scope = { profile: string; host: string }
interface ChatCallState {
  calling: boolean
  mode: VoiceMode
  start: (ring?: string, scope?: Scope) => void
  resume: (id: string, transcript: { turns: never[]; count: number }, scope?: Scope) => void
  end: () => void
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = await import(/* @vite-ignore */ component))
})

it.each(['start', 'resume', 'cancel', 'explicit'])('%s: starts a second call to B while the previous A call still owns the rendered target', async scenario => {
  const pending: Array<(response: unknown) => void> = []
  const httpOutcome = vi.fn(() => new Promise<unknown>(resolve => pending.push(resolve)))
  vi.stubGlobal('conduit', { httpOutcome })
  localStorage.clear()
  const root = createRoot(document.createElement('div'))
  let call!: ChatCallState
  const store = new TranscriptStore(emptyTranscript)
  const Probe = ({ profile }: { profile: string }) => {
    call = useChatCall({ profile, host: 'https://review.invalid', chatId: null, liveId: null,
      connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: () => undefined })
    return null
  }
  try {
    act(() => root.render(createElement(Probe, { profile: 'a' })))
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    act(() => call.start())
    await act(async () => pending[0]({ ok: true, result: { default: false } }))
    expect(call.mode).toBe('classic')
    act(() => call.end())
    // Shell.startCallHere updates its target to B and calls the currently rendered start handler in the same event.
    act(() => {
      root.render(createElement(Probe, { profile: 'b' }))
      const target = { profile: 'b', host: 'https://review.invalid' }
      if (scenario === 'explicit') localStorage.setItem('conduit.voiceMode', 'classic')
      if (scenario === 'resume') call.resume('saved', { turns: [], count: 0 }, target)
      else call.start(undefined, target)
    })
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    expect(call.calling).toBe(scenario === 'explicit')
    if (scenario === 'cancel') act(() => call.end())
    await act(async () => pending[1]({ ok: true, result: { default: true } }))
    expect(call.calling).toBe(scenario !== 'cancel')
    if (scenario !== 'cancel') expect(call.mode).toBe(scenario === 'explicit' ? 'classic' : 'local')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

it.each([false, true])('refreshes a settled host default of %s on the next call to the same bot', async initial => {
  const pending: Array<(response: unknown) => void> = []
  vi.stubGlobal('conduit', { httpOutcome: vi.fn(() => new Promise<unknown>(resolve => pending.push(resolve))) })
  localStorage.clear()
  const root = createRoot(document.createElement('div'))
  const store = new TranscriptStore(emptyTranscript)
  let call!: ChatCallState
  const Probe = () => {
    call = useChatCall({ profile: 'a', host: 'https://review.invalid', chatId: null, liveId: null,
      connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: () => undefined })
    return null
  }
  try {
    act(() => root.render(createElement(Probe)))
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    act(() => call.start())
    await act(async () => pending[0]({ ok: true, result: { default: initial } }))
    expect(call.calling).toBe(true)
    expect(call.mode).toBe(initial ? 'local' : 'classic')
    act(() => call.end())

    act(() => call.resume('saved', { turns: [], count: 0 }))
    expect(call.calling).toBe(false)
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    await act(async () => pending[1]({ ok: true, result: { default: !initial } }))
    expect(call.calling).toBe(true)
    expect(call.mode).toBe(initial ? 'classic' : 'local')
    expect(localStorage.getItem('conduit.voiceMode')).toBe(null)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})