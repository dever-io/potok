import { boardAction, boardMenu, initializeBoards } from './boards.mjs'
import { canChoose, chooseFolder, localFolders, folderFor, verifyFolder } from './workfolders.mjs'
import { execFile } from 'node:child_process'
import { liveAction, initializeLive, invitation } from './live.mjs'
import { pipelineStatus, pipelineAction, runView, initializePipelines } from './pipelines.mjs'
import { onlineEnabled, lookupFor } from './skillLookup.mjs'
import { initializeRunner } from './runner.mjs'
import { probe, signIn, updateGrok } from './clients.mjs'
import express from 'express'
import messages from '../src/system.json' with { type: 'json' }
import { resolve } from 'node:path'
import { networkInterfaces } from 'node:os'
import { db, events, hash, check, newSession, snapshot, commit } from './store.mjs'
import { mutate } from './actions.mjs'
import { serveMcp } from './mcp.mjs'
import { downloadFiles, importFiles, personalFiles } from './projectFiles.mjs'
import { revise, applyRevision } from './revisions.mjs'
import { plan } from './planner.mjs'
import { initializeResults, results } from './results.mjs'

const port = Number(process.env.PORT || 4317)
const host = '127.0.0.1'
const dev = process.argv.includes('--dev')
const app = express()
app.disable('x-powered-by')
const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
const ips = Object.entries(networkInterfaces())
  .sort(([a], [b]) => Number(/^en/.test(b)) - Number(/^en/.test(a)))
  .flatMap(([, interfaces]) => interfaces)
  .filter(
    (i) =>
      !i.internal && i.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
  )
  .map((i) => i.address)
const allowed = new Set(['localhost', '[::1]', '127.0.0.1', host, ...ips])
const address = ips[0]
let lan
let changing = false
// Never expose Vite or open a network listener on startup.
async function share(enable) {
  check(!changing, 'Подождите завершения предыдущего запроса', 409)
  check(!dev && address, 'Нет доступного адреса локальной сети')
  changing = true
  try {
    if (enable && !lan) {
      lan = await new Promise((resolve, reject) => {
        const server = app.listen(port, address, (error) => {
          if (error)
            reject(Object.assign(new Error('Не удалось открыть доступ в этой сети.'), { status: 409 }))
          else resolve(server)
        })
      })
    } else if (!enable && lan) {
      lan.close()
      lan.closeAllConnections()
      lan = undefined
    }
    commit(() => {})
  } finally {
    changing = false
  }
}
app.use((req, res, next) => {
  req.language = req.get('accept-language') === 'ru' ? 'ru' : 'en'
  const origin = req.get('origin')
  check(allowed.has(req.hostname), 'Недопустимый адрес сервера', 403)
  check(!origin || origin === req.protocol + '://' + req.get('host'), 'Недопустимый источник запроса', 403)
  res.set({
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.path.startsWith('/api/') || req.path === '/mcp') res.set('Cache-Control', 'no-store')
  next()
})
app.get('/health', (_, res) => res.type('text').send('potok-local'))
const json = express.json({ limit: '512kb' })
const files = express.json({ limit: '16mb' })
app.use((req, res, next) =>
  (req.path.startsWith('/api/pipeline/') && loopback.includes(req.socket.remoteAddress) ? files : json)(
    req,
    res,
    next,
  ),
)
app.post('/mcp', serveMcp)
app.all('/mcp', (_, res) => res.status(405).end())
app.use('/api', (req, res, next) => {
  const cookie = req
    .get('cookie')
    ?.split('; ')
    .find((s) => s.startsWith('potok_' + port + '='))
  const digest = hash(cookie?.split('=')[1] || '')
  const session = db.sessions.find((s) => s.digest === digest && s.until > Date.now())
  req.userId = session?.userId
  req.local = loopback.includes(req.socket.remoteAddress)
  req.device = req.local && !!req.userId && db.teams.some((g) => g.demo && g.owner === req.userId)
  if (req.method === 'POST') {
    if (req.path === '/project-files') {
      check(
        req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
        'Только с локальной доски.',
        403,
      )
      check(req.is('multipart/form-data'), 'Ожидается копия проекта.', 415)
    } else check(req.is('application/json'), 'Ожидается JSON', 415)
  }
  next()
})
function data(req, userId = req.userId) {
  const canLaunch = req.local && db.teams.some((g) => g.demo && g.owner === userId)
  return {
    ...snapshot(userId),
    ...(canLaunch && boardMenu(userId)),
    ...(canLaunch && canChoose && { workfolders: localFolders(db, userId) }),
    pipelines: canLaunch ? pipelineStatus(userId) : [],
    fileProjects: canLaunch ? personalFiles(userId).map((a) => a.projectId) : [],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    local: req.local,
    canLaunch,
    onlineSkills: canLaunch && onlineEnabled(userId),
    offlineOnly: process.env.FLOCKWORK_OFFLINE === '1',
    lanAddress: req.local && !dev ? address : undefined,
    shareOrigin: req.local && lan ? 'http://' + address + ':' + port : undefined,
  }
}
app.get('/api/invite/:code', (req, res) => {
  const invite = db.invites.find((i) => i.digest === hash(req.params.code) && i.until > Date.now())
  check(invite, 'Эта ссылка уже использована или истекла.', 404)
  const g = db.teams.find((t) => t.id === invite.teamId)
  res.json({
    team: g.name,
    teamId: g.id,
    projectId: invite.projectId,
    me: db.users.find((u) => u.id === req.userId),
    joined: g.members.includes(req.userId),
  })
})
app.post('/api/session', (req, res) => {
  const { name, code } = req.body
  if (!req.userId || code) {
    check(
      !code ||
        (typeof code === 'string' &&
          (req.userId || (typeof name === 'string' && name.trim().length >= 1 && name.length <= 60))),
      'Укажите ваше имя',
    )
    const r = newSession(req.userId, code ? name?.trim() : undefined, code, req.local)
    res.cookie('potok_' + port, r.token, { httpOnly: true, sameSite: 'strict', maxAge: 365 * 86400000 })
    req.userId = r.data.me.id
  }
  res.json(data(req))
})
app.use('/api', (req, _, next) => {
  check(req.userId, 'Откройте ссылку-приглашение от участника команды.', 401)
  next()
})
app.get('/api/state', (req, res) => res.json(data(req)))
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
  res.flushHeaders()
  const send = () => res.write('data: ' + db.revision + '\n\n')
  events.on('change', send)
  send()
  const interval = setInterval(() => res.write(': keepalive\n\n'), 20000)
  req.on('close', () => {
    events.off('change', send)
    clearInterval(interval)
  })
})
app.use('/api/skills', (req, _res, next) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с локальной доски.',
    403,
  )
  next()
})
app.post('/api/skills/settings', (req, res) => {
  const enabled = req.body?.enabled
  check(
    typeof enabled === 'boolean' && !(enabled && process.env.FLOCKWORK_OFFLINE === '1'),
    'Недопустимый тип запуска.',
  )
  commit((s) => {
    const ids = new Set(s.offlineSkills)
    if (enabled) ids.delete(req.userId)
    else ids.add(req.userId)
    s.offlineSkills = [...ids]
  })
  res.json({ data: data(req) })
})
app.post('/api/skills/preview', async (req, res) => {
  const { title, description = '' } = req.body || {}
  check(
    typeof title === 'string' &&
      title.length <= 400 &&
      typeof description === 'string' &&
      description.length <= 12000 &&
      (title.trim() || description.trim()),
    'Проверьте поля формы, длину текста и идентификаторы',
  )
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const { online } = await lookupFor(req.userId, { title, description }, controller.signal)
  if (!res.destroyed) res.json(online)
})
app.post('/api/workfolder', async (req, res) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с локальной доски.',
    403,
  )
  if (req.body.action === 'choose') return res.json(await chooseFolder(req.userId))
  check(
    req.body.action === 'show' && Object.hasOwn(localFolders(db, req.userId), req.body.projectId),
    'Нет доступа к проекту.',
    403,
  )
  const path = verifyFolder(folderFor(db, req.userId, req.body.projectId))
  await new Promise((done, fail) => execFile('/usr/bin/open', [path], (e) => (e ? fail(e) : done())))
  res.json({ ok: true })
})
app.post('/api/plan', plan)
app.post('/api/revise', revise)
app.post('/api/apply-revision', (req, res) => {
  applyRevision(req)
  res.json({ data: data(req) })
})
app.get('/api/results/:projectId', results)
app.get('/api/results/:projectId/:itemId/:file', results)
app.get('/api/project-files/:id', downloadFiles)
app.post(
  '/api/project-files',
  express.raw({ type: 'multipart/form-data', limit: '54mb', inflate: false }),
  async (req, res) => {
    check(
      req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
      'Только с локальной доски.',
      403,
    )
    const value = await importFiles(req)
    res.json({ value, data: data(req) })
  },
)
app.post('/api/board/:action', async (req, res) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с локальной доски.',
    403,
  )
  const result = await boardAction(req.userId, req.params.action, req.body)
  res.json(result ?? { data: data(req) })
})
app.post('/api/share', async (req, res) => {
  check(req.local, 'Доступно только на компьютере с сервером', 403)
  check(typeof req.body.enable === 'boolean', 'Укажите режим доступа')
  await share(req.body.enable)
  res.json({ data: data(req) })
})
app.get('/api/client/:provider', async (req, res) => {
  check(req.device, 'Только на компьютере с сервером', 403)
  res.json(await probe(req.params.provider))
})
app.post('/api/client/Grok/update', async (req, res) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с местной доски.',
    403,
  )
  check(req.body?.confirm === true, 'Подтвердите обновление Grok CLI.')
  await updateGrok()
  res.json({ ok: true })
})
app.post('/api/client/:provider/login', (req, res) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с местной доски',
    403,
  )
  signIn(req.params.provider)
  res.json({ state: 'waiting', detail: 'Завершите вход в браузере' })
})
app.get('/api/pipeline/run/:id', (req, res) => {
  check(req.device, 'Только на этом Mac.', 403)
  res.json({ ...runView(req.userId, req.params.id), url: invitation(req.userId, req.params.id) })
})
app.post('/api/pipeline/:action', async (req, res) => {
  check(
    req.device && req.get('origin') === req.protocol + '://' + req.get('host'),
    'Только с местной доски.',
    403,
  )
  const handle = req.params.action.startsWith('live-') ? liveAction : pipelineAction
  const value = await handle(req.userId, req.params.action, req.body)
  res.json({ value, data: data(req) })
})
app.post('/api/:action', (req, res) => {
  const { autoRun, ...input } = req.body
  check(autoRun === undefined || typeof autoRun === 'boolean', 'Некорректный режим запуска.')
  const device = req.device && req.get('origin') === req.protocol + '://' + req.get('host')
  const value = mutate(req.params.action, input, {
    userId: req.userId,
    device,
    autoRun,
    language: req.language,
  })
  res.json({ value, data: data(req) })
})
app.use('/api', (_, res) => res.sendStatus(404))
if (dev) {
  const { createServer } = await import('vite')
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'spa' })
  app.use((req, res, next) => {
    if (/^\/(?:\.data|tests|server)(?:\/|$)/.test(req.path)) return res.sendStatus(404)
    next()
  })
  app.use(vite.middlewares)
} else {
  app.use(express.static('dist'))
  app.get('/', (_, res) => res.sendFile(resolve('dist/index.html')))
}
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const report = (error) =>
    res.status(err.status || 500).json({
      error: req.language === 'ru' || !Object.hasOwn(messages, error) ? error : messages[error],
    })
  if (err.type === 'entity.parse.failed') return report('Некорректный JSON.')
  if (!err.status) console.error(err)
  report(err.status ? err.message : 'Внутренняя ошибка сервера')
})
app.listen(port, host, (error) => {
  if (error) throw error
  initializeResults()
  initializeLive()
  initializeBoards()
  initializeRunner()
  initializePipelines()
  console.log('Flockwork · http://' + host + ':' + port)
})
