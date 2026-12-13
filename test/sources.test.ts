// Разбор ответов Orca: журнал, `orca agent read`, снимки других Маков.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { NOW, row } from './fixtures.ts'
import { contextOf } from '../src/worker/journal.ts'
import { textsFromRead, toChatFacts } from '../src/worker/sources.ts'
import { pollHost } from '../src/worker/remote.ts'
import { snapshotCards, parseFilters } from '../src/worker/worker.ts'
import { card, ago, MIN } from './fixtures.ts'

describe('журнал и чтение чата', () => {
  it('контекст: отчёт провайдера или оценка Orca', () => {
    expect(contextOf({ contextUsage: { used: { kind: 'report', usedTokens: 358_595, windowTokens: 400_000 }, window: { tokens: 400_000 } } })).toEqual({ used: 358_595, max: 400_000 })
    expect(contextOf({ contextUsage: { used: { kind: 'estimate', usage: { inputTokens: 100, cacheReadInputTokens: 20, cacheCreationInputTokens: 3 } }, window: { tokens: 1000 } } })).toEqual({ used: 123, max: 1000 })
    expect(contextOf(null)).toBeNull()
  })
  it('последний запрос и ответ из `orca agent read`', () => {
    const raw = { result: { entries: [{ kind: 'message', role: 'user', text: 'первый' }, { kind: 'message', role: 'assistant', text: 'ответ 1' }, { kind: 'message', role: 'user', text: 'второй' }, { kind: 'tool', text: 'x' }] } }
    expect(textsFromRead(raw)).toEqual({ lastPrompt: 'второй', lastReply: 'ответ 1' })
  })
  it('идущий ход журнала — без конца; запись и журнал сводятся', () => {
    const facts = toChatFacts(
      'a',
      { sessionId: 'a', title: 'T', titleSource: null, provider: 'claude', agent: 'claude', model: 'm', effort: 'high', permissionMode: null, location: { executionHostId: null, workspaceId: 'ws', workspaceKind: null }, workspaceId: 'ws', createdAt: 1, updatedAt: 2, lastActivityAt: 5, lastTurn: { at: 3, state: 'settled', prompt: 'p', reply: 'r', outcome: 'success' }, firstPrompt: 'first', providerSessionId: 'prov' },
      { sessionId: 'a', open: true, closedAt: null, createdAt: 1, updatedAt: 4, provider: 'claude', workspaceId: 'ws', prompted: true, lastPromptAt: 10, lastPrompt: 'новый', lastTurn: { startedAt: 11, at: null, state: 'running', outcome: null }, context: null },
      true
    )!
    expect([facts.lastTurn, facts.updatedAt, facts.lastPrompt, facts.lastReply, facts.open]).toEqual([{ startedAt: 11, at: null, state: 'running', outcome: null }, 5, 'новый', 'r', true])
  })
})

describe('другие Маки', () => {
  const host = { id: 'mini', label: 'Mac mini', environment: 'env-1' }
  const deps = (snapshot: () => Promise<unknown>, list: () => Promise<ReturnType<typeof row>[]>) => ({ snapshot, listChats: list, now: () => NOW })
  it('снимок плагина', async () => {
    const state = await pollHost(host, undefined, deps(async () => ({ version: 1, generatedAt: NOW, cards: [card('a')] }), async () => []))
    expect([state.status, state.cards.map((c) => c.id)]).toEqual(['ok', ['host:env-1:a']])
  })
  it('нет плагина — открытые чаты', async () => {
    const state = await pollHost(host, undefined, deps(async () => { throw new Error('unknown_method: no plugin local.tasks') }, async () => [row('x')]))
    expect([state.status, state.cards.length]).toEqual(['basic', 1])
  })
  it('нет связи — последний снимок и пометка', async () => {
    const previous = { host, status: 'ok' as const, lastSeenAt: NOW - MIN, note: null, cards: [card('host:env-1:a')] }
    const state = await pollHost(host, previous, deps(async () => { throw new Error('timeout') }, async () => { throw new Error('connect ECONNREFUSED') }))
    expect([state.status, state.lastSeenAt, state.cards.length]).toEqual(['offline', NOW - MIN, 1])
    expect(state.note!).toMatch(/^Нет связи/)
  })
  it('свой снимок для другого Мака: архив в окне', () => {
    const cards = [card('a'), card('old', { lane: 'archived', timing: { ...card('x').timing, archivedAt: ago(9 * 24 * 60 * MIN) } }), card('new', { lane: 'archived', timing: { ...card('x').timing, archivedAt: ago(MIN) } })]
    expect(snapshotCards(cards, '7d', NOW).map((c) => c.id)).toEqual(['a', 'new'])
    expect(parseFilters({ query: 'x', providers: ['claude', 3], hosts: 'bad' })).toEqual({ query: 'x', workspaceIds: [], providers: ['claude'], labels: [], hideSubtasks: false, hosts: [] })
  })
})
