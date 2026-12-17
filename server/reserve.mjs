import { z } from 'zod'
import { channel } from './channel.mjs'
import { vault } from './webhook.mjs'
import { db, id, hash, check } from './store.mjs'
import {
  livePlan,
  liveSource,
  flowFor,
  edit,
  validReserve,
  complete,
  createRun,
  stopAll,
  clock,
} from './pipelines.mjs'
import { privateText } from '../src/planContext.js'

const hour = 3600000
const choices = z
  .array(z.enum(['ChatGPT', 'Claude', 'Grok']))
  .min(1)
  .max(3)
const proposal = z.strictObject({
  plan: z.unknown(),
  choices,
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  zone: z.string().max(80),
  expires: z.int(),
  inviteUntil: z.int(),
})
const links = new Map()
const opening = new Set()
let attachRun
const context = ({ teamId, projectId, userId }) => ({ teamId, projectId, userId })
const assigned = (f) =>
  f.runs.find((r) => r.reserveId === f.reserve.id && !r.stopped && r.sync !== 'received')
const packet = ({ plan, choices, at, zone, expires, inviteUntil }) => ({
  plan,
  choices,
  at,
  zone,
  expires,
  inviteUntil,
})
const fingerprint = (a) => hash(JSON.stringify(packet(a)))
export function verifyOffer(raw) {
  const result = proposal.safeParse(raw)
  check(result.success, 'Некорректное приглашение в резерв.')
  const a = result.data
  a.plan = livePlan(a.plan)
  const now = Date.now()
  check(
    a.inviteUntil > now &&
      a.inviteUntil <= now + 2 * hour + 300000 &&
      a.expires > now &&
      a.expires <= now + 30 * 24 * hour + 300000,
    'Срок приглашения истёк.',
  )
  check(
    a.plan.steps.every((s) => s.agent),
    'Для резерва назначьте агентов на все шаги.',
  )
  check(
    a.choices.every((provider) => a.plan.steps.some((s) => s.agent.provider !== provider)),
    'Выберите другой сервис для резерва.',
  )
  const fields = a.plan.steps.flatMap((s) => [s.title, s.description, s.agent.name, s.agent.instructions])
  check(!privateText([a.plan.name, ...fields].join('\n')), 'Уберите секреты перед передачей.')
  return a
}
function current(link) {
  const f = db.pipelines?.find((item) => item.reserve?.id === link.key)
  if (!f) return
  const { g, p } = flowFor(db, f.userId, f.projectId, f.teamId)
  if (!validReserve(f, g, p)) return
  return f
}
function change(link, fn) {
  if (!current(link)) return
  return edit(link.ctx, (f) => fn(f.reserve, f))
}
function notify(link, notice) {
  const a = current(link)?.reserve
  if (a && a.notice !== notice)
    change(link, (item) => {
      item.notice = notice
    })
}
function detach(link) {
  if (links.get(link.key) !== link) return
  links.delete(link.key)
  link.closed = true
  setTimeout(link.socket.close, 450).unref()
}
function remove(ctx, key, send = true) {
  edit(ctx, (f, g, p, s) => {
    check(f.reserve?.id === key, 'Разрешение уже закрыто.')
    for (const run of f.runs)
      if (run.reserveId === key && !run.stopped && run.sync !== 'received') stopAll(run)
    if (f.reserve.side === 'owner' && f.schedule?.enabled && f.reserve.using)
      f.schedule.notice = 'Резерв отключён. Следующий запуск пройдёт на вашем Mac.'
    delete f.reserve
    ;(s.orphanedHooks ??= []).push(key)
  })
  const link = links.get(key)
  if (link) {
    if (send && (!link.owner || link.peer)) link.socket.send({ type: 'revoke-reserve' }, link.peer)
    detach(link)
  }
}
function bind(link, r) {
  if (link.binding?.runId === r.id) return
  const dispatch = r.dispatchId || r.id
  const transport = {
    isOnline: () => !link.closed && link.socket.isOnline(),
    close: () => {},
    send: (data) => {
      if (!link.closed) link.socket.send({ type: 'run-event', dispatch, data }, link.peer)
    },
  }
  link.binding = attachRun(link.ctx, r, transport, link.peer)
}
function poll(link) {
  if (link.closed || !link.socket.isOnline()) return
  const f = current(link)
  if (!f) return
  const a = f.reserve
  link.sent = Date.now()
  link.nonce = id() + id()
  link.socket.send({ type: 'reserve-poll', nonce: link.nonce, provider: a.provider, digest: fingerprint(a) })
}
function message(link, m, peer) {
  if (link.closed || links.get(link.key) !== link) return
  const f = current(link)
  if (!f) return
  const a = f.reserve
  const send = (data) => link.socket.send(data, peer)
  if (link.owner) {
    if (link.peer && link.peer !== peer) {
      if (m.type === 'hello' || m.type === 'reserve-poll') send({ type: 'taken' })
      return
    }
    if (m.type === 'hello' && !link.peer) {
      send({ type: 'reserve-offer', offer: packet(a) })
      return
    }
    if (m.type === 'reserve-poll') {
      if (!/^[0-9a-f]{32}$/.test(m.nonce) || m.digest !== fingerprint(a) || !a.choices.includes(m.provider))
        return
      if (!link.peer) {
        if (Date.now() >= a.inviteUntil) return
        change(link, (item) => Object.assign(item, { peer, approved: true, provider: m.provider }))
        link.peer = peer
      } else if (a.provider !== m.provider) return
      link.last = Date.now()
      const r = assigned(f)
      if (r && Date.now() < r.until) {
        bind(link, r)
        send({ type: 'reserve-ready', nonce: m.nonce, dispatch: r.id, until: r.until })
      } else send({ type: 'reserve-ready', nonce: m.nonce })
      notify(link, undefined)
      return
    }
    if (!link.peer) return
  } else {
    if (m.type === 'taken' && !a.approved) {
      remove(link.ctx, a.id, false)
      return
    }
    if (m.type === 'reserve-ping') {
      if (!link.sent || Date.now() - link.sent > 600) poll(link)
      return
    }
    // A command must answer a fresh challenge from this Mac. It cannot supply tasks,
    // prompts, agent names, paths, or an alternative provider.
    if (m.type === 'reserve-ready') {
      if (!link.nonce || m.nonce !== link.nonce || Date.now() - link.sent > 20000) return
      delete link.nonce
      link.last = Date.now()
      if (!a.approved || a.notice)
        change(link, (item) => {
          item.approved = true
          delete item.notice
        })
      if (
        !m.dispatch ||
        !/^[a-f0-9]{16}$/.test(m.dispatch) ||
        !Number.isSafeInteger(m.until) ||
        m.until <= Date.now() ||
        m.until > Math.min(a.expires, Date.now() + 2 * hour + 300000)
      )
        return
      const day = clock(new Date()).date
      if (a.last >= day || a.seen.includes(m.dispatch) || assigned(f)) return
      if (f.runs.some((r) => !r.stopped && !complete(r))) return
      const plan = structuredClone(a.plan)
      for (const step of plan.steps) Object.assign(step.agent, { provider: a.provider, name: a.provider })
      const run = change(link, (item, flow) => {
        item.last = day
        item.seen.push(m.dispatch)
        return createRun(flow, plan, 'peer', {
          dispatchId: m.dispatch,
          reserveId: a.id,
          until: m.until,
          sync: 'connected',
        })
      })
      if (run) bind(link, run)
      return
    }
  }
  if (m.type === 'revoke-reserve') {
    remove(link.ctx, link.key, false)
    return
  }
  const x = link.binding
  if (
    m.type === 'run-event' &&
    x &&
    !x.closed &&
    m.dispatch === (link.owner ? x.runId : x.dispatch) &&
    typeof m.data?.type === 'string'
  ) {
    x.receive(m.data)
  }
}
function receive(link, m, peer) {
  try {
    message(link, m, peer)
  } catch {
    notify(link, 'Ошибка связи. Проверьте разрешение и историю запусков.')
  }
}
function start(link) {
  links.set(link.key, link)
  link.last = Date.now()
  if (!link.owner) poll(link)
}
function ownerOffer(ctx, b) {
  const { flow } = flowFor(db, ctx.userId, ctx.projectId, ctx.teamId)
  check(
    !flow?.reserve && flow?.schedule?.enabled && flow.schedule.digest === b.digest,
    'Сначала настройте ежедневный запуск той же схемы.',
  )
  check(Number.isInteger(b.days) && b.days >= 1 && b.days <= 30, 'Срок от 1 до 30 дней.')
  const plan = liveSource(ctx, { digest: b.digest })
  return verifyOffer({
    plan,
    choices: b.choices,
    at: flow.schedule.at,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    inviteUntil: Date.now() + 2 * hour,
    expires: Date.now() + b.days * 24 * hour,
  })
}
export async function inviteReserve(ctx, b) {
  const a = ownerOffer(ctx, b)
  const link = { ctx, owner: true, key: id() + id() }
  link.socket = channel(undefined, (m, peer) => receive(link, m, peer))
  try {
    await link.socket.open()
    await vault('store', link.key, JSON.stringify(link.socket.identity()))
    const recheck = ownerOffer(ctx, b)
    check(recheck.at === a.at, 'Время изменилось. Проверьте расписание.')
    edit(ctx, (f) => {
      f.reserve = { ...a, side: 'owner', id: link.key, digest: b.digest, approved: false }
    })
    start(link)
    return link.socket.code
  } catch (e) {
    link.socket.close()
    await vault('remove', link.key).catch(() => {})
    throw e
  }
}
export async function acceptReserve(x, provider, approved) {
  const offer = verifyOffer(x.offer)
  check(approved === true && offer.choices.includes(provider), 'Подтвердите условия и выберите клиент.')
  const link = { ctx: x.ctx, owner: false, key: id() + id(), socket: x.channel }
  check(
    !flowFor(db, x.ctx.userId, x.ctx.projectId, x.ctx.teamId).flow?.reserve,
    'Уже есть резервное подключение. Выберите другой проект.',
  )
  x.started = true
  try {
    await vault('store', link.key, JSON.stringify(link.socket.identity()))
    check(!x.closed && x.until > Date.now(), 'Откройте ссылку заново.')
    edit(x.ctx, (f) => {
      check(!f.reserve, 'Резерв уже настроен.')
      f.reserve = { ...offer, side: 'friend', id: link.key, provider, approved: false, seen: [] }
    })
    x.control = (m, peer) => receive(link, m, peer)
    start(link)
  } catch (e) {
    x.started = false
    await vault('remove', link.key).catch(() => {})
    throw e
  }
}
export function reserveControl(ctx, action) {
  const a = flowFor(db, ctx.userId, ctx.projectId, ctx.teamId).flow?.reserve
  check(a, 'Нет действующего разрешения.')
  if (action === 'live-reserve-revoke') {
    remove(ctx, a.id)
    return
  }
  if (action === 'live-reserve-local') {
    return edit(ctx, (flow, team, project) => {
      const backup = flow.reserve
      check(
        backup?.side === 'owner' && backup.using && validReserve(flow, team, project),
        'Нет активного резерва.',
      )
      check(!assigned(flow), 'Дождитесь завершения текущего запуска.')
      backup.using = false
      delete flow.schedule.notice
    })
  }
  const link = links.get(a.id)
  check(
    link && link.owner && !a.approved && a.inviteUntil > Date.now(),
    'Ссылка уже использована или подключение недоступно.',
  )
  return link.socket.code
}
async function reopen(f) {
  const a = f.reserve
  const link = { ctx: context(f), owner: a.side === 'owner', key: a.id, peer: a.peer }
  opening.add(a.id)
  try {
    const identity = JSON.parse(await vault('read', a.id))
    check(identity.owner === link.owner, 'Неверный ключ.')
    link.socket = channel(undefined, (m, peer) => receive(link, m, peer), identity)
    await link.socket.open()
    if (!current(link)) {
      link.socket.close()
      return
    }
    start(link)
    notify(link, undefined)
  } catch {
    link.socket?.close()
    notify(link, 'Не удалось подключиться. Проверьте интернет и Связку ключей. Повтор через минуту.')
    await new Promise((r) => setTimeout(r, 60000).unref())
  } finally {
    opening.delete(a.id)
  }
}
function reconcile() {
  const now = Date.now()
  for (const link of links.values()) if (!db.pipelines?.some((f) => f.reserve?.id === link.key)) detach(link)
  for (const f of db.pipelines || []) {
    const a = f.reserve
    if (!a) continue
    const ctx = context(f)
    if (!current({ key: a.id })) {
      remove(ctx, a.id)
      continue
    }
    const link = links.get(a.id)
    if (!link) {
      if (!opening.has(a.id)) void reopen(f)
      continue
    }
    if (link.owner) {
      const r = assigned(f)
      if (r) {
        bind(link, r)
        if (!link.sent || now - link.sent > 5000) {
          link.sent = now
          link.socket.send({ type: 'reserve-ping' }, link.peer)
        }
      }
    } else if (!link.sent || now - link.sent > 12000) poll(link)
    if (a.approved && now - link.last > 45000) notify(link, 'Второй Mac не отвечает. Ожидаем подключения.')
  }
}
export function initializeReserve(attach) {
  attachRun = attach
  reconcile()
  setInterval(reconcile, 1000).unref()
}
export function ownReserveLink(code) {
  return [...links.values()].some((x) => x.owner && x.socket.code === code)
}
