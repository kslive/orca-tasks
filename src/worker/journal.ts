// Чего нет в помощниках моста, но нужно доске: список всех чатов этого Мака (и закрытых — это
// архив), открыт ли чат (есть вкладка), начало и конец последнего хода с итогом, время последнего
// запроса и заполнение контекста. Только чтение agent-session-domain.db (node:sqlite readOnly);
// формат внутренний у Orca и может поменяться — тогда доска просто беднее, но работает.
import { orcaUserDataDir } from '../bridge/orca-bridge.ts'

export interface JournalChat {
  sessionId: string
  open: boolean
  closedAt: number | null
  createdAt: number | null
  updatedAt: number | null
  provider: string | null
  workspaceId: string | null
  /** Был ли хоть один запрос (иначе это пустой чат, а не задача). */
  prompted: boolean
  lastPromptAt: number | null
  lastPrompt: string | null
  lastTurn: { startedAt: number | null; at: number | null; state: string; outcome: string | null } | null
  context: { used: number; max: number } | null
}

type Statement = { all(...params: unknown[]): Record<string, unknown>[]; get(...params: unknown[]): Record<string, unknown> | undefined }
type Database = { prepare(sql: string): Statement; close(): void }
type SqliteModule = { DatabaseSync: new (file: string, options: { readOnly: boolean }) => Database }

function sqlite(): SqliteModule | null {
  try {
    const getter = (process as unknown as { getBuiltinModule?: (name: string) => unknown }).getBuiltinModule
    return (getter?.('node:sqlite') as SqliteModule | undefined) ?? null
  } catch {
    return null
  }
}

function json(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

function text(payload: Record<string, unknown> | null): string | null {
  const blocks = (payload?.body as { blocks?: { type?: string; text?: string }[] } | undefined)?.blocks ?? []
  const joined = blocks.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n').trim()
  return joined || null
}

/** id пользовательского сообщения Orca несёт время: `orca:<мс>-<hex>`. */
function itemTime(itemId: string, payload: Record<string, unknown> | null): number | null {
  const match = /^orca:(\d{12,14})-/.exec(itemId)
  if (match) return Number(match[1])
  return num(payload?.observedAt)
}

/** Заполнение контекста: отчёт провайдера (usedTokens) или оценка Orca (usage.*). */
export function contextOf(turnBody: Record<string, any> | null): { used: number; max: number } | null {
  const usage = turnBody?.contextUsage
  const report = usage?.used
  const max = num(usage?.window?.tokens) ?? num(report?.windowTokens)
  if (!report || !max) return null
  const reported = num(report.usedTokens)
  if (reported !== null) return { used: reported, max }
  const parts = report.usage
  if (!parts) return null
  return { used: (num(parts.inputTokens) ?? 0) + (num(parts.cacheReadInputTokens) ?? 0) + (num(parts.cacheCreationInputTokens) ?? 0), max }
}

/** Все чаты Orca этого Мака с фактами для доски; null — базу прочитать нельзя. */
export function readJournalChats(): JournalChat[] | null {
  const mod = sqlite()
  if (!mod) return null
  let db: Database | null = null
  try {
    db = new mod.DatabaseSync(`${orcaUserDataDir()}/agent-session-domain.db`, { readOnly: true })
    const tabs = new Set(db.prepare('SELECT session_id FROM agent_session_tabs').all().map((row) => String(row.session_id)))
    const epochs = new Map(db.prepare('SELECT session_id, epoch FROM journal_chat_state').all().map((row) => [String(row.session_id), str(row.epoch)]))
    const records = db
      .prepare(
        `SELECT session_id,
                json_extract(record_json, '$.createdAt') AS created_at,
                json_extract(record_json, '$.updatedAt') AS updated_at,
                json_extract(record_json, '$.provider') AS provider,
                json_extract(record_json, '$.location.workspaceId') AS workspace_id,
                json_extract(record_json, '$.lease.deathEvidence.observedAt') AS closed_at,
                json_extract(record_json, '$.lastTurn.at') AS last_turn_at
           FROM agent_session_records`
      )
      .all()
    const lastUser = db.prepare(
      `SELECT item_id, payload_json FROM journal_items
        WHERE session_id = ? AND epoch = ? AND hidden = 0 AND kind = 'message' AND message_role = 'user'
        ORDER BY ordinal DESC LIMIT 1`
    )
    const lastTurn = db.prepare(
      `SELECT payload_json FROM journal_items
        WHERE session_id = ? AND epoch = ? AND hidden = 0 AND kind = 'turn'
        ORDER BY ordinal DESC LIMIT 1`
    )
    const out: JournalChat[] = []
    for (const record of records) {
      const sessionId = String(record.session_id)
      const epoch = epochs.get(sessionId) ?? null
      const user = epoch ? lastUser.get(sessionId, epoch) : undefined
      const userPayload = json(user?.payload_json)
      const turnBody = (json(epoch ? lastTurn.get(sessionId, epoch)?.payload_json : null)?.body ?? null) as Record<string, any> | null
      const open = tabs.has(sessionId)
      out.push({
        sessionId,
        open,
        closedAt: open ? null : num(record.closed_at),
        createdAt: num(record.created_at),
        updatedAt: num(record.updated_at),
        provider: str(record.provider),
        workspaceId: str(record.workspace_id),
        prompted: user !== undefined || num(record.last_turn_at) !== null,
        lastPromptAt: user ? itemTime(String(user.item_id), userPayload) : null,
        lastPrompt: text(userPayload),
        lastTurn: turnBody
          ? {
              startedAt: num(turnBody.startedAt),
              at: num(turnBody.completedAt),
              state: str(turnBody.state) ?? 'unknown',
              outcome: str(turnBody.outcome)
            }
          : null,
        context: contextOf(turnBody)
      })
    }
    return out
  } catch {
    return null
  } finally {
    db?.close()
  }
}
