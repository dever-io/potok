import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

export const id = () => randomBytes(8).toString('hex')
export const secret = () => randomBytes(32).toString('base64url')
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const events = new EventEmitter()
events.setMaxListeners(0)
export const check = (condition, message, status = 400) => {
  if (!condition) throw Object.assign(new Error(message), { status })
}

const folder = process.env.POTOK_DATA || '.data'
mkdirSync(folder, { recursive: true, mode: 0o700 })
const file = join(folder, 'workspace.json')
export let db = existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8'))
  : {
      users: [],
      teams: [],
      sessions: [],
      invites: [],
      tokens: [],
      revision: 0,
    }

// One process owns the file. Mutations are synchronous and published only after the rename.
export function commit(action, notify = true) {
  const draft = structuredClone(db)
  const value = action(draft)
  draft.revision++
  writeFileSync(file + '.tmp', JSON.stringify(draft), { mode: 0o600, flush: true })
  renameSync(file + '.tmp', file)
  db = draft
  if (notify) events.emit('change')
  return value
}

export function project(name, color = 'blue') {
  return { id: id(), name, color, tasks: [], notes: [] }
}

export function team(owner, name, first) {
  return { id: id(), owner, name, members: [owner], agents: [], projects: [project(first)], history: [] }
}

export function task(title, assignee, x, y, description = '', depends = []) {
  return {
    id: id(),
    title,
    description,
    assignee,
    x,
    y,
    depends,
    status: 'todo',
    progress: 0,
    result: '',
    comments: [],
    version: 1,
  }
}

export function log(group, actor, text, item, taskId) {
  group.history.unshift({ id: id(), at: Date.now(), actor, text, projectId: item?.id, taskId })
  group.history.length = Math.min(250, group.history.length)
}

export function demo(state, user) {
  const group = team(user.id, 'Orbit Studio', 'Запуск сайта')
  group.demo = true
  const people = [
    ['Анна Смирнова', 44],
    ['Михаил Орлов', 11],
    ['София Белова', 68],
  ].map(([name, photo]) => ({ id: id(), name, photo, demo: true }))
  state.users.push(...people)
  group.members.push(...people.map((p) => p.id))
  const [gpt, claude, grok] = (group.agents = ['ChatGPT', 'Claude', 'Grok'].map((provider) => ({
    id: id(),
    provider,
    owner: user.id,
    name: provider,
    instructions: '',
    demo: true,
  })))
  const [anna, mike, sofia] = people
  const p = group.projects[0]
  const a = task(
    'Бриф проекта',
    gpt.id,
    0,
    218,
    'Собрать цели, аудиторию и основные требования к сайту студии.',
  )
  const b = task(
    'Анализ конкурентов',
    grok.id,
    386,
    0,
    'Сравнить позиционирование и структуру сайтов трёх студий.',
    [a.id],
  )
  const c = task(
    'Тексты для сайта',
    claude.id,
    386,
    218,
    'Написать заголовок, подзаголовок, блок об услугах и призыв к действию.',
    [a.id],
  )
  const d = task(
    'Дизайн макетов',
    anna.id,
    386,
    436,
    'Подготовить макеты главной для мобильных устройств и десктопа.',
    [a.id],
  )
  const e = task(
    'Вёрстка сайта',
    user.id,
    772,
    218,
    'Сверстать адаптивную главную страницу и проверить в браузерах.',
    [b.id, c.id, d.id],
  )
  const message = (actor, text, minutes) => ({ id: id(), actor, text, at: Date.now() - minutes * 60000 })
  Object.assign(a, {
    status: 'done',
    progress: 100,
    result:
      'Цель — заявки на разработку. Целевая аудитория — основатели стартапов. Структура — услуги, кейсы и заявка.',
    comments: [
      message(user.id, 'Добавим акцент на проекты для стартапов.', 142),
      message(gpt.id, 'Готово, обновил аудиторию и структуру.', 128),
    ],
  })
  Object.assign(b, {
    status: 'done',
    progress: 100,
    result:
      'У конкурентов преобладает галерея работ. Стоит показать измеримые результаты проектов и короткую форму заявки.',
    comments: [message(sofia.id, 'Предлагаю добавить цифры в каждый кейс.', 74)],
  })
  Object.assign(c, {
    status: 'running',
    progress: 65,
    comments: [
      message(mike.id, 'На первом экране — короткий заголовок.', 60),
      message(user.id, 'Давай без сложных терминов.', 33),
      message(claude.id, 'Подготовил два варианта. Работаю над блоком услуг.', 12),
    ],
  })
  Object.assign(d, {
    status: 'review',
    progress: 100,
    result:
      'Готовы два варианта первого экрана и адаптивная сетка. Предлагаю выбрать вариант с крупным заголовком.',
    comments: [
      message(anna.id, 'Готово к просмотру!', 16),
      message(mike.id, 'Посмотрю мобильную версию.', 8),
    ],
  })
  p.tasks.push(a, b, c, d, e)
  const design = project('Дизайн-система', 'purple')
  design.tasks.push(task('Цвета и типографика', anna.id, 0, 0))
  design.tasks.push(task('Собрать компоненты', user.id, 386, 0, '', [design.tasks[0].id]))
  const promo = project('Маркетинг', 'orange')
  promo.tasks.push(task('Контент-план', sofia.id, 0, 0))
  group.projects.push(design, promo)
  for (const [item, what, minutes] of [
    [a, 'Завершена', 128],
    [b, 'Завершена', 78],
    [d, 'На проверке', 16],
    [c, 'Прогресс 65%', 12],
  ]) {
    log(group, item.assignee, what + ' · ' + item.title, p, item.id)
    group.history[0].at -= minutes * 60000
  }
  state.teams.push(group)
}
export function snapshot(userId) {
  const me = db.users.find((u) => u.id === userId)
  check(me, 'Войдите в рабочее пространство', 401)
  const teams = db.teams
    .filter((g) => g.members.includes(userId))
    .map((g) => ({
      ...g,
      members: g.members.map((i) => db.users.find((u) => u.id === i)),
      agents: g.agents.map((a) => {
        const token = db.tokens.find((k) => k.agentId === a.id)
        return { ...a, configured: !!token, lastSeen: token?.lastSeen }
      }),
      keys: db.tokens
        .filter((k) => k.teamId === g.id && k.userId === userId)
        .map(({ digest, ...rest }) => rest),
    }))
  return { me, teams, revision: db.revision }
}
export function newSession(existing, name, code, local) {
  const token = secret()
  const userId = commit((state) => {
    const invite = code && state.invites.find((i) => i.digest === hash(code) && i.until > Date.now())
    check(!code || invite, 'Эта ссылка уже использована или истекла.')
    check(local || invite, 'Откройте ссылку-приглашение от участника команды.', 403)
    let user = state.users.find((u) => u.id === existing)
    if (!user) {
      user = { id: id(), name: name || 'Я', ...(!invite && { photo: 32 }) }
      state.users.push(user)
      if (!invite) demo(state, user)
    }
    if (invite) {
      const group = state.teams.find((g) => g.id === invite.teamId)
      check(group, 'Команда не найдена', 404)
      check(!group.members.includes(user.id), 'Вы уже в этой команде')
      group.members.push(user.id)
      log(group, user.id, 'Вступление в команду')
      state.invites = state.invites.filter((i) => i !== invite)
    }
    state.sessions = state.sessions.filter((s) => s.until > Date.now())
    state.sessions.push({ digest: hash(token), userId: user.id, until: Date.now() + 365 * 86400000 })
    return user.id
  })
  return { token, data: snapshot(userId) }
}
