import { tr, language } from '../shared/i18n.ts'
// Из фактов Orca — карточки доски. Перенос buildBaseCard и refreshFinalCard из
// client/tasks/data/index.ts Better Paseo (MIT, © 2026 ABorakati): базовая карточка по правилам
// classifyAgent, затем те же модификаторы в том же порядке, дети раньше родителя.
// Чистые функции: факты приходят снаружи (sources.ts), поэтому всё проверяется на подделках.
import { classifyOrcaChat, type OrcaChatState } from '../shared/classify.ts'
import {
  withActiveSubtasks,
  withArchived,
  withLastTurn,
  withReadMark,
  withSubagents,
  withTurnError,
  withUnreadMark,
  type ProviderSubagent,
  type TurnError,
  type TurnSpan
} from '../shared/lanes.ts'
import { NO_CAPS, type TaskCaps, type TaskCard, type TaskChild, type TaskHost, type TaskPermission } from '../shared/model.ts'

// ── входные факты ──────────────────────────────────────────────────────────────────────────

export interface LiveRow {
  sessionId: string
  kind: 'chat' | 'terminal'
  agent: string
  state: OrcaChatState
  title: string
  workspaceId: string | null
  workspaceName: string | null
  paneKey: string | null
  lastAssistantMessage: string | null
  updatedAt: number | null
}

export interface ChatFacts {
  sessionId: string
  provider: string | null
  model: string | null
  effort: string | null
  workspaceId: string | null
  title: string | null
  createdAt: number | null
  updatedAt: number | null
  open: boolean
  closedAt: number | null
  providerSessionId: string | null
  firstPrompt: string | null
  lastPrompt: string | null
  lastPromptAt: number | null
  lastReply: string | null
  lastTurn: { startedAt: number | null; at: number | null; state: string; outcome: string | null } | null
  context: { used: number; max: number } | null
}

export interface SubagentFacts {
  parentSessionId: string
  id: string
  label: string
  state: string
  agentType: string | null
  model: string | null
  tokens: number | null
  startedAt: number | null
  settledAt: number | null
  lastMessage: string | null
}

export interface WorkerEdge {
  creatorSessionId: string
  assigneeSessionId: string
  status: string
  taskTitle: string | null
}

export interface WorkspaceFacts {
  id: string
  name: string
  project: string | null
  projectId: string | null
  path: string
  branch: string | null
  kind: 'worktree' | 'folder'
  unread: boolean
  state: string | null
}

export interface StatusFacts {
  state: OrcaChatState
  stateStartedAt: number | null
  terminalId: string | null
  outcome: string | null
}

export interface Approval {
  requestId: string
  title: string
  detail?: string
  actions: { id: string; label: string; kind?: string }[]
  personOnly?: boolean
}

/** Прошлая сессия агента из agent.listSessions (история агентов Orca на этом Маке). */
export interface HistorySession {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  branch: string | null
  createdAt: number | null
  updatedAt: number
  messageCount: number
  totalTokens: number
  running: boolean
}

export interface ReadMarks {
  /** paneKey → когда Orca отметила чат просмотренным. */
  acknowledged: Record<string, number>
  /** paneKey → «оставить непрочитанным» (время). */
  manuallyUnread: Record<string, number | null>
}

export interface LocalFacts {
  host: TaskHost
  now: number
  rows: LiveRow[]
  details: ChatFacts[]
  subagents: SubagentFacts[]
  workers: WorkerEdge[]
  marks: ReadMarks | null
  /** null — список рабочих пространств не прочитан (тогда никого не архивируем по пространству). */
  workspaces: WorkspaceFacts[] | null
  /** null — история агентов не прочитана (нет history:read). */
  history: HistorySession[] | null
  approvals: Map<string, Approval[]>
  status: Map<string, StatusFacts>
  home: string
  /** Есть agent.resume и agent:launch. */
  canResume: boolean
}

// ── подписи ────────────────────────────────────────────────────────────────────────────────

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude', codex: 'Codex', omp: 'OMP', opencode: 'OpenCode', opencode2: 'OpenCode', pi: 'Pi', gemini: 'Gemini',
  copilot: 'Copilot', cursor: 'Cursor', kimi: 'Kimi', amp: 'Amp', droid: 'Droid', grok: 'Grok', qwen: 'Qwen', 'qwen-code': 'Qwen Code',
  antigravity: 'Antigravity', devin: 'Devin', hermes: 'Hermes', dsh: 'DSH', kiro: 'Kiro'
}

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? (provider ? provider[0]!.toUpperCase() + provider.slice(1) : tr('Агент'))
}

/** «claude-opus-5-5» → «Opus 5.5», «zai/glm-5.4» → «glm-5.4», «gpt-6.2-sol» как есть. */
export function modelLabel(model: string | null): string | null {
  if (!model) return null
  const tail = model.includes('/') ? model.slice(model.lastIndexOf('/') + 1) : model
  const claude = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?(?:-\d{8})?(\[1m\])?$/i.exec(tail)
  if (claude) {
    const name = claude[1]![0]!.toUpperCase() + claude[1]!.slice(1).toLowerCase()
    return `${name} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}${claude[4] ? ' 1M' : ''}`
  }
  return tail
}

const RESUMABLE = new Set([
  'claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'antigravity', 'opencode', 'opencode2', 'pi', 'mimo-code', 'droid',
  'grok', 'devin', 'omp', 'prime-agent', 'copilot', 'cursor', 'kimi', 'muse', 'zcode', 'dsh', 'jcode', 'kiro', 'hermes'
])

function iso(ms: number | null | undefined): string | null {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function oneLine(text: string | null | undefined, max = 120): string | null {
  const line = text?.replace(/\s+/g, ' ').trim()
  if (!line) return null
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function pathTail(path: string): string | null {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.at(-1) ?? null
}

/** Подзадача Orca: состояния субагента в журнале чата → статусы Paseo. */
function subagentStatus(state: string): ProviderSubagent['status'] {
  if (state === 'working' || state === 'running' || state === 'pending' || state === 'starting') return 'running'
  if (state === 'failed' || state === 'error') return 'failed'
  if (state === 'canceled' || state === 'cancelled' || state === 'interrupted' || state === 'stopped') return 'canceled'
  return 'completed'
}

export function toProviderSubagent(facts: SubagentFacts, now: number): ProviderSubagent {
  const status = subagentStatus(facts.state)
  const created = iso(facts.startedAt) ?? new Date(now).toISOString()
  return {
    id: facts.id,
    title: facts.label,
    type: facts.agentType,
    model: modelLabel(facts.model),
    tokens: facts.tokens,
    status,
    createdAt: created,
    updatedAt: iso(facts.settledAt) ?? created,
    lastMessage: facts.lastMessage
  }
}

/** Ключи отметок Orca начинаются с paneKey чата: structured-agent-session-<id>[:<вкладка>]. */
function markFor(marks: Record<string, number | null> | undefined, paneKey: string | null, sessionId: string): number | undefined {
  if (!marks) return undefined
  if (paneKey && typeof marks[paneKey] === 'number') return marks[paneKey] as number
  const prefix = `structured-agent-session-${sessionId}`
  let found: number | undefined
  for (const [key, value] of Object.entries(marks)) {
    if ((key === prefix || key.startsWith(`${prefix}:`)) && typeof value === 'number') found = Math.max(found ?? 0, value)
  }
  return found
}

function hasMark(marks: Record<string, number | null> | undefined, paneKey: string | null, sessionId: string): number | undefined {
  if (!marks) return undefined
  const prefix = `structured-agent-session-${sessionId}`
  for (const [key, value] of Object.entries(marks)) {
    if (key === paneKey || key === prefix || key.startsWith(`${prefix}:`)) return typeof value === 'number' ? value : 0
  }
  return undefined
}

// ── базовая карточка ───────────────────────────────────────────────────────────────────────

interface BaseEntry {
  card: TaskCard
  turnError?: TurnError
  turnSpan?: TurnSpan
  working: boolean
  readAt?: number
  unreadAt?: number
  archived: 'agent' | 'workspace' | null
  archivedAt: string | null
  subagents: ProviderSubagent[]
  failedAt: number
}

function permissionOf(approvals: Approval[] | undefined, asking: boolean): TaskPermission | null {
  const first = approvals?.[0]
  if (!first) {
    return asking ? { requestId: '', kind: 'other', title: tr('Ждёт ответа в чате'), summary: null, actions: [], remaining: 0 } : null
  }
  const kinds = first.actions.map((action) => action.kind ?? '')
  const question = /question|вопрос/i.test(first.title) && first.actions.length === 0
  return {
    requestId: first.requestId,
    kind: question ? 'question' : 'tool',
    title: first.title,
    summary: oneLine(first.detail ?? null, 160),
    actions: first.actions.map((action, index) => {
      const deny = /deny|reject|decline|cancel|отклон/i.test(`${action.id} ${action.label} ${kinds[index]}`)
      return { id: action.id, label: action.label, behavior: deny ? 'deny' : 'allow', variant: deny ? 'secondary' : index === 0 ? 'primary' : 'secondary' }
    }),
    remaining: Math.max(0, approvals!.length - 1),
    ...(first.personOnly ? { personOnly: true } : null)
  }
}

function baseEntry(
  sessions: Map<string, HistorySession> | null,
  sessionId: string,
  row: LiveRow | undefined,
  detail: ChatFacts | undefined,
  facts: LocalFacts,
  workspaces: Map<string, WorkspaceFacts> | null
): BaseEntry | null {
  const now = facts.now
  const live = row !== undefined
  // Закрытый чат без единого запроса — не задача: в нём ничего не делали.
  // Чат без единого запроса — не задача: в нём ничего не делали (открытый пустой чат тоже).
  if (!live && detail && !detail.lastPromptAt && !detail.lastTurn) return null
  const workspaceId = row?.workspaceId ?? detail?.workspaceId ?? null
  const workspace = workspaceId && workspaces ? workspaces.get(workspaceId) ?? null : null
  const status = row?.paneKey ? facts.status.get(row.paneKey) : undefined
  const state: OrcaChatState | null = row ? row.state : null
  const approvals = facts.approvals.get(sessionId)
  const asking = state === 'blocked' || state === 'waiting'
  const turn = detail?.lastTurn ?? null
  const turnEnd = turn?.at ?? null
  const subagents = facts.subagents.filter((sub) => sub.parentSessionId === sessionId).map((sub) => toProviderSubagent(sub, now))
  // Orca держит чат «в работе», пока идут его фоновые субагенты, хотя свой ход закончен. У Paseo
  // это закончивший родитель с идущими подзадачами (withActiveSubtasks), а не идущий ход.
  const ownTurnDone =
    live && state === 'working' && turnEnd !== null && (detail?.lastPromptAt ?? 0) <= turnEnd && subagents.some((sub) => sub.status === 'running')
  const working = live && state === 'working' && !ownTurnDone
  const paneKey = row?.paneKey ?? null

  // Отметки Orca: просмотрено (ack) и «оставить непрочитанным».
  const ackAt = markFor(facts.marks?.acknowledged, paneKey, sessionId)
  const unreadAt = hasMark(facts.marks?.manuallyUnread, paneKey, sessionId)
  let unread: boolean
  if (facts.marks && (row?.kind ?? 'chat') === 'chat') unread = turnEnd !== null && !working && turnEnd > (ackAt ?? 0) && !asking
  else unread = !working && !asking && workspace?.unread === true
  const closed = !live && detail !== undefined && !detail.open

  const classification = classifyOrcaChat({ live, state: ownTurnDone ? 'done' : state, pendingApprovals: approvals?.length ?? 0, unread, turnFailed: false, closed })
  const provider = row?.agent ?? detail?.provider ?? 'agent'
  const title = oneLine(row?.title || detail?.title || detail?.firstPrompt, 200) ?? tr('Без названия')
  const projectName = workspace?.project ?? null
  const branch = workspace?.branch ?? null
  const workspaceTitle = workspace?.name ?? row?.workspaceName ?? null
  const cwd = workspace?.path ?? ''
  const folderName = cwd ? pathTail(cwd) : null
  const branchFolder = branch?.replace(/\//g, '-') ?? null
  const folder = folderName && folderName !== projectName && folderName !== workspaceTitle && folderName !== branch && folderName !== branchFolder ? folderName : null

  const createdAt = iso(detail?.createdAt) ?? iso(row?.updatedAt) ?? new Date(now).toISOString()
  const updated = Math.max(detail?.updatedAt ?? 0, row?.updatedAt ?? 0, turnEnd ?? 0)
  const lastPromptAt = detail?.lastPromptAt ?? null
  // Начало идущего хода: событие Orca, иначе последний запрос после прошлого хода, иначе начало хода.
  let turnStartedAt: number | null = null
  if (working) {
    if (status?.state === 'working' && status.stateStartedAt) turnStartedAt = status.stateStartedAt
    else if (lastPromptAt !== null && (turnEnd === null || lastPromptAt > turnEnd)) turnStartedAt = lastPromptAt
    else if (turn && turn.at === null && turn.startedAt) turnStartedAt = turn.startedAt
  }
  const attentionAt = asking ? status?.stateStartedAt ?? row?.updatedAt ?? null : unread ? turnEnd : null

  const turnSpan = turn && turnEnd !== null ? { startedAt: turn.startedAt, endedAt: turnEnd } : undefined
  const failed = turn?.outcome === 'failure' && turnEnd !== null
  const turnError: TurnError | undefined = failed
    ? { endedAt: turnEnd!, message: oneLine(detail?.lastReply, 300) ?? tr('Ход завершился с ошибкой') }
    : undefined
  const cancelled = (turn?.outcome === 'cancellation' || turn?.outcome === 'interruption') && !working && !asking

  let archived: 'agent' | 'workspace' | null = null
  let archivedAt: string | null = null
  if (closed) {
    archived = 'agent'
    archivedAt = iso(detail?.closedAt) ?? iso(detail?.updatedAt)
  } else if (!live && workspaces && workspaceId && !workspaces.has(workspaceId)) {
    archived = 'workspace'
  }

  const effort = detail?.effort ?? null
  const kind = row?.kind ?? 'chat'
  const failedSub = subagents.filter((sub) => sub.status === 'failed').map((sub) => Date.parse(sub.updatedAt))
  const failedAt = Math.max(Number.NEGATIVE_INFINITY, failed ? turnEnd! : Number.NEGATIVE_INFINITY, ...failedSub)
  const session = detail?.providerSessionId ? sessions?.get(detail.providerSessionId) : undefined
  const stoppable = (live && state === 'working') || asking || (approvals?.length ?? 0) > 0
  const permission = classification.lane === 'needs_input' ? permissionOf(approvals, asking) : null

  const card: TaskCard = {
    id: sessionId,
    sessionId,
    hostId: facts.host.id,
    hostLabel: facts.host.label,
    remote: false,
    kind,
    paneKey,
    terminalId: status?.terminalId ?? null,
    providerSessionId: detail?.providerSessionId ?? null,
    title,
    lane: classification.lane,
    status: classification.status,
    provider,
    providerLabel: providerLabel(provider),
    providerMark: null,
    model: detail?.model ?? null,
    modelLabel: modelLabel(detail?.model ?? null),
    thinkingLabel: effort,
    modeLabel: null,
    location: {
      projectId: workspace?.projectId ?? null,
      projectKey: null,
      projectName,
      projectIcon: null,
      workspaceId,
      workspaceName: workspaceTitle && workspaceTitle !== projectName && workspaceTitle !== title && workspaceTitle !== branch && workspaceTitle !== branchFolder ? workspaceTitle : null,
      workspaceTitle,
      workspaceKind: workspace ? (workspace.kind === 'folder' ? 'directory' : 'worktree') : null,
      branch,
      git: null,
      folder,
      folderName,
      cwd,
      pullRequest: null
    },
    labels: [],
    timing: {
      createdAt,
      updatedAt: iso(updated) ?? createdAt,
      turnStartedAt: iso(turnStartedAt),
      attentionAt: iso(attentionAt),
      lastUserMessageAt: iso(lastPromptAt),
      lastTurnMs: null,
      lastTurnEndedAt: null
    },
    context: detail?.context ? { usedTokens: detail.context.used, maxTokens: detail.context.max } : null,
    usage: session
      ? { inputTokens: null, cachedInputTokens: null, outputTokens: null, totalCostUsd: null, totalTokens: session.totalTokens, messageCount: session.messageCount }
      : null,
    error: cancelled ? tr('Остановлено вручную') : null,
    ...(cancelled ? { stoppedManually: true } : null),
    permission,
    parent: null,
    children: [],
    openTab: detail?.open ?? live,
    stoppable,
    closed,
    firstPrompt: detail?.firstPrompt ? detail.firstPrompt.slice(0, 400) : null
  }
  return {
    card,
    turnError,
    turnSpan,
    working: working || asking,
    readAt: ackAt !== undefined && turnEnd !== null && ackAt >= turnEnd ? ackAt : undefined,
    unreadAt,
    archived,
    archivedAt,
    subagents,
    failedAt
  }
}

/** Что можно сделать с карточкой этого Мака; невозможное прячется. */
export function localCaps(card: TaskCard, entry: { archived: 'agent' | 'workspace' | null }, facts: Pick<LocalFacts, 'canResume'>): TaskCaps {
  if (card.subagent) return { ...NO_CAPS, open: card.archived !== 'agent' }
  const chat = card.kind !== 'terminal'
  return {
    open: chat ? entry.archived !== 'agent' : !!card.terminalId,
    stop: chat && card.stoppable,
    approve: chat && card.permission !== null && card.permission.requestId !== '',
    read: chat && entry.archived === null,
    archive: chat && entry.archived === null,
    unarchive:
      chat && entry.archived === 'agent' && facts.canResume && !!card.providerSessionId && !!card.location.workspaceId && RESUMABLE.has(card.provider),
    rename: chat && entry.archived === null
  }
}

function childRow(child: TaskCard): TaskChild {
  return {
    id: child.id,
    title: child.title,
    status: child.status,
    kind: 'agent',
    provider: child.provider,
    modelLabel: child.modelLabel,
    thinkingLabel: child.thinkingLabel,
    modeLabel: child.modeLabel,
    context: child.context,
    lane: child.lane,
    timing: child.timing,
    ...(child.waitingOnSubtasks ? { waitingOnSubtasks: true } : null)
  }
}

const compareText = (left: string, right: string) => left.localeCompare(right, language(), { numeric: true, sensitivity: 'base' })

/** Все карточки этого Мака: живые чаты и терминалы, закрытые чаты (архив), дерево оркестрации. */
export function buildLocalCards(facts: LocalFacts): TaskCard[] {
  const rows = new Map(facts.rows.map((row) => [row.sessionId, row]))
  const details = new Map(facts.details.map((detail) => [detail.sessionId, detail]))
  const workspaces = facts.workspaces ? new Map(facts.workspaces.map((workspace) => [workspace.id, workspace])) : null
  const sessions = facts.history ? new Map(facts.history.map((row) => [row.sessionId, row])) : null
  const ids = new Set([...rows.keys(), ...details.keys()])
  const entries = new Map<string, BaseEntry>()
  for (const id of ids) {
    const entry = baseEntry(sessions, id, rows.get(id), details.get(id), facts, workspaces)
    if (entry) entries.set(id, entry)
  }

  // Дерево «чат → его чаты-исполнители»; дубликаты и петли отбрасываются.
  const parentOf = new Map<string, string>()
  const childrenOf = new Map<string, string[]>()
  for (const edge of facts.workers) {
    if (!entries.has(edge.assigneeSessionId) || edge.creatorSessionId === edge.assigneeSessionId) continue
    if (parentOf.has(edge.assigneeSessionId)) continue
    parentOf.set(edge.assigneeSessionId, edge.creatorSessionId)
    const list = childrenOf.get(edge.creatorSessionId) ?? []
    list.push(edge.assigneeSessionId)
    childrenOf.set(edge.creatorSessionId, list)
  }

  const finals = new Map<string, TaskCard>()
  const visiting = new Set<string>()
  const finalCard = (id: string): TaskCard | null => {
    const done = finals.get(id)
    if (done) return done
    const entry = entries.get(id)
    if (!entry) return null
    if (visiting.has(id)) return entry.card
    visiting.add(id)
    const base = entry.card
    const parentId = parentOf.get(id) ?? null
    const parentEntry = parentId ? entries.get(parentId) : undefined
    const children = (childrenOf.get(id) ?? [])
      .map((childId) => {
        const childEntry = entries.get(childId)
        // Подзадача в архиве не висит на живом родителе, как у Paseo.
        if (!childEntry || (childEntry.archived && !entry.archived)) return null
        const child = finalCard(childId)
        return child ? childRow(child) : null
      })
      .filter((child): child is TaskChild => child !== null)
      .sort((left, right) => compareText(left.title, right.title))
    const parent = parentId
      ? {
          id: parentId,
          title: parentEntry?.card.title ?? null,
          missing: !parentEntry || parentEntry.archived !== null,
          archived: parentEntry ? parentEntry.archived !== null : null,
          ...(parentEntry?.archived ? { archivedAs: parentEntry.archived } : null)
        }
      : null
    const turned = withTurnError(base, entry.turnError)
    const next = withArchived(
      withActiveSubtasks(
        withUnreadMark(
          withReadMark(
            withSubagents(
              {
                ...turned,
                timing: withLastTurn({ ...base.timing, archivedAt: entry.archivedAt }, entry.turnSpan, entry.working),
                parent,
                children
              },
              entry.subagents
            ),
            entry.readAt,
            entry.failedAt
          ),
          entry.unreadAt,
          entry.readAt
        )
      ),
      entry.archived
    )
    if (Number.isFinite(entry.failedAt)) next.errorOccurredAt = entry.failedAt
    // Ошибка видна только в «проверить» и «готово» (у Paseo — review и done).
    if (next.error && next.lane !== 'review' && next.lane !== 'done') {
      next.error = null
      delete next.stoppedManually
    }
    next.caps = localCaps(next, entry, facts)
    visiting.delete(id)
    finals.set(id, next)
    return next
  }
  const out: TaskCard[] = []
  for (const id of entries.keys()) {
    const card = finalCard(id)
    if (card) out.push(card)
  }
  const linked = new Set(facts.details.map((detail) => detail.providerSessionId).filter((id): id is string => !!id))
  for (const session of facts.history ?? []) {
    if (session.running || linked.has(session.sessionId)) continue
    out.push(historyCard(session, facts, workspaces))
  }
  return out
}

/**
 * Прошлая сессия агента без своего чата Orca (например, агент в терминале): у Paseo это агент
 * в архиве. Можно только вернуть (agent.resume) и скопировать.
 */
export function historyCard(session: HistorySession, facts: Pick<LocalFacts, 'host' | 'now' | 'canResume'>, workspaces: Map<string, WorkspaceFacts> | null): TaskCard {
  const workspace = session.workspaceId && workspaces ? workspaces.get(session.workspaceId) ?? null : null
  const created = iso(session.createdAt) ?? iso(session.updatedAt) ?? new Date(facts.now).toISOString()
  const updated = iso(session.updatedAt) ?? created
  const projectName = workspace?.project ?? null
  const branch = workspace?.branch ?? session.branch
  const workspaceTitle = workspace?.name ?? null
  const archived: 'agent' | 'workspace' = workspaces && session.workspaceId && !workspace ? 'workspace' : 'agent'
  const resumable = facts.canResume && !!session.workspaceId && !!workspace && RESUMABLE.has(session.agent)
  return {
    id: `hist:${session.agent}:${session.sessionId}`,
    sessionId: session.sessionId,
    hostId: facts.host.id,
    hostLabel: facts.host.label,
    remote: false,
    kind: 'history',
    paneKey: null,
    terminalId: null,
    providerSessionId: session.sessionId,
    title: oneLine(session.title, 200) ?? tr('Без названия'),
    lane: 'archived',
    status: 'archived',
    provider: session.agent,
    providerLabel: providerLabel(session.agent),
    providerMark: null,
    model: null,
    modelLabel: null,
    thinkingLabel: null,
    modeLabel: null,
    location: {
      projectId: workspace?.projectId ?? null,
      projectKey: null,
      projectName,
      projectIcon: null,
      workspaceId: session.workspaceId,
      workspaceName: workspaceTitle && workspaceTitle !== projectName && workspaceTitle !== branch ? workspaceTitle : null,
      workspaceTitle,
      workspaceKind: workspace ? (workspace.kind === 'folder' ? 'directory' : 'worktree') : null,
      branch,
      git: null,
      folder: null,
      folderName: workspace?.path ? pathTail(workspace.path) : null,
      cwd: workspace?.path ?? '',
      pullRequest: null
    },
    labels: [],
    timing: {
      createdAt: created,
      updatedAt: updated,
      turnStartedAt: null,
      attentionAt: null,
      lastUserMessageAt: null,
      lastTurnMs: null,
      lastTurnEndedAt: updated,
      archivedAt: updated
    },
    context: null,
    usage: { inputTokens: null, cachedInputTokens: null, outputTokens: null, totalCostUsd: null, totalTokens: session.totalTokens, messageCount: session.messageCount },
    error: null,
    permission: null,
    parent: null,
    children: [],
    openTab: false,
    stoppable: false,
    readable: false,
    closed: true,
    archived,
    firstPrompt: null,
    caps: { ...NO_CAPS, unarchive: resumable }
  }
}

// ── чаты ботов ─────────────────────────────────────────────────────────────────────────────

/**
 * Бот Orca живёт в папке `~/.orca/bots/<бот>`, и каждый его запуск — новый чат, который Orca не
 * закрывает. Автоматические запуски не должны вытеснять рабочие чаты.
 * Поэтому чаты ботов не показываются ни с этого Мака, ни с других: снимки других Маков со старой
 * версией плагина их ещё присылают.
 */
const BOT_FOLDER = /(^|\/)\.orca\/bots(\/|$)/

export function isBotCard(card: Pick<TaskCard, 'location'>): boolean {
  const cwd = card.location?.cwd
  return typeof cwd === 'string' && BOT_FOLDER.test(cwd.replace(/\\/g, '/'))
}

export function withoutBots(cards: readonly TaskCard[]): TaskCard[] {
  return cards.filter((card) => !isBotCard(card))
}

// ── другие Маки ────────────────────────────────────────────────────────────────────────────

/** id карточки другого Мака: с его окружением, чтобы не пересекаться с этим Маком. */
export function qualifyId(environment: string, id: string): string {
  return `host:${encodeURIComponent(environment)}:${id}`
}

/** Что можно делать с карточкой другого Мака через CLI: только переименовать (и копировать в панели). */
export const REMOTE_CAPS: TaskCaps = { ...NO_CAPS, rename: true }

/** Снимок другого Мака под этот: id с хостом, его подпись, удалённые действия спрятаны. */
export function qualifyRemoteCards(cards: readonly TaskCard[], host: TaskHost): TaskCard[] {
  const env = host.environment ?? host.id
  const q = (id: string) => qualifyId(env, id)
  return cards.map((card) => ({
    ...card,
    id: q(card.id),
    hostId: host.id,
    hostLabel: host.label,
    remote: true,
    parent: card.parent ? { ...card.parent, id: q(card.parent.id) } : null,
    children: card.children.map((child) => (child.kind === 'provider' ? child : { ...child, id: q(child.id) })),
    caps: card.subagent ? NO_CAPS : { ...REMOTE_CAPS, rename: card.archived === undefined && (card.kind ?? 'chat') === 'chat' }
  }))
}

/** Карточки другого Мака без его плагина: только `orca agent list`, без истории и подзадач. */
export function basicRemoteCards(rows: readonly LiveRow[], host: TaskHost, now: number): TaskCard[] {
  const facts: LocalFacts = {
    host,
    now,
    rows: [...rows],
    details: [],
    subagents: [],
    workers: [],
    marks: null,
    workspaces: null,
    history: null,
    approvals: new Map(),
    status: new Map(),
    home: '',
    canResume: false
  }
  return qualifyRemoteCards(buildLocalCards(facts), host)
}
