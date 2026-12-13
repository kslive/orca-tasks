// Чистая логика действий: Стоп, архив, кнопки разрешения, разделы подробностей, строка состояния.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { card } from './fixtures.ts'
import {
  archiveTargets,
  defaultLane,
  detailSections,
  orcaApprovalResponse,
  permissionButtons,
  permissionResponse,
  statusItems,
  stopConfirmText,
  stopTargets
} from '../src/shared/actions.ts'
import type { TaskPermission } from '../src/shared/model.ts'

describe('Стоп', () => {
  const parent = card('p', { stoppable: true, children: [{ id: 'c1', title: 'c1', status: 'running', kind: 'agent' }, { id: 's', title: 's', status: 'running', kind: 'provider' }] })
  const c1 = card('c1', { stoppable: true, children: [{ id: 'g', title: 'g', status: 'running', kind: 'agent' }] })
  const g = card('g', { stoppable: true })
  const byId = new Map([parent, c1, g].map((c) => [c.id, c]))
  it('сам чат; с подзадачами — всё дерево чатов, без субагентов внутри чата', () => {
    expect(stopTargets(parent, false, (id) => byId.get(id))).toEqual(['p'])
    expect(stopTargets(parent, true, (id) => byId.get(id))).toEqual(['p', 'c1', 'g'])
    expect(stopTargets(card('sub', { subagent: { subtitle: null } }), true, (id) => byId.get(id))).toEqual([])
  })
  it('текст подтверждения', () => {
    expect(stopConfirmText({ self: true, children: 0 })).toEqual({ title: 'Остановить задачу?', confirm: 'Точно остановить?' })
    expect(stopConfirmText({ self: true, children: 2 }).title).toBe('Остановить задачу и 2 подзадачи?')
  })
})

describe('Архив', () => {
  const tree: Record<string, string[]> = { p: ['a', 'b'], a: ['a1'], b: [], a1: [] }
  it('только эта или всё дерево, от листьев', () => {
    expect(archiveTargets('p', 'self', (id) => tree[id] ?? [])).toEqual(['p'])
    expect(archiveTargets('p', 'tree', (id) => tree[id] ?? [])).toEqual(['a1', 'a', 'b', 'p'])
  })
})

describe('Разрешения', () => {
  const permission: TaskPermission = { requestId: 'r', kind: 'tool', title: 'Allow Bash?', summary: 'ls', actions: [], remaining: 2 }
  it('по умолчанию Разрешить/Отклонить, в Orca уходит намерение', () => {
    const buttons = permissionButtons(permission)
    expect(buttons.map((b) => b.label)).toEqual(['Разрешить', 'Отклонить'])
    expect(buttons.map((b) => orcaApprovalResponse(b.action))).toEqual(['allow', 'deny'])
    expect(permissionResponse(buttons[1]!.action)).toEqual({ behavior: 'deny', message: 'Denied by user' })
  })
  it('варианты Orca — по id', () => {
    const buttons = permissionButtons({ ...permission, actions: [{ id: 'opt-1', label: 'Allow once', behavior: 'allow', variant: 'primary' }, { id: 'opt-2', label: 'Reject', behavior: 'deny', variant: 'secondary' }] })
    expect(buttons.map((b) => orcaApprovalResponse(b.action))).toEqual(['opt-1', 'opt-2'])
  })
  it('только для человека и вопросы — открыть чат', () => {
    expect(permissionButtons({ ...permission, personOnly: true }).map((b) => [b.kind, b.label])).toEqual([['open', 'Открыть чат']])
    expect(permissionButtons({ ...permission, kind: 'question' }).map((b) => [b.kind, b.label])).toEqual([['open', 'Ответить']])
  })
})

describe('Подробности и навигация', () => {
  it('порядок разделов', () => {
    expect(detailSections(card('a'), true, true, true)).toEqual(['properties', 'prompt', 'human', 'message', 'usage', 'activity'])
    expect(detailSections(card('a', { lane: 'review', status: 'failed', error: 'x', children: [{ id: 'c', title: 'c', status: 'done' }] }))).toEqual(['properties', 'activity', 'usage', 'subtasks'])
    expect(detailSections(card('a', { subagent: { subtitle: null } }), true)).toEqual(['properties', 'prompt'])
  })
  it('колонка по умолчанию: выбранная, иначе «ждут», если не пусто, иначе «в работе»', () => {
    expect(defaultLane(2, null)).toBe('needs_input')
    expect(defaultLane(0, null)).toBe('running')
    expect(defaultLane(3, 'done')).toBe('done')
  })
  it('строка состояния: ждут отдельно, нули скрыты, режимы', () => {
    const counts = { needsInput: 2, running: 3, review: 0 }
    const all = statusItems(counts, 'all', 1)
    expect(all.input).toEqual({ visible: true, text: '2 ждут', tooltip: all.input.tooltip })
    expect(all.main.text).toBe('3 в работе')
    expect(all.input.tooltip).toContain('Скрыто фильтрами: 1')
    expect(statusItems(counts, 'input-only', 0).main.text).toBe('Задачи')
    expect(statusItems(counts, 'none', 0).input.visible).toBe(false)
    expect(statusItems({ needsInput: 1, running: 0, review: 0 }, 'all', 0).input.text).toBe('1 ждёт')
  })
})
