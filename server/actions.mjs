import { setFolder, confirmedFolder } from './workfolders.mjs'
import { assignment } from './taskSkills.mjs'
import { specialtyKeys } from '../src/specialties.js'
import { busy, queue, stop } from './runner.mjs'
import { arrange } from '../src/layout.js'
import { z } from 'zod'
import englishExamples from './experiments.json' with { type: 'json' }
import russianExamples from './experiments.ru.json' with { type: 'json' }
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
const agentFields = {
  name: label,
  instructions: text.optional(),
  specialty: z.enum(specialtyKeys).nullable().optional(),
}
const list = z.array(key).max(500)
const actions = {}
const define = (name, access, description, fields, run) => {
  actions[name] = { access, description, schema: z.strictObject(fields), run }
}
export { actions }

export function validateGraph(p, g) {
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

define('rename_profile', 'web', 'Change your name', { name: label }, ({ s, userId }, a) => {
  const user = s.users.find((u) => u.id === userId)
  user.name = a.name
  user.defaultName = false
})
define(
  'create_team',
  'global',
  'Create a team with its first project',
  { name: label, first: label },
  ({ s, userId }, a) => {
    const g = team(userId, a.name, a.first)
    s.teams.push(g)
    return { id: g.id }
  },
)
define('rename_team', 'manage', 'Rename your team', { name: label }, ({ g, admin, record }, a) => {
  admin()
  g.name = a.name
  record('Новое имя команды · ' + g.name)
})
define(
  'invite_member',
  'manage',
  'Create a single-use invitation to all team projects, valid for 24 hours',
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
  'Remove a member and revoke their team access',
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
    if (s.workfolders)
      s.workfolders = s.workfolders.filter(
        (f) => f.userId !== a.userId || !g.projects.some((p) => p.id === f.projectId),
      )
    if (s.archives) s.archives = s.archives.filter((a) => !leaving(a))
    unassign(g, a.userId)
    for (const agent of g.agents.filter((i) => i.owner === a.userId)) removeAgent(s, g, agent)
    if (s.boardHosts)
      s.boardHosts = s.boardHosts.filter((e) => e.teamId !== g.id || (e.member && e.member !== a.userId))
    g.members = g.members.filter((m) => m !== a.userId)
    s.tokens = s.tokens.filter((k) => k.teamId !== g.id || k.userId !== a.userId)
    s.invites = s.invites.filter((i) => i.teamId !== g.id)
    record('Удалён участник · ' + s.users.find((u) => u.id === a.userId).name)
  },
)
define('create_project', 'manage', 'Create project', { name: label, color }, ({ g, record }, a) => {
  const item = project(a.name, a.color)
  g.projects.push(item)
  record('Создан проект · ' + item.name)
  return item
})
define(
  'import_project',
  'manage',
  'Create a project from up to 100 reviewed tasks. Tasks are unassigned and won’t start automatically.',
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
  'Add a reviewed plan to projectId or a new project named name. Use 1-based indices of earlier steps for depends. Tasks won’t start automatically.',
  {
    name: label.optional(),
    projectId: key.optional(),
    plan: z
      .array(
        z.strictObject({
          title: label,
          description: z.string().trim().max(1500),
          assignee: key.nullable(),
          skill: z.enum(specialtyKeys).optional(),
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
      if (step.skill && g.agents.some((a) => a.id === step.assignee)) tasks.at(-1).skill = step.skill
    }
    validateGraph({ tasks }, g)
    layout({ tasks })
    const offset = [...p.tasks, ...p.notes].reduce((y, item) => Math.max(y, item.y + 290), 0)
    for (const t of tasks) {
      t.y += offset
      p.tasks.push(t)
    }
    log(g, actor, 'Добавлен план · ' + tasks.length + ' задач', p)
    return { id: p.id, taskIds: tasks.map((t) => t.id) }
  },
)
define('open_experiments', 'web', 'Open a sample with saved responses', {}, ({ s, userId, language }) => {
  // A separate team keeps the sample and its blank agent profile out of shared projects.
  let group = s.teams.find((g) => g.owner === userId && g.projects.some((p) => p.example === 'formats'))
  if (!group) {
    const ru = language === 'ru'
    const experiments = ru ? russianExamples : englishExamples
    group = team(userId, ru ? 'Примеры' : 'Examples', ru ? 'Пять экспериментов' : 'Five experiments')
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
  'Change project name and color',
  { ...inProject, name: label, color, requireReview: z.boolean().optional() },
  ({ p, record }, a) => {
    Object.assign(p, { name: a.name, color: a.color })
    if (a.requireReview !== undefined) p.requireReview = a.requireReview
    record('Обновлён проект · ' + p.name)
  },
)
define(
  'delete_project',
  'manage',
  'Delete the project and all its tasks',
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
    if (s.workfolders) s.workfolders = s.workfolders.filter((f) => f.projectId !== p.id)
    if (s.archives) s.archives = s.archives.filter((a) => a.projectId !== p.id)
    check(!p.tasks.some(busy), 'Сначала остановите запуски в проекте.')
    check(g.projects.length > 1, 'Единственный проект удалить нельзя')
    if (s.boardHosts) s.boardHosts = s.boardHosts.filter((e) => e.member || e.projectId !== p.id)
    g.projects = g.projects.filter((v) => v !== p)
    record('Удалён проект · ' + p.name)
  },
)
define(
  'create_agent',
  'manage',
  'Add your agent profile',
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
  'Edit your agent',
  { ...agentFields, agentId: key },
  ({ agent, record, g }, a) => {
    check(
      !g.projects.some((p) => p.tasks.some((t) => t.assignee === agent.id && busy(t))),
      'Сначала дождитесь завершения задач агента.',
    )
    agent.name = a.name
    agent.instructions = a.instructions || ''
    if (a.specialty !== undefined) agent.specialty = a.specialty
    record('Обновлён агент · ' + agent.name)
  },
)
define(
  'delete_agent',
  'manage',
  'Delete your agent profile and revoke its key',
  { agentId: key },
  ({ s, g, agent, record }) => {
    removeAgent(s, g, agent)
    record('Удалён агент · ' + agent.name)
  },
)
define(
  'issue_token',
  'web',
  'Issue a new key',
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
define('revoke_token', 'web', 'Revoke key', { tokenId: key }, ({ s, g, userId, record }, a) => {
  const k = s.tokens.find((k) => k.id === a.tokenId && k.teamId === g.id && k.userId === userId)
  check(k, 'Ключ не найден')
  s.tokens = s.tokens.filter((i) => i !== k)
  record('Отозван ключ MCP')
})
define(
  'create_task',
  'manage',
  'Create a task card. Set depends to the IDs of previous tasks.',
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
  'update_task',
  'manage',
  'Update work status, progress or result only. Project structure is changed via project instructions.',
  {
    ...target,
    version,
    status: status.optional(),
    progress: z.number().int().min(0).max(100).optional(),
    result: z.string().trim().max(120000).optional(),
  },
  ({ p, t, record }, a) => {
    const { taskId, projectId, version, ...changes } = a
    if (a.status && a.status !== t.status && a.status !== 'done') delete t.execution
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
function layout(p) {
  const byId = new Map(p.tasks.map((t) => [t.id, t]))
  for (const { id, x, y } of arrange(p.tasks)) Object.assign(byId.get(id), { x, y })
}
define('arrange_tasks', 'manage', 'Arrange tasks from left to right by dependency', inProject, ({ p }) =>
  layout(p),
)
define(
  'move_nodes',
  'manage',
  'Move task cards and notes on the board',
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
  'Add or edit a note on the board',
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
define('delete_note', 'manage', 'Delete note', { ...inProject, noteId: key }, ({ p, record }, a) => {
  p.notes = p.notes.filter((n) => n.id !== a.noteId)
  record('Удалена заметка')
})
define(
  'comment_task',
  'work',
  'Post a comment',
  { ...target, text: text.min(1) },
  ({ t, actor, record }, a) => {
    t.comments.push({ id: id(), actor, text: a.text, at: Date.now() })
    record('Комментарий · ' + t.title)
  },
)
define(
  'claim_task',
  'work',
  'Start an assigned task with no outstanding dependencies. Returns the assignment, relevant skill instructions and previous results.',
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
      ...(agent ? assignment(t, agent) : {}),
      inputs: p.tasks
        .filter((i) => t.depends.includes(i.id))
        .map((i) => ({ title: i.title, result: i.result })),
    }
  },
)
define(
  'report_progress',
  'work',
  'Report progress',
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
  'Submit the result. This completes the task unless project review is enabled.',
  { ...target, result: text.min(1) },
  ({ p, t, record }, a) => {
    check(t.status === 'running', 'Задача не в работе')
    t.progress = 100
    t.status = p.requireReview ? 'review' : 'done'
    t.version++
    t.result = a.result
    record((p.requireReview ? 'На проверке · ' : 'Шаг завершён · ') + t.title)
  },
)
define(
  'start_project',
  'web',
  'Queue the confirmed tasks on the local board',
  {
    ...inProject,
    tasks: z.array(z.strictObject({ id: key, version: z.int().positive() })).min(1),
  },
  ({ g, p, userId, binding }, { tasks }) => {
    // Only queue the exact cards shown at confirmation. A stale or duplicate entry rolls back the batch.
    const byId = new Map(p.tasks.map((t) => [t.id, t]))
    for (const { id, version } of tasks) {
      const t = byId.get(id)
      check(
        t?.version === version && t.status === 'todo' && !busy(t),
        'Карточка изменилась. Откройте её снова, чтобы увидеть актуальную версию.',
        409,
      )
      queue(g, p, t, userId, binding)
    }
    return { count: tasks.length }
  },
)
define(
  'start_task',
  'web',
  'Run an agent in the local client',
  { ...target, version: z.number().int().positive() },
  ({ g, p, t, userId, binding }) => {
    queue(g, p, t, userId, binding)
  },
)
define('cancel_run', 'web', 'Stop execution', { ...target, runId: key }, ({ g, p, t, userId }, a) => {
  check(busy(t) && t.execution.id === a.runId, 'Этот запуск уже завершён.', 409)
  check(t.execution.owner === userId, 'Запуском управляет владелец агента.', 403)
  stop(g, p, t, 'stopped', 'Остановлено пользователем')
})
export function mutate(name, input, auth) {
  const launch = auth.autoRun
  if (launch || ['start_project', 'start_task', 'cancel_run', 'open_experiments'].includes(name))
    check(auth.device && !auth.mcp, 'Доступно только на Mac с запущенным Flockwork.', 403)
  if (launch) check(name === 'create_task', 'Недопустимый тип запуска.')
  check(Object.hasOwn(actions, name), 'Неизвестное действие', 404)
  const { schema, run, access } = actions[name]
  const { teamId, workfolder, folderId, ...args } = input
  if (workfolder !== undefined || folderId !== undefined)
    check(auth.device && !auth.mcp, 'Только с локальной доски.', 403)
  if (workfolder !== undefined)
    check(
      ['create_team', 'create_project', 'update_project', 'apply_plan', 'import_project'].includes(name) &&
        (name !== 'apply_plan' || !input.projectId),
      'Недопустимый тип запуска.',
    )
  const starting = launch || name === 'start_task' || name === 'start_project'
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
    const binding = starting ? confirmedFolder(s, userId, p?.id, folderId) : undefined
    const value = run(
      { s, g, p, t, actor, agent, userId, admin, record, language: auth.language, binding },
      a,
    )
    if (workfolder !== undefined) {
      const target =
        name === 'create_team'
          ? s.teams.find((i) => i.id === value.id).projects[0]
          : p || g.projects.find((i) => i.id === value.id)
      setFolder(s, userId, target, workfolder)
    }
    if (name === 'import_project' || (name === 'apply_plan' && !p)) {
      check(a.plan?.length || a.tasks?.length || auth.archiveKey, 'Выберите файлы или задачи для импорта.')
      if (auth.device && !auth.mcp && auth.archiveKey)
        (s.archives ??= []).push({ key: auth.archiveKey, teamId: g.id, projectId: value.id, userId })
    }
    if (launch) queue(g, p, value, userId, binding)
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
