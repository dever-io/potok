import { unzipSync, zipSync } from 'fflate'
import { allowedPath } from './fileRules.js'
export { allowedPath } from './fileRules.js'

export class ArchiveError extends Error {}

const bytesLimit = 50 * 1024 * 1024,
  entriesLimit = 2000

function withinLimits(count, bytes) {
  if (count > entriesLimit || bytes > bytesLimit)
    throw new ArchiveError(
      'Для копии выберите до 2 000 файлов общим размером до 50 МБ. Можно выбрать отдельную папку.',
    )
}

export function unpack(bytes) {
  if (bytes.length > 52 * 1024 * 1024) throw new ArchiveError('Слишком большой ZIP. Выберите архив до 52 МБ.')
  let total = 0,
    count = 0,
    skipped = 0
  const paths = new Set()
  const data = unzipSync(bytes, {
    filter(entry) {
      const { name, size, originalSize, compression, attrs } = entry
      if (name.endsWith('/')) return false
      if (!allowedPath(name) || (attrs >>> 28 !== 0 && attrs >>> 28 !== 8)) {
        skipped++
        return false
      }
      const key = name.normalize('NFC').toLowerCase()
      if (paths.has(key)) throw new ArchiveError('В ZIP есть совпадающие пути. Проверьте имена файлов.')
      paths.add(key)
      if (
        !Number.isSafeInteger(originalSize) ||
        originalSize < 0 ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        (!compression && size !== originalSize)
      )
        throw new ArchiveError('Ошибочный размер файла в ZIP.')
      total += originalSize
      withinLimits(++count, total)
      return true
    },
  })
  return { data, skipped }
}

/** @param {File[]} files */
export async function projectCopy(files) {
  const first = files[0]
  const entries = []
  let bytes = 0,
    skipped = 0
  const seen = new Set()
  function add(path, file) {
    if (!allowedPath(path)) {
      skipped++
      return
    }
    const key = path.normalize('NFC').toLowerCase()
    if (seen.has(key)) throw new ArchiveError('В проекте повторяются пути. Проверьте имена файлов.')
    seen.add(key)
    bytes += file.size
    withinLimits(entries.length + 1, bytes)
    entries.push({ path, file })
  }
  let name = first.webkitRelativePath?.split('/')[0]
  if (!name) {
    name = first.name.replace(/\.zip$/i, '')
    if (first.size > 52 * 1024 * 1024) throw new ArchiveError('Выберите ZIP до 52 МБ.')
    const archive = unpack(new Uint8Array(await first.arrayBuffer()))
    skipped = archive.skipped
    const paths = Object.keys(archive.data)
    // Keep the exact path when reimporting our own flat ZIP (including a sole src/ directory).
    const singleRoot = paths.length && name !== 'project' && paths.every((p) => p.startsWith(name + '/'))
    for (const path of paths) {
      const file = new File([archive.data[path]], path.split('/').at(-1))
      Object.defineProperty(file, 'webkitRelativePath', { value: singleRoot ? path : 'project/' + path })
      add(singleRoot ? path.slice(path.indexOf('/') + 1) : path, file)
    }
  } else {
    for (const file of files) add(file.webkitRelativePath.split('/').slice(1).join('/'), file)
  }
  entries.sort((a, b) => a.path.localeCompare(b.path))
  return { entries, name: name.slice(0, 90), skipped }
}

export async function pack(entries) {
  const data = Object.create(null)
  for (const { file, path } of entries) data[path] = new Uint8Array(await file.arrayBuffer())
  return new Blob([zipSync(data, { level: 0 })], { type: 'application/zip' })
}
