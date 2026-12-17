import { busy, queue, stop } from './runner.mjs'
import { arrange } from '../src/layout.js'
import { z } from 'zod'
import experiments from './experiments.json' with { type: 'json' }
import { check, commit, db, hash, id, log, project, secret, task, team } from './store.mjs'

const key = z.string().regex(/^[a-f0-9]{16}$/)
const label = z.string().trim().min(1).max(90)
const text = z.string().trim().max(12000)
const color = z.enum(['blue', 'purple', 'orange', 'green', 'pink'])
const status = z.enum(['todo', 'running', 'review', 'done'])
const point = {
  x: z.number().finite().min(-100000).max(100000),
  y: z.number().finite().min(-100000).max(100000),
}
const inProject = { projectId: key }
const target = { ...inProject, taskId: key }
const version = z.number().int().positive().optional()
const create = { title: label, description: text.optional(), assignee: key.nullable().optional() }
const agentFields = { name: label, instructions: text.optional() }
const list = z.array(key).max(500)
const actions = {}
const define = (name, access, description, fields, run) => {
  actions[name] = { access, description, schema: z.strictObject(fields), run }
}
export { actions }

function validateGraph(p, g) {
  const path = new Set(),
    visited = new Set()
  const visit = (t) => {
    check(t, 'Связанная задача не найдена')
    if (visited.has(t.id)) return
    check(!path.has(t.id), 'Эта связь создаст замкнутый круг')
    path.add(t.id)
    check(
      !t.assignee || g.members.includes(t.assignee) || g.agents.some((a) => a.id === t.assignee),
      'Исполнитель не найден',
    )
    check(new Set(t.depends).size === t.depends.length, 'Связь уже существует')
    for (const dep of t.depends) visit(p.tasks.find((a) => a.id === dep))
    path.delete(t.id)
    visited.add(t.id)
  }
  p.tasks.forEach(visit)
  check(
    !p.tasks.some((t) => t.status !== 'todo' && blocked(p, t)),
    'Активная или завершённая задача не может зависеть от незавершённой. Сначала верните её в очередь.',
  )
}
const blocked = (p, t) => t.depends.some((dep) => p.tasks.find((i) => i.id === dep)?.status !== 'done')
function position(p, depends = []) {
  const parents = p.tasks.filter((t) => depends.includes(t.id))
  if (parents.length) {
    const x = Math.max(...parents.map((t) => t.x)) + 386
    let y = parents.reduce((sum, t) => sum + t.y, 0) / parents.length
    while (p.tasks.some((t) => Math.abs(t.x - x) < 280 && Math.abs(t.y - y) < 190)) y += 218
    return { x, y }
  }
  if (!p.tasks.length) return { x: 0, y: 0 }
  const last = p.tasks.at(-1)
  let y = last.y
  while (p.tasks.some((t) => Math.abs(t.x - last.x) < 280 && Math.abs(t.y - y) < 190)) y += 218
  return { x: last.x, y }
}
function unassign(g, owner) {
  for (const p of g.projects)
    for (const t of p.tasks)
      if (t.assignee === owner) {
        if (busy(t)) stop(g, p, t, 'stopped', 'Исполнитель удалён')
        delete t.execution
        t.assignee = null
        t.version++
      }
}
function removeAgent(s, g, a) {
  unassign(g, a.id)
  g.agents = g.agents.filter((i) => i !== a)
  s.tokens = s.tokens.filter((k) => k.agentId !== a.id)
}

define('rename_profile', 'web', 'Изменить имя', { name: label }, ({ s, userId }, a) => {
  s.users.find((u) => u.id === userId).name = a.name
})
define(
  'create_team',
  'global',
  'Создать команду с первым проектом',
  { name: label, first: label },
  ({ s, userId }, a) => {
    const g = team(userId, a.name, a.first)
    s.teams.push(g)
    return { id: g.id }
  },
)
define('rename_team', 'manage', 'Переименовать свою команду', { name: label }, ({ g, admin, record }, a) => {
  admin()
  g.name = a.name
  record('Новое имя команды · ' + g.name)
})
define(
  'invite_member',
  'manage',
  'Создать одноразовое приглашение на 24 часа для всех проектов команды',
  { projectId: key.optional() },
  ({ s, g, record, p }) => {
    const code = secret()
    s.invites = s.invites.filter((i) => i.until > Date.now())
    s.invites.push({ teamId: g.id, projectId: p?.id, digest: hash(code), until: Date.now() + 86400000 })
    record('Создано приглашение в команду')
    return { code }
  },
)
define(
  'remove_member',
  'manage',
  'Удалить участника и отозвать его доступ к команде',
  { userId: key },
  ({ s, g, admin, record }, a) => {
    admin()
    check(
      a.userId !== g.owner && g.members.includes(a.userId),
      'Нельзя удалить владельца или неизвестного участника',
    )
    const leaving = (f) => f.teamId === g.id && f.userId === a.userId
    for (const f of s.pipelines?.filter(leaving) || []) {
      for (const item of [f.hook, f.reserve]) if (item) (s.orphanedHooks ??= []).push(item.id)
    }
    if (s.pipelines) s.pipelines = s.pipelines.filter((f) => !leaving(f))
    if (s.archives) s.archives = s.archives.filter((a) => !leaving(a))
    unassign(g, a.userId)
    for (const agent of g.agents.filter((i) => i.owner === a.userId)) removeAgent(s, g, agent)
    g.members = g.members.filter((m) => m !== a.userId)
    s.tokens = s.tokens.filter((k) => k.teamId !== g.id || k.userId !== a.userId)
    s.invites = s.invites.filter((i) => i.teamId !== g.id)
    record('Удалён участник · ' + s.users.find((u) => u.id === a.userId).name)
  },
)
define('create_project', 'manage', 'Создать проект', { name: label, color }, ({ g, record }, a) => {
  const item = project(a.name, a.color)
  g.projects.push(item)
  record('Создан проект · ' + item.name)
  return item
})
define(
  'import_project',
  'manage',
  'Создать проект из проверенного списка до 100 задач. Исполнители не назначаются, запусков нет.',
  {
    name: label,
    tasks: z
      .array(
        z.strictObject({
          title: label,
          description: z.string().trim().max(2500).optional(),
          done: z.boolean().optional(),
        }),
      )
      .max(100),
  },
  ({ g, actor }, { name, tasks }) => {
    check(
      !g.projects.some((p) => p.name.toLowerCase() === name.toLowerCase()),
      'Проект с этим названием уже есть. Измените название.',
    )
    const p = project(name, 'green')
    const columns = Math.ceil(Math.sqrt(tasks.length))
    p.tasks = tasks.map((row, i) => {
      const t = task(row.title, null, (i % columns) * 330, Math.floor(i / columns) * 218, row.description)
      if (row.done) Object.assign(t, { status: 'done', progress: 100 })
      return t
    })
    g.projects.push(p)
    log(g, actor, 'Импортирован проект · ' + name, p)
    return { id: p.id }
  },
)
define(
  'apply_plan',
  'manage',
  'Добавить проверенный план в projectId или новый проект name. depends — номера более ранних шагов с 1. Без автоматического запуска.',
  {
    name: label.optional(),
    projectId: key.optional(),
    plan: z
      .array(
        z.strictObject({
          title: label,
          description: z.string().trim().max(1500),
          assignee: key.nullable(),
          depends: z.array(z.int().positive()).max(19),
        }),
      )
      .min(1)
      .max(20),
  },
  ({ g, p, actor }, { name, plan }) => {
    check(Boolean(p) !== Boolean(name), 'Выберите проект или задайте название нового.')
    if (!p) {
      check(
        !g.projects.some((i) => i.name.toLowerCase() === name.toLowerCase()),
        'Такой проект уже есть. Измените название.',
      )
      p = project(name, 'purple')
      g.projects.push(p)
    }
    const tasks = []
    for (const step of plan) {
      check(
        step.depends.every((n) => n <= tasks.length) && new Set(step.depends).size === step.depends.length,
        'Проверьте порядок и связи задач.',
      )
      tasks.push(
        task(
          step.title,
          step.assignee,
          0,
          0,
          step.description,
          step.depends.map((n) => tasks[n - 1].id),
        ),
      )
    }
    validateGraph({ tasks }, g)
    layout({ tasks })
    const offset = [...p.tasks, ...p.notes].reduce((y, item) => Math.max(y, item.y + 290), 0)
    for (const t of tasks) {
      t.y += offset
      p.tasks.push(t)
    }
    log(g, actor, 'Добавлен план · ' + tasks.length + ' задач', p)
    return { id: p.id }
  },
)
define('open_experiments', 'web', 'Открыть пример с сохранёнными ответами', {}, ({ s, userId }) => {
  // A separate team keeps the sample and its blank agent profile out of shared projects.
  let group = s.teams.find((g) => g.owner === userId && g.projects.some((p) => p.example === 'formats'))
  if (!group) {
    group = team(userId, 'Примеры', 'Пять экспериментов')
    const p = group.projects[0]
    p.example = 'formats'
    const agent = { id: id(), owner: userId, name: 'ChatGPT', provider: 'ChatGPT', instructions: '' }
    group.agents.push(agent)
    for (const step of experiments) {
      const deps = step.depends.map((i) => p.tasks[i].id)
      const t = task(
        step.title,
        step === experiments.at(-1) ? userId : agent.id,
        0,
        0,
        step.description,
        deps,
      )
      p.tasks.push({ ...t, status: 'done', progress: 100, result: step.result })
    }
    validateGraph(p, group)
    layout(p)
    log(group, userId, 'Открыт пример с готовыми ответами', p)
    s.teams.push(group)
  }
  return { teamId: group.id, projectId: group.projects.find((p) => p.example === 'formats').id }
})
define(
  'update_project',
  'manage',
  'Изменить название и цвет проекта',
  { ...inProject, name: label, color },
  ({ p, record }, a) => {
    Object.assign(p, { name: a.name, color: a.color })
    record('Обновлён проект · ' + p.name)
  },
)
define(
  'delete_project',
  'manage',
  'Удалить проект со всеми задачами',
  inProject,
  ({ s, p, g, admin, record }) => {
    admin()
    const flows = s.pipelines?.filter((f) => f.projectId === p.id) || []
    check(
      !flows.some(
        (f) =>
          f.hook ||
          f.reserve ||
          f.schedule?.enabled ||
          f.runs.some((r) => r.tasks.some(busy) || r.delivery === 'sending'),
      ),
      'Сначала отключите резерв, вебхук, расписание и остановите запуски пайплайна.',
    )
    if (s.pipelines) s.pipelines = s.pipelines.filter((f) => f.projectId !== p.id)
    if (s.archives) s.archives = s.archives.filter((a) => a.projectId !== p.id)
    check(!p.tasks.some(busy), 'Сначала остановите запуски в проекте.')
    check(g.projects.length > 1, 'Единственный проект удалить нельзя')
    g.projects = g.projects.filter((v) => v !== p)
    record('Удалён проект · ' + p.name)
  },
)
define(
  'create_agent',
  'manage',
  'Добавить свой профиль агента',
  { ...agentFields, provider: z.enum(['ChatGPT', 'Claude', 'Grok']) },
  ({ g, userId, record }, a) => {
    const profile = { id: id(), owner: userId, instructions: '', ...a }
    g.agents.push(profile)
    record('Добавлен агент · ' + profile.name)
    return profile
  },
)
define(
  'update_agent',
  'manage',
  'Изменить своего агента',
  { ...agentFields, agentId: key },
  ({ agent, record, g }, a) => {
    check(
      !g.projects.some((p) => p.tasks.some((t) => t.assignee === agent.id && busy(t))),
      'Сначала дождитесь завершения задач агента.',
    )
    agent.name = a.name
    agent.instructions = a.instructions || ''
    record('Обновлён агент · ' + agent.name)
  },
)
define(
  'delete_agent',
  'manage',
  'Удалить профиль своего агента и отозвать его ключ',
  { agentId: key },
  ({ s, g, agent, record }) => {
    removeAgent(s, g, agent)
    record('Удалён агент · ' + agent.name)
  },
)
define(
  'issue_token',
  'web',
  'Выпустить новый ключ',
  { agentId: key.optional() },
  ({ s, g, userId, agent, record }) => {
    const token = 'ptk_' + secret()
    if (agent) {
      s.tokens = s.tokens.filter((k) => k.agentId !== agent.id)
      agent.demo = false
    }
    const entry = {
      id: id(),
      teamId: g.id,
      userId,
      agentId: agent?.id,
      created: Date.now(),
      digest: hash(token),
    }
    s.tokens.push(entry)
    record('Выпущен ключ MCP · ' + (agent?.name || 'Управление'))
    return { token, id: entry.id }
  },
)
define('revoke_token', 'web', 'Отозвать ключ', { tokenId: key }, ({ s, g, userId, record }, a) => {
  const k = s.tokens.find((k) => k.id === a.tokenId && k.teamId === g.id && k.userId === userId)
  check(k, 'Ключ не найден')
  s.tokens = s.tokens.filter((i) => i !== k)
  record('Отозван ключ MCP')
})
define(
  'create_task',
  'manage',
  'Создать карточку. depends — ID предшественников',
  { ...inProject, ...create, depends: list.optional(), position: z.object(point).optional() },
  ({ p, record }, a) => {
    const { x, y } = a.position || position(p, a.depends)
    const t = task(a.title, a.assignee ?? null, x, y, a.description, a.depends)
    p.tasks.push(t)
    record('Создана задача · ' + t.title, t)
    return t
  },
)
define(
  'split_task',
  'manage',
  'Разбить незавершённую задачу на параллельные этапы. Исходная задача будет ждать их завершения',
  { ...target, version, parts: z.array(z.object(create)).min(1).max(12) },
  ({ p, t, record }, a) => {
    check(t.status !== 'done', 'Верните задачу в очередь перед разделением')
    const parts = a.parts.map((part, index) =>
      task(part.title, part.assignee ?? null, t.x, t.y + index * 218, part.description, [...t.depends]),
    )
    p.tasks.push(...parts)
    delete t.execution
    t.depends = parts.map((i) => i.id)
    layout(p)
    t.version++
    t.status = 'todo'
    t.progress = 0
    record('Задача разделена на этапы · ' + t.title)
    return parts
  },
)
define(
  'update_task',
  'manage',
  'Изменить поля, исполнителя, статус, зависимости или результат. Укажите version для защиты от перезаписи',
  {
    ...target,
    version,
    ...z.object(create).partial().shape,
    status: status.optional(),
    progress: z.number().int().min(0).max(100).optional(),
    depends: list.optional(),
    result: z.string().trim().max(120000).optional(),
  },
  ({ p, t, record }, a) => {
    const { taskId, projectId, version, ...changes } = a
    if (
      (t.assignee !== changes.assignee && 'assignee' in changes) ||
      (a.status && a.status !== t.status && a.status !== 'done')
    )
      delete t.execution
    Object.assign(t, changes)
    if (t.status === 'todo') t.progress = 0
    if (t.status === 'done' || t.status === 'review') t.progress = 100
    if (t.status === 'running' && t.progress === 100) t.progress = 0
    if (a.status && a.status !== 'todo') check(!blocked(p, t), 'Сначала завершите предыдущие задачи')
    t.version++
    record('Обновлена задача · ' + t.title)
    return t
  },
)
define('delete_task', 'manage', 'Удалить задачу и её связи', { ...target, version }, ({ p, t, record }) => {
  check(
    !p.tasks.some((next) => busy(next) && next.depends.includes(t.id)),
    'Сначала остановите зависимые запуски.',
  )
  p.tasks = p.tasks.filter((i) => i !== t)
  for (const next of p.tasks)
    if (next.depends.includes(t.id)) {
      next.depends = next.depends.filter((v) => v !== t.id)
      next.version++
    }
  record('Удалена задача · ' + t.title)
})
function layout(p) {
  const byId = new Map(p.tasks.map((t) => [t.id, t]))
  for (const { id, x, y } of arrange(p.tasks)) Object.assign(byId.get(id), { x, y })
}
define(
  'arrange_tasks',
  'manage',
  'Автоматически разложить задачи слева направо по зависимостям',
  inProject,
  ({ p }) => layout(p),
)
define(
  'move_nodes',
  'manage',
  'Изменить расположение карточек и заметок на схеме',
  {
    ...inProject,
    positions: z
      .array(z.object({ id: key, ...point }))
      .min(1)
      .max(1000),
  },
  ({ p }, a) => {
    for (const { id, x, y } of a.positions) {
      const item = [...p.tasks, ...p.notes].find((i) => i.id === id)
      check(item, 'Карточка не найдена')
      item.x = Math.round(x)
      item.y = Math.round(y)
    }
  },
)
define(
  'save_note',
  'manage',
  'Добавить или изменить заметку на схеме',
  { ...inProject, ...point, noteId: key.optional(), text: text.min(1).max(800) },
  ({ p, record }, a) => {
    const note = a.noteId ? p.notes.find((n) => n.id === a.noteId) : { id: id() }
    check(note, 'Заметка не найдена')
    Object.assign(note, { x: a.x, y: a.y, text: a.text })
    if (!a.noteId) p.notes.push(note)
    record('Сохранена заметка')
    return note
  },
)
define('delete_note', 'manage', 'Удалить заметку', { ...inProject, noteId: key }, ({ p, record }, a) => {
  p.notes = p.notes.filter((n) => n.id !== a.noteId)
  record('Удалена заметка')
})
define(
  'comment_task',
  'work',
  'Оставить комментарий',
  { ...target, text: text.min(1) },
  ({ t, actor, record }, a) => {
    t.comments.push({ id: id(), actor, text: a.text, at: Date.now() })
    record('Комментарий · ' + t.title)
  },
)
define(
  'claim_task',
  'work',
  'Начать назначенную задачу без незакрытых зависимостей. Возвращает задание и результаты предшественников',
  target,
  ({ p, t, record, agent }) => {
    check(t.status === 'todo', 'Задача уже взята или завершена')
    delete t.execution
    check(!blocked(p, t), 'Сначала завершите предыдущие задачи')
    t.status = 'running'
    t.version++
    record('В работе · ' + t.title)
    return {
      task: t,
      instructions: agent?.instructions,
      inputs: p.tasks
        .filter((i) => t.depends.includes(i.id))
        .map((i) => ({ title: i.title, result: i.result })),
    }
  },
)
define(
  'report_progress',
  'work',
  'Сообщить о ходе работы',
  { ...target, progress: z.number().int().min(0).max(99), message: text.optional() },
  ({ t, record, actor }, a) => {
    check(t.status === 'running', 'Задача не в работе')
    t.progress = a.progress
    if (a.message) t.comments.push({ id: id(), actor, text: a.message, at: Date.now() })
    t.version++
    record('Прогресс ' + t.progress + '% · ' + t.title)
  },
)
define(
  'submit_result',
  'work',
  'Сдать результат на проверку человеком',
  { ...target, result: text.min(1) },
  ({ t, record }, a) => {
    check(t.status === 'running', 'Задача не в работе')
    t.progress = 100
    t.status = 'review'
    t.version++
    t.result = a.result
    record('На проверке · ' + t.title)
  },
)
define(
  'start_task',
  'web',
  'Запустить агент в локальном клиенте',
  { ...target, version: z.number().int().positive() },
  ({ g, p, t, userId }) => {
    queue(g, p, t, userId)
  },
)
define('cancel_run', 'web', 'Остановить выполнение', { ...target, runId: key }, ({ g, p, t, userId }, a) => {
  check(busy(t) && t.execution.id === a.runId, 'Этот запуск уже завершён.', 409)
  check(t.execution.owner === userId, 'Запуском управляет владелец агента.', 403)
  stop(g, p, t, 'stopped', 'Остановлено пользователем')
})
export function mutate(name, input, auth) {
  const launch = auth.autoRun
  if (launch || name === 'start_task' || name === 'cancel_run' || name === 'open_experiments')
    check(auth.device && !auth.mcp, 'Доступно только на Mac с запущенным «Потоком».', 403)
  if (launch) check(['create_task', 'update_task', 'split_task'].includes(name), 'Недопустимый тип запуска.')
  check(Object.hasOwn(actions, name), 'Неизвестное действие', 404)
  const { schema, run, access } = actions[name]
  const { teamId, ...args } = input
  const parsed = schema.safeParse(args)
  check(parsed.success, 'Проверьте поля формы, длину текста и идентификаторы')
  check(
    !auth.mcp || (auth.teamId === teamId && (access === 'work' || (!auth.agentId && access !== 'web'))),
    'Недостаточно прав',
    403,
  )
  const { userId } = auth
  return commit((s) => {
    const g = s.teams.find((i) => i.id === teamId && i.members.includes(userId))
    check(g || (access === 'global' && !auth.mcp), 'Нет доступа к команде', 403)
    const actor = auth.agentId || userId
    const a = parsed.data
    const p = g?.projects.find((i) => i.id === a.projectId)
    check(!a.projectId || p, 'Проект не найден', 404)
    const t = p?.tasks.find((i) => i.id === a.taskId)
    check(!a.taskId || t, 'Задача не найдена', 404)
    check(
      !a.version || t.version === a.version,
      'Карточка изменилась. Откройте её снова, чтобы увидеть актуальную версию.',
      409,
    )
    const agentId = auth.agentId || a.agentId
    const agent = g?.agents.find((i) => i.id === agentId && i.owner === userId)
    check(!agentId || agent, 'Управлять агентом может только его владелец', 403)
    check(!auth.agentId || t?.assignee === actor, 'Задача назначена другому исполнителю', 403)
    const record = (text, item = t) => log(g, actor, text, p, item?.id)
    const admin = () => check(g.owner === userId, 'Доступно только владельцу команды', 403)
    if (busy(t))
      check(['cancel_run', 'comment_task'].includes(name), 'Сначала остановите текущий запуск.', 409)
    if (launch && t) check(a.version, 'Нужна актуальная версия задачи.', 409)
    const value = run({ s, g, p, t, actor, agent, userId, admin, record }, a)
    if (name === 'import_project' || (name === 'apply_plan' && !p)) {
      check(a.plan?.length || a.tasks?.length || auth.archiveKey, 'Выберите файлы или задачи для импорта.')
      if (auth.device && !auth.mcp && auth.archiveKey)
        (s.archives ??= []).push({ key: auth.archiveKey, teamId: g.id, projectId: value.id, userId })
    }
    if (launch) {
      if (name === 'split_task') {
        for (const part of value)
          if (g.agents.some((agent) => agent.id === part.assignee && agent.owner === userId))
            queue(g, p, part, userId)
      } else queue(g, p, value, userId)
    }
    if (p) validateGraph(p, g)
    return value
  })
}
export function authorize(token) {
  const key = db.tokens.find((k) => k.digest === hash(token))
  check(key, 'Ключ MCP недействителен', 401)
  if (!key.lastSeen || Date.now() - key.lastSeen > 30000) {
    commit((s) => {
      s.tokens.find((i) => i.id === key.id).lastSeen = Date.now()
    })
  }
  return { mcp: true, teamId: key.teamId, userId: key.userId, agentId: key.agentId }
}
