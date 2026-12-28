import { develop } from './development.mjs'
import { folderFor, verifyFolder } from './workfolders.mjs'
import { check, commit, db, events, id, log } from './store.mjs'
import { readReport } from './skillMix.mjs'
import { execute } from './clients.mjs'
import { promptLimit, taskPrompt } from './taskPrompt.mjs'
import { onlineEnabled, lookupFor } from './skillLookup.mjs'
import { assignment } from './taskSkills.mjs'

export const busy = (t) => ['queued', 'running'].includes(t?.execution?.state)
const active = new Map()
const blocked = (p, t) => t.depends.some((dep) => p.tasks.find((i) => i.id === dep)?.status !== 'done')
export function queue(g, p, t, userId, folderId) {
  const agent = g.agents.find((a) => a.id === t.assignee)
  check(agent && agent.owner === userId, 'Запустить можно только своего агента с этого Mac.', 403)
  check(!busy(t) && ['todo', 'running'].includes(t.status), 'Задача уже выполняется или ждёт проверки.', 409)
  t.status = 'todo'
  t.progress = 0
  t.version++
  t.execution = {
    id: id(),
    owner: userId,
    ...(folderId && { folderId }),
    provider: agent.provider,
    state: 'queued',
    queuedAt: Date.now(),
    stage: 'В очереди',
  }
  log(g, userId, 'Запуск запланирован · ' + t.title, p, t.id)
}
export function stop(g, p, t, state, message) {
  const job = t.execution
  job.state = state
  job.finishedAt = Date.now()
  job.stage = message
  t.status = 'todo'
  t.progress = 0
  t.version++
  log(g, job.owner, (state === 'failed' ? 'Ошибка запуска' : 'Запуск отменён') + ' · ' + t.title, p, t.id)
}

function* jobs(s) {
  for (const flow of s.pipelines || [])
    for (const r of flow.runs)
      if (r.mode !== 'remote')
        for (const t of r.tasks)
          if (busy(t)) yield { g: r, p: r, t, job: t.execution, pipeline: true, projectId: flow.projectId }

  for (const g of s.teams)
    for (const p of g.projects) for (const t of p.tasks) if (busy(t)) yield { g, p, t, job: t.execution }
}
function find(s, key) {
  return [...jobs(s)].find((row) => row.job.id === key)
}
function write(key, apply) {
  if (!find(db, key)) return
  commit((s) => {
    const { g, p, t, job } = find(s, key)
    apply(g, p, t, job)
  })
}
async function start(row) {
  const { id: key, provider } = row.job
  const controller = new AbortController()
  active.set(provider, { key, controller, folderId: row.job.folderId })
  let last = 0
  try {
    let folder
    if (row.job.folderId) {
      folder = folderFor(db, row.job.owner, row.projectId || row.p.id)
      check(
        folder?.id === row.job.folderId,
        'Рабочая папка изменилась. Проверьте настройки проекта и повторите запуск.',
        409,
      )
      verifyFolder(folder)
    }
    const context = assignment(
      row.t,
      row.g.agents.find((a) => a.id === row.t.assignee),
    )
    const { render, shortened } = taskPrompt(row, context)
    let prompt = render()
    const onlineSearch = !folder && onlineEnabled(row.job.owner)
    write(key, (g, p, t, job) => {
      if (shortened) job.shortenedInputs = shortened
      job.skills = context.skills.map((s) => s.name)
      job.state = 'running'
      job.stage = onlineSearch ? 'Поиск навыков' : 'Проверка входа'
      job.startedAt = Date.now()
      t.status = 'running'
      t.version++
      log(g, t.assignee, 'Начата работа · ' + t.title, p, t.id)
    })
    const candidates = new Set(context.skills.map((s) => s.name))
    if (onlineSearch) {
      const room = promptLimit - render([]).length + 2
      const { online, externalReferences } =
        room > 0
          ? await lookupFor(row.job.owner, row.t, controller.signal, room)
          : { online: { state: 'limit' } }
      if (controller.signal.aborted || !find(db, key)) return
      let status = online
      if (externalReferences) {
        const enriched = render(externalReferences)
        if (enriched.length <= promptLimit) {
          prompt = enriched
          for (const ref of externalReferences) candidates.add(ref.name)
        } else status = { state: 'limit' }
      }
      write(key, (_g, _p, _t, job) => {
        job.stage = 'Проверка входа'
        job.online = status
      })
    }
    const progress = (stage, chars, verification) => {
      const current = find(db, key)?.job
      if (!current || controller.signal.aborted) return
      if (!verification && stage === current.stage && (!chars || Date.now() - last < 550)) return
      last = Date.now()
      write(key, (_g, _p, _t, job) =>
        Object.assign(job, { stage, chars, ...(verification && { verification }) }),
      )
    }
    const answer = folder
      ? await develop(provider, prompt, folder, controller.signal, progress)
      : await execute(provider, prompt, controller.signal, progress)
    const { result, used } = candidates.size ? readReport(answer, key, candidates) : { result: answer }
    write(key, (g, p, t, job) => {
      if (used) job.usedSkills = used
      job.state = 'success'
      job.stage = 'Ответ готов'
      job.chars = result.length
      job.finishedAt = Date.now()
      t.result = result
      t.status = !row.pipeline && p.requireReview ? 'review' : 'done'
      t.progress = 100
      t.version++
      log(
        g,
        t.assignee,
        (t.status === 'review' ? 'Результат на проверке · ' : 'Шаг завершён · ') + t.title,
        p,
        t.id,
      )
    })
  } catch (error) {
    const safe = error.code ? 'Не удалось запустить клиент. Проверьте его установку.' : error.message
    write(key, (g, p, t, job) => {
      if (error.quota) job.quota = true
      stop(g, p, t, 'failed', safe)
    })
  } finally {
    active.delete(provider)
    wake()
  }
}
let scheduled = false,
  stopping = false
// An unsaved planning request shares the normal per-provider slot. It has no
// persistent job, so neither input nor draft is put in a workspace or replayed.
export async function runPreview(provider, prompt, controller) {
  check(
    !stopping && !active.has(provider),
    'Клиент занят. Дождитесь завершения задачи или выберите другого агента.',
    409,
  )
  active.set(provider, { controller })
  try {
    return await execute(provider, prompt, controller.signal, () => {})
  } catch (e) {
    check(false, e.code ? 'Не удалось открыть клиент. Проверьте установку.' : e.message, 409)
  } finally {
    active.delete(provider)
    wake()
  }
}
function wake() {
  if (scheduled || stopping) return
  scheduled = true
  setImmediate(() => {
    scheduled = false
    if (stopping) return
    for (const { key, controller } of active.values()) if (key && !find(db, key)) controller.abort()
    const pending = [...jobs(db)].filter(
      ({ job, p, t }) =>
        job.state === 'queued' && !(p.mode === 'peer' && p.sync === 'offline') && !blocked(p, t),
    )
    pending.sort((a, b) => a.job.queuedAt - b.job.queuedAt)
    for (const row of pending) {
      if (active.has(row.job.provider)) continue
      if (row.job.folderId && [...active.values()].some((a) => a.folderId === row.job.folderId)) continue
      void start(row)
    }
  })
}
export function initializeRunner() {
  // An interrupted request may already have spent subscription usage. Never replay it on restart.
  if ([...jobs(db)].some((row) => row.job.state === 'running'))
    commit((s) => {
      for (const { g, p, t, job } of jobs(s))
        if (job.state === 'running')
          stop(g, p, t, 'failed', 'Сервер был перезапущен. Проверьте задачу перед повторным запуском.')
    })
  events.on('change', wake)
  wake()
  const shutdown = () => {
    stopping = true
    for (const { controller } of active.values()) controller.abort()
    if (!active.size) process.exit(0)
    setTimeout(() => process.exit(0), 2100)
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
