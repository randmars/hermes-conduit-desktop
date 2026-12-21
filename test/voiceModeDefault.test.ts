// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { noteLocalLiveHostDefault, setVoiceMode, voiceMode } from '../src/renderer/src/state/gptLive'

describe('voiceMode host default-to-Local-Live', () => {
  afterEach(() => {
    localStorage.clear()
    noteLocalLiveHostDefault(false)
  })

  it('stays classic when the host default is off and nothing is stored', () => {
    expect(voiceMode()).toBe('classic')
  })

  it('starts Local Live when the host default is on and the user has not picked', () => {
    noteLocalLiveHostDefault(true)
    expect(voiceMode()).toBe('local')
  })

  it('keeps an explicit classic pick over the host default', () => {
    noteLocalLiveHostDefault(true)
    setVoiceMode('classic')
    expect(voiceMode()).toBe('classic')
  })

  it('keeps an explicit live mode over the host default', () => {
    noteLocalLiveHostDefault(true)
    setVoiceMode('gemini')
    expect(voiceMode()).toBe('gemini')
  })

  it('keeps a stored mode when chosen key is missing (pre-default installs)', () => {
    localStorage.setItem('conduit.voiceMode', 'gpt')
    noteLocalLiveHostDefault(true)
    expect(voiceMode()).toBe('gpt')
  })

  it('does not apply a profile override to a different profile', () => {
    noteLocalLiveHostDefault(true, 'work')
    expect(voiceMode('work')).toBe('local')
    expect(voiceMode('personal')).toBe('classic')
  })
})
