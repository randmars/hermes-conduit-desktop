// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'
import { settle } from './hookHarness'

vi.mock('../src/renderer/src/gateway', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/renderer/src/gateway')>()
  return { ...actual, gateway: { http: vi.fn(), rpc: vi.fn() } }
})
const { gateway, GatewayError } = await import('../src/renderer/src/gateway')
const { parseQuestion } = await import('../src/renderer/src/state/work')
const { expiredFor, markExpired, resetExpiredQuestions } = await import('../src/renderer/src/state/expiredQuestions')
type AskedIn = import('../src/renderer/src/state/expiredQuestions').AskedIn
type WorkQuestion = import('../src/renderer/src/state/work').WorkQuestion

const http = gateway.http as unknown as ReturnType<typeof vi.fn>

type CardProps = { question: WorkQuestion; profile?: string; onChanged: () => void; askedIn?: AskedIn }
let QuestionCard: ComponentType<CardProps>

beforeAll(async () => {
  Object.assign(window, {
    conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) })
  })
  // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
  const path = '../src/renderer/src/components/WorkPanel.tsx'
  ;({ QuestionCard } = (await import(/* @vite-ignore */ path)) as { QuestionCard: ComponentType<CardProps> })
})

/** The plugin's row for a kept clarify question, as the Work panel reads it. */
const row = { id: 'P7', kind: 'proposal', status: 'open', refs: ['W3'], title: 'Fix the build', text: 'Run the fix?', at: 1, actions: ['answer', 'dismiss'], choices: ['Yes', 'No'], chat: 'c1' }
/** Same row with reply_text so the typed field sits beside the choice buttons. */
const rowWithReply = { ...row, actions: ['answer', 'reply_text', 'dismiss'], at: 1_700_000_000 }
/** The card Hermes stopped waiting for, with the request's own shape: a batch of two. */
const kept = (id: string, sessionId: string): PendingRequest => ({
  id,
  method: 'clarify',
  sessionId,
  params: { questions: [{ qid: 'q1', question: 'Run the fix?', choices: ['Yes', 'No'] }, { qid: 'q2', question: 'Which branch?' }] },
  receivedAt: 1
})

describe("the Work panel's Dismiss question (#376)", () => {
  beforeEach(() => {
    http.mockReset()
    resetExpiredQuestions()
  })

  it("posts the dismissal, then takes that question off its own chat's kept card only", async () => {
    const question = parseQuestion(row)!
    expect(question).toMatchObject({ id: 'P7', text: 'Run the fix?', chat: 'c1' })
    markExpired(kept('a', 'live-1'))
    markExpired(kept('b', 'live-2'))
    http.mockResolvedValue({ ok: true })
    const changed = vi.fn()
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(QuestionCard, { question, profile: 'furina', onChanged: changed, askedIn: { live: 'live-1' } })))

    const dismiss = host.querySelector('.work-question-dismiss') as HTMLButtonElement
    expect(dismiss).not.toBeNull()
    act(() => dismiss.click())
    await settle()

    expect(http).toHaveBeenCalledTimes(1)
    expect(http.mock.calls[0]![0]).toBe('POST')
    expect(http.mock.calls[0]![1]).toContain('/P7/dismiss')
    expect(changed).toHaveBeenCalledTimes(1)
    // Its chat's card keeps the batch's other question; the other chat's card is untouched.
    expect(expiredFor('live-1').map(e => e.dismissed)).toEqual([['Run the fix?']])
    expect(expiredFor('live-2').map(e => e.dismissed)).toEqual([undefined])
    act(() => root.unmount())
  })

  it('keeps the card when the dismissal is refused', async () => {
    markExpired(kept('a', 'live-1'))
    http.mockRejectedValue(new Error('not now'))
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(QuestionCard, { question: parseQuestion(row)!, onChanged: () => undefined, askedIn: { live: 'live-1' } })))
    act(() => (host.querySelector('.work-question-dismiss') as HTMLButtonElement).click())
    await settle()
    expect(expiredFor('live-1').map(e => e.dismissed)).toEqual([undefined])
    act(() => root.unmount())
  })

  it('posts reply_text with exact draft and card at, keeps draft on error, refreshes on 409', async () => {
    const question = parseQuestion(rowWithReply)!
    expect(question.actions).toContain('reply_text')
    http.mockResolvedValueOnce({ ok: true })
    const changed = vi.fn()
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(QuestionCard, { question, profile: 'furina', onChanged: changed })))

    const form = host.querySelector('.work-question-reply') as HTMLFormElement
    const input = form.querySelector('input') as HTMLInputElement
    expect(form).not.toBeNull()
    expect(input).not.toBeNull()
    // Choice buttons still present beside the typed field.
    expect(host.querySelectorAll('.work-question-answers button').length).toBe(2)

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, '  keep spaces  ')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()

    expect(http).toHaveBeenCalledTimes(1)
    expect(http.mock.calls[0]![0]).toBe('POST')
    expect(http.mock.calls[0]![1]).toContain('/P7/reply_text')
    expect(http.mock.calls[0]![2]).toEqual({ text: '  keep spaces  ', at: 1_700_000_000 })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('')

    // Error keeps the draft.
    http.mockRejectedValueOnce(new Error('offline'))
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'retry me')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    expect(input.value).toBe('retry me')
    expect(host.querySelector('.error-text')?.textContent).toMatch(/offline/i)

    // Stale 409 refreshes the card and still keeps the draft.
    http.mockRejectedValueOnce(new GatewayError('not now', 409))
    act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    expect(input.value).toBe('retry me')
    expect(changed).toHaveBeenCalledTimes(2)
    act(() => root.unmount())
  })
})
