import { describe, expect, it } from 'vitest'
import { questionCardOf, waitingFromResponse, type WaitingRow } from '../src/renderer/src/state/needsYou'
import { questionButtons } from '../src/renderer/src/state/work'

/** The plugin's /waiting card for a question that waits past its turn (work_propose). */
const asked = (over: Record<string, unknown> = {}) => ({
  id: 'P652',
  kind: 'proposal',
  status: 'open',
  at: 1_796_538_700,
  text: 'Claude pin check needs you in person. When can you do it?',
  choices: ["Now, I'll do it", 'Later today, remind me', 'Skip the pin check'],
  recommended: "Now, I'll do it",
  actions: ['answer', 'reply_text', 'dismiss'],
  refs: [],
  chat: '',
  session_ids: ['bot-chat-1'],
  chat_title: 'Hermes',
  ...over
})

describe('Needs you draws a waiting question as a card', () => {
  it('a question past its turn is answered on the list, with its choices', () => {
    const [row] = waitingFromResponse({ questions: [asked()] }, 'default')
    const card = questionCardOf(row)
    expect(card?.id).toBe('P652')
    expect(questionButtons(card!).map(button => button.label)).toEqual(["Now, I'll do it", 'Later today, remind me', 'Skip the pin check'])
    expect(questionButtons(card!).find(button => button.recommended)?.label).toBe("Now, I'll do it")
  })

  it('a question with no choices still draws its card, which sends the user to its chat', () => {
    const [row] = waitingFromResponse({ questions: [asked({ id: 'P628', choices: [], recommended: '' })] }, 'default')
    expect(questionCardOf(row)?.id).toBe('P628')
    expect(questionButtons(questionCardOf(row)!)).toEqual([])
  })

  it('an approval, a workstream and a relayed question stay rows that open their chat', () => {
    const base: WaitingRow = { id: 'w-1', kind: 'approval', sessionIds: ['s'], title: 'Chat', summary: 'rm -rf build', questions: 0, at: 1 }
    expect(questionCardOf(base)).toBeUndefined()
    expect(questionCardOf({ ...base, kind: 'workstream' })).toBeUndefined()
    expect(questionCardOf({ ...base, kind: 'question', questions: 1 })).toBeUndefined()
  })
})
