// Карточки и факты для тестов.
import type { TaskCard } from '../src/shared/model.ts'
import { NO_CAPS } from '../src/shared/model.ts'
import type { LiveRow, ChatFacts, LocalFacts } from '../src/worker/build.ts'

export const NOW = Date.parse('2026-12-05T12:00:00Z')
export const ago = (ms: number) => new Date(NOW - ms).toISOString()
export const MIN = 60_000

export function card(id: string, patch: Partial<TaskCard> = {}): TaskCard {
  return {
    id,
    sessionId: id,
    hostId: 'local',
    hostLabel: 'Этот Mac',
    remote: false,
    kind: 'chat',
    paneKey: null,
    terminalId: null,
    providerSessionId: null,
    title: `Задача ${id}`,
    lane: 'done',
    status: 'done',
    provider: 'claude',
    providerLabel: 'Claude',
    providerMark: null,
    model: null,
    modelLabel: null,
    thinkingLabel: null,
    modeLabel: null,
    location: { projectId: null, projectKey: null, projectName: null, projectIcon: null, workspaceId: 'ws1', workspaceName: null, workspaceTitle: null, workspaceKind: null, branch: null, git: null, folder: null, folderName: null, cwd: '', pullRequest: null },
    labels: [],
    timing: { createdAt: ago(60 * MIN), updatedAt: ago(MIN), turnStartedAt: null, attentionAt: null, lastUserMessageAt: ago(20 * MIN), lastTurnMs: null, lastTurnEndedAt: ago(10 * MIN) },
    context: null,
    usage: null,
    error: null,
    permission: null,
    parent: null,
    children: [],
    openTab: true,
    stoppable: false,
    caps: { ...NO_CAPS, open: true },
    ...patch
  }
}

export function row(sessionId: string, patch: Partial<LiveRow> = {}): LiveRow {
  return { sessionId, kind: 'chat', agent: 'claude', state: 'done', title: `Чат ${sessionId}`, workspaceId: 'ws1', workspaceName: 'Main', paneKey: `structured-agent-session-${sessionId}:tab1`, lastAssistantMessage: null, updatedAt: NOW - MIN, ...patch }
}

export function chat(sessionId: string, patch: Partial<ChatFacts> = {}): ChatFacts {
  return {
    sessionId,
    provider: 'claude',
    model: 'claude-opus-5-5',
    effort: 'high',
    workspaceId: 'ws1',
    title: `Чат ${sessionId}`,
    createdAt: NOW - 60 * MIN,
    updatedAt: NOW - MIN,
    open: true,
    closedAt: null,
    providerSessionId: `prov-${sessionId}`,
    firstPrompt: 'Сделай задачу',
    lastPrompt: 'Сделай задачу',
    lastPromptAt: NOW - 20 * MIN,
    lastReply: 'Готово',
    lastTurn: { startedAt: NOW - 20 * MIN, at: NOW - 10 * MIN, state: 'completed', outcome: 'success' },
    context: null,
    ...patch
  }
}

export function facts(patch: Partial<LocalFacts> = {}): LocalFacts {
  return {
    host: { id: 'local', label: 'Этот Mac', environment: null },
    now: NOW,
    rows: [],
    details: [],
    subagents: [],
    workers: [],
    marks: { acknowledged: {}, manuallyUnread: {} },
    workspaces: [{ id: 'ws1', name: 'Main', project: 'orca', projectId: 'p1', path: '/Users/me/orca', branch: 'main', kind: 'worktree', unread: false, state: null }],
    history: [],
    approvals: new Map(),
    status: new Map(),
    home: '/Users/me',
    canResume: true,
    ...patch
  }
}
