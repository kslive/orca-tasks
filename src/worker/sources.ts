import { tr } from '../shared/i18n.ts'
// Где воркер берёт факты этого Мака: мост к Orca (src/bridge, общий модуль), свой читатель
// журнала (journal.ts) и API хоста плагина. Всё только на чтение; ошибка одного источника не
// роняет остальные — доска просто беднее.
import type { OrcaWorkerApi } from 'orca/worker'
import * as bridge from '../bridge/orca-bridge.ts'
import type { OrcaChatState } from '../shared/classify.ts'
import type { TaskHost } from '../shared/model.ts'
import type { Approval, ChatFacts, HistorySession, LiveRow, LocalFacts, ReadMarks, StatusFacts, SubagentFacts, WorkerEdge, WorkspaceFacts } from './build.ts'
import { readJournalChats, type JournalChat } from './journal.ts'

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

export function toHost(host: bridge.Host): TaskHost {
  return { id: host.id, label: host.label, environment: host.environment }
}

const STATES: OrcaChatState[] = ['working', 'blocked', 'waiting', 'done', 'unknown']

export function toLiveRow(row: bridge.ChatRow): LiveRow {
  return {
    sessionId: row.sessionId,
    kind: row.kind,
    agent: row.agent,
    state: STATES.includes(row.state as OrcaChatState) ? (row.state as OrcaChatState) : 'unknown',
    title: row.title,
    workspaceId: row.workspaceId ?? row.worktreeId,
    workspaceName: row.workspaceName,
    paneKey: row.paneKey,
    lastAssistantMessage: row.lastAssistantMessage,
    updatedAt: row.updatedAt
  }
}

const RUNNING_TURN = new Set(['running', 'pending', 'starting', 'working', 'in_progress'])

/** Чат из записи Orca (chatDetails моста) и журнала (journal.ts) — к фактам доски. */
export function toChatFacts(sessionId: string, detail: bridge.ChatDetails | null, journal: JournalChat | undefined, live: boolean): ChatFacts | null {
  if (!detail && !journal) return null
  const recordTurn = detail?.lastTurn ?? null
  const journalTurn = journal?.lastTurn ?? null
  let lastTurn: ChatFacts['lastTurn'] = null
  if (journalTurn) {
    const running = journalTurn.at === null && RUNNING_TURN.has(journalTurn.state)
    lastTurn = {
      startedAt: journalTurn.startedAt,
      at: running ? null : journalTurn.at ?? recordTurn?.at ?? null,
      state: journalTurn.state,
      outcome: journalTurn.outcome ?? (running ? null : recordTurn?.outcome ?? null)
    }
  } else if (recordTurn) {
    lastTurn = { startedAt: null, at: recordTurn.at, state: recordTurn.state ?? 'unknown', outcome: recordTurn.outcome }
  }
  return {
    sessionId,
    provider: detail?.provider ?? journal?.provider ?? null,
    model: detail?.model ?? null,
    effort: detail?.effort ?? null,
    workspaceId: detail?.workspaceId ?? journal?.workspaceId ?? null,
    title: detail?.title ?? null,
    createdAt: detail?.createdAt ?? journal?.createdAt ?? null,
    updatedAt: Math.max(detail?.updatedAt ?? 0, detail?.lastActivityAt ?? 0, journal?.updatedAt ?? 0) || null,
    // Нет журнала — открытость знаем только по живому списку.
    open: journal ? journal.open || live : live,
    closedAt: journal?.closedAt ?? null,
    providerSessionId: detail?.providerSessionId ?? null,
    firstPrompt: detail?.firstPrompt ?? null,
    lastPrompt: journal?.lastPrompt ?? recordTurn?.prompt ?? null,
    lastPromptAt: journal?.lastPromptAt ?? null,
    lastReply: recordTurn?.reply ?? null,
    lastTurn,
    context: journal?.context ?? null
  }
}

export function toSubagentFacts(parentSessionId: string, row: bridge.ChatSubagent): SubagentFacts {
  return {
    parentSessionId,
    id: row.id,
    label: row.label,
    state: row.state ?? 'unknown',
    agentType: row.agentType,
    model: row.model,
    tokens: row.tokens,
    startedAt: row.startedAt,
    settledAt: row.settledAt,
    lastMessage: row.lastMessage
  }
}

export function toWorkerEdge(creatorSessionId: string, row: bridge.WorkerChat): WorkerEdge | null {
  if (!row.sessionId) return null
  return { creatorSessionId, assigneeSessionId: row.sessionId, status: row.status, taskTitle: row.title }
}

export function toApproval(row: bridge.PendingApproval): Approval {
  return {
    requestId: row.requestId,
    title: row.title,
    ...(row.detail ? { detail: row.detail } : null),
    actions: row.actions,
    ...(row.personOnly ? { personOnly: true } : null)
  }
}

/** Отметки прочтения Orca (agentActivity.marks) — чтение по внутреннему RPC. */
export async function readMarks(): Promise<ReadMarks | null> {
  try {
    const result = obj(await bridge.runtimeRpc('agentActivity.marks', {}))
    const marks = obj(result.marks)
    return {
      acknowledged: obj(marks.acknowledgedAgentsByPaneKey) as Record<string, number>,
      manuallyUnread: obj(marks.manuallyUnreadTurnsByPaneKey) as Record<string, number | null>
    }
  } catch {
    return null
  }
}

async function settle<T>(promise: Promise<T>, fallback: T, log: (message: string) => void, what: string): Promise<T> {
  try {
    return await promise
  } catch (error) {
    log(`${what}: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
  }
}

export interface Collector {
  /** Последнее состояние каждой панели по событиям agent.status.changed. */
  status: Map<string, StatusFacts>
  collect(now: number): Promise<{ facts: LocalFacts; errors: string[] }>
}

interface CacheEntry {
  key: string
  detail: bridge.ChatDetails | null
  subagents: bridge.ChatSubagent[]
}

/** Сбор фактов этого Мака. Запись чата и его субагенты перечитываются, только когда чат менялся. */
export function createCollector(orca: OrcaWorkerApi, host: TaskHost, home: string): Collector {
  const status = new Map<string, StatusFacts>()
  const cache = new Map<string, CacheEntry>()
  const has = (method: string) => orca.host.has(method)
  const granted = (kind: string) => orca.grantedCapabilities.includes(kind)

  async function workspaces(log: (message: string) => void): Promise<WorkspaceFacts[] | null> {
    if (!has('workspace.list') || !granted('workspace:read')) return null
    try {
      const result = await orca.host.call('workspace.list', { includeStatus: true })
      if (result.truncated) return null
      return result.workspaces.map((row) => ({
        id: row.id,
        name: row.name,
        project: row.project ?? null,
        projectId: row.projectId ?? null,
        path: row.path,
        branch: row.branch,
        kind: row.kind,
        unread: row.status?.unread === true,
        state: row.status?.state ?? null
      }))
    } catch (error) {
      log(`workspace.list: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  async function history(log: (message: string) => void): Promise<HistorySession[] | null> {
    if (!has('agent.listSessions') || !granted('history:read')) return null
    try {
      const result = await orca.host.call('agent.listSessions', { limit: 200 })
      return result.sessions.map((row) => ({ ...row }))
    } catch (error) {
      log(`agent.listSessions: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  return {
    status,
    async collect(now) {
      const errors: string[] = []
      const log = (message: string) => errors.push(message)
      const [list, marks, spaces, sessions] = await Promise.all([
        settle(bridge.listChats(bridge.LOCAL_HOST), { chats: [], omittedHosts: [] }, log, 'agent list'),
        readMarks(),
        workspaces(log),
        history(log)
      ])
      const journal = readJournalChats()
      if (journal === null) log(tr('Журнал чатов Orca не прочитан — закрытых чатов и времени ходов не будет'))
      const rows = list.chats.map(toLiveRow)
      const live = new Map(rows.filter((row) => row.kind === 'chat').map((row) => [row.sessionId, row]))
      const journalById = new Map((journal ?? []).map((chat) => [chat.sessionId, chat]))
      const ids = [...new Set([...live.keys(), ...journalById.keys()])]

      const details: ChatFacts[] = []
      const subagents: SubagentFacts[] = []
      const workers: WorkerEdge[] = []
      await Promise.all(
        ids.map(async (id) => {
          const row = live.get(id)
          const chat = journalById.get(id)
          // Пустой закрытый чат — не задача, читать его незачем.
          if (!row && chat && !chat.open && !chat.prompted) return
          const working = row?.state === 'working'
          const key = [chat?.updatedAt, chat?.lastTurn?.at, chat?.lastTurn?.outcome, chat?.lastPromptAt, chat?.open, row?.state, row?.title].join('|')
          let entry = cache.get(id)
          if (!entry || entry.key !== key || working) {
            const [detail, subs] = await Promise.all([
              settle(bridge.chatDetails(id), entry?.detail ?? null, log, 'chatDetails'),
              settle(bridge.chatSubagents(id), entry?.subagents ?? [], log, 'chatSubagents')
            ])
            entry = { key, detail, subagents: subs }
            cache.set(id, entry)
          }
          const facts = toChatFacts(id, entry.detail, chat, row !== undefined)
          if (facts) details.push(facts)
          for (const sub of entry.subagents) subagents.push(toSubagentFacts(id, sub))
          const dispatched = await settle(bridge.workerChats(id), [], log, 'workerChats')
          for (const worker of dispatched) {
            const edge = toWorkerEdge(id, worker)
            if (edge) workers.push(edge)
          }
        })
      )
      for (const id of cache.keys()) if (!ids.includes(id)) cache.delete(id)

      const approvals = new Map<string, Approval[]>()
      await Promise.all(
        rows
          .filter((row) => row.kind === 'chat' && (row.state === 'blocked' || row.state === 'waiting'))
          .map(async (row) => {
            const pending = await settle(bridge.pendingApprovals(row.sessionId), [], log, 'pendingApprovals')
            approvals.set(row.sessionId, pending.map(toApproval))
          })
      )
      const facts: LocalFacts = {
        host,
        now,
        rows,
        details,
        subagents,
        workers,
        marks,
        workspaces: spaces,
        history: sessions,
        approvals,
        status,
        home,
        canResume: has('agent.resume') && granted('agent:launch')
      }
      return { facts, errors: [...new Set(errors)] }
    }
  }
}

export interface ChatTexts {
  firstPrompt: string | null
  lastPrompt: string | null
  lastReply: string | null
}

/** Последнее сообщение человека и последний ответ агента из `orca agent read` (и на другом Маке). */
export function textsFromRead(raw: unknown): Pick<ChatTexts, 'lastPrompt' | 'lastReply'> {
  const top = obj(raw)
  const result = 'entries' in top ? top : obj(top.result)
  const entries = Array.isArray(result.entries) ? result.entries.map(obj) : []
  let lastPrompt: string | null = null
  let lastReply: string | null = null
  for (let index = entries.length - 1; index >= 0 && (lastPrompt === null || lastReply === null); index--) {
    const entry = entries[index]!
    if (entry.kind !== 'message') continue
    const text = str(entry.text)?.trim() || null
    if (!text) continue
    if (entry.role === 'user' && lastPrompt === null) lastPrompt = text
    if (entry.role === 'assistant' && lastReply === null) lastReply = text
  }
  return { lastPrompt, lastReply }
}

/** Тексты для экрана подробностей: первый запрос (этот Мак), последнее сообщение и ответ. */
export async function chatTexts(sessionId: string, host: bridge.Host): Promise<ChatTexts> {
  const [read, detail] = await Promise.all([
    bridge.readChat(sessionId, { host, limit: 40 }).catch(() => null),
    host.environment === null ? bridge.chatDetails(sessionId).catch(() => null) : Promise.resolve(null)
  ])
  const texts = read ? textsFromRead(read) : { lastPrompt: null, lastReply: null }
  return {
    firstPrompt: detail?.firstPrompt ?? null,
    lastPrompt: texts.lastPrompt ?? detail?.lastTurn?.prompt ?? null,
    lastReply: texts.lastReply ?? detail?.lastTurn?.reply ?? null
  }
}
