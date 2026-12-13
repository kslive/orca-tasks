// Правила колонок, отметок прочтения, окна истории, фильтров — как у Better Paseo (MIT, © 2026 ABorakati).
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { ago, card, MIN, NOW } from './fixtures.ts'
import {
  buildLanes,
  filterLanes,
  hiddenByFilters,
  laneCompare,
  withActiveSubtasks,
  withArchived,
  withLastTurn,
  withReadMark,
  withSubagentCards,
  withSubagents,
  withTurnError,
  withUnreadMark
} from '../src/shared/lanes.ts'
import { EMPTY_FILTERS } from '../src/shared/model.ts'
import { composeBoard } from '../src/shared/board.ts'
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts'

describe('отметки прочтения', () => {
  it('прочитано после последнего запроса переводит «проверить» в «готово»', () => {
    const review = card('a', { lane: 'review', status: 'unread' })
    expect(withReadMark(review, NOW - 5 * MIN, Number.NEGATIVE_INFINITY).lane).toBe('done')
    expect(withReadMark(review, NOW - 30 * MIN, Number.NEGATIVE_INFINITY).lane).toBe('review')
    expect(withReadMark(review, undefined, Number.NEGATIVE_INFINITY).readable).toBe(true)
  })
  it('ошибка после прочтения оставляет в «проверить»', () => {
    const review = card('a', { lane: 'review', status: 'failed' })
    expect(withReadMark(review, NOW - 5 * MIN, NOW - MIN).lane).toBe('review')
  })
  it('«оставить непрочитанным» возвращает готовую в «проверить», пока её не прочли снова', () => {
    const done = card('a')
    expect(withUnreadMark(done, NOW - 2 * MIN, undefined)).toEqual({ ...done, lane: 'review', status: 'unread', readable: true })
    expect(withUnreadMark(done, NOW - 2 * MIN, NOW - MIN).lane).toBe('done')
    expect(withUnreadMark(done, NOW - 30 * MIN, undefined).lane).toBe('done')
  })
})

describe('ход, ошибка, подзадачи, архив', () => {
  it('последний ход: длина и конец; ход до последнего запроса — прошлый', () => {
    const timing = card('a').timing
    expect(withLastTurn(timing, { startedAt: NOW - 18 * MIN, endedAt: NOW - 10 * MIN }, false).lastTurnMs).toBe(8 * MIN)
    expect(withLastTurn(timing, { startedAt: NOW - 40 * MIN, endedAt: NOW - 30 * MIN }, false)).toEqual(timing)
  })
  it('ход с ошибкой — «проверить» с ошибкой, если после него не было запроса', () => {
    const done = card('a')
    expect(withTurnError(done, { endedAt: NOW - 5 * MIN, message: 'boom' })).toEqual({ ...done, lane: 'review', status: 'failed', error: 'boom' })
    expect(withTurnError(done, { endedAt: NOW - 30 * MIN, message: 'old' }).lane).toBe('done')
  })
  it('закончивший родитель с идущими подзадачами — «в работе», ждёт подзадачи', () => {
    const parent = card('p', { children: [{ id: 'c', title: 'c', status: 'running', kind: 'agent' }] })
    expect(withActiveSubtasks(parent)).toEqual({ ...parent, lane: 'running', status: 'running', readable: false, waitingOnSubtasks: true })
    expect(withActiveSubtasks(card('p')).lane).toBe('done')
  })
  it('субагент с ошибкой после запроса переводит закончившего родителя в «проверить»', () => {
    const parent = card('p')
    const next = withSubagents(parent, [
      { id: 's1', title: 'Explore', type: 'Explore', model: 'Opus 5.5', tokens: 189_000, status: 'failed', createdAt: ago(15 * MIN), updatedAt: ago(12 * MIN) }
    ])
    expect(next.lane).toBe('review')
    expect(next.status).toBe('failed')
    expect(next.children[0]!.kind).toBe('provider')
    expect(next.children[0]!.subtitle).toBe('Explore · Opus 5.5 · 189k токенов')
  })
  it('архив: значок коробки, не читается, без ожидания подзадач', () => {
    const archived = withArchived(card('a', { waitingOnSubtasks: true, readable: true }), 'agent')
    expect([archived.lane, archived.status, archived.readable, archived.archived, archived.waitingOnSubtasks]).toEqual(['archived', 'archived', false, 'agent', undefined])
  })
})

describe('колонки и окно истории', () => {
  const cards = [
    card('wait-new', { lane: 'needs_input', status: 'needs_input', timing: { ...card('x').timing, attentionAt: ago(MIN) } }),
    card('wait-old', { lane: 'needs_input', status: 'needs_input', timing: { ...card('x').timing, attentionAt: ago(10 * MIN) } }),
    card('done-new', { timing: { ...card('x').timing, lastTurnEndedAt: ago(MIN) } }),
    card('done-old', { timing: { ...card('x').timing, lastTurnEndedAt: ago(8 * 24 * 60 * MIN) } }),
    card('arch', { lane: 'archived', status: 'archived', archived: 'agent', timing: { ...card('x').timing, archivedAt: ago(MIN) } })
  ]
  it('ждущие — старые сверху, готовые — новые сверху; готово старше 7 дней не видно', () => {
    const lanes = buildLanes(cards, { doneWindow: '7d', showArchived: true }, NOW)
    expect(lanes.needs_input.cards.map((c) => c.id)).toEqual(['wait-old', 'wait-new'])
    expect(lanes.done.cards.map((c) => c.id)).toEqual(['done-new'])
    expect(lanes.archived.cards.map((c) => c.id)).toEqual(['arch'])
    expect(buildLanes(cards, { doneWindow: 'all', showArchived: false }, NOW).done.cards).toHaveLength(2)
    expect(buildLanes(cards, { doneWindow: 'all', showArchived: false }, NOW).archived.cards).toHaveLength(0)
  })
  it('порядок «в работе» — по началу хода, старые сверху', () => {
    const a = card('a', { lane: 'running', timing: { ...card('x').timing, turnStartedAt: ago(MIN) } })
    const b = card('b', { lane: 'running', timing: { ...card('x').timing, turnStartedAt: ago(9 * MIN) } })
    expect([a, b].sort(laneCompare('running')).map((c) => c.id)).toEqual(['b', 'a'])
  })
})

describe('фильтры, поиск, скрытые подзадачи', () => {
  const parent = card('p', { lane: 'running', status: 'running', children: [{ id: 'c', title: 'child', status: 'done', kind: 'agent' }, { id: 's', title: 'sub', status: 'running', kind: 'provider', lane: 'running', timing: card('x').timing }] })
  const child = card('c', { title: 'Дочерний чат', parent: { id: 'p', title: 'p', missing: false, archived: false }, location: { ...card('x').location, workspaceId: 'ws2' } })
  const other = card('o', { provider: 'codex', providerLabel: 'Codex', hostId: 'mini' })
  const lanes = withSubagentCards(buildLanes([parent, child, other], { doneWindow: '7d', showArchived: true }, NOW))
  it('карточка субагента лежит в колонке своего статуса с id «родитель~субагент»', () => {
    expect(lanes.running.cards.map((c) => c.id)).toEqual(['p', 'p~s'])
    expect(lanes.running.cards[1]!.subagent).toEqual({ subtitle: null, type: null })
  })
  it('поиск, пространство, агент, Мак', () => {
    expect(filterLanes(lanes, { ...EMPTY_FILTERS, query: 'дочерний' }).done.cards.map((c) => c.id)).toEqual(['c'])
    expect(filterLanes(lanes, { ...EMPTY_FILTERS, workspaceIds: ['ws2'] }).done.cards.map((c) => c.id)).toEqual(['c'])
    expect(filterLanes(lanes, { ...EMPTY_FILTERS, providers: ['codex'] }).done.cards.map((c) => c.id)).toEqual(['o'])
    expect(filterLanes(lanes, { ...EMPTY_FILTERS, hosts: ['mini'] }).done.cards.map((c) => c.id)).toEqual(['o'])
  })
  it('прятать подзадачи: подзадача остаётся строкой у родителя, который её показывает', () => {
    const hidden = filterLanes(lanes, { ...EMPTY_FILTERS, hideSubtasks: true })
    expect(hidden.done.cards.map((c) => c.id)).toEqual(['o'])
    expect(hidden.running.cards.map((c) => c.id)).toEqual(['p'])
    // Родителя спрятал фильтр — идущая подзадача снова получает свою карточку.
    expect(filterLanes(lanes, { ...EMPTY_FILTERS, hideSubtasks: true, query: 'sub' }).running.cards.map((c) => c.id)).toEqual(['p~s'])
    expect(hiddenByFilters(lanes, { ...EMPTY_FILTERS, hideSubtasks: true, providers: ['codex'] }, ['running'])).toBe(1)
  })
  it('доска: счётчики после фильтров, «скрыто фильтрами» и списки для фильтров', () => {
    const board = composeBoard([parent, child, other], { ...DEFAULT_SETTINGS, hideSubtasks: false }, { ...EMPTY_FILTERS, providers: ['claude'] }, [], NOW, 50)
    expect(board.counts).toEqual({ needsInput: 0, running: 2, review: 0, done: 1, archived: 0 })
    expect(board.hidden.done).toBe(1)
    expect(board.facets.providers.map((f) => [f.id, f.count])).toEqual([['claude', 2], ['codex', 1]])
  })
  it('по умолчанию подзадачи вложены в карточку чата, как в Better Paseo', () => {
    expect(DEFAULT_SETTINGS.hideSubtasks).toBe(true)
    const board = composeBoard([parent, child, other], DEFAULT_SETTINGS, EMPTY_FILTERS, [], NOW, 50)
    expect(board.counts.running).toBe(1)
  })
})
