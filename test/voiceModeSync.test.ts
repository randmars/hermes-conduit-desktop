// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/voiceList', () => ({ tagVoiceSession: async () => undefined, archiveClassicChat: async () => undefined }))
vi.mock('../src/renderer/src/state/rings', () => ({ useCallPresence: () => undefined }))
vi.mock('../src/renderer/src/components/VoiceCall', () => ({ VoiceCall: () => null }))

import { TranscriptStore } from '../src/renderer/src/state/transcriptStore'
import { emptyTranscript } from '../src/renderer/src/state/transcript'
import { VOICE_MODE_STORAGE_KEY } from '../src/renderer/src/state/gptLive'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface ChatCallState {
  calling: boolean
  mode: string
  nextMode: string
  start: () => void
  end: () => void
}
let useChatCall: (options: Record<string, unknown>) => ChatCallState
beforeAll(async () => {
  // The node test tsconfig has no JSX: the hook is loaded the way the other render tests load components.
  const component = '../src/renderer/src/components/ChatCall.tsx'
  ;({ useChatCall } = (await import(/* @vite-ignore */ component)) as { useChatCall: typeof useChatCall })
})

function mount() {
  const store = new TranscriptStore(emptyTranscript)
  let call: ChatCallState
  const root = createRoot(document.createElement('div'))
  const Probe = () => {
    call = useChatCall({
      profile: 'work', host: 'https://voice.invalid', chatId: null, liveId: null, connected: true, store, running: false, turnsDone: 0,
      onStop: () => undefined, onCorrected: () => undefined, tell: () => undefined
    })
    return null
  }
  act(() => root.render(createElement(Probe)))
  mounted = root
  return { call: () => call }
}
let mounted: ReturnType<typeof createRoot> | null = null

/** Another window's mode pick (the Live call window's capsule, a chat window) arrives as a storage change (desktop#663). */
function storedElsewhere(key: string | null, mode: string | null) {
  if (key === VOICE_MODE_STORAGE_KEY || key === null) {
    if (mode === null) localStorage.removeItem(VOICE_MODE_STORAGE_KEY)
    else localStorage.setItem(VOICE_MODE_STORAGE_KEY, mode)
  }
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key })))
}

afterEach(() => {
  // Unmounted here, so a failed case doesn't leave its storage listener behind.
  if (mounted) act(() => mounted!.unmount())
  mounted = null
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('the next call’s mode follows a mode picked in another window', () => {
  it('takes the mode another window stored', () => {
    const view = mount()
    expect(view.call().nextMode).toBe('classic')
    storedElsewhere(VOICE_MODE_STORAGE_KEY, 'gemini')
    expect(view.call().nextMode).toBe('gemini')
  })

  it('reads the mode again when another window clears its storage', () => {
    const view = mount()
    storedElsewhere(VOICE_MODE_STORAGE_KEY, 'gpt')
    expect(view.call().nextMode).toBe('gpt')
    storedElsewhere(null, null)
    expect(view.call().nextMode).toBe('classic')
  })

  it('leaves the mode be for another key', () => {
    const view = mount()
    localStorage.setItem(VOICE_MODE_STORAGE_KEY, 'grok')
    storedElsewhere('conduit.somethingElse', null)
    expect(view.call().nextMode).toBe('classic')
  })
})

describe('the first call waits for the host default before starting', () => {
  function pendingStatus() {
    let reply!: (body: unknown) => void
    const httpOutcome = vi.fn(() => new Promise<unknown>(resolve => { reply = resolve }))
    vi.stubGlobal('conduit', { httpOutcome })
    return { httpOutcome, finish: () => reply({ ok: true, result: { default: true } }) }
  }

  it('starts directly in Local Live, using the right host and profile', async () => {
    const status = pendingStatus()
    const view = mount()
    act(() => view.call().start())
    expect(view.call().calling).toBe(false)
    await vi.waitFor(() => expect(status.httpOutcome).toHaveBeenCalledWith(
      'GET', expect.stringMatching(/\/local-live\/status\?.*profile=work$/), undefined, 3000, 'https://voice.invalid'
    ))
    await act(async () => status.finish())
    expect(view.call().calling).toBe(true)
    expect(view.call().mode).toBe('local')
    expect(localStorage.getItem(VOICE_MODE_STORAGE_KEY)).toBeNull()
  })

  it('does not start a call after hang-up while the status was in flight', async () => {
    const status = pendingStatus()
    const view = mount()
    act(() => view.call().start())
    act(() => view.call().end())
    await vi.waitFor(() => expect(status.httpOutcome).toHaveBeenCalledOnce())
    await act(async () => status.finish())
    expect(view.call().calling).toBe(false)
  })
})
