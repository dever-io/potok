import { z } from 'zod'
import { db, commit, events, check, id, hash } from './store.mjs'
import {
  livePlan,
  liveSource,
  flowFor,
  edit,
  createRun,
  complete,
  stopAll,
  rejectKeys,
} from './pipelines.mjs'
import { channel } from './channel.mjs'
import {
  initializeReserve,
  ownReserveLink,
  inviteReserve,
  verifyOffer,
  acceptReserve,
  reserveControl,
} from './reserve.mjs'

const sessions = new Set()
// The public site serves only the handoff page. Keep the invitation after #
// so it never goes into an HTTP request to the site.
const invitationPage = 'https://potok-invite.classicwand64.chatgpt.site/'
const hour = 3600000
const info = z
  .array(
    z.strictObject({
      state: z.enum(['manual', 'queued', 'running', 'failed', 'done']),
      stage: z
        .enum(['Проверка входа', 'Клиент запущен', 'Обрабатывает задачу', 'Формирует ответ', 'Пишет ответ'])
        .optional(),
      chars: z.int().nonnegative().max(1000000).optional(),
    }),
  )
  .min(1)
  .max(100)
function get(s, x) {
  return s.pipelines
    ?.find((f) => f.projectId === x.ctx.projectId && f.userId === x.ctx.userId)
    ?.runs.find((r) => r.id === x.runId)
}
function update(x, fn) {
  if (!get(db, x)) return
  commit((s) => fn(get(s, x)))
}
function status(x, state) {
  const r = get(db, x)
  if (r && r.sync !== state && !r.stopped && r.sync !== 'received')
    update(x, (item) => {
      item.sync = state
    })
}
function finish(x, reason, notify = true) {
  if (x.closed) return
  x.closed = true
  sessions.delete(x)
  if (x.wait) x.wait.reject(reason)
  const r = get(db, x)
  if (r && r.sync !== 'received' && !r.stopped)
    update(x, (item) => {
      stopAll(item)
      item.sync = reason
    })
  if (notify && x.peer) x.channel.send({ type: 'bye', reason }, x.peer)
  if (notify && !x.host && x.started) x.channel.send({ type: 'bye', reason })
  setTimeout(x.channel.close, 600).unref()
}
function stateOf(r) {
  return r.tasks.map((t) => {
    if (t.status === 'done') return { state: 'done' }
    if (!t.assignee) return { state: 'manual' }
    const job = t.execution
    // Keep the local lookup stage out of the wire enum understood by earlier clients.
    if (job?.state === 'running')
      return {
        state: 'running',
        stage: job.stage === 'Поиск навыков' ? undefined : job.stage,
        chars: job.chars,
      }
    return { state: job?.state === 'failed' ? 'failed' : 'queued' }
  })
}
function progress(x, r) {
  if (!x.channel.isOnline()) return
  const now = Date.now()
  const states = stateOf(r)
  const key = JSON.stringify(states)
  if (x.lastState !== key || now - x.sent >= 7000) {
    x.lastState = key
    x.sent = now
    x.channel.send({ type: 'state', seq: ++x.seq, states })
  }
  // Transfer one answer at a time until the owner acknowledges its index.
  const i = r.tasks.findIndex((t, i) => t.status === 'done' && !x.acked.has(i))
  if (i >= 0 && (x.sending !== i || now - x.answerAt >= 4000)) {
    const result = r.tasks[i].result
    try {
      rejectKeys(result)
    } catch {
      finish(x, 'blocked')
      return
    }
    x.sending = i
    x.answerAt = now
    x.channel.send({ type: 'answer', i, result })
  }
}
function onOwner(x, m, peer) {
  const r = get(db, x)
  if (!r || r.stopped || Date.now() >= x.until) return
  const reply = (type, fields) => x.channel.send({ type, ...fields }, peer)
  if (x.peer && x.peer !== peer) {
    if (['hello', 'claim'].includes(m.type)) reply('taken')
    return
  }
  if (m.type === 'hello' && !x.peer) {
    status(x, 'opened')
    reply('plan', { plan: x.plan, until: x.until })
    return
  }
  if (m.type === 'claim' && m.digest === x.digest) {
    if (!x.peer) {
      x.peer = peer
      x.last = Date.now()
      status(x, 'connected')
    }
    reply('accepted')
    return
  }
  if (!x.peer) return
  if (complete(r)) {
    if (m.type === 'receipt') {
      finish(x, 'received', false)
      return
    }
    reply('received')
    return
  }
  if (m.type === 'bye') {
    finish(x, m.reason === 'blocked' ? 'blocked' : 'closed', false)
    return
  }
  if (m.type === 'state') {
    if (!Number.isSafeInteger(m.seq) || m.seq <= x.seq) return
    const parsed = info.safeParse(m.states)
    if (!parsed.success || parsed.data.length !== r.tasks.length) return
    x.seq = m.seq
    x.last = Date.now()
    const key = JSON.stringify(parsed.data)
    if (key !== x.lastState || r.sync !== 'connected') {
      x.lastState = key
      update(x, (item) => {
        item.sync = 'connected'
        parsed.data.forEach(({ state, stage, chars }, i) => {
          const t = item.tasks[i]
          if (!t.assignee || t.status === 'done') return
          const value = state === 'running' ? 'running' : state === 'failed' ? 'failed' : 'queued'
          const startedAt = value === 'running' ? t.execution?.startedAt || Date.now() : undefined
          t.status = value === 'running' ? 'running' : 'todo'
          t.execution = {
            state: value,
            chars,
            startedAt,
            provider: item.agents.find((a) => a.id === t.assignee).provider,
            stage:
              value === 'failed'
                ? item.reserveId
                  ? 'Ошибка резервного клиента. Проверьте запуск.'
                  : 'Ошибка клиента на Mac друга. Повтор доступен у него.'
                : stage || 'В очереди',
          }
        })
      })
    }
    reply('alive')
  }
  if (m.type === 'answer') {
    const { i, result } = m
    if (!Number.isInteger(i) || !r.tasks[i] || typeof result !== 'string' || result.length > 120000) return
    try {
      rejectKeys(result)
    } catch {
      finish(x, 'blocked')
      return
    }
    x.last = Date.now()
    if (r.tasks[i].status !== 'done')
      update(x, (item) => {
        const t = item.tasks[i]
        Object.assign(t, { status: 'done', progress: 100, result })
        delete t.execution
        item.sync = complete(item) ? 'received' : 'connected'
      })
    if (complete(get(db, x))) {
      x.disposeAt = Date.now() + 30000
      reply('received')
    } else reply('ack', { i })
  }
}
function onGuest(x, m) {
  if (m.type === 'taken') {
    finish(x, 'taken', false)
    return
  }
  if (m.type === 'reserve-offer' && x.wait?.kind === 'hello') {
    try {
      x.offer = verifyOffer(m.offer)
      x.plan = x.offer.plan
      x.until = x.offer.inviteUntil
      x.wait.resolve()
    } catch {
      finish(x, 'invalid', false)
    }
    return
  }
  if (m.type === 'plan' && x.wait?.kind === 'hello') {
    try {
      check(
        Number.isSafeInteger(m.until) && m.until > Date.now() && m.until <= Date.now() + 2 * hour + 300000,
        'Ссылка истекла.',
      )
      x.plan = livePlan(m.plan)
      x.digest = hash(JSON.stringify(x.plan))
      x.until = m.until
      x.wait.resolve()
    } catch {
      finish(x, 'invalid', false)
    }
    return
  }
  if (m.type === 'accepted' && x.wait?.kind === 'claim') {
    x.last = Date.now()
    x.started = true
    x.wait.resolve()
    return
  }
  if (m.type === 'bye') {
    finish(x, 'closed', false)
    return
  }
  if (!x.runId) return
  const r = get(db, x)
  if (!r || r.stopped) return
  if (m.type === 'received' && complete(r)) {
    status(x, 'received')
    x.channel.send({ type: 'receipt' })
    finish(x, 'received', false)
    return
  }
  if (m.type === 'ack' && m.i === x.sending) x.acked.add(m.i)
  if (m.type === 'ack' || m.type === 'alive') {
    x.last = Date.now()
    status(x, 'connected')
    if (m.type === 'ack') progress(x, r)
  }
}
function exchange(x, kind) {
  check(!x.wait && !x.closed, 'Подключение уже занято.')
  return new Promise((resolve, reject) => {
    const send = () => x.channel.send({ type: kind, digest: x.digest })
    const interval = setInterval(send, 2700)
    const timeout = setTimeout(() => finish(x, 'timeout'), 16500)
    const clear = () => {
      clearInterval(interval)
      clearTimeout(timeout)
      delete x.wait
    }
    x.wait = {
      kind,
      resolve() {
        clear()
        resolve()
      },
      reject(reason) {
        clear()
        const text =
          reason === 'taken'
            ? 'Друг уже запустил эту ссылку.'
            : reason === 'invalid'
              ? 'Некорректная схема или истекло время ссылки.'
              : 'Владелец не ответил. Проверьте ссылку и убедитесь, что оба приложения открыты.'
        reject(Object.assign(new Error(text), { status: 409 }))
      },
    }
    send()
  })
}

async function open(ctx, code) {
  check(sessions.size < 12, 'Слишком много подключений. Закройте предыдущие приглашения.')
  const x = {
    ctx,
    id: id(),
    host: !code,
    until: Date.now() + 2 * hour,
    created: Date.now(),
    last: Date.now(),
    seq: 0,
    acked: new Set(),
  }
  x.channel = channel(code, (message, peer) => {
    if (x.control) return x.control(message, peer)
    if (!x.closed) {
      if (x.host) onOwner(x, message, peer)
      else onGuest(x, message)
    }
  })
  sessions.add(x)
  try {
    await x.channel.open()
    return x
  } catch (e) {
    finish(x, 'offline', false)
    throw e
  }
}
export function invitation(userId, runId) {
  const x = [...sessions].find((x) => x.host && x.ctx.userId === userId && x.runId === runId && !x.peer)
  return x ? invitationPage + '#run=' + x.channel.code : undefined
}
export async function liveAction(userId, action, b) {
  const ctx = { userId, teamId: b.teamId, projectId: b.projectId }
  const { flow } = flowFor(db, userId, b.projectId, b.teamId)
  if (action === 'live-reserve' || action === 'live-reserve-link') {
    const code = action === 'live-reserve' ? await inviteReserve(ctx, b) : reserveControl(ctx, action)
    return { url: invitationPage + '#run=' + code }
  }
  if (action === 'live-reserve-revoke' || action === 'live-reserve-local') return reserveControl(ctx, action)
  if (action === 'live-create') {
    liveSource(ctx, b)
    const x = await open(ctx)
    try {
      x.plan = liveSource(ctx, b)
      x.digest = b.digest
      x.runId = edit(ctx, (f) => createRun(f, x.plan, 'remote', { until: x.until, sync: 'waiting' }).id)
      return { id: x.runId }
    } catch (e) {
      finish(x, 'closed')
      throw e
    }
  }
  if (action === 'live-preview') {
    check(b.code && typeof b.code === 'string', 'Вставьте ссылку Flockwork.')
    check(
      !ownReserveLink(b.code) && ![...sessions].some((x) => x.host && x.channel.code === b.code),
      'Откройте эту ссылку на Mac друга.',
    )
    const x = await open(ctx, b.code)
    await exchange(x, 'hello')
    return {
      plan: x.plan,
      until: x.until,
      joinId: x.id,
      reserve: x.offer && {
        choices: x.offer.choices,
        at: x.offer.at,
        zone: x.offer.zone,
        expires: x.offer.expires,
      },
    }
  }
  const x = [...sessions].find(
    (x) =>
      !x.host &&
      x.id === b.joinId &&
      x.ctx.userId === userId &&
      x.ctx.teamId === ctx.teamId &&
      x.ctx.projectId === ctx.projectId,
  )
  check(x && !x.runId && !x.wait && !x.started && x.until > Date.now(), 'Откройте ссылку заново.', 409)
  if (action === 'live-dismiss') {
    finish(x, 'closed', false)
    return
  }
  if (action === 'live-reserve-approve' && x.offer) {
    await acceptReserve(x, b.provider, b.approved)
    sessions.delete(x)
    return
  }
  check(action === 'live-start' && x.plan && !x.offer, 'Неизвестное действие.')
  check(
    !flow?.runs.some((r) => !r.stopped && !complete(r)),
    'Сначала завершите активный запуск или выберите другой проект.',
  )
  await exchange(x, 'claim')
  try {
    check(!x.closed && x.until > Date.now(), 'Ссылка уже закрыта.')
    x.runId = edit(ctx, (f) => createRun(f, x.plan, 'peer', { until: x.until, sync: 'connected' }).id)
    return { id: x.runId }
  } catch (e) {
    finish(x, 'closed')
    throw e
  }
}

function sync() {
  const now = Date.now()
  for (const x of sessions) {
    if (x.disposeAt) {
      if (x.disposeAt <= now) finish(x, 'received', false)
      continue
    }
    if (x.until <= now) {
      finish(x, 'expired')
      continue
    }
    if (!x.runId) {
      if (now - x.created > 15 * 60000) finish(x, 'timeout', false)
      continue
    }
    const r = get(db, x)
    if (!r || r.stopped) {
      finish(x, 'closed')
      continue
    }
    if (r.reserveId && !x.host && r.tasks.some((t) => t.execution?.state === 'failed')) {
      progress(x, r)
      finish(x, 'closed')
      continue
    }
    if (x.host && !x.peer) {
      if (!x.channel.isOnline()) status(x, 'offline')
      else if (r.sync === 'offline') status(x, 'waiting')
      continue
    }
    if (!x.channel.isOnline() || now - x.last > 22000) status(x, 'offline')
    if (!x.host) progress(x, r)
  }
}
export function initializeLive() {
  const stale = (r) => ['peer', 'remote'].includes(r.mode) && r.sync !== 'received' && !r.stopped
  if (db.pipelines?.some((f) => f.runs.some(stale)))
    commit((s) => {
      for (const f of s.pipelines)
        for (const r of f.runs)
          if (stale(r)) {
            stopAll(r)
            r.sync = 'closed'
          }
    })
  initializeReserve((ctx, r, channel, peer) => {
    const host = r.mode === 'remote'
    const x = {
      ctx,
      runId: r.id,
      dispatch: r.dispatchId,
      host,
      peer,
      started: true,
      channel,
      until: r.until,
      last: Date.now(),
      acked: new Set(),
      seq: 0,
    }
    x.receive = (m) => {
      if (host) onOwner(x, m, peer)
      else onGuest(x, m)
    }
    sessions.add(x)
    return x
  })
  let pending = false
  events.on('change', () => {
    if (!pending) {
      pending = true
      setImmediate(() => {
        pending = false
        sync()
      })
    }
  })
  setInterval(sync, 1000).unref()
}
