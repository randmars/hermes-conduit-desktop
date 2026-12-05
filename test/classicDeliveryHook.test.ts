// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useChat } from '../src/renderer/src/state/useChat'
import { forgetTranscripts } from '../src/renderer/src/state/transcriptCache'
import { forgetChatLengths } from '../src/renderer/src/state/chatLength'
import type { DeliveryReceipt } from '../src/renderer/src/state/classicDelivery'

type Answer = { ok: true; result: unknown } | { ok: false; error: string; code?: number; reason?: string } | 'lost'
let methods: string[] = []
let submitAnswers: Answer[] = []
let mounted: { unmount: () => void }[] = []

beforeEach(() => {
  forgetTranscripts()
  forgetChatLengths()
  methods = []
  submitAnswers = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: (method: string, params: Record<string, unknown>) => {
      methods.push(method)
      if (method === 'session.resume') return Promise.resolve({ ok: true, result: { session_id: `live-${params.session_id}`, stored_session_id: params.session_id, messages: [] } })
      if (method === 'prompt.submit') {
        const answer = submitAnswers.shift() ?? { ok: true, result: { status: 'streaming' } }
        return answer === 'lost' ? Promise.reject(new Error('socket closed')) : Promise.resolve(answer)
      }
      return Promise.resolve({ ok: true, result: {} })
    },
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: () => () => undefined
  }
})
afterEach(() => {
  mounted.forEach(h => h.unmount())
  mounted = []
})

async function classicSend(bound: () => boolean = () => true) {
  const hook = renderHook(() => useChat('a', undefined, false, true, false, undefined, 'h1', undefined), {})
  mounted.push(hook)
  await settle()
  const receipts: DeliveryReceipt[] = []
  let returned: unknown
  await act(async () => {
    returned = await hook.result().send('next', [], undefined, { takeOver: true, spoken: true, once: { id: 'cv-1', stillBound: bound, onReceipt: r => receipts.push(r) } })
  })
  return { receipts, returned, submits: methods.filter(m => m === 'prompt.submit').length }
}

describe('Classic voice one-shot submit', () => {
  it('reports an admitted submit as accepted, queued or running, never as persisted without a row', async () => {
    submitAnswers = [{ ok: true, result: { status: 'queued', admission_id: 'adm' } }]
    const r = await classicSend()
    expect(r.receipts).toEqual([{ kind: 'accepted', id: 'cv-1', phase: 'queued', persisted: false, admissionId: 'adm' }])
    expect(r.submits).toBe(1)
  })
  it('a gateway refusal is proven refused, with no take-over and no second submit', async () => {
    submitAnswers = [{ ok: false, error: 'owned elsewhere', code: 4009, reason: 'SESSION_NOT_OWNED' }]
    const r = await classicSend()
    expect(r.receipts).toHaveLength(1)
    expect(r.receipts[0]).toMatchObject({ kind: 'refused' })
    expect(r.submits).toBe(1)
    expect(methods.filter(m => m === 'session.resume')).toHaveLength(1) // the open only
  })
  it('a lost transport after dispatch is delivery unknown, never resubmitted', async () => {
    submitAnswers = [{ ok: false, error: 'runtime gone', code: 4001, reason: 'SESSION_NOT_FOUND' }, { ok: true, result: { status: 'streaming' } }]
    const gone = await classicSend()
    expect(gone.submits).toBe(1)
    methods = []
    submitAnswers = ['lost', { ok: true, result: { status: 'streaming' } }]
    const lost = await classicSend()
    expect(lost.receipts).toEqual([{ kind: 'unknown', id: 'cv-1' }])
    expect(lost.submits).toBe(1)
  })
  it('a binding that changed before dispatch sends nothing', async () => {
    const r = await classicSend(() => false)
    expect(r.receipts).toEqual([{ kind: 'refused', id: 'cv-1', reason: 'binding_changed' }])
    expect(r.submits).toBe(0)
  })
  it('voice_stopped is refused, not accepted', async () => {
    submitAnswers = [{ ok: true, result: { voice_stopped: true } }]
    const r = await classicSend()
    expect(r.receipts[0]).toMatchObject({ kind: 'refused', reason: 'voice_stopped' })
  })
})
