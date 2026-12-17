import Papa from 'papaparse'

// Read only candidate text files in the browser. A relative path is a preview label, never a server path.
const skip =
  /^(?:node_modules|build|dist|target|__pycache__|coverage|vendor|venv|env|Pods|DerivedData|out|secrets?|credentials?|private|keys?|.*\.app)$/i
const documentName =
  /^(?:readme|todo|tasks|roadmap|backlog|checklist)(?:\.[\w-]+)?(?:\.(?:md|mdx|txt|markdown))?$/i
const sourceName =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|php|c|cpp|cs|h|hpp|m|mm|rb|sql|sh|html|css|vue|svelte)$/i
const sensitive =
  /(?:ptk_[\w-]{12,}|sk-(?:ant-|proj-)?[\w-]{16,}|xai-[\w-]{16,}|gh[pousr]_[\w-]{16,}|github_pat_|-----BEGIN [^\n]*PRIVATE KEY|bearer\s+[\w.-]{8,}|(?:password|passwd|secret|пароль|api[_ -]?key|token|токен)["']?\s*[:=]\s*\S+|:\/\/[^\s/]+:[^\s/]+@)/i
const supported = /\.(mdx?|txt|markdown|json|csv)$/i

function kind(file) {
  const parts = (file.webkitRelativePath || file.name).split('/')
  const name = parts.pop()
  if ([...parts, name].some((part) => part.startsWith('.') || skip.test(part))) return
  if (!file.webkitRelativePath && supported.test(name)) {
    if (/\.csv$/i.test(name)) return 'csv'
    if (/\.json$/i.test(name)) return 'json'
    return 'text'
  }
  if (documentName.test(name) && (!name.includes('.') || /\.(mdx?|markdown|txt)$/i.test(name))) return 'text'
  if (/^(?:tasks|todo|backlog)\.(csv|json)$/i.test(name)) return name.split('.').pop().toLowerCase()
  if (sourceName.test(name) && !/\.min\.|(?:secret|credentials?|password|token|\.env)\b/i.test(name))
    return 'source'
}

function listRows(text, format, add) {
  let rows
  if (format === 'csv') {
    const parsed = Papa.parse(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim().toLowerCase(),
    })
    if (parsed.errors.some((e) => e.code !== 'UndetectableDelimiter')) throw Error('csv')
    rows = parsed.data
  } else {
    const json = JSON.parse(text)
    rows = Array.isArray(json) ? json : json?.tasks
  }
  if (!Array.isArray(rows)) throw Error('tasks')
  for (const [i, row] of rows.entries()) {
    if (typeof row === 'string') {
      add(row, i + 1)
      continue
    }
    if (!row || typeof row !== 'object') continue
    const title = row.title ?? row.name ?? row.task ?? row.задача ?? row.название
    const desc = row.description ?? row.описание
    const status = String(row.done ?? row.status ?? row.статус ?? '').trim()
    if (typeof title === 'string')
      add(
        title,
        i + (format === 'csv' ? 2 : 1),
        /^(?:true|1|x|done|completed|готово|выполнено|закрыто)$/i.test(status),
        typeof desc === 'string' ? desc : '',
      )
  }
}

function textRows(text, format, file, add) {
  let fence = ''
  const plain = /^(?:todo|tasks|backlog|roadmap)\b/i.test(file)
  for (const [idx, line] of text.split(/\r?\n/).entries()) {
    if (format === 'text') {
      const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[1]
      if (marker) {
        if (!fence) fence = marker
        else if (marker.startsWith(fence)) fence = ''
        continue
      }
      if (fence) continue
      const box = line.match(/^\s*(?:(?:[-*+]|\d+[.)])\s+)?\[([ xX])\]\s+(.+)$/)
      if (box) {
        add(box[2], idx + 1, box[1] !== ' ')
        continue
      }
      const bullet = plain && line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)
      if (bullet) {
        add(bullet[1], idx + 1)
        continue
      }
    }
    const comment = line.match(
      /^\s*(?:\/\/[/!]?|#|--|\/\*+|\*|<!--)\s*(?:TODO|FIXME)(?:\([^)]+\))?[\s:–-]+(.+?)\s*(?:\*\/|-->)?\s*$/i,
    )
    const todo = format === 'text' && line.match(/^\s*(?:TODO|FIXME)\s*:\s*(.+)$/i)
    if (comment || todo) add((comment || todo)[1], idx + 1)
  }
}

/** @param {File[]} files */
export async function scanTasks(files) {
  const candidates = files.map((file) => ({ file, format: kind(file) })).filter((entry) => entry.format)
  candidates.sort(
    (a, b) =>
      Number(a.format === 'source') - Number(b.format === 'source') || a.file.name.localeCompare(b.file.name),
  )
  const items = []
  const seen = new Set()
  let bytes = 0,
    scanned = 0,
    skipped = 0,
    blocked = 0,
    limited = false
  for (const { file, format } of candidates) {
    if (file.size > 512 * 1024 || scanned >= 600 || bytes + file.size > 12 * 1024 * 1024) {
      skipped++
      continue
    }
    bytes += file.size
    const path = (file.webkitRelativePath || file.name)
      .split('/')
      .slice(file.webkitRelativePath ? 1 : 0)
      .join('/')
    function add(raw, line, done = false, description = '') {
      const title = raw.trim()
      if (!title || seen.has(title)) return
      if (sensitive.test(title + ' ' + description) || title.length > 1000 || description.length > 1400) {
        blocked++
        return
      }
      if (items.length >= 100) {
        limited = true
        return
      }
      seen.add(title)
      items.push({
        title: title.length > 90 ? title.slice(0, 87).replace(/[\uD800-\uDBFF]$/, '') + '…' : title,
        description: [title.length > 90 ? title : '', description.trim()].filter(Boolean).join('\n'),
        done,
        source: path + ':' + line,
      })
    }
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '')
      if (text.includes('\0')) throw Error('binary')
      if (format === 'csv' || format === 'json') listRows(text, format, add)
      else textRows(text, format, file.name, add)
      scanned++
    } catch {
      skipped++
    }
  }
  const first = files[0]
  const name = (first?.webkitRelativePath?.split('/')[0] || first?.name?.replace(/\.[^.]+$/, '') || '').slice(
    0,
    90,
  )
  return { name, items, scanned, skipped, blocked, limited }
}
