// Разметка панели «Задачи» — доска Better Paseo Tasks (MIT, © 2026 ABorakati) в правой панели Orca.
// Широкая панель: колонки рядом («Ждут ответа», «Идут», «Проверить», «Готово», «Архив»), каждая —
// скруглённая полоса на шаг темнее страницы с шапкой (знак статуса, имя, число, свернуть); пустые и
// свёрнутые колонки — узкие полосы 40 px с именем сбоку; ряд листается вбок. Карточки как у Paseo:
// мета-строка, знак и название, «таблетки», таймер, кнопки по наведению, блоки запроса, ошибки и
// подзадач. Узкая панель (< 420 px) — вкладки колонок и одна колонка под ними, как телефон Paseo.
// Подэкраны «Подробности» и «Фильтры» с «‹ Задачи». Никаких style-атрибутов: ширину колонок ставит
// main.ts через CSSOM (geometry.ts), меню — тоже.
import {
  activeStopChildren,
  defaultLane,
  detailHero,
  detailSections,
  moreRequestsText,
  permissionButtons,
  stopConfirmText,
  type DetailSection
} from '../shared/actions.ts'
import { cardStart, cardTimer, cardWaitLength, timerHint, waitedLabel } from '../shared/card-time.ts'
import { contextRatio, contextTone, formatCardError, formatFullStamp, formatTokenTotal, formatTokens, plural, since, tildePath } from '../shared/format.ts'
import { boardLaneOrder, isHistoryLane, LANE_STATUS, opensInOrca, turnRunning, type LaneId, type StatusKind, type TaskCard, type TaskChild } from '../shared/model.ts'
import type { BoardView, DetailView, Facet, HostView } from '../shared/protocol.ts'
import { CARD_FIELDS, DEFAULT_SETTINGS, type CardField, type Density, type DoneWindow, type TasksSettings } from '../shared/settings.ts'
import { boardMode, fitLanes, type BoardMode } from './geometry.ts'
import { svg, type IconName } from './icons.ts'
import { bar, chip, data, empty, esc, groupHeader, ico, minutes, row, sk, spinner, srOnly, subhead, type Data, type Tone } from './ui/orca-ui.ts'

export { esc }

// ── модель вида ───────────────────────────────────────────────────────────────────────────

export type Screen = 'board' | 'details' | 'filters'

export interface StopArm {
  id: string
  withChildren: boolean
  until: number
}

export interface Notice {
  text: string
  tone: 'ok' | 'error'
  id?: string
}

export interface Model {
  now: number
  /** Ширина панели, px (0 — ещё не измерена: рисуем колонки). Не влезает одна колонка с полосами — вкладки. */
  width: number
  board: BoardView | null
  loading: boolean
  error: string | null
  screen: Screen
  direction: 'none' | 'fwd' | 'back'
  /** Колонка на вкладках узкой панели; на широкой — к ней листают и её разворачивают (tasks.navigate). */
  lane: LaneId
  /** Задачи, у которых раскрыты все подзадачи («ещё N»). */
  expanded: Set<string>
  /** Колонки, развёрнутые руками: «Готово», «Архив» и пустые иначе свёрнуты (помнятся в хранилище). */
  groups: Set<LaneId>
  /** Колонки с задачами, свёрнутые руками в полосу (помнятся в хранилище). */
  folded: Set<LaneId>
  /**
   * Колонка, развёрнутая руками последней (только в памяти): в узкой панели место достаётся ей,
   * остальные сворачиваются в полосы.
   */
  lastOpened?: LaneId | null
  /** Поле поиска в строке фильтров. */
  search: boolean
  /** Открытое меню: id задачи («⋯») или «f:provider», «f:workspace», «f:host» (фильтры). */
  menu: string | null
  stopArm: StopArm | null
  busy: Map<string, string>
  notice: Notice | null
  detailId: string | null
  detail: DetailView | null
  detailLoading: boolean
  detailError: string | null
  renaming: boolean
  unfolded: Set<string>
  archiveLimit: number
  showErrors: boolean
  /** Настройки вида для меню «Вид» (прочитаны из настроек Orca); пока не прочитаны — board.settings. */
  view?: TasksSettings | null
  /** Меню «Вид» записывает настройки: в его шапке крутится знак. */
  viewPending?: boolean
}

export type Part = { key: string; className?: string; html: string } | { key: string; className?: string; children: Part[] }

// ── подписи ───────────────────────────────────────────────────────────────────────────────

export const LANE_TITLES: Record<LaneId, string> = {
  needs_input: 'Ждут ответа',
  running: 'Идут',
  review: 'Проверить',
  done: 'Готово',
  archived: 'Архив'
}

/** Разделы, которые всегда раскрыты, и свёрнутые группы истории. */
export const ACTIVE_LANES: readonly LaneId[] = ['needs_input', 'running', 'review']
export const HISTORY_LANES: readonly LaneId[] = ['done', 'archived']

/** Пустая развёрнутая колонка: знак, строка и подсказка, как BoardEmptyState у Paseo. */
const LANE_EMPTY: Record<LaneId, { icon: IconName; title: string; hint: string }> = {
  needs_input: { icon: 'check', title: 'Никто не ждёт ответа', hint: 'Сюда попадают задачи, которым нужно разрешение или ответ.' },
  running: { icon: 'circleDashed', title: 'Сейчас ничего не идёт', hint: 'Новые чаты агентов появятся здесь сами.' },
  review: { icon: 'inbox', title: 'Проверять нечего', hint: 'Сюда попадают законченные ходы, которые вы ещё не смотрели.' },
  done: { icon: 'archive', title: 'Готовых задач в окне нет.', hint: 'Окно «Готово» меняется в меню «Вид».' },
  archived: { icon: 'archive', title: 'Архив пуст.', hint: 'Сюда попадают задачи, убранные в архив.' }
}

/** Окно «Готово» в шапке колонок истории, как у Paseo. */
const WINDOW_LABEL: Record<DoneWindow, string> = { '24h': '24 ч', '7d': '7 дн', all: 'всё время' }

const STATUS_TEXT: Record<StatusKind, string> = {
  needs_input: 'Ждёт ответа',
  running: 'В работе',
  unread: 'Не прочитано',
  failed: 'С ошибкой',
  done: 'Готово',
  archived: 'В архиве'
}

const DOT = ' · '
const join = (parts: (string | null | undefined | false)[]): string => parts.filter(Boolean).join(DOT)

/** Знак статуса доски в строке набора (подробности, подзадачи): без рамки, цвет только у знака. */
function statusIco(status: StatusKind, opts: { slow?: boolean } = {}): string {
  return ico(statusMark(status, opts), undefined, true)
}

/** Значок без рамки для служебных строк (Мак без связи, «скрыто фильтрами», загрузка). */
const glyph = (inner: string, tone?: Tone): string => ico(inner, tone, true)

/**
 * Знак статуса доски Paseo (cards/status-icon.tsx): идёт — синее кольцо с точкой и бегущей четвертью,
 * ждёт ответа — пустое янтарное кольцо, проверить — зелёная точка, ошибка — красная точка, готово —
 * зелёная галочка в круге, архив — коробка, остановлено — серый круг с квадратом.
 */
export function statusMark(kind: StatusKind | 'stopped', opts: { slow?: boolean; size?: 'sm' } = {}): string {
  const label = kind === 'stopped' ? 'Остановлено' : STATUS_TEXT[kind]
  const cls = `st st-${kind}${opts.slow ? ' slow' : ''}${opts.size ? ` ${opts.size}` : ''}`
  const inner =
    kind === 'done' ? svg('checkDraw') : kind === 'archived' ? svg('archive') : kind === 'running' ? '<i></i>' : kind === 'stopped' ? '<i></i>' : ''
  return `<span class="${cls}" role="img" aria-label="${esc(opts.slow ? 'Ждёт подзадачи' : label)}">${inner}</span>`
}

// ── время ─────────────────────────────────────────────────────────────────────────────────

type Timeable = Parameters<typeof cardTimer>[0]

/**
 * Время задачи. meta — серое время в строке: «12 мин» у идущей, «4 мин» у ждущей, «5 мин назад» у
 * закончившей; short — то же без «назад» (вложенные строки, полное время в подсказке); full — полный
 * таймер подробностей («12 мин 30 с», «~8 мин · 5 мин назад»).
 */
export function timerText(card: Timeable, now: number, mode: 'meta' | 'short' | 'full' = 'meta'): string {
  if (mode === 'full') return cardTimer(card, now)?.text ?? ''
  // «05.12 22:32» (не сегодня) → «05.12»: узкой вложенной строке хватает даты.
  if (mode === 'short') return timerText(card, now).replace(/ назад$/, '').replace(/^(\d\d\.\d\d(?:\.\d{4})?) \d\d:\d\d$/, '$1')
  if (card.lane === 'needs_input') return cardWaitLength(card, now)
  if (turnRunning(card)) {
    const ran = since(card.timing.turnStartedAt, now)
    return ran === null ? 'запуск' : minutes(ran / 60_000)
  }
  const timer = cardTimer(card, now, true)
  if (!timer) return ''
  // «~2 мин · 55 мин назад» → «55 мин назад»; у ждущей подзадачи — время их работы.
  const last = timer.text.split(' · ').at(-1)!
  return /\d+ с$/.test(last) && !/назад/.test(last) ? last.replace(/ \d+ с$/, '').replace(/^(\d+) с$/, '<1 мин') : last
}

function timeSpan(card: TaskCard | (TaskChild & { id: string }), now: number, target: string, mode: 'meta' | 'short' = 'meta'): string {
  if (!card.timing || !card.lane) return ''
  const timed = card as Timeable
  const text = timerText(timed, now, mode)
  if (!text) return ''
  const hint = timerHint(timed, now) ?? (mode === 'short' ? timerText(timed, now) : null)
  return `<span data-timer="${esc(target)}"${mode === 'short' ? ' data-mode="short"' : ''}${hint ? ` title="${esc(hint)}"` : ''}>${esc(text)}</span>`
}

// ── кнопки ────────────────────────────────────────────────────────────────────────────────

function iconBtn(name: IconName, title: string, attrs: Data, extra = ''): string {
  return `<button type="button" class="icon-btn${extra ? ` ${extra}` : ''}"${data(attrs)} title="${esc(title)}" aria-label="${esc(title)}">${svg(name)}</button>`
}

function btn(label: string, attrs: Data, opts: { cls?: string; iconName?: IconName; busy?: boolean; title?: string } = {}): string {
  const lead = opts.busy ? spinner() : opts.iconName ? svg(opts.iconName) : ''
  return `<button type="button" class="btn${opts.cls ? ` ${opts.cls}` : ''}"${data(attrs)}${opts.title ? ` title="${esc(opts.title)}"` : ''}${
    opts.busy ? ' aria-busy="true" disabled' : ''
  }>${lead}<span>${esc(label)}</span></button>`
}

/** Кнопка карточки Paseo: 28 px, тонкая обводка, подпись 12 px; на узкой карточке остаётся значок. */
function cardBtn(label: string, attrs: Data, opts: { look?: 'plain' | 'primary' | 'danger' | 'armed'; iconName?: IconName; arrow?: boolean; busy?: boolean; title?: string } = {}): string {
  const lead = opts.busy ? spinner() : opts.iconName ? svg(opts.iconName) : ''
  const tail = opts.arrow ? svg('arrowUpRight') : ''
  const title = opts.title ?? label
  return `<button type="button" class="cbtn ${opts.look ?? 'plain'}"${data(attrs)} title="${esc(title)}" aria-label="${esc(title)}"${opts.busy ? ' aria-busy="true" disabled' : ''}>${lead}<span class="lbl">${esc(label)}</span>${tail}</button>`
}

function armedFor(card: TaskCard, model: Model, withChildren: boolean): boolean {
  const arm = model.stopArm
  return !!arm && arm.id === card.id && arm.withChildren === withChildren && arm.until > model.now
}

function openLabel(card: TaskCard): string {
  return card.subagent ? 'Открыть чат родителя' : card.kind === 'terminal' ? 'Открыть терминал' : 'Открыть чат'
}

function menuHtml(card: TaskCard, model: Model, inDetails = false): string {
  if (model.menu !== card.id) return ''
  const caps = card.caps
  const id = card.id
  const items: string[] = []
  const item = (label: string, attrs: Data, name: IconName, cls = '', title = '') =>
    `<button type="button" role="menuitem" class="m-item${cls ? ` ${cls}` : ''}"${data(attrs)}${title ? ` title="${esc(title)}"` : ''}>${svg(name)}<span>${esc(label)}</span></button>`
  if (!inDetails) items.push(item('Подробности', { details: id }, 'info'))
  if (caps?.open && card.lane !== 'needs_input' && !inDetails) items.push(item(openLabel(card), { act: 'open', id }, 'open'))
  if (caps?.read && card.lane === 'review' && card.readable && !inDetails) items.push(item('Прочитано', { act: 'read', id }, 'mailOpen'))
  if (caps?.read && card.lane === 'done') items.push(item('Оставить непрочитанным', { act: 'unread', id }, 'mail'))
  if (caps?.rename && !inDetails) items.push(item('Переименовать', { rename: id }, 'edit'))
  items.push(item('Копировать название', { copy: 'title', id }, 'copy'))
  items.push(item('Копировать ID', { copy: 'id', id }, 'copy'))
  const stops: string[] = []
  if (caps?.stop && card.stoppable && !inDetails) {
    const armed = armedFor(card, model, false)
    const text = stopConfirmText({ self: true, children: 0 })
    stops.push(item(armed ? text.confirm : 'Стоп', { act: 'stop', id }, 'stop', armed ? 'danger armed' : 'danger', armed ? text.title : 'Остановить ход агента (нажать ещё раз, чтобы подтвердить)'))
  }
  const kids = activeStopChildren(card).length
  if (caps?.stop && kids > 0 && (card.stoppable || !inDetails)) {
    const armed = armedFor(card, model, true)
    const text = stopConfirmText({ self: card.stoppable, children: kids })
    stops.push(item(armed ? text.confirm : `Стоп с подзадачами (${kids})`, { act: 'stop', children: '1', id }, 'stop', armed ? 'danger armed' : 'danger', text.title))
  }
  const archive: string[] = []
  if (caps?.archive) {
    if (!inDetails) archive.push(item('В архив', { act: 'archive', scope: 'self', id }, 'archive'))
    if (card.children.some((child) => child.kind !== 'provider')) archive.push(item('В архив с подзадачами', { act: 'archive', scope: 'tree', id }, 'archive'))
  }
  if (caps?.unarchive && !inDetails) archive.push(item('Вернуть из архива', { act: 'unarchive', id }, 'restore'))
  const groups = [items, archive, stops].filter((group) => group.length).map((group) => group.join(''))
  // На доске меню всплывает поверх колонок (main.ts ставит его у кнопки «⋯»), в подробностях — под кнопками.
  return `<div class="menu${inDetails ? '' : ' float'}" role="menu"${inDetails ? '' : ` data-anchor="${esc(id)}" data-align="end"`}>${groups.join('<div class="m-sep"></div>')}</div>`
}

function permissionButtonsHtml(card: TaskCard, model: Model, inCard = false): string {
  const permission = card.permission
  if (!permission || card.lane !== 'needs_input') return ''
  const busy = model.busy.get(card.id) === 'approve'
  const canAnswer = card.caps?.approve === true
  const canOpen = card.caps?.open === true
  const shown = permissionButtons(permission).filter((button) => (button.kind === 'open' ? canOpen : canAnswer))
  const more = moreRequestsText(permission)
  if (!shown.length && !more) return ''
  if (inCard) {
    const buttons = shown.map((button) =>
      button.kind === 'open'
        ? cardBtn(button.label, { act: 'open', id: card.id }, { look: 'primary', arrow: true, title: permission.personOnly ? 'Ответить можно только в самом чате' : 'Ответить в чате' })
        : cardBtn(button.label, { act: 'approve', id: card.id, button: button.key }, { look: button.variant === 'primary' ? 'primary' : button.variant === 'danger' ? 'danger' : 'plain', busy })
    )
    return `<div class="c-answers">${buttons.join('')}${more ? `<span class="more">${esc(more)}</span>` : ''}</div>`
  }
  const buttons = shown.map((button) =>
    button.kind === 'open'
      ? btn(button.label, { act: 'open', id: card.id }, { cls: 'primary', title: permission.personOnly ? 'Ответить можно только в самом чате' : 'Ответить в чате' })
      : btn(button.label, { act: 'approve', id: card.id, button: button.key }, { cls: button.variant === 'primary' ? 'primary' : button.variant === 'danger' ? 'danger' : '', busy })
  )
  return `<div class="btns in">${buttons.join('')}${more ? `<span class="more">${esc(more)}</span>` : ''}</div>`
}

// ── подзадачи ─────────────────────────────────────────────────────────────────────────────

const CHILD_ORDER: Record<StatusKind, number> = { needs_input: 0, running: 1, failed: 2, unread: 3, done: 4, archived: 5 }
/** Свежие подзадачи выше: в одной группе статуса — по времени последнего хода, новые первыми. */
const childRecency = (child: TaskChild): number => Date.parse(child.timing?.lastTurnEndedAt ?? child.timing?.updatedAt ?? '') || 0
const childCompare = (a: TaskChild, b: TaskChild): number => CHILD_ORDER[a.status] - CHILD_ORDER[b.status] || childRecency(b) - childRecency(a)
/** Сколько подзадач видно сразу; остальные под «ещё N». */
export const CHILDREN_SHOWN = 5

function childTarget(parent: TaskCard, child: TaskChild): string {
  return child.kind === 'provider' ? `${parent.id}~${child.id}` : child.id
}

function childRow(parent: TaskCard, child: TaskChild, model: Model, withLine = false): string {
  const target = childTarget(parent, child)
  const line = withLine ? (child.kind === 'provider' ? join(['субагент', child.subtitle ?? null]) : join([child.modelLabel ?? null, child.thinkingLabel ?? null])) : ''
  return row({
    icon: statusIco(child.status, { slow: child.waitingOnSubtasks }),
    name: child.title,
    line: line || undefined,
    metaHtml: timeSpan({ ...child, id: target }, model.now, target, withLine ? 'meta' : 'short') || undefined,
    act: { details: target },
    chevron: withLine,
    title: child.kind === 'provider' ? `Субагент${child.subtitle ? `: ${child.subtitle}` : ''}` : undefined
  })
}

/** Строка подзадачи в карточке (subtask-row.tsx): знак в ячейке 18, название 12 px, время справа. */
function subRow(parent: TaskCard, child: TaskChild, model: Model): string {
  const target = childTarget(parent, child)
  const time = timeSpan({ ...child, id: target }, model.now, target, 'short')
  const title = child.kind === 'provider' ? `Субагент${child.subtitle ? `: ${child.subtitle}` : ''}` : child.title
  return `<button type="button" class="sub-row${child.status === 'done' ? ' done' : ''}${child.kind === 'provider' ? ' provider' : ''}" data-details="${esc(target)}" title="${esc(title)}"><span class="sub-st">${statusMark(
    child.status,
    { slow: child.waitingOnSubtasks, size: 'sm' }
  )}</span><span class="sub-t">${esc(child.title)}</span>${time ? `<span class="sub-time">${time}</span>` : ''}</button>`
}

function subtasksBlock(card: TaskCard, model: Model): string {
  if (!model.board!.settings.card.subtasks || card.children.length === 0) return ''
  const sorted = [...card.children].sort(childCompare)
  const all = model.expanded.has(card.id)
  const shown = all ? sorted : sorted.slice(0, CHILDREN_SHOWN)
  const rest = sorted.slice(shown.length)
  let more = ''
  if (rest.length) {
    const done = rest.every((child) => child.status === 'done')
    more = `ещё ${rest.length}${done ? ` ${plural(rest.length, 'готова', 'готовы', 'готовы')}` : ''}`
  } else if (all && sorted.length > CHILDREN_SHOWN) more = 'свернуть'
  const moreRow = more
    ? `<button type="button" class="sub-more" data-expand="${esc(card.id)}" aria-expanded="${all}"><span class="sub-st${all ? ' up' : ''}">${svg('down')}</span><span>${esc(more)}</span></button>`
    : ''
  return `<div class="c-block c-subs">${shown.map((child) => subRow(card, child, model)).join('')}${moreRow}</div>`
}

// ── карточка ──────────────────────────────────────────────────────────────────────────────

const SEP = '<span class="msep">›</span>'

/** Мета-строка Paseo: «Мак › проект › пространство › ↰ родитель», серым, одна строка. */
function metaRow(card: TaskCard, fields: BoardView['settings']['card']): string {
  const loc = card.location
  const parts: string[] = []
  if (card.remote) parts.push(`<span class="host">${svg('laptop')}${esc(card.hostLabel ?? 'другой Мак')}</span>`)
  if (fields.project && loc.projectName) parts.push(`<span>${esc(loc.projectName)}</span>`)
  if (fields.workspace && loc.workspaceName) parts.push(`<span>${esc(loc.workspaceName)}</span>`)
  if (card.parent && !card.subagent) parts.push(`<span class="parent" title="Подзадача «${esc(card.parent.title ?? 'задачи')}»">${svg('cornerLeftUp')}${esc(card.parent.title ?? 'задача')}</span>`)
  return parts.length ? `<div class="c-meta">${parts.join(SEP)}</div>` : ''
}

/** «Таблетки» Paseo: агент и модель с усилиями, субагент, терминал, ветка, переполненный контекст. */
function pillsRow(card: TaskCard, fields: BoardView['settings']['card']): string {
  const pills: string[] = []
  if (card.subagent) {
    pills.push(`<span class="pl" title="${esc(card.subagent.subtitle ?? '')}">${svg('bot')}<span>${esc(join(['субагент', card.subagent.type ?? card.subagent.subtitle ?? card.providerLabel]))}</span></span>`)
  } else {
    const model = card.modelLabel ? `<span class="pl-m">${esc(card.modelLabel)}</span>` : ''
    const effort = fields.thinking && card.thinkingLabel ? `<span class="pl-dot">·</span>${svg('brain')}<span class="pl-m">${esc(card.thinkingLabel)}</span>` : ''
    pills.push(`<span class="pl agent"><b>${esc(card.providerLabel)}</b>${model}${effort}</span>`)
  }
  if (card.kind === 'terminal') pills.push(`<span class="pl" title="Агент в терминале">${svg('terminal')}<span>терминал</span></span>`)
  if (card.kind === 'history') pills.push(`<span class="pl" title="Прошлая сессия из истории агента">${svg('clock')}<span>история</span></span>`)
  if (fields.branch && card.location.branch) pills.push(`<span class="pl branch" title="${esc(card.location.branch)}">${svg('branch')}<span class="mono">${esc(card.location.branch)}</span></span>`)
  const ratio = contextRatio(card.context)
  if (fields.context && ratio !== null && turnRunning(card) && ratio > 0.8) {
    const tone = contextTone(ratio) === 'danger' ? 'danger' : 'warning'
    pills.push(`<span class="pl ${tone}" title="Контекст заполнен на ${Math.round(ratio * 100)}%">${svg('gauge')}<span>контекст ${Math.round(ratio * 100)}%</span></span>`)
  }
  return `<div class="c-pills">${pills.join('')}</div>`
}

/** Таймер в подвале: синим у идущего хода, янтарным у ждущей, серым у закончившей. */
function footTimer(card: TaskCard, model: Model): string {
  const busy = model.busy.get(card.id)
  if (busy && busy !== 'open' && busy !== 'approve') return `<span class="timer">${spinner()}</span>`
  const time = timeSpan(card, model.now, card.id)
  if (!time) return ''
  const live = turnRunning(card) || card.waitingOnSubtasks === true
  // Живой таймер — «таблетка» в цвете статуса: идёт ход (песочные часы переворачиваются) или ждёт ответа.
  const tone = card.lane === 'needs_input' ? ' t-warning chip-t' : live ? ' t-accent chip-t live' : ''
  const lead = card.lane === 'needs_input' ? svg('clock') : live ? svg('hourglass') : ''
  return `<span class="timer${tone}">${lead}${time}</span>`
}

/** Кнопки подвала по наведению (как у Paseo): Стоп / Прочитано / В архив / Вернуть, «Открыть ↗», «⋯». */
function footActions(card: TaskCard, model: Model): string {
  const caps = card.caps
  const id = card.id
  const busy = model.busy.get(id)
  const out: string[] = []
  const permissionOpens = card.lane === 'needs_input' && card.permission !== null
  if (caps?.stop && card.stoppable) {
    const armed = armedFor(card, model, false)
    const text = stopConfirmText({ self: true, children: 0 })
    out.push(
      cardBtn(armed ? text.confirm : 'Стоп', { act: 'stop', id }, { look: armed ? 'armed' : 'plain', iconName: 'stop', busy: busy === 'stop', title: armed ? text.title : 'Остановить ход агента (нажать ещё раз, чтобы подтвердить)' })
    )
  } else if (caps?.read && card.lane === 'review' && card.readable) out.push(cardBtn('Прочитано', { act: 'read', id }, { iconName: 'mailOpen', busy: busy === 'read' }))
  else if (caps?.archive && card.lane === 'done') out.push(cardBtn('В архив', { act: 'archive', scope: 'self', id }, { iconName: 'archive', busy: busy === 'archive' }))
  if (caps?.unarchive) out.push(cardBtn('Вернуть', { act: 'unarchive', id }, { iconName: 'restore', busy: busy === 'unarchive', title: 'Вернуть из архива: открыть сессию заново' }))
  if (caps?.open && !permissionOpens && opensInOrca(card)) out.push(cardBtn('Открыть', { act: 'open', id }, { arrow: true, busy: busy === 'open', title: openLabel(card) }))
  const menuOpen = model.menu === id
  out.push(
    `<button type="button" class="cbtn plain sq${menuOpen ? ' on' : ''}" data-menu="${esc(id)}" title="Ещё" aria-label="Ещё" aria-haspopup="menu" aria-expanded="${menuOpen}">${svg('more')}</button>`
  )
  return `<span class="c-acts">${out.join('')}</span>`
}

/** Блок запроса: подпись-разделитель, команда моноширинным, кнопки ответа. */
function permissionBlock(card: TaskCard, model: Model): string {
  const p = card.permission
  if (!p || card.lane !== 'needs_input') return ''
  const what = p.summary ? `<div class="c-cmd mono">${esc(p.summary)}</div>` : p.personOnly ? '<div class="c-note">Ответить можно только в самом чате</div>' : ''
  return `<div class="c-block c-ask"><div class="c-div">${esc(p.title)}</div>${what}${permissionButtonsHtml(card, model, true)}</div>`
}

function errorBlock(card: TaskCard): string {
  if (!card.error || card.lane === 'needs_input') return ''
  const text = formatCardError(card.error, card.provider)
  if (card.stoppedManually) return `<div class="c-block c-err muted">Остановлено: ${esc(text)}</div>`
  return `<div class="c-block c-err" title="${esc(card.error)}">${esc(text)}</div>`
}

/** Карточка задачи — карточка доски Paseo (task-card.tsx), клик открывает подробности. */
export function renderCard(card: TaskCard, model: Model): string {
  const fields = model.board!.settings.card
  const status = card.stoppedManually && card.lane !== 'running' ? 'stopped' : card.status
  const failed = !!card.error && !card.stoppedManually && card.lane !== 'needs_input'
  const armed = model.stopArm?.id === card.id && model.stopArm.until > model.now
  const classes = ['tcard', failed && 'failed', card.subagent && 'sub', model.menu === card.id && 'menu-open', armed && 'armed', card.lane === 'archived' && 'archived'].filter(Boolean).join(' ')
  const title = card.error ? formatCardError(card.error, card.provider) : card.parent && !card.subagent ? `Подзадача «${card.parent.title ?? 'задачи'}»` : card.title
  return `<div class="${classes}" role="button" tabindex="0" data-details="${esc(card.id)}" title="${esc(title)}">${metaRow(card, fields)}<div class="c-title">${statusMark(status, {
    slow: card.waitingOnSubtasks
  })}<span class="t">${esc(card.title)}</span></div>${pillsRow(card, fields)}<div class="c-foot">${footTimer(card, model)}${footActions(card, model)}</div>${permissionBlock(card, model)}${errorBlock(card)}${subtasksBlock(
    card,
    model
  )}</div>`
}

// ── доска ─────────────────────────────────────────────────────────────────────────────────

function activeFilterCount(board: BoardView): number {
  return board.filters.workspaceIds.length + board.filters.providers.length + (board.filters.hosts ?? []).length
}

function hostScope(board: BoardView): string {
  if (board.hosts.length < 2) return 'Этот Мак'
  const selected = board.filters.hosts ?? []
  if (selected.length === 1) return board.hosts.find((host) => host.id === selected[0])?.label ?? 'Один Мак'
  if (selected.length > 1) return `${selected.length} ${plural(selected.length, 'Мак', 'Мака', 'Маков')}`
  return 'Все Маки'
}

/** Маки без связи или без плагина: строка над доской, чтобы доска не врала молча. */
function hostIssues(board: BoardView): string {
  if (board.hosts.length < 2) return ''
  const bad = board.hosts.filter((host: HostView) => host.status === 'offline' || host.status === 'basic' || host.status === 'loading')
  return bad
    .map((host) =>
      row({
        icon: host.status === 'loading' ? glyph(spinner()) : glyph(svg(host.status === 'offline' ? 'wifiOff' : 'laptop'), host.status === 'offline' ? 'danger' : 'warning'),
        name: host.label,
        lineHtml:
          host.status === 'offline'
            ? `<span class="t-danger">нет связи</span>${host.note ? `${DOT}${esc(host.note)}` : ''}`
            : host.status === 'basic'
              ? `<span class="t-warning">без плагина</span>${DOT}${esc(host.note ?? 'видны только открытые чаты')}`
              : 'загружаю задачи…',
        meta: host.cards ? `${host.cards}` : undefined
      })
    )
    .join('')
}

/** Колонки доски по порядку: «Архив» — если он включён в настройках. */
export function boardLanes(board: BoardView): LaneId[] {
  return [...boardLaneOrder(board.settings.showArchived)]
}

function laneCount(board: BoardView, lane: LaneId): number {
  return isHistoryLane(lane) ? board.lanes[lane].total : board.lanes[lane].cards.length
}

/**
 * Свёрнута ли колонка в полосу. Руками свёрнутая — да, руками развёрнутая — нет; иначе свёрнуты
 * «Готово», «Архив» и пустые колонки: в боковой панели место отдаётся колонкам с задачами.
 */
export function laneCollapsed(board: BoardView, lane: LaneId, model: Pick<Model, 'groups' | 'folded'>): boolean {
  if (model.folded.has(lane)) return true
  if (model.groups.has(lane)) return false
  return isHistoryLane(lane) || laneCount(board, lane) === 0
}

/**
 * Какие колонки доска показывает свёрнутыми: выбор пользователя, а что не влезает рядом — в полосу,
 * чтобы ряд не листался вбок. Место раньше всех получает колонка, развёрнутая руками последней,
 * потом колонки с задачами по порядку доски («Ждут ответа» первой), потом остальные развёрнутые руками.
 */
export function shownCollapsed(board: BoardView, model: Pick<Model, 'groups' | 'folded' | 'width' | 'lastOpened'>): boolean[] {
  const lanes = boardLanes(board)
  const order: number[] = []
  const add = (index: number): void => {
    if (index >= 0 && !order.includes(index)) order.push(index)
  }
  if (model.lastOpened) add(lanes.indexOf(model.lastOpened))
  const byRule = { groups: new Set<LaneId>(), folded: new Set<LaneId>() }
  lanes.forEach((lane, index) => {
    if (!laneCollapsed(board, lane, byRule)) add(index)
  })
  for (const lane of [...model.groups].reverse()) add(lanes.indexOf(lane))
  lanes.forEach((_, index) => add(index))
  return fitLanes(model.width, lanes.map((lane) => laneCollapsed(board, lane, model)), order)
}

/** Колонки рядом или вкладки: вкладки, только когда не влезает даже одна колонка с полосами. */
export function viewMode(model: Pick<Model, 'width' | 'board'>): BoardMode {
  return boardMode(model.width, model.board ? boardLanes(model.board).length : 0)
}

/** Колонка на вкладках узкой панели: выбранная, если она есть на доске. */
export function tabLane(board: BoardView, model: Pick<Model, 'lane'>): LaneId {
  const lanes = boardLanes(board)
  return lanes.includes(model.lane) ? model.lane : defaultLane(board.lanes.needs_input.cards.length, null)
}

/** Число колонки: data-count — по нему main.ts досчитывает число при изменении (motion.ts). */
function countSpan(board: BoardView, lane: LaneId): string {
  const count = laneCount(board, lane)
  const warn = lane === 'needs_input' && count > 0
  return `<span class="n${warn ? ' warn' : ''}" data-count="${lane}" data-value="${count}">${count}</span>`
}

function laneHint(board: BoardView, lane: LaneId): string {
  const hidden = board.hidden[lane]
  if (hidden <= 0) return ''
  return `<div class="lane-hint">${svg('filter')}<span>Скрыто фильтрами ${hidden}</span><span class="dot-sep">·</span><button type="button" class="link" data-action="reset-filters">Сбросить</button></div>`
}

/** Шапка колонки Paseo: знак статуса, имя, число; у истории — окно; кнопка «свернуть». */
function laneHeader(board: BoardView, lane: LaneId, foldable: boolean): string {
  const window = isHistoryLane(lane) ? `<span class="win" title="Окно «Готово» — в меню «Вид»">${esc(WINDOW_LABEL[board.settings.doneWindow])}</span>` : ''
  const fold = foldable
    ? `<button type="button" class="lane-fold" data-lane-toggle="${lane}" title="Свернуть колонку" aria-label="Свернуть колонку «${esc(LANE_TITLES[lane])}»">${svg('foldH')}</button>`
    : ''
  return `<div class="lane-h">${statusMark(LANE_STATUS[lane])}<span class="name">${esc(LANE_TITLES[lane])}</span>${countSpan(board, lane)}<span class="sp"></span>${window}${fold}</div>`
}

/** Свёрнутая колонка: полоса 40 px — знак, имя сбоку, число; нажатие разворачивает. */
function laneStrip(board: BoardView, lane: LaneId): string {
  const count = laneCount(board, lane)
  const hidden = board.hidden[lane]
  const hint = count === 0 ? (hidden ? `скрыто фильтрами ${hidden}` : 'пусто') : `${count}`
  return `<button type="button" class="strip" data-lane-toggle="${lane}" title="Развернуть: ${esc(LANE_TITLES[lane])} (${esc(hint)})" aria-label="Развернуть колонку «${esc(LANE_TITLES[lane])}»">${statusMark(
    LANE_STATUS[lane]
  )}<span class="v">${esc(LANE_TITLES[lane])}</span>${countSpan(board, lane)}</button>`
}

function laneEmpty(board: BoardView, lane: LaneId): string {
  const what = LANE_EMPTY[lane]
  const hidden = board.hidden[lane]
  return `<div class="lane-empty le-${lane}"><span class="le-ico">${svg(what.icon)}</span><b>${esc(what.title)}</b><span>${hidden ? `Скрыто фильтрами ${hidden}` : esc(what.hint)}</span></div>`
}

/** Список карточек колонки с подвалом: «скрыто фильтрами», «показать ещё» у архива. */
function laneBody(board: BoardView, lane: LaneId, model: Model): Part {
  const view = board.lanes[lane]
  const children: Part[] = view.cards.map((card) => ({ key: `card:${card.id}`, className: 'cell', html: renderCard(card, model) }))
  if (view.cards.length === 0) children.push({ key: 'empty', className: 'cell', html: laneEmpty(board, lane) })
  else {
    const hint = laneHint(board, lane)
    if (hint) children.push({ key: 'hint', className: 'cell', html: hint })
  }
  if (lane === 'archived' && view.total > view.cards.length) {
    children.push({
      key: 'more',
      className: 'cell',
      html: `<button type="button" class="load-more" data-action="more-archive">${svg('down')}<span>Показать ещё ${Math.min(50, view.total - view.cards.length)}</span><span class="n">${view.cards.length} из ${view.total}</span></button>`
    })
  }
  return { key: 'list', className: 'lane-list', children }
}

function lanePart(board: BoardView, lane: LaneId, model: Model, collapsed: boolean): Part {
  if (collapsed) return { key: `lane:${lane}`, className: `lane collapsed lane-${lane}`, html: laneStrip(board, lane) }
  return {
    key: `lane:${lane}`,
    className: `lane lane-${lane}${model.lane === lane ? ' picked' : ''}`,
    children: [{ key: 'h', html: laneHeader(board, lane, true) }, laneBody(board, lane, model)]
  }
}

/** Вкладки колонок узкой панели (телефон Paseo): знак, имя, число; выбранная — приподнятая карточка. */
function laneTabs(board: BoardView, picked: LaneId): string {
  return `<div class="tabs" role="tablist">${boardLanes(board)
    .map((lane) => {
      const on = lane === picked
      return `<button type="button" role="tab" class="tab${on ? ' on' : ''}" aria-selected="${on}" data-lane="${lane}" title="${esc(LANE_TITLES[lane])}">${statusMark(LANE_STATUS[lane], { size: 'sm' })}<span class="name">${esc(
        LANE_TITLES[lane]
      )}</span>${countSpan(board, lane)}</button>`
    })
    .join('')}</div>`
}

// ── строка фильтров ───────────────────────────────────────────────────────────────────────

type FacetKind = 'workspace' | 'provider' | 'host'

const CHECK = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>'

function facetsOf(board: BoardView, kind: FacetKind): { facets: Facet[]; selected: string[] } {
  if (kind === 'host') return { facets: board.facets.hosts, selected: board.filters.hosts ?? [] }
  if (kind === 'workspace') return { facets: board.facets.workspaces, selected: board.filters.workspaceIds }
  return { facets: board.facets.providers, selected: board.filters.providers }
}

const FILTER_NAMES: Record<FacetKind, { label: string; icon: IconName }> = {
  provider: { label: 'Агент', icon: 'bot' },
  workspace: { label: 'Пространство', icon: 'folder' },
  host: { label: 'Мак', icon: 'laptop' }
}

/** Кнопка-меню фильтра Paseo: значок, «Агент · 2», галочка вниз; в узкой строке — только значок. */
function filterButton(board: BoardView, kind: FacetKind, model: Model): string {
  const { facets, selected } = facetsOf(board, kind)
  if (facets.length === 0 || (kind === 'host' && board.hosts.length < 2)) return ''
  const name = FILTER_NAMES[kind]
  const label = kind === 'host' ? hostScope(board) : `${name.label}${selected.length ? `${DOT}${selected.length}` : ''}`
  const id = `f:${kind}`
  const open = model.menu === id
  return `<button type="button" class="fbtn${open ? ' open' : ''}${selected.length ? ' on' : ''}" data-menu="${id}" aria-haspopup="menu" aria-expanded="${open}" title="${esc(
    `${name.label}${selected.length ? `: выбрано ${selected.length}` : ''}`
  )}">${svg(name.icon)}<span class="lbl">${esc(label)}</span>${selected.length ? `<i class="badge">${selected.length}</i>` : ''}${svg('down')}</button>`
}

function filterMenu(board: BoardView, kind: FacetKind): string {
  const { facets, selected } = facetsOf(board, kind)
  const items = facets.map((item) => {
    const on = selected.includes(item.id)
    const host = kind === 'host' ? board.hosts.find((h) => h.id === item.id) : undefined
    const state =
      host?.status === 'offline' ? '<span class="t-danger">нет связи</span>' : host?.status === 'basic' ? '<span class="t-warning">без плагина</span>' : host?.status === 'loading' ? spinner() : ''
    return `<button type="button" role="menuitemcheckbox" aria-checked="${on}" class="m-item check-item${on ? ' on' : ''}" data-facet="${kind}" data-value="${esc(item.id)}"><span class="cb">${on ? CHECK : ''}</span><span class="lb">${esc(
      item.label
    )}</span><span class="n">${state ? `${state}${DOT}` : ''}${item.count}</span></button>`
  })
  const reset = activeFilterCount(board) || board.filters.query ? `<div class="m-sep"></div><button type="button" role="menuitem" class="m-item" data-action="reset-filters">${svg('x')}<span>Сбросить фильтры</span></button>` : ''
  return `<div class="menu float fmenu" role="menu" data-anchor="f:${kind}" data-align="start"><div class="m-head">${esc(FILTER_NAMES[kind].label)}</div>${items.join('')}${reset}</div>`
}

function searchField(query: string): string {
  return `<div class="search">${svg('search')}<input id="q" type="search" placeholder="Поиск по задачам" autocomplete="off" spellcheck="false" aria-label="Поиск по задачам" value="${esc(query)}" /></div>`
}

/** Строка фильтров Paseo (filter-bar.tsx): меню фильтров слева, поиск и обновление справа. */
function filterBar(board: BoardView | null, model: Model, mode: BoardMode): string {
  const query = board?.filters.query ?? ''
  const searchOpen = model.search || query !== ''
  const filterCount = board ? activeFilterCount(board) : 0
  const tools = `${iconBtn('search', 'Поиск', { action: 'search' }, `round${searchOpen ? ' on' : ''}`)}${iconBtn('refresh', 'Обновить', { action: 'refresh' }, `round${model.loading ? ' spin' : ''}`)}`
  const view = board ? viewButton(model) : ''
  if (mode === 'tabs' || !board) {
    // Узкая панель: охват словом, фильтры — экраном (как лист фильтров у телефона Paseo).
    const filters = board
      ? `<button type="button" class="icon-btn round has-dot${filterCount ? ' on' : ''}" data-go="filters" title="Фильтры${filterCount ? `: ${filterCount}` : ''}" aria-label="Фильтры">${svg('sliders')}${
          filterCount ? '<i class="badge-dot"></i>' : ''
        }</button>`
      : ''
    return `<div class="fbar"><div class="fb-left">${board ? `<span class="scope">${esc(hostScope(board))}</span>` : ''}</div><div class="fb-right">${view}${iconBtn('search', 'Поиск', { action: 'search' }, `round${searchOpen ? ' on' : ''}`)}${filters}${iconBtn(
      'refresh',
      'Обновить',
      { action: 'refresh' },
      `round${model.loading ? ' spin' : ''}`
    )}</div></div>`
  }
  const buttons = (['host', 'provider', 'workspace'] as FacetKind[]).map((kind) => filterButton(board, kind, model)).join('')
  return `<div class="fbar"><div class="fb-left">${buttons || `<span class="scope">${esc(hostScope(board))}</span>`}</div><div class="fb-right">${view}${tools}</div></div>`
}

// ── меню «Вид»: те же настройки, что в Orca, без похода в Настройки ─────────────────────────

/** Подзадачи на доске: скрыты, строками на карточке чата (hideSubtasks + cardSubtasks) или своими карточками. */
export type SubtasksView = 'off' | 'rows' | 'cards'

export function subtasksView(settings: Pick<TasksSettings, 'hideSubtasks' | 'card'>): SubtasksView {
  if (!settings.hideSubtasks) return 'cards'
  return settings.card.subtasks ? 'rows' : 'off'
}

const SUBTASK_ITEMS: readonly { id: SubtasksView; label: string }[] = [
  { id: 'off', label: 'Скрыть' },
  { id: 'rows', label: 'В карточке' },
  { id: 'cards', label: 'Карточками' }
]
const SUBTASK_HINT: Record<SubtasksView, string> = {
  off: 'Строк подзадач на карточках нет.',
  rows: 'Подзадачи — строками на карточке своего чата.',
  cards: 'У каждой подзадачи своя карточка в колонке.'
}
const DENSITY_ITEMS: readonly { id: Density; label: string }[] = [
  { id: 'minimal', label: 'Минимум' },
  { id: 'standard', label: 'Стандарт' },
  { id: 'full', label: 'Полно' },
  { id: 'custom', label: 'Свои' }
]
const WINDOW_ITEMS: readonly { id: DoneWindow; label: string }[] = [
  { id: '24h', label: '24 ч' },
  { id: '7d', label: '7 дней' },
  { id: 'all', label: 'Всё' }
]
/** Поля карточки в меню; подзадачи — своим переключателем выше. */
const FIELD_ITEMS: readonly { id: Exclude<CardField, 'subtasks'>; label: string; icon: IconName; hint?: string }[] = [
  { id: 'project', label: 'Проект', icon: 'folder' },
  { id: 'workspace', label: 'Пространство', icon: 'layers' },
  { id: 'branch', label: 'Ветка', icon: 'branch' },
  { id: 'context', label: 'Контекст', icon: 'gauge', hint: 'когда заполнен больше чем на 80%' },
  { id: 'thinking', label: 'Уровень усилий', icon: 'brain' }
]

/** Вид как после установки: тогда «Сбросить» не нужен, а у кнопки «Вид» нет точки. */
export function viewIsDefault(view: TasksSettings): boolean {
  const base = DEFAULT_SETTINGS
  return (
    view.density === base.density &&
    CARD_FIELDS.every((field) => view.card[field] === base.card[field]) &&
    view.doneWindow === base.doneWindow &&
    view.hideSubtasks === base.hideSubtasks &&
    view.showArchived === base.showArchived
  )
}

function viewButton(model: Model): string {
  const open = model.menu === 'view'
  const view = model.view ?? model.board?.settings
  const changed = view ? !viewIsDefault(view) : false
  return `<button type="button" class="fbtn view has-dot${open ? ' open' : ''}" data-menu="view" aria-haspopup="dialog" aria-expanded="${open}" title="Вид доски: подзадачи, плотность, поля карточки">${svg('columns')}<span class="lbl">Вид</span>${
    changed ? '<i class="badge-dot" aria-hidden="true"></i>' : ''
  }${svg('down')}</button>`
}

/** Сегменты «Скрыть | В карточке | Карточками»: подложка выбранного едет к нему (data-slide, motion.ts). */
function viewSeg<T extends string>(kind: string, label: string, items: readonly { id: T; label: string }[], selected: T): string {
  const at = items.findIndex((item) => item.id === selected)
  const thumb = at >= 0 ? `<i class="vs-thumb at-${at}" data-slide="seg:${kind}" aria-hidden="true"></i>` : ''
  const buttons = items
    .map((item) => {
      const on = item.id === selected
      return `<button type="button" class="${on ? 'on' : ''}" data-view="${kind}" data-value="${item.id}" aria-pressed="${on}">${esc(item.label)}</button>`
    })
    .join('')
  return `<div class="vseg of-${items.length}" role="group" aria-label="${esc(label)}">${thumb}${buttons}</div>`
}

function viewSwitch(kind: string, value: string, label: string, icon: IconName, on: boolean, hint?: string): string {
  return `<button type="button" class="vsw${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-view="${kind}" data-value="${value}">${svg(icon)}<span class="vl">${esc(label)}${
    hint ? `<small>${esc(hint)}</small>` : ''
  }</span><span class="track" aria-hidden="true"><i data-slide="sw:${value}"></i></span></button>`
}

function viewMenu(model: Model, board: BoardView): string {
  const view = model.view ?? board.settings
  const subs = subtasksView(view)
  const fields = FIELD_ITEMS.map((item) => viewSwitch('field', item.id, item.label, item.icon, view.card[item.id], item.hint)).join('')
  const fieldsHint = view.density === 'custom' ? '' : '<p class="v-hint">Переключатель здесь переводит плотность в «Свои».</p>'
  const reset = viewIsDefault(view) ? '' : '<button type="button" class="link" data-view="reset" data-value="1">Сбросить вид</button>'
  return `<div class="menu float vmenu" role="dialog" aria-label="Вид доски" data-anchor="view" data-align="end"><div class="v-head"><span>Вид доски</span>${
    model.viewPending ? spinner() : ''
  }</div><section class="v-sec"><div class="v-lbl">Подзадачи</div>${viewSeg('subtasks', 'Подзадачи', SUBTASK_ITEMS, subs)}<p class="v-hint">${esc(SUBTASK_HINT[subs])}</p></section><section class="v-sec"><div class="v-lbl">Плотность карточек</div>${viewSeg(
    'density',
    'Плотность карточек',
    DENSITY_ITEMS,
    view.density
  )}</section><section class="v-sec"><div class="v-lbl">На карточке</div>${fields}${fieldsHint}</section><section class="v-sec"><div class="v-lbl">Готово и архив</div>${viewSeg(
    'window',
    'Сколько показывать готовое',
    WINDOW_ITEMS,
    view.doneWindow
  )}${viewSwitch('archive', 'archive', 'Колонка «Архив»', 'archive', view.showArchived)}</section><div class="v-foot"><span>Те же настройки — в Orca</span>${reset}</div></div>`
}

/** Всплывающее меню доски (карточки «⋯» или фильтра) — поверх колонок, вне их прокрутки. */
function boardOverlay(model: Model): string {
  const board = model.board
  if (!board || !model.menu || model.screen !== 'board') return ''
  if (model.menu === 'view') return viewMenu(model, board)
  if (model.menu.startsWith('f:')) return filterMenu(board, model.menu.slice(2) as FacetKind)
  for (const lane of Object.values(board.lanes)) {
    const card = lane.cards.find((item) => item.id === model.menu)
    if (card) return menuHtml(card, model)
  }
  return ''
}

/** Серая карточка заготовки: мета, название, «таблетки», время — под общим бликом .sk. */
function skeletonCard(index: number): string {
  const long = index % 2 === 0
  return `<div class="tcard skel" aria-hidden="true">${sk('w40')}<span class="sk-lines">${sk(long ? 'w90' : 'w70')}${long ? sk('w50') : ''}</span><span class="sk-pills">${sk('pill')}${sk('pill short')}</span>${sk('w30')}</div>`
}

/** Заготовка доски, пока воркер собирает задачи: колонки (или вкладки) с серыми карточками и полосы. */
function skeletonBoard(model: Model): Part[] {
  const list = (count: number): Part => ({ key: 'list', className: 'lane-list', children: Array.from({ length: count }, (_, index): Part => ({ key: `sk${index}`, className: 'cell', html: skeletonCard(index) })) })
  const label = srOnly('Собираю задачи…')
  // Доски ещё нет: колонки или вкладки — по ширине, как у доски с пятью колонками.
  if (boardMode(model.width, 5) === 'tabs') {
    const tabs = Array.from({ length: 4 }, () => `<span class="tab">${sk('w70')}</span>`).join('')
    return [
      { key: 'sk-tabs', className: 'tabs-wrap', html: `<div class="tabs skel">${tabs}${label}</div>` },
      { key: 'sk-solo', className: 'lane solo', children: [list(3)] }
    ]
  }
  const open = model.width >= 700 ? 3 : model.width >= 520 ? 2 : 1
  const lanes = Array.from({ length: 5 }, (_, index): Part =>
    index < open
      ? { key: `sk:${index}`, className: 'lane', children: [{ key: 'h', html: `<div class="lane-h skel">${sk('dot')}${sk('w30')}${index === 0 ? label : ''}</div>` }, list(3 - index)] }
      : { key: `sk:${index}`, className: 'lane collapsed', html: `<div class="strip skel" aria-hidden="true">${sk('dot')}${sk('v')}</div>` }
  )
  return [{ key: 'board', className: 'board', children: lanes }]
}

export function renderBoard(model: Model): Part[] {
  const board = model.board
  const mode = viewMode(model)
  const parts: Part[] = []
  const query = board?.filters.query ?? ''
  parts.push({ key: 'bar', className: 'bar-wrap', html: filterBar(board, model, mode) })
  if (model.search || query !== '') parts.push({ key: 'search', className: 'search-wrap', html: searchField(query) })
  if (!board) {
    if (model.error && !model.loading) {
      parts.push({
        key: 'state',
        className: 'state-wrap',
        html: `<div class="board-state" role="alert"><span class="le-ico t-danger">${svg('alert')}</span><b>Доска не загрузилась</b><span class="wrap-line">${esc(
          model.error.replace(/^Доска не загрузилась:\s*/, '')
        )}</span><button type="button" class="btn" data-action="refresh">${svg('refresh')}<span>Повторить</span></button></div>`
      })
    } else parts.push(...skeletonBoard(model))
    return parts
  }
  if (model.error) {
    parts.push({ key: 'err', className: 'section', html: row({ icon: glyph(svg('alert'), 'danger'), name: 'Не получилось', lineHtml: `<span class="wrap-line">${esc(model.error)}</span>` }) })
  }
  const issues = hostIssues(board)
  if (issues) parts.push({ key: 'hosts', className: 'section', html: issues })

  if (mode === 'tabs') {
    const lane = tabLane(board, model)
    parts.push({ key: 'tabs', className: 'tabs-wrap', html: laneTabs(board, lane) })
    parts.push({ key: `solo:${lane}`, className: `lane solo lane-${lane}`, children: [laneBody(board, lane, model)] })
  } else {
    const shown = shownCollapsed(board, model)
    const lanes = boardLanes(board).map((lane, index) => lanePart(board, lane, model, shown[index]))
    // Все колонки — полосы: место рядом с ними занимает пустая доска Paseo («Сейчас ничего не идёт»).
    if (lanes.every((lane) => !('children' in lane))) {
      const hidden = ACTIVE_LANES.reduce((sum, lane) => sum + board.hidden[lane], 0)
      lanes.push({
        key: 'board-empty',
        className: 'board-empty',
        html: `<div class="lane-empty"><span class="le-ico">${svg('inbox')}</span><b>Сейчас ничего не идёт</b><span>${
          hidden ? `Скрыто фильтрами ${hidden} · <button type="button" class="link" data-action="reset-filters">Сбросить</button>` : 'Новые чаты агентов появятся здесь сами.'
        }</span></div>`
      })
    }
    parts.push({ key: 'board', className: 'board', children: lanes })
  }

  if (board.errors.length) {
    parts.push({
      key: 'errors',
      className: 'foot',
      html: `<button type="button" class="link" data-action="toggle-errors" aria-expanded="${model.showErrors}">${svg('info')}<span>Часть данных не прочитана (${board.errors.length})</span></button>`
    })
    if (model.showErrors) parts.push({ key: 'errors-list', className: 'note errors', html: board.errors.map((line) => `<div>${esc(line)}</div>`).join('') })
  }
  if (model.notice) parts.push(toastPart(model))
  return parts
}

function toastPart(model: Model): Part {
  const notice = model.notice!
  return { key: 'toast', className: 'toast-host', html: `<div class="toast show${notice.tone === 'error' ? ' t-error' : ''}" role="status">${esc(notice.text)}</div>` }
}

// ── фильтры ───────────────────────────────────────────────────────────────────────────────


function facetGroup(title: string, kind: 'workspace' | 'provider' | 'host', facets: Facet[], selected: string[], hosts: HostView[] = []): string {
  if (facets.length === 0) return ''
  const rows = facets
    .map((item) => {
      const on = selected.includes(item.id)
      const host = kind === 'host' ? hosts.find((h) => h.id === item.id) : undefined
      const state =
        host?.status === 'offline'
          ? '<span class="t-danger">нет связи</span>'
          : host?.status === 'basic'
            ? '<span class="t-warning">без плагина</span>'
            : host?.status === 'loading'
              ? spinner()
              : ''
      return `<button type="button" class="row go choice${on ? ' on' : ''}" role="checkbox" aria-checked="${on}" data-facet="${kind}" data-value="${esc(item.id)}"><span class="main"><span class="name">${esc(item.label)}</span></span><span class="meta">${
        state ? `${state}${DOT}` : ''
      }${item.count}</span><span class="check" aria-hidden="true">${on ? CHECK : ''}</span></button>`
    })
    .join('')
  return `<section class="section">${groupHeader(title, { count: selected.length || undefined })}${rows}</section>`
}

export function renderFilters(model: Model): Part[] {
  const board = model.board
  const parts: Part[] = []
  const count = board ? activeFilterCount(board) + (board.filters.query ? 1 : 0) : 0
  parts.push({
    key: 'subhead',
    className: 'subhead-wrap',
    html: subhead('Задачи', count ? '<button type="button" class="link" data-action="reset-filters">Сбросить</button>' : 'Фильтры', { action: 'back' })
  })
  if (!board) return parts
  const groups = [
    facetGroup('Мак', 'host', board.facets.hosts, board.filters.hosts ?? [], board.hosts),
    facetGroup('Рабочее пространство', 'workspace', board.facets.workspaces, board.filters.workspaceIds),
    facetGroup('Агент', 'provider', board.facets.providers, board.filters.providers)
  ].filter(Boolean)
  parts.push({ key: 'facets', className: 'facets', html: groups.join('') || `<section class="section">${empty(svg('filter'), 'Фильтровать пока нечего', 'Фильтры появятся, когда на доске будут задачи.')}</section>` })
  const hiddenAll = Object.values(board.hidden).reduce((sum, n) => sum + n, 0)
  parts.push({
    key: 'f-note',
    className: 'f-notes',
    html: `<p class="note">Фильтры и поиск действуют на все разделы и на числа в строке состояния.${hiddenAll ? ` Сейчас скрыто: ${hiddenAll}.` : ''} Подзадачи, плотность, поля карточки, окно «Готово» и архив — в меню «Вид» на доске и в настройках плагина Orca.</p>${
      board.hosts.length < 2
        ? `<p class="note">Пока на доске только этот Мак. Другие появятся, когда вы подключите их в Настройках Orca → «Удалённые серверы Orca»; полную доску того Мака даёт плагин, загруженный там (шаги — в <span class="path">SETUP-OTHER-MACS.md</span>).</p>`
        : ''
    }`
  })
  return parts
}

// ── подробности ───────────────────────────────────────────────────────────────────────────

function kv(label: string, valueHtml: string | null | undefined, opts: { mono?: boolean; copy?: string; title?: string | null } = {}): string {
  if (!valueHtml) return ''
  // Длинные ID и пути — в одну строку с многоточием; целиком в подсказке и по кнопке «Копировать».
  const title = opts.title ?? opts.copy
  return `<div class="kv-row"><span class="k">${esc(label)}</span><span class="v${opts.mono ? ' mono' : ''}"${title ? ` title="${esc(title)}"` : ''}>${valueHtml}</span>${
    opts.copy ? `<button type="button" class="icon-btn sm" data-copy-text="${esc(opts.copy)}" title="Копировать" aria-label="Копировать">${svg('copy')}</button>` : ''
  }</div>`
}

function stamp(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null
  const at = Date.parse(iso)
  return Number.isNaN(at) ? null : esc(formatFullStamp(new Date(at), new Date(now)))
}

function folded(key: string, title: string, text: string | null, model: Model): string {
  if (!text) return ''
  const open = model.unfolded.has(key)
  const long = text.split('\n').length > 4 || text.length > 280
  const copy = `<button type="button" class="icon-btn sm" data-copy-text="${esc(text)}" title="Копировать" aria-label="Копировать">${svg('copy')}</button>`
  return `<section class="section">${groupHeader(title, { right: copy })}<div class="text pre${long && !open ? ' clamp' : ''}">${esc(text)}</div>${
    long ? `<div class="note fold-link"><button type="button" class="link" data-fold="${esc(key)}">${open ? 'Свернуть' : 'Показать полностью'}</button></div>` : ''
  }</section>`
}

function stopButton(card: TaskCard, model: Model, withChildren = false): string {
  const armed = armedFor(card, model, withChildren)
  const busy = model.busy.get(card.id) === 'stop'
  const kids = activeStopChildren(card).length
  const text = stopConfirmText({ self: card.stoppable, children: withChildren ? kids : 0 })
  return btn(armed ? text.confirm : withChildren ? `Стоп всё (${kids})` : 'Стоп', { act: 'stop', id: card.id, children: withChildren ? '1' : undefined }, {
    cls: armed ? 'armed' : '',
    iconName: 'stop',
    busy,
    title: armed ? text.title : 'Остановить ход агента (нажать ещё раз, чтобы подтвердить)'
  })
}

/**
 * Начало подробностей: название 15 px (до двух строк, без значка), под ним серым агент, затем одна строка
 * состояния с простым знаком: идёт ход, ждёт разрешения, ошибка или итог со временем.
 */
function leadSection(card: TaskCard, view: DetailView, model: Model): string {
  const hero = detailHero(card)
  const now = model.now
  const waited = waitedLabel(card, now)
  const agent = join([esc(card.providerLabel), esc(card.modelLabel), esc(card.thinkingLabel)])
  const sub = join([card.subagent ? join(['субагент', esc(card.subagent.subtitle ?? card.subagent.type ?? '')]) : agent, card.remote ? chip(card.hostLabel ?? '', svg('laptop')) : ''])
  const out: string[] = [`<div class="d-head"><h2 class="d-title">${esc(card.title)}</h2>${sub ? `<div class="d-sub">${sub}</div>` : ''}</div>`]
  if (hero === 'permission' && card.permission) {
    const p = card.permission
    out.push(
      row({
        icon: glyph(svg('hand'), 'warning'),
        name: p.title,
        wrap: true,
        lineHtml: p.summary ? `<span class="mono">${esc(p.summary)}</span>` : p.personOnly ? 'Ответить можно только в самом чате' : undefined,
        metaHtml: waited ? `<span data-timer="${esc(card.id)}">${esc(timerText(card, now))}</span>` : undefined
      })
    )
    out.push(permissionButtonsHtml(card, model))
  } else if (hero === 'error' && card.error) {
    out.push(
      row({
        icon: glyph(svg(card.stoppedManually ? 'stop' : 'alert'), card.stoppedManually ? 'muted' : 'danger'),
        name: card.stoppedManually ? 'Остановлено' : 'Ошибка',
        lineHtml: `<span class="wrap-line">${esc(formatCardError(card.error, card.provider))}</span>`,
        meta: card.errorOccurredAt ? formatFullStamp(new Date(card.errorOccurredAt), new Date(now)).replace(/:\d\d$/, '') : undefined,
        title: card.error
      })
    )
  } else if (hero === 'turn') {
    const start = cardStart(card, now)
    out.push(
      row({
        icon: statusIco(card.status, { slow: card.waitingOnSubtasks }),
        name: '',
        nameHtml: `Ход идёт <span data-timer="${esc(card.id)}" data-mode="full">${esc(timerText(card, now, 'full'))}</span>`,
        meta: start ? `с ${start}` : undefined
      })
    )
  } else {
    const timer = cardTimer(card, now)
    out.push(
      row({
        icon: statusIco(card.status, { slow: card.waitingOnSubtasks }),
        name: '',
        nameHtml: waited ? `<span class="t-warning">${esc(waited)}</span>` : esc(STATUS_TEXT[card.status]),
        // Время подстрокой, а не справа: на узкой панели оно не отнимает место у статуса.
        lineHtml: timer ? `<span data-timer="${esc(card.id)}" data-mode="full">${esc(timer.text)}</span>` : undefined,
        title: timerHint(card, now) ?? undefined
      })
    )
    const reply = view.texts?.lastReply ?? null
    if (reply) out.push(`<div class="text pre clamp lead-reply">${esc(reply.length > 400 ? `${reply.slice(0, 399)}…` : reply)}</div>`)
  }
  return `<section class="section lead">${out.join('')}</section>`
}

function actionsSection(card: TaskCard, model: Model): string {
  const caps = card.caps
  const id = card.id
  const busy = model.busy.get(card.id)
  const actions: string[] = []
  const permissionLead = card.lane === 'needs_input' && card.permission
  if (caps?.open && opensInOrca(card) && !permissionLead)
    actions.push(btn(card.subagent ? 'Открыть чат родителя' : card.kind === 'terminal' ? 'Открыть терминал' : 'Открыть чат', { act: 'open', id }, { iconName: 'open', cls: 'primary', busy: busy === 'open' }))
  // Главные действия кнопками; «Стоп с подзадачами», «В архив с подзадачами», «Непрочитано» и
  // копирование — в меню «⋯» рядом, тем же, что у строки на доске.
  const kids = activeStopChildren(card).length
  if (caps?.stop && card.stoppable) actions.push(stopButton(card, model))
  else if (caps?.stop && kids > 0) actions.push(stopButton(card, model, true))
  if (caps?.read && card.readable && card.lane === 'review') actions.push(btn('Прочитано', { act: 'read', id }, { iconName: 'mailOpen', busy: busy === 'read' }))
  if (caps?.rename) actions.push(btn('Переименовать', { rename: id }, { iconName: 'edit' }))
  if (caps?.archive) actions.push(btn('В архив', { act: 'archive', scope: 'self', id }, { iconName: 'archive', busy: busy === 'archive' }))
  if (caps?.unarchive) actions.push(btn('Вернуть', { act: 'unarchive', id }, { iconName: 'restore', busy: busy === 'unarchive', title: 'Вернуть из архива: открыть сессию заново' }))
  const menuOpen = model.menu === card.id
  actions.push(
    `<button type="button" class="icon-btn boxed more-btn${menuOpen ? ' on' : ''}" data-menu="${esc(id)}" title="Ещё" aria-label="Ещё" aria-haspopup="menu" aria-expanded="${menuOpen}">${svg('more')}</button>`
  )
  const arm = model.stopArm && model.stopArm.id === card.id && model.stopArm.until > model.now ? model.stopArm : null
  const armText = arm ? stopConfirmText({ self: card.stoppable, children: arm.withChildren ? kids : 0 }).title : ''
  return `<section class="section actions"><div class="btns">${actions.join('')}</div>${menuHtml(card, model, true)}${armText ? `<p class="note arm-note">${esc(armText)} Нажмите ещё раз.</p>` : ''}</section>`
}

function propertiesSection(card: TaskCard, model: Model): string {
  const board = model.board
  const loc = card.location
  const rows = [
    kv('Статус', esc(STATUS_TEXT[card.status])),
    kv('Агент', esc(card.providerLabel) + (card.kind === 'terminal' ? '<span class="dim"> в терминале</span>' : card.kind === 'history' ? '<span class="dim"> из истории</span>' : '')),
    kv('Модель', esc(card.modelLabel)),
    kv('Усилия', esc(card.thinkingLabel)),
    kv('Субагент', card.subagent ? esc(card.subagent.subtitle ?? card.subagent.type ?? '') : null),
    kv('Проект', esc(loc.projectName)),
    kv('Пространство', esc(loc.workspaceTitle)),
    kv('Ветка', esc(loc.branch), { mono: true, title: loc.branch }),
    kv('Папка', loc.cwd ? esc(tildePath(loc.cwd, board?.home)) : null, { mono: true, title: loc.cwd }),
    kv('Мак', esc(card.hostLabel)),
    kv('Родитель', card.parent ? `<button type="button" class="link fg" data-details="${esc(card.parent.id)}">${esc(card.parent.title ?? 'задача')}</button>` : null),
    kv(card.subagent ? 'Чат родителя' : card.kind === 'history' ? 'ID сессии' : 'ID чата', esc(card.sessionId), { mono: true, copy: card.sessionId }),
    kv('Сессия агента', card.providerSessionId && card.providerSessionId !== card.sessionId ? esc(card.providerSessionId) : null, { mono: true, copy: card.providerSessionId ?? undefined })
  ].join('')
  return `<section class="section">${groupHeader('Свойства')}<div class="kv">${rows}</div></section>`
}

function subtasksSection(card: TaskCard, model: Model): string {
  if (card.children.length === 0) return ''
  const sorted = [...card.children].sort(childCompare)
  return `<section class="section">${groupHeader('Подзадачи', { count: card.children.length })}${sorted.map((child) => childRow(card, child, model, true)).join('')}</section>`
}

function usageSection(card: TaskCard): string {
  const ratio = contextRatio(card.context)
  const usage = card.usage
  if (ratio === null && !usage?.totalTokens && !usage?.messageCount) return ''
  const rows: string[] = []
  if (ratio !== null) {
    const tone = contextTone(ratio)
    rows.push(
      row({
        icon: glyph(svg('gauge'), 'muted'),
        name: 'Контекст',
        meta: `${formatTokens(card.context!.usedTokens)} / ${formatTokens(card.context!.maxTokens)}`,
        barHtml: bar(ratio * 100, tone === 'danger' ? 'danger' : tone === 'warning' ? 'warning' : undefined),
        val: `${Math.round(ratio * 100)}%`
      })
    )
  }
  if (usage?.totalTokens) rows.push(row({ icon: glyph(svg('hash'), 'muted'), name: 'Всего токенов', val: formatTokenTotal(usage.totalTokens) }))
  if (usage?.messageCount) rows.push(row({ icon: glyph(svg('message'), 'muted'), name: 'Сообщений', val: String(usage.messageCount) }))
  return `<section class="section">${groupHeader('Использование')}${rows.join('')}</section>`
}

function activitySection(card: TaskCard, model: Model): string {
  const now = model.now
  const t = card.timing
  const rows = [
    kv('Создана', stamp(t.createdAt, now)),
    kv('Последний запрос', stamp(t.lastUserMessageAt, now)),
    kv('Ход начат', stamp(t.turnStartedAt, now)),
    kv('Ход закончен', stamp(t.lastTurnEndedAt, now)),
    kv('Ждёт с', stamp(t.attentionAt, now)),
    kv('Обновлена', stamp(t.updatedAt, now)),
    kv('В архиве с', card.lane === 'archived' ? stamp(t.archivedAt ?? null, now) : null),
    kv('Ошибка', card.errorOccurredAt ? esc(formatFullStamp(new Date(card.errorOccurredAt), new Date(now))) : null)
  ].join('')
  return `<section class="section">${groupHeader('Активность')}<div class="kv">${rows}</div></section>`
}

export function renderDetails(model: Model): Part[] {
  const parts: Part[] = []
  const view = model.detail
  const card = view?.card
  // Состояние стоит строкой со знаком под названием; справа только признак загрузки.
  const right = model.detailLoading ? spinner() : ''
  parts.push({ key: 'subhead', className: 'subhead-wrap', html: subhead('Задачи', right, { action: 'back' }) })
  if (!view || !card) {
    parts.push({
      key: 'd-state',
      className: 'section',
      html: model.detailError
        ? row({ icon: glyph(svg('alert'), 'danger'), name: 'Не загрузилось', lineHtml: `<span class="wrap-line">${esc(model.detailError)}</span>` })
        : row({ icon: glyph(spinner()), name: 'Загружаю…' })
    })
    if (model.notice) parts.push(toastPart(model))
    return parts
  }
  // Верхняя карточка, как у боковой панели Paseo: название, состояние и кнопки действий вместе.
  parts.push({ key: `lead:${card.id}`, className: 'd-part', html: `<div class="dcard">${leadSection(card, view, model)}${actionsSection(card, model)}</div>` })
  if (model.renaming && card.caps?.rename) {
    // Отдельная часть: обновления доски не перерисовывают поле, пока его правят.
    parts.push({
      key: `rename:${card.id}`,
      className: 'section rename',
      html: `<form data-form="rename">${groupHeader('Новое название')}<input id="rename-input" class="field" type="text" maxlength="200" value="${esc(card.title)}" aria-label="Новое название" />
        <div class="btns"><button type="submit" class="btn"><span>Сохранить</span></button><button type="button" class="btn" data-action="rename-cancel"><span>Отмена</span></button></div></form>`
    })
  }
  const texts = view.texts
  const human = texts?.lastPrompt && texts.lastPrompt !== texts.firstPrompt ? texts.lastPrompt : null
  const sections = detailSections(card, !!(texts?.firstPrompt ?? card.firstPrompt), !!texts?.lastReply && detailHero(card) !== 'summary', !!human)
  const render = (section: DetailSection): string => {
    switch (section) {
      case 'properties':
        return propertiesSection(card, model)
      case 'prompt':
        return folded('prompt', 'Первый запрос', texts?.firstPrompt ?? card.firstPrompt ?? null, model)
      case 'human':
        return folded('human', 'Последнее сообщение', human, model)
      case 'message':
        return folded('message', 'Последний ответ', texts?.lastReply ?? null, model)
      case 'subtasks':
        return subtasksSection(card, model)
      case 'usage':
        return usageSection(card)
      case 'activity':
        return activitySection(card, model)
    }
  }
  // В итоге последний ответ уже показан в ведущем разделе (до 400 знаков) — ниже его полный текст.
  const extra = detailHero(card) === 'summary' && texts?.lastReply && texts.lastReply.length > 400 ? folded('message', 'Последний ответ', texts.lastReply, model) : ''
  parts.push({ key: `body:${card.id}`, className: 'd-part', html: sections.map(render).join('') + extra })
  if (card.subagent) {
    parts.push({ key: 'sub-note', className: 'd-part', html: '<p class="note sub-note">Субагент работает внутри чата родителя: остановить, ответить и архивировать можно только весь чат.</p>' })
  }
  if (model.notice) parts.push(toastPart(model))
  return parts
}

export function renderApp(model: Model): Part[] {
  const screen = model.screen === 'details' ? renderDetails(model) : model.screen === 'filters' ? renderFilters(model) : renderBoard(model)
  const motion = model.direction === 'fwd' ? ' enter-fwd' : model.direction === 'back' ? ' enter-back' : ''
  const kind = model.screen === 'board' ? ` board-screen mode-${viewMode(model)}` : model.screen === 'details' ? ' details-screen' : ' filters-screen'
  const parts: Part[] = [{ key: `screen:${model.screen}`, className: `screen${kind}${motion}`, children: screen }]
  // Меню доски — вне экрана: колонки листаются и обрезают всё, что из них выходит.
  const overlay = boardOverlay(model)
  if (overlay) parts.push({ key: 'overlay', className: 'overlay', html: overlay })
  return parts
}
