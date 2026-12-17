import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { check, db, events, id } from './store.mjs'
import { mutate } from './actions.mjs'

// The browser builds a ZIP from approved files. Treat it as an opaque attachment.
// No archive entry is ever used as a filesystem path or extracted on the server.
const folder = resolve(process.env.POTOK_DATA || '.data', 'project-files')
const filePath = (key) => {
  check(/^[0-9a-f]{16}$/.test(key), 'Копия проекта не найдена.', 404)
  return resolve(folder, key + '.zip')
}
function discard(key) {
  try {
    unlinkSync(filePath(key))
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Не удалось удалить локальную копию проекта.')
  }
}
let known = db.archives || []
events.on('change', () => {
  if (!known.length && !db.archives?.length) return
  const keep = new Set((db.archives || []).map((a) => a.key))
  for (const a of known) if (!keep.has(a.key)) discard(a.key)
  known = db.archives || []
})

export function personalFiles(userId) {
  return (db.archives || []).filter(
    (a) =>
      a.userId === userId &&
      db.teams.some((g) => g.members.includes(userId) && g.projects.some((p) => p.id === a.projectId)),
  )
}
export function downloadFiles(req, res) {
  check(req.device, 'Файлы доступны только локально.', 403)
  const item = personalFiles(req.userId).find((a) => a.projectId === req.params.id)
  check(item && existsSync(filePath(item.key)), 'Копия проекта не найдена.', 404)
  res.set('Cross-Origin-Resource-Policy', 'same-origin')
  res.attachment('project.zip').sendFile(filePath(item.key), { dotfiles: 'allow', cacheControl: false })
}
export async function importFiles(req) {
  let input, bytes
  try {
    const form = await new Response(req.body, {
      headers: { 'content-type': req.get('content-type') },
    }).formData()
    const metadata = form.get('project')
    const file = form.get('archive')
    if (
      typeof metadata !== 'string' ||
      metadata.length > 350000 ||
      !(file instanceof Blob) ||
      file.size > 52 * 1024 * 1024
    )
      throw Error()
    input = JSON.parse(metadata)
    bytes = Buffer.from(await file.arrayBuffer())
    if (!input || bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) throw Error()
  } catch {
    check(false, 'Не удалось прочитать копию проекта. Проверьте размер и формат.')
  }
  const key = id()
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(filePath(key), bytes, { mode: 0o600, flag: 'wx' })
  } catch {
    check(false, 'Не удалось сохранить копию на Mac. Проверьте свободное место.', 500)
  }
  try {
    check(!input.projectId, 'Копия файлов доступна только для нового проекта.')
    return mutate(input.plan ? 'apply_plan' : 'import_project', input, {
      userId: req.userId,
      device: true,
      archiveKey: key,
    })
  } catch (e) {
    discard(key)
    throw e
  }
}
