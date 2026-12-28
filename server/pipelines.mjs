import { confirmedFolder } from './workfolders.mjs'
import { z } from 'zod'
import { specialtyKeys } from '../src/specialties.js'
import { db, commit, check, id, hash, secret, task, events } from './store.mjs'
import { queue, stop, busy } from './runner.mjs'
import { endpoint, postResults, vault } from './webhook.mjs'

const key = z.string().regex(/^[a-f0-9]{16}$/)
const label = z.string().trim().min(1).max(90)
const text = z.string().max(12000)
const skill = z.enum(specialtyKeys).optional()
const step = z.strictObject({
  title: label,
  description: text,
  skill,
  depends: z.array(z.int().min(0).max(99)).max(99),
  agent: z
    .strictObject({
      provider: z.enum(['ChatGPT', 'Claude', 'Grok']),
      name: label,
      instructions: text,
      specialty: skill,
    })
    .nullable(),
})
const planSchema = z.strictObject({ name: label, steps: z.array(step).min(1).max(100) })
const ticket = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
const result = z.string().max(120000)
const packet = z.discriminatedUnion('format', [
  z.strictObject({ format: z.literal('potok-run-1'), until: z.int().positive(), ticket, plan: planSchema }),
  z.strictObject({
    format: z.literal('potok-results-1'),
    ticket,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    results: z.array(result).min(1).max(100),
  }),
])
const fingerprint = (plan) => hash(JSON.stringify(plan))
const limit = 24 * 3600000
const parse = (schema, value) => {
  const parsed = schema.safeParse(value)
  check(parsed.success, 'Проверьте формат файла и поля пайплайна.')
  return parsed.data
}
function validate(plan) {
  check(
    Buffer.byteLength(JSON.stringify(plan)) <= 400000,
    'Схема слишком большая. Оставьте до 400 КБ текста.',
  )
  const done = new Set(),
    path = new Set()
  function visit(i) {
    if (done.has(i)) return
    check(!path.has(i), 'В схеме есть цикл.')
    path.add(i)
    const row = plan.steps[i]
    check(row && row.depends.length === new Set(row.depends).size, 'Проверьте связи между шагами.')
    row.depends.forEach(visit)
    path.delete(i)
    done.add(i)
  }
  plan.steps.forEach((_, i) => visit(i))
  return plan
}
// Build a fresh allowlist for export. Never serialize a project or agent object.
function source(g, p, userId) {
  check(p.tasks.length && p.tasks.length <= 100, 'Для запуска нужно от 1 до 100 задач.')
  const steps = p.tasks.map((t) => {
    const a = g.agents.find((i) => i.id === t.assignee)
    check(!a || a.owner === userId, 'Сначала назначьте агентов, которые принадлежат вам.')
    return {
      title: t.title,
      description: t.description,
      ...(t.skill && { skill: t.skill }),
      depends: t.depends.map((d) => p.tasks.findIndex((i) => i.id === d)),
      agent: a
        ? {
            name: a.name,
            provider: a.provider,
            instructions: a.instructions,
            ...(a.specialty && { specialty: a.specialty }),
          }
        : null,
    }
  })
  return validate(parse(planSchema, { name: p.name, steps }))
}
function rejectKeys(value) {
  check(
    !/(?:ptk_[\w-]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|xai-[\w-]{20,}|gh[pousr]_[\w-]{20,}|-----BEGIN [^"]*?PRIVATE KEY-----|bearer\s+[\w.\-]{10,}|(?:password|пароль|api[_-]?key|token)\s*[:=]\s*[^\s"]{6,})/iu.test(
      JSON.stringify(value),
    ),
    'Похоже, в тексте есть секрет. Уберите его перед передачей.',
  )
}

function flowFor(s, userId, projectId, teamId) {
  const g = s.teams.find((i) => i.id === teamId && i.members.includes(userId))
  const p = g?.projects.find((i) => i.id === projectId)
  check(p, 'Нет доступа к проекту.', 403)
  const flow = s.pipelines?.find((f) => f.projectId === projectId && f.userId === userId)
  return { g, p, flow }
}
function edit(ctx, fn) {
  return commit((s) => {
    const { g, p, flow } = flowFor(s, ctx.userId, ctx.projectId, ctx.teamId)
    const f = flow || { ...ctx, runs: [], grants: [] }
    if (!flow) (s.pipelines ??= []).push(f)
    return fn(f, g, p, s)
  })
}

const complete = (r) => r.tasks.every((t) => t.status === 'done')
const failed = (r) => r.tasks.some((t) => t.execution?.state === 'failed')
const ready = (r, t) => t.depends.every((d) => r.tasks.find((i) => i.id === d)?.status === 'done')
function summary(r) {
  const { id, name, mode, created, delivery, until } = r
  const state = r.stopped
    ? 'stopped'
    : ['waiting', 'opened'].includes(r.sync)
      ? 'waiting'
      : r.mode === 'peer' && complete(r) && r.sync !== 'received'
        ? 'syncing'
        : complete(r)
          ? 'done'
          : failed(r)
            ? 'failed'
            : r.tasks.some((t) => !t.assignee && t.status === 'todo' && ready(r, t))
              ? 'manual'
              : 'running'
  return {
    id,
    name,
    mode,
    created,
    state,
    sync: r.sync,
    reserved: !!r.reserveId,
    until,
    delivery,
    total: r.tasks.length,
    done: r.tasks.filter((t) => t.status === 'done').length,
  }
}
function findRun(f, runId) {
  const r = f?.runs.find((r) => r.id === runId)
  check(r, 'Запуск не найден.', 404)
  return r
}
function publicReserve({
  side,
  provider,
  at,
  zone,
  expires,
  inviteUntil,
  approved,
  using,
  plan,
  notice,
  choices,
}) {
  return {
    side,
    provider,
    at,
    zone,
    expires,
    inviteUntil,
    approved,
    using,
    name: plan.name,
    count: plan.steps.length,
    notice,
    choices,
  }
}
export function pipelineStatus(userId, teamId, projectId) {
  const flows = (db.pipelines || []).filter(
    (f) =>
      f.userId === userId && (!teamId || f.teamId === teamId) && (!projectId || f.projectId === projectId),
  )
  return flows.map((f) => ({
    projectId: f.projectId,
    schedule: f.schedule && {
      at: f.schedule.at,
      enabled: f.schedule.enabled,
      auto: f.schedule.auto,
      notice: f.schedule.notice,
    },
    runs: f.runs.map(summary),
    ...(teamId &&
      f.reserve && {
        reserve: {
          side: f.reserve.side,
          approved: f.reserve.approved,
          using: !!f.reserve.using,
          expires: f.reserve.expires,
        },
      }),
    ...(!teamId && {
      hook: f.hook?.host,
      reserve: f.reserve && publicReserve(f.reserve),
      grants: f.grants
        .filter((a) => a.until > Date.now())
        .map(({ id, until, plan }) => ({ id, until, name: plan.name })),
    }),
  }))
}
export function runView(userId, runId) {
  const f = db.pipelines?.find((f) => f.userId === userId && f.runs.some((r) => r.id === runId))
  const r = findRun(f, runId)
  flowFor(db, userId, f.projectId, f.teamId)
  return { ...summary(r), tasks: r.tasks, agents: r.agents }
}

function createRun(f, plan, mode, extra = {}) {
  check(
    mode === 'returned' || mode === 'remote' || !f.runs.some((r) => !r.stopped && !complete(r)),
    'Сначала завершите или остановите предыдущий запуск этого проекта.',
    409,
  )
  const r = {
    id: id(),
    name: plan.name,
    mode,
    created: Date.now(),
    agents: [],
    history: [],
    tasks: [],
    ...extra,
  }
  r.tasks = plan.steps.map(({ title, agent, description, skill }) => {
    let assignee = null
    if (agent) {
      assignee = id()
      r.agents.push({ ...agent, id: assignee, owner: f.userId })
    }
    const card = task(title, assignee, 0, 0, description)
    if (skill) card.skill = skill
    return card
  })
  r.tasks.forEach((t, i) => {
    t.depends = plan.steps[i].depends.map((index) => r.tasks[index].id)
    if (!['returned', 'remote'].includes(mode) && t.assignee) queue(r, r, t, f.userId, r.folderId)
  })
  f.runs.unshift(r)
  return r
}

function remember(s, ticket, until) {
  s.usedCopies = (s.usedCopies || []).filter((c) => c.until > Date.now())
  s.usedCopies.push({ digest: hash(ticket), until })
}
function readPacket(f, body) {
  const file = parse(packet, body)
  if (file.format === 'potok-run-1') {
    check(
      file.until > Date.now() && file.until <= Date.now() + limit + 300000,
      'Срок запуска истёк или часы компьютеров расходятся.',
    )
    check(
      !db.usedCopies?.some((c) => c.digest === hash(file.ticket)),
      'Эта копия уже использована или создана на этом Mac.',
      409,
    )
    validate(file.plan)
    rejectKeys(file.plan)
    return { file, plan: file.plan }
  }
  const grant = f?.grants.find((g) => g.digest === hash(file.ticket))
  check(
    grant && grant.until > Date.now(),
    'Откройте исходный проект. Возможно, передача уже завершена, отозвана или истекла.',
    409,
  )
  check(
    file.digest === fingerprint(grant.plan) && file.results.length === grant.plan.steps.length,
    'Результаты относятся к другой схеме.',
  )
  rejectKeys(file.results)
  return { file, plan: grant.plan, grant }
}

const schedule = z.strictObject({ at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), auto: z.boolean() })
const hookFields = z.strictObject({
  url: z.string().max(2048),
  token: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
})
const pad = (n) => String(n).padStart(2, '0')
function clock(d) {
  return {
    date: [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-'),
    time: pad(d.getHours()) + ':' + pad(d.getMinutes()),
  }
}
function clearAuto(f) {
  for (const r of f.runs) delete r.autoHook
}
function pause(f, notice) {
  clearAuto(f)
  if (f.schedule) Object.assign(f.schedule, { enabled: false, notice })
}
function stopAll(r) {
  for (const t of r.tasks) if (busy(t)) stop(r, r, t, 'stopped', 'Запуск остановлен')
  r.stopped = true
}
// Rebuild the exact same snapshot at preview and at invitation creation. An
// optional substitute for human steps never changes a project or its schedule.
function previewSource(g, p, flow, userId, { sourceId, manualAgentId }) {
  const saved = sourceId && findRun(flow, sourceId)
  check(!saved || ['local', 'daily'].includes(saved.mode), 'Нужен собственный запуск.')
  let plan = saved ? source(saved, saved, userId) : source(g, p, userId)
  const manualCount = plan.steps.filter((s) => !s.agent).length
  if (manualAgentId) {
    const agent = g.agents.find((a) => a.id === manualAgentId && a.owner === userId)
    check(agent && manualCount, 'Проверьте задания и выбранного агента.')
    const { provider, name, instructions } = agent
    for (const step of plan.steps)
      step.agent ??= { provider, name, instructions, ...(agent.specialty && { specialty: agent.specialty }) }
    plan = validate(parse(planSchema, plan))
  }
  return { plan, digest: fingerprint(plan), sourceId: saved?.id, manualCount, manualAgentId }
}
export async function pipelineAction(userId, action, b) {
  const ctx = { userId, teamId: parse(key, b.teamId), projectId: parse(key, b.projectId) }
  const { g, p, flow } = flowFor(db, userId, ctx.projectId, ctx.teamId)
  if (action === 'preview') {
    if (b.file !== undefined) {
      const { file, plan } = readPacket(flow, b.file)
      return { plan, format: file.format, results: file.results, until: file.until }
    }
    return previewSource(g, p, flow, userId, b)
  }
  if (action === 'hook') {
    check(!flow?.hook, 'Сначала отключите текущий вебхук.')
    const input = parse(hookFields, b.hook)
    const hook = { id: id() + id(), host: endpoint(input.url).hostname }
    await vault('store', hook.id, JSON.stringify(input))
    try {
      edit(ctx, (f) => {
        check(!f.hook, 'Вебхук уже установлен.')
        f.hook = hook
      })
    } catch (e) {
      await vault('remove', hook.id)
      throw e
    }
    return
  }
  if (action === 'unhook') {
    check(flow?.hook, 'Вебхук не настроен.')
    check(!flow.runs.some((r) => r.delivery === 'sending'), 'Дождитесь отправки.')
    await vault('remove', flow.hook.id)
    return edit(ctx, (f) => {
      check(f.hook?.id === flow.hook.id, 'Вебхук изменился.')
      delete f.hook
      if (f.schedule?.auto) pause(f, 'Вебхук отключён.')
    })
  }
  if (action === 'send') return deliver(ctx, b.runId, b.host, false)
  if (action === 'results') {
    const r = findRun(flow, b.runId)
    check(
      complete(r) && r.mode === 'guest' && r.until > Date.now(),
      'Завершите запуск до истечения срока передачи.',
    )
    const results = r.tasks.map((t) => t.result)
    rejectKeys(results)
    check(
      Buffer.byteLength(JSON.stringify(results)) < 14998000,
      'Ответы занимают больше 15 МБ. Уменьшите объём заданий.',
    )
    return { format: 'potok-results-1', ticket: r.ticket, digest: r.digest, results }
  }
  return edit(ctx, (f, g, p, s) => {
    if (action === 'import') {
      const { file, plan, grant } = readPacket(f, b.file)
      if (grant) {
        const r = createRun(f, plan, 'returned')
        r.tasks.forEach((t, i) =>
          Object.assign(t, { result: file.results[i], progress: 100, status: 'done' }),
        )
        f.grants = f.grants.filter((a) => a !== grant)
        return { id: r.id }
      }
      remember(s, file.ticket, file.until)
      return {
        id: createRun(f, plan, 'guest', { ticket: file.ticket, until: file.until, digest: fingerprint(plan) })
          .id,
      }
    }
    if (action === 'revoke') {
      check(
        f.grants.some((a) => a.id === b.id),
        'Передача не найдена.',
      )
      f.grants = f.grants.filter((a) => a.id !== b.id)
      return
    }
    if (action === 'disable') {
      clearAuto(f)
      delete f.schedule
      return
    }
    if (['start', 'schedule', 'export'].includes(action)) {
      const saved = b.sourceId && findRun(f, b.sourceId)
      check(
        !saved || (action === 'export' && ['local', 'daily'].includes(saved.mode)),
        'Нужен собственный запуск.',
      )
      const plan = saved ? source(saved, saved, userId) : source(g, p, userId)
      check(fingerprint(plan) === b.digest, 'Схема изменилась. Проверьте её ещё раз.', 409)
      if (action === 'start') {
        const folderId = confirmedFolder(s, userId, p.id, b.folderId)
        return { id: createRun(f, plan, 'local', folderId ? { folderId } : {}).id }
      }
      if (action === 'schedule') {
        const { at, auto } = parse(schedule, b.schedule)
        check(f.reserve?.side !== 'owner', 'Отключите резерв перед изменением расписания.')
        check(
          !auto || (f.hook && f.hook.host === b.host && plan.steps.every((i) => i.agent)),
          'Для автоотправки нужны вебхук и только шаги агентов.',
        )
        const { date, time } = clock(new Date())
        clearAuto(f)
        f.schedule = {
          at,
          auto,
          enabled: true,
          hookId: auto ? f.hook.id : undefined,
          digest: b.digest,
          last: time >= at ? date : undefined,
        }
        return
      }
      rejectKeys(plan)
      f.grants = f.grants.filter((a) => a.until > Date.now())
      check(f.grants.length < 10, 'Отзовите одну из активных передач.')
      const ticket = secret(),
        until = Date.now() + limit
      remember(s, ticket, until)
      f.grants.unshift({ id: id(), digest: hash(ticket), until, plan })
      return { format: 'potok-run-1', ticket, until, plan }
    }
    const r = findRun(f, b.runId)
    if (action === 'delete') {
      check(r.mode !== 'peer' || r.stopped || r.sync === 'received', 'Дождитесь передачи результатов.')
      check((r.stopped || complete(r)) && r.delivery !== 'sending', 'Сначала остановите запуск.')
      f.runs = f.runs.filter((i) => i !== r)
      return
    }
    if (action === 'stop' && !r.stopped && (!complete(r) || (r.mode === 'peer' && r.sync !== 'received')))
      return stopAll(r)
    check(!r.stopped && !complete(r), 'Запуск уже завершён.')
    check(r.mode !== 'remote', 'Этот шаг выполняется на другом Mac.', 403)
    const t = r.tasks.find((i) => i.id === b.taskId)
    check(t && ready(r, t) && t.status === 'todo', 'Сначала завершите предыдущие шаги.')
    if (action === 'retry') {
      check(!r.reserveId, 'Повтор не входит в разрешение на ежедневный запуск.')
      check(t.execution?.state === 'failed', 'Повтор доступен после ошибки.')
      if (r.folderId) confirmedFolder(s, userId, p.id, r.folderId)
      return queue(r, r, t, userId, r.folderId)
    }
    check(action === 'manual' && !t.assignee, 'Действие недоступно.')
    Object.assign(t, { result: parse(result.trim().min(1), b.result), progress: 100, status: 'done' })
  })
}

async function deliver(ctx, runId, host, auto) {
  const { flow: f } = flowFor(db, ctx.userId, ctx.projectId, ctx.teamId)
  const r = findRun(f, runId)
  check(
    complete(r) && !r.stopped && !['guest', 'peer'].includes(r.mode) && !r.delivery,
    'Отправка недоступна или уже выполнена.',
    409,
  )
  check(
    f.hook && f.hook.host === host && (!auto || (r.mode === 'daily' && r.autoHook === f.hook.id)),
    'Проверьте адрес вебхука.',
  )
  const body = {
    runId: r.id,
    name: r.name,
    steps: r.tasks.map((t) => ({ title: t.title, result: t.result })),
  }
  edit(ctx, (draft) => {
    findRun(draft, runId).delivery = 'sending'
  })
  let state = 'sent'
  try {
    await postResults(f.hook, body)
  } catch {
    state = 'unknown'
  }
  if (!db.pipelines.some((f) => f.runs.some((r) => r.id === runId))) return
  edit(ctx, (draft) => {
    findRun(draft, runId).delivery = state
    if (auto && state === 'unknown') pause(draft, 'Проверьте доставку перед повторным включением.')
  })
  return { delivery: state }
}

// Reserve runs are always separate from local jobs and never inherit webhook authority.
export function validReserve(f, g, p, now = Date.now()) {
  const a = f.reserve
  if (!a || a.expires <= now || (!a.approved && a.inviteUntil <= now)) return false
  if (a.side === 'friend') return true
  try {
    return (
      f.schedule?.enabled &&
      f.schedule.at === a.at &&
      a.digest === f.schedule.digest &&
      a.digest === fingerprint(source(g, p, f.userId)) &&
      a.zone === Intl.DateTimeFormat().resolvedOptions().timeZone
    )
  } catch {
    return false
  }
}
function dispatchReserve(f, day, now) {
  const a = f.reserve
  a.using = true
  a.last = day
  const plan = structuredClone(a.plan)
  for (const s of plan.steps) Object.assign(s.agent, { provider: a.provider, name: a.provider })
  createRun(f, plan, 'remote', {
    reserveId: a.id,
    until: Math.min(a.expires, now + 7200000),
    sync: 'waiting',
  })
}
function handleFailure(ctx, runId) {
  edit(ctx, (f, g, p) => {
    const r = findRun(f, runId)
    if (r.paused || r.stopped || !f.schedule?.enabled) return
    r.paused = true
    const a = f.reserve
    const errors = r.tasks.map((t) => t.execution).filter((job) => job?.state === 'failed')
    if (
      a?.side === 'owner' &&
      a.approved &&
      !a.using &&
      validReserve(f, g, p) &&
      r.scheduleDigest === a.digest &&
      r.day === clock(new Date()).date &&
      a.last !== r.day &&
      errors.length &&
      errors.every((job) => job.quota && job.provider !== a.provider) &&
      !f.runs.some((other) => other !== r && !other.stopped && !complete(other))
    ) {
      stopAll(r)
      delete r.autoHook
      dispatchReserve(f, r.day, Date.now())
      f.schedule.notice = 'Лимит исчерпан. Схема передана резервному исполнителю с первого шага.'
    } else pause(f, 'Клиент вернул ошибку. Проверьте запуск перед включением расписания.')
  })
}
export function tick(now = new Date()) {
  const { date, time } = clock(now)
  for (const flow of db.pipelines || []) {
    const { schedule: sch, userId, teamId, projectId } = flow
    if (!sch?.enabled || sch.last >= date || time < sch.at) continue
    const ctx = { userId, teamId, projectId }
    edit(ctx, (f, g, p) => {
      const schedule = f.schedule
      schedule.last = date
      let plan
      try {
        plan = source(g, p, userId)
      } catch {}
      if (
        !plan ||
        fingerprint(plan) !== schedule.digest ||
        (schedule.auto && f.hook?.id !== schedule.hookId)
      ) {
        pause(f, 'Схема или настройки изменились. Проверьте шаги и включите расписание заново.')
        return
      }
      if (f.runs.some((r) => !r.stopped && !complete(r))) {
        schedule.notice = 'Сегодняшний запуск пропущен. Предыдущий ещё не завершён.'
        return
      }
      if (f.lastDaily === date) return
      f.lastDaily = date
      delete schedule.notice
      if (f.reserve?.side === 'owner' && f.reserve.using && validReserve(f, g, p, now.getTime()))
        dispatchReserve(f, date, now.getTime())
      else
        createRun(f, plan, 'daily', { autoHook: schedule.hookId, day: date, scheduleDigest: schedule.digest })
    })
  }
}

export function initializePipelines() {
  // Do not repeat outbound requests after a crash. Stop daily attempts on a client error.
  const removing = new Set()
  const inspect = () => {
    for (const key of db.orphanedHooks || []) {
      if (removing.has(key)) continue
      removing.add(key)
      void vault('remove', key)
        .then(() =>
          commit((s) => {
            s.orphanedHooks = s.orphanedHooks.filter((k) => k !== key)
          }),
        )
        .catch(() => {})
        .finally(() => removing.delete(key))
    }
    for (const f of db.pipelines || []) {
      const { userId, teamId, projectId } = f
      const ctx = { userId, teamId, projectId }
      for (const r of f.runs) {
        if (
          r.mode === 'remote' &&
          r.reserveId &&
          f.reserve?.id === r.reserveId &&
          failed(r) &&
          f.schedule?.enabled
        ) {
          edit(ctx, (draft) =>
            pause(draft, 'Ошибка резервного клиента. Проверьте запуск перед включением расписания.'),
          )
          break
        }
        if (r.mode !== 'daily' || r.stopped || r.delivery) continue
        if (failed(r) && f.schedule?.enabled && !r.paused) handleFailure(ctx, r.id)
        if (
          complete(r) &&
          r.autoHook &&
          f.schedule?.enabled &&
          f.schedule.hookId === r.autoHook &&
          f.hook?.id === r.autoHook
        )
          void deliver(ctx, r.id, f.hook.host, true).catch(() => {})
      }
    }
  }
  if (
    db.pipelines?.some((f) => f.runs.some((r) => r.delivery === 'sending' || (r.autoHook && !r.delivery)))
  ) {
    commit((s) => {
      for (const f of s.pipelines)
        for (const r of f.runs) {
          if (r.delivery === 'sending') {
            r.delivery = 'unknown'
            if (r.autoHook) pause(f, 'Проверьте доставку после перезапуска.')
          }
          if (r.autoHook && !r.delivery) pause(f, 'Проверьте прерванный запуск после перезапуска.')
        }
    })
  }
  let scheduled = false
  events.on('change', () => {
    if (scheduled) return
    scheduled = true
    setImmediate(() => {
      scheduled = false
      inspect()
    })
  })
  inspect()
  tick()
  setInterval(() => tick(), 15000).unref()
}

// Only the local device routes import these operations. Nothing here authorizes a remote launch.
export function livePlan(plan) {
  const safe = validate(parse(planSchema, plan))
  rejectKeys(safe)
  return safe
}
export function liveSource(ctx, b) {
  const { g, p, flow } = flowFor(db, ctx.userId, ctx.projectId, ctx.teamId)
  const { plan, digest } = previewSource(g, p, flow, ctx.userId, b)
  check(digest === b.digest, 'Схема изменилась. Проверьте её ещё раз.', 409)
  check(
    !flow?.runs.some((r) => r.mode === 'remote' && !r.stopped && !complete(r)),
    'У этого проекта уже есть активная ссылка.',
  )
  return livePlan(plan)
}
export { edit, flowFor, createRun, complete, stopAll, rejectKeys, clock }
