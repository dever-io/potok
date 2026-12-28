import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { db, check, events, hash } from './store.mjs'

// Only generated ids and a fixed extension list form paths. Never evaluate code or use a
// suggested filename as a path on disk or inside the downloadable ZIP.
const root = resolve(process.env.POTOK_DATA || '.data', 'results')
const langs = new Map(
  Object.entries({
    javascript: 'js',
    typescript: 'ts',
    python: 'py',
    rust: 'rs',
    ruby: 'rb',
    golang: 'go',
    shell: 'sh',
    bash: 'sh',
    csharp: 'cs',
    'c++': 'cpp',
    yaml: 'yml',
    markdown: 'md',
    ...Object.fromEntries(
      'js ts mjs jsx tsx py go swift java kt rs html css vue sql json xml sh rb php cpp c cs yml md toml lua dart scss graphql diff'
        .split(' ')
        .map((k) => [k, k]),
    ),
  }),
)
// Scan once, including unclosed fences and long delimiters in untrusted replies.
function* codeBlocks(text) {
  let fence, start, ext
  for (const line of text.matchAll(/^.*$/gm)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line[0])
    if (!match) continue
    if (!fence) {
      fence = match[1]
      ext = langs.get(match[2].trim().split(/\s+/, 1)[0].toLowerCase()) || 'txt'
      start = line.index + line[0].length
      if (text[start] === '\r') start++
      if (text[start] === '\n') start++
    } else if (match[1].startsWith(fence) && !match[2].trim()) {
      yield { ext, body: text.slice(start, line.index) }
      fence = undefined
    }
  }
}
export function packResults({ name, mode, created, rows }) {
  const data = Object.create(null)
  let count = 0
  const steps = rows.map(({ title, result, status }, i) => {
    const number = String(i + 1).padStart(2, '0')
    const text = number + '-result.txt'
    data[text] = strToU8(result)
    const files = []
    for (const { ext, body } of codeBlocks(result)) {
      if (files.length >= 100) break
      const path = 'code/' + number + '-' + String(files.length + 1).padStart(2, '0') + '.' + ext
      data[path] = strToU8(body)
      files.push(path)
      count++
    }
    return { title, status, text, files }
  })
  data['manifest.json'] = strToU8(JSON.stringify({ name, mode, created, steps }, null, 2))
  return { bytes: zipSync(data, { level: 0 }), count }
}
const validId = /^[a-f0-9]{16}$/
const itemName = /^(\d{13})-(\d{1,5})-([a-f0-9]{64})\.zip$/
const cache = new Map()
const errors = new Set()
function* items() {
  for (const team of db.teams)
    for (const project of team.projects)
      for (const task of project.tasks) {
        yield {
          id: task.id,
          user: 'board',
          project: project.id,
          team: team.id,
          name: task.title,
          mode: 'task',
          rows: [task],
          ready: !!task.result,
        }
      }
  for (const flow of db.pipelines || [])
    for (const r of flow.runs) {
      yield {
        id: r.id,
        user: flow.userId,
        project: flow.projectId,
        team: flow.teamId,
        name: r.name,
        mode: r.mode,
        created: r.created,
        rows: r.tasks,
        ready:
          r.stopped ||
          r.tasks.every((t) => t.status === 'done') ||
          r.tasks.some((t) => t.execution?.state === 'failed'),
      }
    }
}
function folder(item) {
  for (const key of [item.id, item.project, item.user])
    check(key === 'board' || validId.test(key), 'Неверный путь архива.')
  return resolve(root, item.user, item.project, item.id)
}
function files(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((name) => itemName.test(name)) : []
}
function save(item, dir) {
  if (!item.ready) return
  const prev = cache.get(dir)
  if (prev && prev.length === item.rows.length && item.rows.every((t, i) => prev[i] === t.result)) return
  const snapshot = item.rows.map((t) => t.result)
  const digest = hash(JSON.stringify(snapshot))
  if (!files(dir).some((n) => n.endsWith(digest + '.zip'))) {
    const now = Date.now()
    const { bytes, count } = packResults({ ...item, created: item.created || now })
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = resolve(dir, now + '-' + count + '-' + digest + '.zip')
    writeFileSync(path + '.tmp', bytes, { mode: 0o600, flush: true })
    renameSync(path + '.tmp', path)
  }
  cache.set(dir, snapshot)
}
let previous = new Set()
function sync() {
  const keep = new Set()
  for (const item of items()) {
    const dir = folder(item)
    keep.add(dir)
    try {
      save(item, dir)
      errors.delete(dir)
    } catch {
      errors.add(dir)
    }
  }
  for (const dir of previous)
    if (!keep.has(dir)) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        keep.add(dir)
      }
      cache.delete(dir)
      errors.delete(dir)
    }
  previous = keep
}
export function initializeResults() {
  sync()
  events.on('change', sync)
}
export function results(req, res) {
  check(req.device, 'Результаты доступны только локально.', 403)
  const { projectId, itemId, file } = req.params
  const team = db.teams.find(
    (g) => g.members.includes(req.userId) && g.projects.some((p) => p.id === projectId),
  )
  check(team, 'Нет доступа к проекту.', 403)
  const rows = []
  let failed = false
  for (const item of items()) {
    if (
      item.team !== team.id ||
      item.project !== projectId ||
      !(item.user === req.userId || (item.user === 'board' && team.owner === req.userId))
    )
      continue
    if (itemId && item.id !== itemId) continue
    const dir = folder(item)
    if (errors.has(dir)) failed = true
    for (const name of files(dir)) {
      const path = resolve(dir, name)
      if (file === name) {
        res.set('Cross-Origin-Resource-Policy', 'same-origin')
        return res
          .attachment('Flockwork-' + name.slice(0, 13) + '.zip')
          .sendFile(path, { dotfiles: 'allow', cacheControl: false })
      }
      const [, at, count] = itemName.exec(name)
      rows.push({
        id: item.id,
        name: item.name,
        task: item.mode === 'task',
        at: Number(at),
        file: name,
        count: Number(count),
        size: statSync(path).size,
      })
    }
  }
  check(!file, 'Архив не найден.', 404)
  res.json({ items: rows.sort((a, b) => b.at - a.at), failed })
}
