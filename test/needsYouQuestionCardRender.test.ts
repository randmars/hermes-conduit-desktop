// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: vi.fn() } }))

import { NeedsYou } from '../src/renderer/src/components/NeedsYou'
import { waitingFromResponse } from '../src/renderer/src/state/needsYou'

const body = {
  waiting: [{ id: 'w-1', kind: 'approval', session_ids: ['s-1'], title: 'Build', summary: 'rm -rf build', questions: 0, at: 1_796_538_000 }],
  questions: [
    {
      id: 'P652',
      kind: 'proposal',
      status: 'open',
      at: 1_796_538_700,
      text: 'Claude pin check needs you in person. When can you do it?',
      choices: ["Now, I will do it", 'Later today, remind me', 'Skip the pin check'],
      recommended: 'Now, I will do it',
      actions: ['answer', 'reply_text', 'dismiss'],
      refs: [],
      chat: '',
      session_ids: ['bot-chat-1'],
      chat_title: 'Hermes'
    }
  ]
}

describe('the Needs you list', () => {
  it('draws a waiting question with its choices, and keeps an approval as a row', () => {
    const html = renderToStaticMarkup(
      createElement(NeedsYou, {
        requests: [],
        waiting: waitingFromResponse(body, 'default'),
        listAvailable: true,
        titleFor: () => undefined,
        onOpen: () => {},
        onOpenLive: () => {},
        openLiveId: null
      })
    )
    for (const label of ['Now, I will do it', 'Later today, remind me', 'Skip the pin check', 'Dismiss question', 'Go to the chat']) expect(html).toContain(label)
    expect(html).toContain('needs-question')
    // The approval is still one row that opens its chat.
    expect(html.match(/class="needs-row"/g)?.length).toBe(1)
    expect(html).toContain('rm -rf build')
  })
})
