import { allowedPath, sensitive } from './fileRules.js'

export const fileLimit = 8
export const excerptLimit = 2400

export function privateText(text) {
  return (
    sensitive.test(text) ||
    /\b(?:AKIA[A-Z0-9]{16}|AIza[\w-]{32,}|xox[baprs]-[\w-]{12,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)|(?:access[_ -]?key|authorization|client[_-]?secret|passphrase|database_url|auth[_-]?key)["']?\s*[:=]\s*\S+/i.test(
      text,
    )
  )
}
function rank(path) {
  const name = path.split('/').at(-1)
  if (/^readme(?:\.|$)/i.test(name)) return 0
  if (
    /^(?:package\.json|pyproject\.toml|go\.mod|Cargo\.toml|requirements\.txt|Gemfile|pom\.xml|Package\.swift|pubspec\.yaml)$/i.test(
      name,
    )
  )
    return 1
  if (/^(?:main|index|app|server|api|routes?)\./i.test(name)) return 2
  if (/\.(mdx?|txt|markdown|rst)$/i.test(name)) return 3
  return 4
}

export function eligible(path) {
  return (
    allowedPath(path) &&
    !privateText(path) &&
    !/(?:\.min\.|\.lock$|(?:^|\/)(?:credentials|keys?|secrets?|auth|password|tokens?|config|settings|cookies?|users?|customers?|\.env)\b)/i.test(
      path,
    ) &&
    (rank(path) < 4 ||
      /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|php|c|cpp|cs|h|hpp|m|mm|rb|html|css|vue|svelte)$/i.test(path))
  )
}

// Build the preview once. Send only these exact strings, never reread files at confirmation time.
/** @param {{path:string,file:File}[]} entries */
export async function excerpts(entries) {
  const candidates = entries.filter((e) => eligible(e.path) && e.file.size > 0 && e.file.size <= 256 * 1024)
  candidates.sort(
    (a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path),
  )
  const files = []
  for (const { path, file } of candidates.slice(0, 60)) {
    if (files.length === fileLimit) break
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (text.includes('\0') || !text.trim() || privateText(text)) continue
      files.push({
        path,
        text: text.slice(0, excerptLimit).replace(/[\uD800-\uDBFF]$/, ''),
        truncated: text.length > excerptLimit,
      })
    } catch {
      /* Unreadable files are not part of the outgoing context. */
    }
  }
  return files
}
