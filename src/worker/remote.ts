import { tr } from '../shared/i18n.ts'
// Задачи других Маков: снимок их плагина «Задачи» (tasks.snapshot через `orca plugin dev request`),
// без плагина — открытые чаты из `orca agent list`. Нет связи — остаётся последний снимок.
import type { TaskCard, TaskHost } from '../shared/model.ts'
import { type HostStatus, type RemoteSnapshot } from '../shared/protocol.ts'
import { basicRemoteCards, qualifyRemoteCards, withoutBots, type LiveRow } from './build.ts'

export interface RemoteState {
  host: TaskHost
  status: HostStatus
  lastSeenAt: number | null
  note: string | null
  cards: TaskCard[]
}

export interface RemoteDeps {
  snapshot(environment: string): Promise<unknown>
  listChats(host: TaskHost): Promise<LiveRow[]>
  now(): number
}

export function isSnapshot(value: unknown): value is RemoteSnapshot {
  const row = value as RemoteSnapshot | null
  return !!row && typeof row === 'object' && row.version === 1 && Array.isArray(row.cards)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Плагина нет на том Маке (а не связи): тогда хватит и списка открытых чатов. */
function pluginMissing(error: unknown): boolean {
  return /plugin|not.?found|unknown target|no such|не найден/i.test(message(error)) && !/timed? ?out|unreachable|ECONN|offline/i.test(message(error))
}

export async function pollHost(host: TaskHost, previous: RemoteState | undefined, deps: RemoteDeps): Promise<RemoteState> {
  const env = host.environment
  if (!env) throw new Error(tr('pollHost: это не другой Мак'))
  let snapshotError: unknown = null
  try {
    const raw = await deps.snapshot(env)
    if (isSnapshot(raw)) {
      return { host, status: 'ok', lastSeenAt: deps.now(), note: null, cards: withoutBots(qualifyRemoteCards(raw.cards, host)) }
    }
    snapshotError = new Error('plugin answered without a snapshot')
  } catch (error) {
    snapshotError = error
  }
  try {
    const rows = await deps.listChats(host)
    return {
      host,
      status: 'basic',
      lastSeenAt: deps.now(),
      note: pluginMissing(snapshotError) || !(snapshotError instanceof Error)
        ? tr('Плагин «Задачи» там не загружен — видны только открытые чаты')
        : tr('Плагин «Задачи» не ответил — видны только открытые чаты'),
      cards: withoutBots(basicRemoteCards(rows, host, deps.now()))
    }
  } catch (error) {
    return {
      host,
      status: 'offline',
      lastSeenAt: previous?.lastSeenAt ?? null,
      note: tr('Нет связи: {0}', message(error).slice(0, 140)),
      cards: previous?.cards ?? []
    }
  }
}
