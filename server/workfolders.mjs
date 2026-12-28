import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { check, secret, id } from './store.mjs'

const exec = promisify(execFile)
const selections = new Map()
const invalid = 'Выберите доступную папку проекта на этом Mac ещё раз.'
const changed = 'Рабочая папка изменилась. Проверьте настройки проекта и повторите запуск.'
const contains = (a, b) => a === b || b.startsWith(a + sep)
const overlap = (a, b) => contains(a, b) || contains(b, a)
const canonical = (path) => (existsSync(path) ? realpathSync(path) : resolve(path))
export const canChoose = process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')

function identify(path) {
  check(canChoose && typeof path === 'string' && isAbsolute(path) && !/[\x00-\x1f]/.test(path), invalid)
  try {
    const root = realpathSync(path)
    const home = canonical(homedir())
    const app = canonical(process.cwd())
    const reserved = [
      app,
      canonical(process.env.POTOK_DATA || '.data'),
      join(home, 'Library'),
      resolve(app, '..', 'taskaimanager'),
    ]
    const info = statSync(root, { bigint: true })
    check(
      info.isDirectory() &&
        root.split('/').filter(Boolean).length >= 3 &&
        !contains(root, home) &&
        !['Desktop', 'Documents', 'Downloads', 'Projects'].some((d) => root === join(home, d)) &&
        !root.split('/').some((part) => part.startsWith('.')) &&
        !reserved.some((p) => overlap(root, p)) &&
        !['/System', '/etc', '/private/etc', '/usr', '/bin', '/opt', '/Applications', '/Library'].some((p) =>
          contains(p, root),
        ) &&
        !existsSync(join(root, '.data', 'workspace.json')) &&
        !existsSync(join(root, '.data-dev', 'workspace.json')),
      invalid,
    )
    accessSync(root, constants.R_OK | constants.W_OK | constants.X_OK)
    return { path: root, identity: info.dev + '-' + info.ino }
  } catch {
    check(false, invalid)
  }
}

export function verifyFolder(folder) {
  check(folder, changed, 409)
  let actual
  try {
    actual = identify(folder.path)
  } catch {
    check(false, changed, 409)
  }
  check(actual.identity === folder.identity && actual.path === folder.path, changed, 409)
  return folder.path
}

// Only the native dialog can mint a ticket. Neither an API caller nor a model supplies a path.
export async function chooseFolder(userId) {
  check(canChoose, invalid)
  let path
  if (process.env.NODE_ENV === 'test' && process.env.POTOK_TEST_CLIENTS) {
    path = process.env.FLOCKWORK_TEST_FOLDER
  } else {
    try {
      const { stdout } = await exec(
        '/usr/bin/osascript',
        [
          '-e',
          'POSIX path of (choose folder with prompt "Flockwork · Project folder / Рабочая папка проекта")',
        ],
        { timeout: 180000 },
      )
      path = stdout.replace(/\n$/, '')
    } catch (e) {
      if (e.stderr?.includes('(-128)')) return { canceled: true }
      check(false, invalid)
    }
  }
  const folder = identify(path)
  for (const [key, item] of selections) if (item.until <= Date.now()) selections.delete(key)
  const ticket = secret()
  selections.set(ticket, { userId, folder, until: Date.now() + 3600000 })
  return { ticket, path: folder.path }
}

export function folderFor(s, userId, projectId) {
  return s.workfolders?.find((f) => f.projectId === projectId && f.userId === userId)
}

export function localFolders(s, userId) {
  return Object.fromEntries(
    (s.workfolders || [])
      .filter(
        (f) =>
          f.userId === userId &&
          s.teams.some((g) => g.members.includes(userId) && g.projects.some((p) => p.id === f.projectId)),
      )
      .map(({ projectId, path, id }) => [projectId, { path, id }]),
  )
}

export function setFolder(s, userId, project, choice) {
  const current = folderFor(s, userId, project.id)
  check(choice && (choice.previous ?? null) === (current?.id ?? null), changed, 409)
  const busy = (t) => ['queued', 'running'].includes(t.execution?.state) && t.execution.owner === userId
  check(
    !project.tasks.some(busy) &&
      !s.pipelines?.some(
        (f) => f.userId === userId && f.projectId === project.id && f.runs.some((r) => r.tasks.some(busy)),
      ),
    'Сначала остановите запуски в проекте.',
    409,
  )
  s.workfolders = (s.workfolders || []).filter((f) => f !== current)
  if (choice.ticket === null) return
  const item = selections.get(choice.ticket)
  check(item && item.userId === userId && item.until > Date.now(), invalid, 403)
  const path = verifyFolder(item.folder)
  check(
    !s.workfolders.some((f) => overlap(f.path, path) || f.identity === item.folder.identity),
    'Эта папка уже используется другим проектом. Выберите отдельную папку.',
    409,
  )
  s.workfolders.push({ id: id(), userId, projectId: project.id, ...item.folder })
  selections.delete(choice.ticket)
}

export function confirmedFolder(s, userId, projectId, confirmation) {
  const folder = folderFor(s, userId, projectId)
  check(folder?.id === confirmation, changed, 409)
  if (folder) verifyFolder(folder)
  return folder?.id
}
