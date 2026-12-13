// Тексты часов и токенов, как у Paseo по-русски.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { ago, MIN, NOW, card } from './fixtures.ts'
import { formatApprox, formatDuration, formatRelative, formatTokens, formatWait, plural } from '../src/shared/format.ts'
import { cardTimer } from '../src/shared/card-time.ts'
import { moreRequestsText } from '../src/shared/actions.ts'

describe('часы и числа', () => {
  it('длительности', () => {
    expect(formatDuration(750_000)).toBe('12 мин 30 с')
    expect(formatWait(4 * MIN)).toBe('Ждёт 4 мин')
    expect(formatApprox(8 * MIN)).toBe('~8 мин')
    expect(formatRelative(5 * MIN)).toBe('5 мин назад')
  })
  it('токены и склонения', () => {
    expect(formatTokens(182_000)).toBe('182k')
    expect(formatTokens(1_200_000)).toBe('1.2M')
    expect([1, 2, 5, 11, 21].map((n) => plural(n, 'подзадача', 'подзадачи', 'подзадач'))).toEqual(['подзадача', 'подзадачи', 'подзадач', 'подзадач', 'подзадача'])
    expect(moreRequestsText({ requestId: 'r', kind: 'tool', title: 't', summary: null, actions: [], remaining: 2 })).toBe('+2 ещё')
  })
  it('таймер карточки по колонке', () => {
    const timing = { ...card('x').timing, lastTurnMs: 8 * MIN, lastTurnEndedAt: ago(5 * MIN) }
    expect(cardTimer({ lane: 'done', timing }, NOW)).toEqual({ text: '~8 мин · 5 мин назад', tone: 'muted' })
    expect(cardTimer({ lane: 'needs_input', timing: { ...timing, attentionAt: ago(4 * MIN) } }, NOW)).toEqual({ text: 'Ждёт 4 мин', tone: 'warning' })
    expect(cardTimer({ lane: 'running', timing: { ...timing, turnStartedAt: ago(750_000) } }, NOW)).toEqual({ text: '12 мин 30 с', tone: 'muted' })
    expect(cardTimer({ lane: 'running', timing }, NOW)).toEqual({ text: 'Запускается', tone: 'running' })
  })
})
