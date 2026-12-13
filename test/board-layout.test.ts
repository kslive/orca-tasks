// Раскладка доски: колонки рядом или вкладки, полосы, ширина колонок, место меню — как у Better Paseo
// (MIT, © 2026 ABorakati), но с поправками на боковую панель Orca.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { card, NOW } from './fixtures.ts'
import { composeBoard } from '../src/shared/board.ts'
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts'
import { EMPTY_FILTERS, type TaskCard } from '../src/shared/model.ts'
import type { BoardView } from '../src/shared/protocol.ts'
import { LANE, boardMinWidth, boardMode, fitLanes, laneLayout, menuPlace } from '../src/panel/geometry.ts'
import { boardLanes, laneCollapsed, renderApp, renderBoard, shownCollapsed, viewMode, type Model, type Part } from '../src/panel/render.ts'

function boardOf(list: TaskCard[], showArchived = false): BoardView {
  const settings = { ...DEFAULT_SETTINGS, showArchived }
  const composed = composeBoard(list, settings, EMPTY_FILTERS, [], NOW, 50)
  return { version: 1, generatedAt: NOW, lanes: composed.lanes, counts: composed.counts, hidden: composed.hidden, hosts: [], facets: composed.facets, settings, filters: EMPTY_FILTERS, lane: null, errors: [], home: '/Users/me' }
}

function model(board: BoardView | null, patch: Partial<Model> = {}): Model {
  return {
    now: NOW, width: 552, board, loading: false, error: null, screen: 'board', direction: 'none', lane: 'running',
    expanded: new Set(), groups: new Set(), folded: new Set(), search: false, menu: null, stopArm: null, busy: new Map(),
    notice: null, detailId: null, detail: null, detailLoading: false, detailError: null, renaming: false,
    unfolded: new Set(), archiveLimit: 50, showErrors: false, ...patch
  }
}

const find = (parts: Part[], key: string): Part | undefined => {
  for (const part of parts) {
    if (part.key === key) return part
    if ('children' in part) {
      const inner = find(part.children, key)
      if (inner) return inner
    }
  }
  return undefined
}
const html = (part: Part | undefined): string => (!part ? '' : 'children' in part ? part.children.map(html).join('') : part.html)

const busy = boardOf([
  card('w', { lane: 'needs_input', status: 'needs_input' }),
  card('r1', { lane: 'running', status: 'running' }),
  card('r2', { lane: 'running', status: 'running' }),
  card('v', { lane: 'review', status: 'unread' }),
  card('d', { lane: 'done', status: 'done' })
])

describe('ширина колонок', () => {
  it('края 8, между колонками 6, полоса 32', () => {
    expect(LANE).toEqual({ edge: 8, gap: 6, strip: 32, min: 200, max: 340, peek: 32, scrollMax: 300 })
  })
  it('развёрнутые делят ширину поровну, не шире 340', () => {
    expect(laneLayout(900, [false, false, false, true]).scroll).toBe(false)
    expect(laneLayout(900, [false, false, false, true]).laneWidth).toBe(Math.floor((900 - 16 - 3 * 6 - 32) / 3))
    expect(laneLayout(2000, [false, false]).laneWidth).toBe(LANE.max)
  })
  it('не влезают по 200 — ряд листается, пара делит место, третья выглядывает', () => {
    const layout = laneLayout(552, [false, false, false, true])
    expect(layout.scroll).toBe(true)
    expect(layout.laneWidth).toBe(Math.floor((552 - 8 - 12 - 32) / 2))
  })
  it('полосы перед парой занимают своё место', () => {
    const layout = laneLayout(552, [true, false, false, false, true])
    expect(layout.laneWidth).toBe(Math.max(LANE.min, Math.floor((552 - 8 - 38 - 12 - 32) / 2)))
  })
  it('одна развёрнутая в 420 px — около 250 px, без прокрутки', () => {
    expect(laneLayout(420, [true, false, true, true, true])).toEqual({ laneWidth: 420 - 16 - 24 - 128, scroll: false })
  })
  it('всё свёрнуто — колонок нет', () => {
    expect(laneLayout(552, [true, true, true])).toEqual({ laneWidth: 0, scroll: false })
  })
})

describe('колонки или вкладки', () => {
  it('доска, пока входит одна колонка с полосами остальных', () => {
    expect(boardMinWidth(5)).toBe(368)
    expect(boardMinWidth(4)).toBe(330)
    expect(boardMode(368, 5)).toBe('lanes')
    expect(boardMode(367, 5)).toBe('tabs')
    expect(boardMode(0, 5)).toBe('lanes')
  })
  it('занятая доска в 420 px — колонки, в 320 px — вкладки', () => {
    expect(viewMode(model(busy, { width: 420 }))).toBe('lanes')
    expect(viewMode(model(busy, { width: 320 }))).toBe('tabs')
  })
})

describe('что не влезает — в полосу', () => {
  it('складывает с конца очереди, одна колонка остаётся', () => {
    expect(fitLanes(420, [false, false, false, true, true], [0, 1, 2, 3, 4])).toEqual([false, true, true, true, true])
    expect(fitLanes(600, [false, false, false, true, true], [1, 0, 2])).toEqual([false, false, true, true, true])
    expect(fitLanes(900, [false, false, false, true], [0, 1, 2, 3])).toEqual([false, false, false, true])
    expect(fitLanes(0, [false, false], [0, 1])).toEqual([false, false])
  })
  it('в 420 px место у «Ждут ответа», остальные — полосы; в 900 px все с задачами рядом', () => {
    expect(boardLanes(busy)).toEqual(['needs_input', 'running', 'review', 'done'])
    expect(shownCollapsed(busy, model(busy, { width: 420 }))).toEqual([false, true, true, true])
    expect(shownCollapsed(busy, model(busy, { width: 900 }))).toEqual([false, false, false, true])
  })
  it('развёрнутая руками последней забирает место себе', () => {
    expect(shownCollapsed(busy, model(busy, { width: 420, lastOpened: 'running' }))).toEqual([true, false, true, true])
    expect(shownCollapsed(busy, model(busy, { width: 420, groups: new Set(['done']), lastOpened: 'done' }))).toEqual([true, true, true, false])
  })
  it('в 420 px на доске нет прокрутки вбок', () => {
    const parts = renderBoard(model(busy, { width: 420 }))
    expect(find(parts, 'board')).toBeTruthy()
    expect(html(find(parts, 'lane:needs_input'))).toMatch(/class="lane-h"/)
    expect(html(find(parts, 'lane:running'))).toMatch(/class="strip"[^>]*data-lane-toggle="running"/)
  })
})

describe('полосы', () => {
  it('«Готово», «Архив» и пустые свёрнуты; руками — наоборот', () => {
    const one = boardOf([card('r', { lane: 'running', status: 'running' }), card('d', { lane: 'done', status: 'done' })], true)
    const none = { groups: new Set<never>(), folded: new Set<never>() }
    expect(boardLanes(one)).toEqual(['needs_input', 'running', 'review', 'done', 'archived'])
    expect(boardLanes(one).map((lane) => laneCollapsed(one, lane, none))).toEqual([true, false, true, true, true])
    expect(laneCollapsed(one, 'done', { groups: new Set(['done']), folded: new Set() })).toBe(false)
    expect(laneCollapsed(one, 'running', { groups: new Set(), folded: new Set(['running']) })).toBe(true)
  })
})

describe('отрисовка доски', () => {
  it('широкая панель: колонки с заголовком и полосы', () => {
    const parts = renderBoard(model(busy, { width: 900 }))
    const row = find(parts, 'board')
    expect(row && 'children' in row).toBeTruthy()
    const running = html(find(parts, 'lane:running'))
    expect(running).toMatch(/class="lane-h"/)
    expect(running).toMatch(/data-lane-toggle="running"/)
    expect(running).toMatch(/data-id="r1"/)
    expect(html(find(parts, 'lane:done'))).toMatch(/class="strip"[^>]*data-lane-toggle="done"/)
    expect(find(parts, 'tabs')).toBeUndefined()
  })
  it('узкая панель: вкладки и одна колонка под ними', () => {
    const parts = renderBoard(model(busy, { width: 320, lane: 'review' }))
    expect(find(parts, 'board')).toBeUndefined()
    const tabs = html(find(parts, 'tabs'))
    expect(tabs).toMatch(/data-lane="needs_input"/)
    expect(tabs).toMatch(/class="tab[^"]*on[^"]*"[^>]*data-lane="review"|data-lane="review"[^>]*class="tab[^"]*on/)
    expect(html(find(parts, 'solo:review'))).toMatch(/data-id="v"/)
  })
  it('всё свёрнуто — доска говорит, что ничего не идёт', () => {
    const parts = renderBoard(model(boardOf([card('d', { lane: 'done', status: 'done' })]), { width: 552 }))
    expect(html(find(parts, 'board-empty'))).toMatch(/Сейчас ничего не идёт/)
  })
  it('экран доски помечен режимом, меню карточки всплывает поверх колонок', () => {
    const parts = renderApp(model(busy, { width: 552, menu: 'r1' }))
    const screen = parts[0]
    expect(screen.className ?? '').toMatch(/mode-lanes/)
    expect(html(find(parts, 'overlay'))).toMatch(/class="menu float[^"]*"[^>]*data-anchor="r1"/)
    expect(renderApp(model(busy, { width: 320 }))[0].className ?? '').toMatch(/mode-tabs/)
  })
})

describe('место меню', () => {
  const view = { width: 552, height: 800 }
  const size = { width: 200, height: 300 }
  it('под кнопкой по правому краю', () => {
    expect(menuPlace({ top: 100, bottom: 128, left: 400, right: 428 }, size, view, 'end')).toEqual({ top: 132, left: 228 })
  })
  it('снизу не хватает места — над кнопкой', () => {
    expect(menuPlace({ top: 600, bottom: 628, left: 400, right: 428 }, size, view, 'end')).toEqual({ top: 296, left: 228 })
  })
  it('не выходит за окно', () => {
    expect(menuPlace({ top: 100, bottom: 128, left: 500, right: 540 }, size, view, 'start').left).toBe(552 - 200 - 8)
    expect(menuPlace({ top: 100, bottom: 128, left: 10, right: 40 }, size, view, 'end').left).toBe(8)
  })
})
