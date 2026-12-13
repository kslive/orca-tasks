// Действия с подделками моста: ничего настоящего не трогается.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { card } from './fixtures.ts'
import { runAction, type ActionDeps } from '../src/worker/actions.ts'
import type { TaskCard } from '../src/shared/model.ts'
import { NO_CAPS } from '../src/shared/model.ts'

const ALL = { open: true, stop: true, approve: true, read: true, archive: true, unarchive: true, rename: true }

function fake(states: TaskCard[][] = []) {
  const calls: string[] = []
  let reloads = 0
  const deps: ActionDeps = {
    revealChat: async (id) => void calls.push(`reveal:${id}`),
    stopChat: async (id) => void calls.push(`stop:${id}`),
    setChatRead: async (id, read) => void calls.push(`${read ? 'read' : 'unread'}:${id}`),
    archiveChat: async (id) => void calls.push(`archive:${id}`),
    respondToApproval: async (id, request, response) => void calls.push(`approve:${id}:${request}:${response}`),
    renameChat: async (id, title, host) => void calls.push(`rename:${id}:${title}:${host?.environment ?? 'local'}`),
    focusTerminal: async (id) => void calls.push(`focus:${id}`),
    resume: async (input) => void calls.push(`resume:${input.workspaceId}:${input.agent}:${input.sessionId}`),
    reload: async () => states[Math.min(reloads++, states.length - 1)] ?? [],
    sleep: async (ms) => void calls.push(`sleep:${ms}`),
    hostEnvironment: (id) => (id === 'mini' ? 'env-1' : null)
  }
  return { deps, calls }
}

describe('действия', () => {
  it('Открыть: показать чат и снять «непрочитано»; терминал — фокус', async () => {
    const { deps, calls } = fake()
    await runAction({ id: 'a', action: 'open' }, [card('a', { lane: 'review', status: 'unread', readable: true, caps: ALL })], deps)
    await runAction({ id: 't', action: 'open' }, [card('t', { kind: 'terminal', terminalId: 'term-1', caps: ALL })], deps)
    expect(calls).toEqual(['reveal:a', 'read:a', 'focus:term-1'])
  })
  it('Стоп с подзадачами: останавливает дерево и ждёт, пока состояние сменится', async () => {
    const running = (id: string, children: TaskCard['children'] = []) => card(id, { lane: 'running', status: 'running', stoppable: true, children, caps: ALL })
    const cards = [running('p', [{ id: 'c', title: 'c', status: 'running', kind: 'agent' }]), running('c')]
    const stillRunning = [running('p'), card('c')]
    const stopped = [card('p'), card('c')]
    const { deps, calls } = fake([stillRunning, stopped])
    expect(await runAction({ id: 'p', action: 'stop', withChildren: true }, cards, deps)).toEqual({ ok: true })
    expect(calls).toEqual(['stop:p', 'stop:c', 'sleep:1000'])
  })
  it('Стоп, который не проявился за 10 с, — честная ошибка', async () => {
    const running = card('p', { lane: 'running', status: 'running', stoppable: true, caps: ALL })
    const { deps, calls } = fake([[running]])
    expect(await runAction({ id: 'p', action: 'stop' }, [running], deps)).toEqual({ ok: false, message: 'Стоп отправлен, но задача ещё идёт' })
    expect(calls.filter((c) => c.startsWith('sleep')).length).toBe(10)
  })
  it('Разрешить/Отклонить: id варианта или намерение; «Открыть чат» для запроса только человеку', async () => {
    const permission = { requestId: 'r1', kind: 'tool' as const, title: 'Allow?', summary: null, remaining: 0, actions: [{ id: 'o1', label: 'Allow once', behavior: 'allow' as const, variant: 'primary' as const }] }
    const { deps, calls } = fake()
    await runAction({ id: 'a', action: 'approve', buttonKey: 'o1' }, [card('a', { lane: 'needs_input', permission, caps: ALL })], deps)
    await runAction({ id: 'b', action: 'approve', buttonKey: 'deny' }, [card('b', { lane: 'needs_input', permission: { ...permission, actions: [] }, caps: ALL })], deps)
    await runAction({ id: 'c', action: 'approve', buttonKey: 'open' }, [card('c', { lane: 'needs_input', permission: { ...permission, personOnly: true }, caps: ALL })], deps)
    expect(calls).toEqual(['approve:a:r1:o1', 'approve:b:r1:deny', 'reveal:c'])
  })
  it('Архив всего дерева — от листьев, архивные пропускаются', async () => {
    const cards = [
      card('p', { caps: ALL, children: [{ id: 'c', title: 'c', status: 'done', kind: 'agent' }, { id: 's', title: 's', status: 'done', kind: 'provider' }] }),
      card('c', { caps: ALL, children: [{ id: 'g', title: 'g', status: 'done', kind: 'agent' }] }),
      card('g', { caps: ALL, archived: 'agent', lane: 'archived' })
    ]
    const { deps, calls } = fake()
    await runAction({ id: 'p', action: 'archive', scope: 'tree' }, cards, deps)
    await runAction({ id: 'p', action: 'archive', scope: 'self' }, cards, deps)
    expect(calls).toEqual(['archive:c', 'archive:p', 'archive:p'])
  })
  it('Вернуть из архива, переименовать (и на другом Маке), отказ без возможности', async () => {
    const { deps, calls } = fake()
    await runAction({ id: 'a', action: 'unarchive' }, [card('a', { provider: 'codex', providerSessionId: 'sess', caps: ALL })], deps)
    await runAction({ id: 'r', action: 'rename', title: '  Новое   имя ' }, [card('r', { caps: ALL })], deps)
    await runAction({ id: 'host:env-1:x', action: 'rename', title: 'Там' }, [card('host:env-1:x', { sessionId: 'x', remote: true, hostId: 'mini', caps: { ...NO_CAPS, rename: true } })], deps)
    expect(calls).toEqual(['resume:ws1:codex:sess', 'rename:r:Новое имя:local', 'rename:x:Там:env-1'])
    let refused = ''
    await runAction({ id: 'host:env-1:x', action: 'stop' }, [card('host:env-1:x', { stoppable: true, remote: true, caps: { ...NO_CAPS, rename: true } })], deps).catch((error: Error) => (refused = error.message))
    expect(refused).toBe('Остановить эту задачу отсюда нельзя')
    await runAction({ id: 'r', action: 'rename', title: '   ' }, [card('r', { caps: ALL })], deps).catch((error: Error) => (refused = error.message))
    expect(refused).toBe('Название не может быть пустым')
  })
})
