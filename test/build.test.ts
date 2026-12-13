// Карточки этого Мака из фактов Orca (подделки вместо моста).
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { card, chat, facts, MIN, NOW, row } from './fixtures.ts'
import { basicRemoteCards, buildLocalCards, isBotCard, modelLabel, qualifyRemoteCards, withoutBots, type WorkspaceFacts } from '../src/worker/build.ts'
import { pollHost } from '../src/worker/remote.ts'

const byId = (cards: ReturnType<typeof buildLocalCards>) => new Map(cards.map((c) => [c.id, c]))

describe('карточки этого Мака', () => {
  it('идущий чат: в работе, таймер от события Orca, Стоп доступен', () => {
    const f = facts({ rows: [row('a', { state: 'working' })], details: [chat('a', { lastPromptAt: NOW - 2 * MIN })] })
    f.status.set('structured-agent-session-a:tab1', { state: 'working', stateStartedAt: NOW - 90_000, terminalId: null, outcome: null })
    const a = byId(buildLocalCards(f)).get('a')!
    expect([a.lane, a.status, a.timing.turnStartedAt, a.caps?.stop, a.modelLabel, a.thinkingLabel]).toEqual(['running', 'running', new Date(NOW - 90_000).toISOString(), true, 'Opus 5.5', 'high'])
  })
  it('ждёт разрешения: первый запрос, «+N ещё», варианты Orca, только для человека', () => {
    const f = facts({ rows: [row('a', { state: 'blocked' })], details: [chat('a')] })
    f.approvals.set('a', [
      { requestId: 'r1', title: 'Allow Bash?', detail: 'rm -rf build', actions: [{ id: 'o1', label: 'Allow once', kind: 'allow_once' }, { id: 'o2', label: 'Reject', kind: 'reject_once' }], personOnly: true },
      { requestId: 'r2', title: 'Allow Edit?', actions: [] }
    ])
    const a = byId(buildLocalCards(f)).get('a')!
    expect(a.lane).toBe('needs_input')
    expect(a.permission!.remaining).toBe(1)
    expect(a.permission!.personOnly).toBe(true)
    expect(a.permission!.actions.map((x) => [x.id, x.behavior])).toEqual([['o1', 'allow'], ['o2', 'deny']])
    expect(a.caps?.approve).toBe(true)
  })
  it('непрочитано по отметке Orca, прочитано после конца хода — готово, «оставить непрочитанным» — снова проверить', () => {
    const base = { rows: [row('a')], details: [chat('a')] }
    expect(byId(buildLocalCards(facts(base))).get('a')!.lane).toBe('review')
    const read = facts({ ...base, marks: { acknowledged: { 'structured-agent-session-a:tab1': NOW - 5 * MIN }, manuallyUnread: {} } })
    expect(byId(buildLocalCards(read)).get('a')!.lane).toBe('done')
    // Отметка во время хода (до его конца) не считается прочтением.
    const early = facts({ ...base, marks: { acknowledged: { 'structured-agent-session-a:tab1': NOW - 15 * MIN }, manuallyUnread: {} } })
    expect(byId(buildLocalCards(early)).get('a')!.lane).toBe('review')
    const unread = facts({ ...base, marks: { acknowledged: { 'structured-agent-session-a:tab1': NOW - 5 * MIN }, manuallyUnread: { 'structured-agent-session-a:tab1': NOW - MIN } } })
    expect(byId(buildLocalCards(unread)).get('a')!.status).toBe('unread')
  })
  it('ход с ошибкой — проверить с ошибкой; остановленный вручную — готово с пометкой', () => {
    const failed = facts({ rows: [row('a')], details: [chat('a', { lastTurn: { startedAt: NOW - 20 * MIN, at: NOW - 10 * MIN, state: 'completed', outcome: 'failure' }, lastReply: 'API Error: 529 overloaded' })] })
    const a = byId(buildLocalCards(failed)).get('a')!
    expect([a.lane, a.status, a.error]).toEqual(['review', 'failed', 'API Error: 529 overloaded'])
    const stopped = facts({ rows: [row('a')], details: [chat('a', { lastTurn: { startedAt: NOW - 20 * MIN, at: NOW - 10 * MIN, state: 'completed', outcome: 'cancellation' } })], marks: { acknowledged: { 'structured-agent-session-a:tab1': NOW }, manuallyUnread: {} } })
    const b = byId(buildLocalCards(stopped)).get('a')!
    expect([b.lane, b.error, b.stoppedManually]).toEqual(['done', 'Остановлено вручную', true])
  })
  it('закрытый чат — архив, вернуть через agent.resume; пустой чат — не задача', () => {
    const f = facts({ details: [chat('a', { open: false, closedAt: NOW - MIN }), chat('empty', { lastPromptAt: null, lastTurn: null })] })
    const cards = byId(buildLocalCards(f))
    const a = cards.get('a')!
    expect([a.lane, a.archived, a.timing.archivedAt, a.caps?.unarchive, a.caps?.archive, a.caps?.open]).toEqual(['archived', 'agent', new Date(NOW - MIN).toISOString(), true, false, false])
    expect(cards.has('empty')).toBe(false)
  })
  it('дерево: чат-исполнитель — настоящая подзадача; фоновые субагенты держат родителя в работе', () => {
    const f = facts({
      rows: [row('p', { state: 'working' }), row('c', { state: 'working' })],
      details: [chat('p'), chat('c', { title: 'Исполнитель' })],
      workers: [{ creatorSessionId: 'p', assigneeSessionId: 'c', status: 'dispatched', taskTitle: 'T' }],
      subagents: [{ parentSessionId: 'p', id: 's1', label: 'Explore code', state: 'working', agentType: 'Explore', model: 'claude-opus-5-5', tokens: 50_000, startedAt: NOW - 5 * MIN, settledAt: null, lastMessage: null }]
    })
    const cards = byId(buildLocalCards(f))
    const p = cards.get('p')!
    const c = cards.get('c')!
    expect(c.parent).toEqual({ id: 'p', title: 'Чат p', missing: false, archived: false })
    expect(p.children.map((x) => [x.id, x.kind, x.status])).toEqual([['c', 'agent', 'running'], ['s1', 'provider', 'running']])
    expect([p.lane, p.waitingOnSubtasks, p.stoppable]).toEqual(['running', true, true])
  })
  it('прошлая сессия из истории агентов — архивная карточка, если у неё нет чата', () => {
    const f = facts({
      details: [chat('a', { providerSessionId: 'linked' })],
      rows: [row('a')],
      history: [
        { sessionId: 'linked', agent: 'claude', title: 'x', workspaceId: 'ws1', branch: null, createdAt: NOW - 60 * MIN, updatedAt: NOW - MIN, messageCount: 12, totalTokens: 300_000, running: false },
        { sessionId: 'term', agent: 'codex', title: 'Терминальная сессия', workspaceId: 'ws1', branch: 'main', createdAt: NOW - 60 * MIN, updatedAt: NOW - 2 * MIN, messageCount: 4, totalTokens: 9_000, running: false },
        { sessionId: 'live', agent: 'codex', title: 'Идёт', workspaceId: 'ws1', branch: null, createdAt: null, updatedAt: NOW, messageCount: 1, totalTokens: 1, running: true }
      ]
    })
    const cards = byId(buildLocalCards(f))
    expect(cards.get('a')!.usage?.totalTokens).toBe(300_000)
    const h = cards.get('hist:codex:term')!
    expect([h.lane, h.kind, h.caps?.unarchive, h.caps?.open, h.usage?.messageCount]).toEqual(['archived', 'history', true, false, 4])
    expect(cards.has('hist:codex:live')).toBe(false)
    expect(cards.has('hist:claude:linked')).toBe(false)
  })
  it('подписи моделей', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelLabel('zai/glm-5.4')).toBe('glm-5.4')
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
  })
})

describe('другие Маки', () => {
  const host = { id: 'mini', label: 'Mac mini', environment: 'env-1' }
  it('снимок плагина: id с хостом, действия кроме переименования спрятаны', () => {
    const local = buildLocalCards(facts({ rows: [row('p', { state: 'working' }), row('c')], details: [chat('p'), chat('c')], workers: [{ creatorSessionId: 'p', assigneeSessionId: 'c', status: 'x', taskTitle: null }] }))
    const remote = byId(qualifyRemoteCards(local, host))
    const p = remote.get('host:env-1:p')!
    expect([p.remote, p.hostLabel, p.sessionId, p.caps?.rename, p.caps?.stop, p.caps?.open]).toEqual([true, 'Mac mini', 'p', true, false, false])
    expect(p.children[0]!.id).toBe('host:env-1:c')
    expect(remote.get('host:env-1:c')!.parent!.id).toBe('host:env-1:p')
  })
  it('без плагина там — открытые чаты из agent list', () => {
    const cards = basicRemoteCards([row('x', { state: 'blocked' })], host, NOW)
    expect(cards.map((c) => [c.id, c.lane])).toEqual([['host:env-1:x', 'needs_input']])
  })
  it('снимок другого Мака: запуски его ботов отбрасываются', async () => {
    const bot = card('b', { location: { ...card('b').location, cwd: '/Users/demo/.orca/bots/sample' } })
    const state = await pollHost(host, undefined, {
      snapshot: async () => ({ version: 1, generatedAt: NOW, cards: [card('a'), bot] }),
      listChats: async () => [],
      now: () => NOW
    })
    expect([state.status, state.cards.map((c) => c.sessionId)]).toEqual(['ok', ['a']])
  })
})

describe('чаты ботов Orca', () => {
  it('чат в папке бота узнаётся по пути, обычный чат остаётся', () => {
    const bots: WorkspaceFacts = { id: 'folder:b', name: 'Sample Bot', project: null, projectId: null, path: '/Users/me/.orca/bots/demo', branch: null, kind: 'folder', unread: false, state: null }
    const f = facts({
      rows: [row('a'), row('run1', { workspaceId: 'folder:b', workspaceName: 'Sample Bot', title: 'Sample Bot' })],
      details: [chat('a'), chat('run1', { workspaceId: 'folder:b', title: 'Sample Bot' })],
      workspaces: [...facts().workspaces!, bots]
    })
    const cards = buildLocalCards(f)
    expect(cards.map((c) => c.id).sort()).toEqual(['a', 'run1'])
    expect(withoutBots(cards).map((c) => c.id)).toEqual(['a'])
  })
  it('похожие папки ботами не считаются', () => {
    const at = (cwd: string) => isBotCard(card('x', { location: { ...card('x').location, cwd } }))
    expect([at('/Users/me/.orca/bots/demo'), at('/Users/me/.orca/bots'), at('/Users/me/.orca/bots/demo/sub')]).toEqual([true, true, true])
    expect([at('/Users/me/my.orca/bots/x'), at('/Users/me/.orca/botsy'), at('/Users/me/orca/bots'), at('')]).toEqual([false, false, false, false])
  })
})
