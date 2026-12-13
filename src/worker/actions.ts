import { tr } from '../shared/i18n.ts'
// Действия с карточками — перенос логики actions/index.ts Better Paseo (MIT, © 2026 ABorakati)
// на мост Orca. Открыть (и снять «непрочитано»), Стоп с проверкой за 10 с, Разрешить/Отклонить,
// Прочитано / Оставить непрочитанным, Архив (только эта или всё дерево), Вернуть из архива,
// Переименовать. Зависимости передаются снаружи, поэтому всё проверяется на подделках.
import {
  archiveTargets,
  permissionButtons,
  orcaApprovalResponse,
  stillRunningMessage,
  STOP_VERIFY_MS,
  stopTargets,
  type ArchiveScope
} from '../shared/actions.ts'
import type { TaskCard } from '../shared/model.ts'

export type ActionName = 'open' | 'stop' | 'approve' | 'read' | 'unread' | 'archive' | 'unarchive' | 'rename'

export interface ActionRequest {
  id: string
  action: ActionName
  withChildren?: boolean
  scope?: ArchiveScope
  buttonKey?: string
  title?: string
}

export interface ActionResult {
  ok: boolean
  message?: string
}

export interface ActionDeps {
  revealChat(sessionId: string): Promise<void>
  stopChat(sessionId: string): Promise<void>
  setChatRead(sessionId: string, read: boolean): Promise<void>
  archiveChat(sessionId: string): Promise<void>
  /** response — id варианта или 'allow' | 'deny' (bridge.respondToApproval). */
  respondToApproval(sessionId: string, requestId: string, response: string): Promise<void>
  renameChat(sessionId: string, title: string, host: { id: string; environment: string | null } | null): Promise<void>
  focusTerminal(terminalId: string): Promise<void>
  resume(input: { workspaceId: string; agent: string; sessionId: string }): Promise<void>
  /** Свежие карточки этого Мака (после действия), для проверки Стопа. */
  reload(): Promise<TaskCard[]>
  sleep(ms: number): Promise<void>
  hostEnvironment(hostId: string | undefined): string | null
}

class ActionError extends Error {
  code = 'invalid_params'
}

function refuse(message: string): never {
  throw new ActionError(message)
}

/** Карточка субагента открывает чат родителя. */
function sessionOf(card: TaskCard): string {
  return card.sessionId
}

export async function runAction(request: ActionRequest, cards: readonly TaskCard[], deps: ActionDeps): Promise<ActionResult> {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const card = byId.get(request.id)
  if (!card) refuse(tr('Задача не найдена — обновите доску'))
  const caps = card.caps
  const allowed = (name: keyof NonNullable<TaskCard['caps']>) => {
    if (!caps?.[name]) refuse(tr('Это действие для этой задачи недоступно'))
  }

  switch (request.action) {
    case 'open': {
      allowed('open')
      if (card.kind === 'terminal' && card.terminalId) await deps.focusTerminal(card.terminalId)
      else await deps.revealChat(sessionOf(card))
      // Как у Paseo: открыть = ещё и снять «непрочитано».
      if (card.readable && caps?.read && !card.subagent) await deps.setChatRead(card.sessionId, true).catch(() => undefined)
      return { ok: true }
    }
    case 'read':
    case 'unread': {
      allowed('read')
      await deps.setChatRead(card.sessionId, request.action === 'read')
      return { ok: true }
    }
    case 'approve': {
      allowed('approve')
      const permission = card.permission
      if (!permission) refuse(tr('Запрос уже не ждёт ответа'))
      const button = permissionButtons(permission).find((item) => item.key === request.buttonKey)
      if (!button) refuse(tr('Нет такой кнопки'))
      if (button.kind === 'open') {
        await deps.revealChat(card.sessionId)
        return { ok: true }
      }
      await deps.respondToApproval(card.sessionId, permission.requestId, orcaApprovalResponse(button.action))
      return { ok: true }
    }
    case 'stop': {
      const targets = stopTargets(card, request.withChildren === true, (id) => byId.get(id))
      if (targets.length === 0) refuse(tr('Останавливать нечего'))
      for (const id of targets) {
        const target = byId.get(id)
        if (!target?.caps?.stop) refuse(tr('Остановить эту задачу отсюда нельзя'))
      }
      await Promise.all(targets.map((id) => deps.stopChat(byId.get(id)!.sessionId)))
      // Принятый Стоп должен проявиться в состоянии за 10 с, иначе он не сработал.
      const deadline = STOP_VERIFY_MS
      let waited = 0
      let still = targets.length
      while (waited <= deadline) {
        const fresh = new Map((await deps.reload()).map((item) => [item.id, item]))
        still = targets.filter((id) => {
          const now = fresh.get(id)
          return now !== undefined && (now.lane === 'running' || now.lane === 'needs_input') && now.stoppable
        }).length
        if (still === 0) return { ok: true }
        if (waited === deadline) break
        const step = Math.min(1_000, deadline - waited)
        await deps.sleep(step)
        waited += step
      }
      return { ok: false, message: stillRunningMessage(still) }
    }
    case 'archive': {
      allowed('archive')
      const childrenOf = (id: string) => (byId.get(id)?.children ?? []).filter((child) => child.kind !== 'provider').map((child) => child.id)
      const ids = archiveTargets(card.id, request.scope ?? 'self', childrenOf)
      for (const id of ids) {
        const target = byId.get(id)
        if (!target || target.archived) continue
        if (!target.caps?.archive) continue
        await deps.archiveChat(target.sessionId)
      }
      return { ok: true }
    }
    case 'unarchive': {
      allowed('unarchive')
      if (!card.providerSessionId || !card.location.workspaceId) refuse(tr('У этой задачи нет сессии для возврата'))
      await deps.resume({ workspaceId: card.location.workspaceId, agent: card.provider, sessionId: card.providerSessionId })
      return { ok: true, message: tr('Сессия открыта заново в терминале') }
    }
    case 'rename': {
      allowed('rename')
      const title = (request.title ?? '').replace(/\s+/g, ' ').trim()
      if (!title) refuse(tr('Название не может быть пустым'))
      if (title.length > 200) refuse(tr('Слишком длинное название'))
      await deps.renameChat(card.sessionId, title, card.remote ? { id: card.hostId ?? '', environment: deps.hostEnvironment(card.hostId) } : null)
      return { ok: true }
    }
  }
  refuse(tr('Неизвестное действие'))
}
