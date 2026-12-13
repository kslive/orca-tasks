import { connectWorkerLanguage } from '../shared/locale-worker.ts'
import { tr } from '../shared/i18n.ts'
// Воркер «Задач»: собирает все чаты и агентов этого Мака (и задачи других Маков), строит доску,
// отвечает панели, держит числа в строке состояния и отдаёт свой снимок другим Макам
// (tasks.snapshot). Перенос доски «Tasks» плагина Better Paseo (MIT, © 2026 ABorakati).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { installedKey } from '../installed-key.ts'
import type { OrcaWorkerApi } from 'orca/worker'
import * as bridge from '../bridge/orca-bridge.ts'
import { statusItems } from '../shared/actions.ts'
import { composeBoard } from '../shared/board.ts'
import { EMPTY_FILTERS, LANE_ORDER, type BoardFilters, type LaneId, type TaskCard, type TaskHost } from '../shared/model.ts'
import {
  ARCHIVE_PAGE,
  PANEL_ID,
  REMOTE_PLUGIN_KEY,
  type BoardView,
  type DetailView,
  type HostView,
  type RemoteSnapshot
} from '../shared/protocol.ts'
import { DEFAULT_SETTINGS, doneWindowMs, parseSettings, type TasksSettings } from '../shared/settings.ts'
import { runAction, type ActionDeps, type ActionName, type ActionRequest } from './actions.ts'
import { buildLocalCards, withoutBots } from './build.ts'
import { pollHost, type RemoteState } from './remote.ts'
import { chatTexts, createCollector, toHost, toLiveRow } from './sources.ts'

const ACTIVE_MS = 4_000
const IDLE_MS = 12_000
const REMOTE_ACTIVE_MS = 20_000
const REMOTE_IDLE_MS = 60_000
const HOSTS_MS = 5 * 60_000
/** Панель считается открытой, пока спрашивала воркер в эти мс. */
const PANEL_ALIVE_MS = 45_000
const ACTIONS: readonly ActionName[] = ['open', 'stop', 'approve', 'read', 'unread', 'archive', 'unarchive', 'rename']
const FILTERS_KEY = 'filters'

class InvalidParams extends Error {
  code = 'invalid_params'
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 200) : []
}

export function parseFilters(raw: unknown): BoardFilters {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    query: typeof row.query === 'string' ? row.query.slice(0, 200) : '',
    workspaceIds: strings(row.workspaceIds),
    providers: strings(row.providers),
    labels: [],
    hideSubtasks: false,
    hosts: strings(row.hosts)
  }
}

/** Снимок этого Мака для другого: окно истории как у того Мака, архив — не больше 300. */
export function snapshotCards(cards: readonly TaskCard[], window: TasksSettings['doneWindow'], now: number): TaskCard[] {
  const cutoff = doneWindowMs(window)
  const archived = cards
    .filter((card) => card.lane === 'archived')
    .filter((card) => cutoff === null || now - Date.parse(card.timing.archivedAt ?? card.timing.updatedAt) <= cutoff)
    .slice(0, 300)
  return [...cards.filter((card) => card.lane !== 'archived'), ...archived]
}

function orcaCliPath(): string | null {
  return bridge.orcaCli() ?? (existsSync('/Applications/Orca.app/Contents/Resources/bin/orca') ? '/Applications/Orca.app/Contents/Resources/bin/orca' : null)
}

let loopTimer: ReturnType<typeof setTimeout> | null = null
let stopped = false

export default function activate(orca: OrcaWorkerApi): void {
  stopped = false
  const home = homedir()
  let localHost: TaskHost = toHost(bridge.LOCAL_HOST)
  const collector = createCollector(orca, localHost, home)
  let localCards: TaskCard[] = []
  let localErrors: string[] = []
  let remoteHosts: TaskHost[] = []
  const remotes = new Map<string, RemoteState>()
  let settings: TasksSettings = DEFAULT_SETTINGS
  let filters: BoardFilters = { ...EMPTY_FILTERS }
  let rememberedLane: LaneId | null = null
  let version = 0
  let signature = ''
  let lastStatus = ''
  let panelSeenAt = 0
  let hostsAt = 0
  let remoteAt = 0
  let refreshing: Promise<void> | null = null
  let again = false

  const panelActive = () => Date.now() - panelSeenAt < PANEL_ALIVE_MS

  const allCards = (): TaskCard[] => [...localCards, ...[...remotes.values()].flatMap((state) => state.cards)]

  const hostViews = (): HostView[] => [
    { id: localHost.id, label: localHost.label, environment: null, local: true, status: 'ok', lastSeenAt: Date.now(), note: null, cards: localCards.length },
    ...remoteHosts.map((host): HostView => {
      const state = remotes.get(host.id)
      return {
        id: host.id,
        label: host.label,
        environment: host.environment,
        local: false,
        status: state?.status ?? 'loading',
        lastSeenAt: state?.lastSeenAt ?? null,
        note: state?.note ?? null,
        cards: state?.cards.length ?? 0
      }
    })
  ]

  const board = (archiveLimit: number) => composeBoard(allCards(), settings, filters, hostViews(), Date.now(), archiveLimit)

  const updateStatus = (): void => {
    const composed = board(0)
    const hidden = composed.hidden.needs_input + composed.hidden.running + composed.hidden.review
    const items = statusItems({ needsInput: composed.counts.needsInput, running: composed.counts.running, review: composed.counts.review }, settings.statusCount, hidden)
    const key = JSON.stringify(items)
    if (key === lastStatus) return
    lastStatus = key
    const report = (error: unknown) => {
      if ((error as { code?: string }).code !== 'rate_limited') orca.log(tr('tasks: строка состояния: {0}', describe(error)))
      lastStatus = ''
    }
    void orca.host
      .call('statusBar.update', { id: 'input', text: items.input.text || tr('Ждут'), icon: 'bell', tone: 'warning', tooltip: items.input.tooltip, visible: items.input.visible })
      .catch(report)
    void orca.host
      .call('statusBar.update', { id: 'tasks', text: items.main.text, icon: 'layers', tone: 'neutral', tooltip: items.main.tooltip, visible: true })
      .catch(report)
  }

  const publish = (force = false): void => {
    const next = JSON.stringify([allCards(), hostViews().map((host) => [host.id, host.status, host.note]), localErrors])
    if (force || next !== signature) {
      signature = next
      version += 1
      orca.panels.post('tasks.changed', { version })
    }
    updateStatus()
  }

  const refreshLocal = async (): Promise<void> => {
    const { facts, errors } = await collector.collect(Date.now())
    localCards = withoutBots(buildLocalCards(facts))
    localErrors = errors
    if (errors.length) orca.log(`tasks: ${errors.slice(0, 3).join('; ')}`)
  }

  const refreshRemotes = async (): Promise<void> => {
    const now = Date.now()
    if (now - hostsAt > HOSTS_MS || hostsAt === 0) {
      hostsAt = now
      try {
        const hosts = await bridge.listHosts()
        const local = hosts.find((host) => host.environment === null)
        if (local) localHost = { ...toHost(local) }
        remoteHosts = hosts.filter((host) => host.environment !== null).map(toHost)
        for (const id of remotes.keys()) if (!remoteHosts.some((host) => host.id === id)) remotes.delete(id)
      } catch (error) {
        orca.log(tr('tasks: список Маков не прочитан: {0}', describe(error)))
      }
    }
    await Promise.all(
      remoteHosts.map(async (host) => {
        const state = await pollHost(host, remotes.get(host.id), {
          snapshot: (env) => bridge.pluginRequest(env, REMOTE_PLUGIN_KEY, 'tasks.snapshot', { doneWindow: settings.doneWindow }, 20_000),
          listChats: async (target) => (await bridge.listChats({ id: target.id, label: target.label, environment: target.environment })).chats.map(toLiveRow),
          now: () => Date.now()
        })
        remotes.set(host.id, state)
      })
    )
    remoteAt = Date.now()
  }

  /** Одно обновление за раз; просьба во время обновления — ещё одно после него. */
  const refresh = (withRemotes = false): Promise<void> => {
    if (refreshing) {
      again = true
      return refreshing
    }
    refreshing = (async () => {
      try {
        await refreshLocal()
      } catch (error) {
        orca.log(tr('tasks: обновление не удалось: {0}', describe(error)))
      }
      const remoteDue = Date.now() - remoteAt > (panelActive() ? REMOTE_ACTIVE_MS : REMOTE_IDLE_MS)
      if (withRemotes || remoteDue) {
        try {
          await refreshRemotes()
        } catch (error) {
          orca.log(tr('tasks: другие Маки: {0}', describe(error)))
        }
      }
      publish()
    })().finally(() => {
      refreshing = null
      if (again && !stopped) {
        again = false
        void refresh()
      }
    })
    return refreshing
  }

  const loop = (): void => {
    if (stopped) return
    void refresh().finally(() => {
      if (stopped) return
      loopTimer = setTimeout(loop, panelActive() ? ACTIVE_MS : IDLE_MS)
    })
  }

  let soonTimer: ReturnType<typeof setTimeout> | null = null
  const soon = (): void => {
    if (soonTimer) return
    soonTimer = setTimeout(() => {
      soonTimer = null
      void refresh()
    }, 400)
  }

  // ── настройки и фильтры ──────────────────────────────────────────────────────────────────

  const loadSettings = async (): Promise<void> => {
    try {
      settings = parseSettings((await orca.settings.get()) as Record<string, unknown>)
    } catch (error) {
      orca.log(tr('tasks: настройки не прочитаны: {0}', describe(error)))
    }
  }
  stopLanguage = connectWorkerLanguage(orca, () => publish(true))
  orca.settings.onDidChange((event) => {
    if (event.key === 'language') return
    void loadSettings().then(() => publish(true))
  })
  const loadFilters = async (): Promise<void> => {
    try {
      filters = parseFilters(await orca.storage.get(FILTERS_KEY))
    } catch {
      filters = { ...EMPTY_FILTERS }
    }
  }

  // ── события Orca ─────────────────────────────────────────────────────────────────────────

  orca.events.on('agent.status.changed', (event) => {
    const main = event.mainAgent
    collector.status.set(event.paneKey, {
      state: main?.state ?? event.state,
      stateStartedAt: main?.stateStartedAt ?? event.receivedAt ?? null,
      terminalId: event.terminalId ?? null,
      outcome: main?.outcome ?? null
    })
    soon()
  })
  orca.events.on('workspace.changed', () => soon())

  // ── панель ───────────────────────────────────────────────────────────────────────────────

  const seen = () => {
    const wasActive = panelActive()
    panelSeenAt = Date.now()
    if (!wasActive) soon()
  }

  const findCard = (id: string): TaskCard | undefined => board(Number.MAX_SAFE_INTEGER).visible.find((card) => card.id === id) ?? allCards().find((card) => card.id === id)

  orca.panels.handle('tasks.board', (input): BoardView => {
    seen()
    const limit = Math.max(ARCHIVE_PAGE, Math.min(5000, Number((input as { archiveLimit?: unknown } | undefined)?.archiveLimit) || ARCHIVE_PAGE))
    const composed = board(limit)
    return {
      version,
      generatedAt: Date.now(),
      lanes: composed.lanes,
      counts: composed.counts,
      hidden: composed.hidden,
      hosts: hostViews(),
      facets: composed.facets,
      settings,
      filters,
      lane: rememberedLane,
      errors: localErrors,
      home
    }
  })

  orca.panels.handle('tasks.ping', () => {
    seen()
    return { ok: true }
  })

  orca.panels.handle('tasks.details', async (input): Promise<DetailView> => {
    seen()
    const id = (input as { id?: unknown } | undefined)?.id
    if (typeof id !== 'string') throw new InvalidParams(tr('Нужен id задачи'))
    const card = findCard(id)
    if (!card) throw new InvalidParams(tr('Задача не найдена — обновите доску'))
    const children = card.children.map((child) => findCard(child.id)).filter((child): child is TaskCard => child !== undefined)
    let texts: DetailView['texts'] = null
    const wantTexts = (input as { texts?: unknown } | undefined)?.texts !== false
    if (wantTexts && !card.subagent && (card.kind ?? 'chat') === 'chat') {
      const host = card.remote ? remoteHosts.find((item) => item.id === card.hostId) : bridge.LOCAL_HOST
      if (host) {
        try {
          texts = await chatTexts(card.sessionId, { id: host.id, label: host.label, environment: host.environment })
        } catch (error) {
          orca.log(tr('tasks: тексты чата не прочитаны: {0}', describe(error)))
        }
      }
    }
    return { card, children, texts }
  })

  const actionDeps: ActionDeps = {
    revealChat: (sessionId) => bridge.revealChat(sessionId),
    stopChat: (sessionId) => bridge.stopChat(sessionId),
    setChatRead: (sessionId, read) => bridge.setChatRead(sessionId, read),
    archiveChat: (sessionId) => bridge.archiveChat(sessionId),
    respondToApproval: (sessionId, requestId, response) => bridge.respondToApproval(sessionId, requestId, response),
    renameChat: (sessionId, title, host) =>
      bridge.renameChat(sessionId, title, host?.environment ? { host: { id: host.id, label: host.id, environment: host.environment } } : {}),
    focusTerminal: async (terminalId) => {
      await orca.host.call('terminal.focus', { terminalId })
    },
    resume: async (input) => {
      await orca.host.call('agent.resume', { workspaceId: input.workspaceId, agent: input.agent as never, sessionId: input.sessionId })
    },
    reload: async () => {
      await refreshLocal()
      return localCards
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    hostEnvironment: (hostId) => remoteHosts.find((host) => host.id === hostId)?.environment ?? null
  }

  orca.panels.handle('tasks.action', async (input) => {
    seen()
    const request = (input ?? {}) as Partial<ActionRequest>
    if (typeof request.id !== 'string' || !ACTIONS.includes(request.action as ActionName)) throw new InvalidParams(tr('Неверное действие'))
    const cards = board(Number.MAX_SAFE_INTEGER).visible
    const known = new Map(allCards().map((card) => [card.id, card]))
    for (const card of cards) known.set(card.id, card)
    try {
      const result = await runAction(request as ActionRequest, [...known.values()], actionDeps)
      return result
    } finally {
      void refresh()
    }
  })

  orca.panels.handle('tasks.filters.set', async (input) => {
    seen()
    filters = parseFilters((input as { filters?: unknown } | undefined)?.filters)
    try {
      await orca.storage.set(FILTERS_KEY, { query: '', workspaceIds: filters.workspaceIds, providers: filters.providers, hosts: filters.hosts ?? [] })
    } catch (error) {
      orca.log(tr('tasks: фильтры не сохранены: {0}', describe(error)))
    }
    publish(true)
    return { version }
  })

  orca.panels.handle('tasks.lane.set', (input) => {
    seen()
    const lane = (input as { lane?: unknown } | undefined)?.lane
    if (!LANE_ORDER.includes(lane as LaneId)) throw new InvalidParams(tr('Нет такой колонки'))
    rememberedLane = lane as LaneId
    return { ok: true }
  })

  // Копирование из панели, если буфер обмена в рамке недоступен.
  orca.panels.handle('tasks.copy', async (input) => {
    const text = (input as { text?: unknown } | undefined)?.text
    if (typeof text !== 'string' || text.length > 200_000) throw new InvalidParams(tr('Нечего копировать'))
    await new Promise<void>((resolve, reject) => {
      const child = execFile('/usr/bin/pbcopy', [], { timeout: 5_000 }, (error) => (error ? reject(error) : resolve()))
      child.stdin?.end(text)
    })
    return { ok: true }
  })

  // Показать в панели колонку, подробности задачи или фильтры (агенты и `orca plugin dev request`).
  orca.panels.handle('tasks.navigate', (input) => {
    const row = (input ?? {}) as { lane?: unknown; details?: unknown; screen?: unknown; expand?: unknown }
    const lane = LANE_ORDER.includes(row.lane as LaneId) ? (row.lane as LaneId) : undefined
    if (lane) rememberedLane = lane
    orca.panels.post('tasks.navigate', {
      ...(lane ? { lane } : {}),
      ...(typeof row.details === 'string' ? { details: row.details } : {}),
      ...(row.screen === 'filters' || row.screen === 'board' ? { screen: row.screen } : {}),
      ...(Array.isArray(row.expand) ? { expand: strings(row.expand) } : {})
    })
    return { ok: true }
  })

  orca.panels.handle('tasks.refresh', async () => {
    seen()
    await refresh(true)
    return { version }
  })

  // Другой Мак спрашивает задачи этого (orca plugin dev request … tasks.snapshot).
  orca.panels.handle('tasks.snapshot', async (input): Promise<RemoteSnapshot> => {
    if (localCards.length === 0) await refresh()
    const window = (input as { doneWindow?: unknown } | undefined)?.doneWindow
    const doneWindow = window === '24h' || window === '7d' || window === 'all' ? window : settings.doneWindow
    return { version: 1, generatedAt: Date.now(), cards: snapshotCards(localCards, doneWindow, Date.now()) }
  })

  orca.commands.register('open', async () => {
    const cli = orcaCliPath()
    if (!cli) {
      orca.log(tr('tasks: не нашёл CLI Orca, панель не открыть'))
      return
    }
    await new Promise<void>((resolve) => {
      execFile(cli, ['plugin', 'open', installedKey('tasks'), '--panel', PANEL_ID, '--json'], { timeout: 15_000 }, (error) => {
        if (error) orca.log(tr('tasks: панель не открылась: {0}', describe(error)))
        resolve()
      })
    })
  })

  void Promise.all([loadSettings(), loadFilters()]).then(() => {
    orca.log(tr('tasks: воркер запущен (Node {0})', process.version))
    void refresh(true).finally(() => {
      if (!stopped) loopTimer = setTimeout(loop, IDLE_MS)
    })
  })
}

let stopLanguage = () => {}
export function deactivate(): void {
  stopLanguage()
  stopped = true
  if (loopTimer) clearTimeout(loopTimer)
  loopTimer = null
}
