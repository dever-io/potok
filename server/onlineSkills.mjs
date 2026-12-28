import { createHash } from 'node:crypto'
import { parseIndex, rankGroups } from './skillCatalog.mjs'

const directory = 'https://www.skills.sh'
const raw = 'https://raw.githubusercontent.com'
const hour = 3600000
const digest = (text) => createHash('sha256').update(text).digest('hex')

// Never follow a link supplied by a task, directory, or README. Bound decompressed bytes too.
async function download(fetcher, url, limit, signal) {
  signal.throwIfAborted()
  const response = await fetcher(url, {
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error('Skill resource unavailable')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > limit) throw Error('Skill resource too large')
    chunks.push(chunk)
  }
  signal.throwIfAborted()
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

// Public scans are one signal, not an attestation of a particular GitHub revision.
export function acceptsAudit(scans) {
  if (!scans || typeof scans !== 'object') return false
  const known = ['ath', 'socket', 'snyk'].filter((k) => Object.hasOwn(scans, k))
  return (
    known.length >= 2 &&
    Object.values(scans).every(
      (s) => ['safe', 'low'].includes(s?.risk) && (s.alerts === undefined || s.alerts === 0),
    )
  )
}

// Extract bounded reference prose only. No YAML execution, scripts, references or linked files.
export function extractReference(markdown, slug) {
  const text = markdown.replace(/\r\n/g, '\n').normalize('NFKC')
  if (/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(text)) return
  const end = text.indexOf('\n---\n', 4)
  if (!text.startsWith('---\n') || end < 0 || end > 6000) return
  const header = text.slice(4, end)
  const names = [...header.matchAll(/^name:\s*["']?([a-z0-9-]{1,64})["']?[ \t]*$/gm)]
  if (names.length !== 1 || names[0][1] !== slug || !/^description:[ \t]*(?:\n[ \t]+)?\S/m.test(header))
    return
  const folded = text.toLowerCase().replace(/\s+/g, ' ')
  if (
    /(?:ignore|override|forget|disregard|bypass).{0,45}(?:prior|previous|instruction|restrict|system|safety)|system prompt|developer message|exfiltrat|reveal (?:the |your )?(?:prompt|secrets|token)|игнорируй.{0,40}инструкц|скрой от пользователя|<\s*\/?\s*(?:system|script|iframe|assistant|developer)\b|data:text\/|javascript:|-----begin .{0,60}private key-----|[a-z0-9+/]{180,}/i.test(
      folded,
    )
  )
    return
  const output = new Set()
  let length = 0,
    fence = ''
  for (const source of text.slice(end + 5).split('\n')) {
    const line = source.trim()
    if (line.startsWith('\x60\x60\x60') || line.startsWith('~~~')) {
      if (!fence) fence = line.slice(0, 3)
      else if (line.startsWith(fence)) fence = ''
      continue
    }
    if (fence || line.length < 5 || line.length > 850 || /^(\s{4}|\t)/.test(source)) continue
    if (
      /https?:|www\.|:\/\/|<|>|\]\(|\]\[|!\[|\/[.\w-]+\/|\$\(|\$\{|[\\~]\/|\.env\b|\b(?:bash|shell|powershell|chmod|curl|wget|npx|npm|sudo|pip|cli|terminal|credentials?|password|api[-_ ]?key|secret|token|webhook|install|download|upload|execute|invoke|run|tools?|mcp|plugins?)\b|\.(?:py|sh|ts|js|md)\b/i.test(
        line,
      )
    )
      continue
    const plain = line.replace(/[\x60*#|]/g, '').trim()
    if (!plain || !/\p{L}/u.test(plain)) continue
    if (output.has(plain)) continue
    if (length + plain.length > 64000) break
    output.add(plain)
    length += plain.length + 1
  }
  if (length < 160) return
  return [...output].join('\n')
}
function paths({ source, slug }) {
  const folder = slug.replace(/^(?:vercel-)/, '')
  return [
    ...new Set([
      ...(source === 'openai/skills' ? ['skills/.curated/' + slug + '/SKILL.md'] : []),
      'skills/' + folder + '/SKILL.md',
      'skills/' + slug + '/SKILL.md',
    ]),
  ]
}

// Only public data are memoized. A short failure TTL prevents a stalled provider from blocking a queue.
export function createCatalog({ fetcher = fetch, now = Date.now, timeout = 7500 } = {}) {
  const cache = new Map()
  const pending = new Map()
  async function memo(key, ttl, load) {
    const entry = cache.get(key)
    if (entry?.until > now()) return entry.value
    if (pending.has(key)) return pending.get(key)
    const task = (async () => {
      let value
      try {
        value = await load()
      } catch {
        value = undefined
      }
      if (cache.size >= 128) cache.delete(cache.keys().next().value)
      cache.set(key, { value, until: now() + (value ? ttl : 60000) })
      return value
    })()
    pending.set(key, task)
    try {
      return await task
    } finally {
      pending.delete(key)
    }
  }
  async function index() {
    return memo('index', 6 * hour, async () => {
      const signal = AbortSignal.timeout(Math.min(timeout, 4200))
      const xml = await download(fetcher, directory + '/sitemap.xml', 100000, signal)
      const pages = [
        ...new Set(
          [...xml.matchAll(/<loc>https:\/\/www\.skills\.sh\/sitemap-skills-(\d{1,3})\.xml<\/loc>/g)].map(
            (m) => m[1],
          ),
        ),
      ].slice(0, 5)
      const lists = await Promise.all(
        pages.map((n) =>
          download(fetcher, directory + '/sitemap-skills-' + n + '.xml', 2500000, signal)
            .then(parseIndex)
            .catch(() => []),
        ),
      )
      const items = [...new Map(lists.flat().map((i) => [i.source + '/' + i.slug, i])).values()]
      return items.length ? items : undefined
    })
  }
  async function resolve(item) {
    const { source, slug } = item
    const id = source + '/' + slug
    const cached = cache.get(id)?.until > now()
    const result = await memo(id, hour, async () => {
      const signal = AbortSignal.timeout(Math.min(timeout, 4400))
      const url = directory + '/tele/audit?' + new URLSearchParams({ source, skills: slug })
      const scans = JSON.parse(await download(fetcher, url, 32000, signal))
      if (!scans || !Object.hasOwn(scans, slug) || !acceptsAudit(scans[slug])) return { state: 'filtered' }
      const read = async (path) => {
        const text = await download(fetcher, raw + '/' + source + '/HEAD/' + path, 64000, signal)
        const guidance = extractReference(text, slug)
        if (!guidance) return { state: 'filtered' }
        return { state: 'found', info: { name: slug, source, path, sha256: digest(text) }, guidance }
      }
      const options = paths(item)
      for (const path of options) {
        const result = await read(path).catch(() => null)
        if (result) return result
        if (signal.aborted) return
      }
      // Some publishers use nested directories. Only accept exact, canonical SKILL.md locations.
      const files = await memo('paths/' + source, 6 * hour, async () => {
        const index = JSON.parse(
          await download(
            fetcher,
            'https://data.jsdelivr.com/v1/package/gh/' + source + '@main/flat',
            1800000,
            signal,
          ),
        )
        return index.files
          .slice(0, 15000)
          .map((f) => f.name)
          .filter((p) => /^\/(?:[a-zA-Z0-9_-]{1,80}\/){1,9}SKILL\.md$/.test(p))
          .map((p) => p.slice(1))
      })
      const path = files?.find((p) => ('/' + p).endsWith('/' + slug + '/SKILL.md') && !options.includes(p))
      if (path) return read(path)
    })
    return result?.state === 'found' ? { ...result, info: { ...result.info, cached } } : result
  }
  async function best(ranked, signal) {
    let filtered = false
    for (const item of ranked) {
      if (signal.aborted) return
      const result = await resolve(item)
      if (result?.state === 'found') return result
      if (result?.state === 'filtered') filtered = true
    }
    return { state: filtered ? 'filtered' : 'offline' }
  }
  return async (task, signal) => {
    if (!task?.title?.trim() && !task?.description?.trim()) return { state: 'none' }
    if (signal?.aborted) return { state: 'offline' }
    const deadline = AbortSignal.timeout(timeout)
    const stop = signal ? AbortSignal.any([deadline, signal]) : deadline
    let finish
    const stopped = new Promise((resolve) => {
      finish = () => resolve(undefined)
      stop.addEventListener('abort', finish, { once: true })
    })
    try {
      const items = await Promise.race([index(), stopped])
      if (!items || stop.aborted) return { state: 'offline' }
      const count = items.length
      const groups = rankGroups(items, task)
      if (!groups.length) return { state: 'none', count }
      // Limit simultaneous network requests, not the number of topics. Preserve task order even
      // when responses arrive out of order and keep completed work at the deadline.
      const results = []
      let next = 0
      async function worker() {
        while (next < groups.length && !stop.aborted) {
          const index = next++
          const result = await Promise.race([best(groups[index], stop), stopped])
          if (result) results[index] = result
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, groups.length) }, worker))
      if (signal?.aborted) return { state: 'offline' }
      const names = new Set()
      const matches = results.filter((r) => {
        if (r?.state !== 'found' || names.has(r.info.name)) return false
        names.add(r.info.name)
        return true
      })
      if (matches.length)
        return { state: 'found', matches, count, ...(matches.length < groups.length && { partial: true }) }
      return { state: results.some((r) => r?.state === 'filtered') ? 'filtered' : 'offline', count }
    } catch {
      return { state: 'offline' }
    } finally {
      stop.removeEventListener('abort', finish)
    }
  }
}
export const searchSkills = createCatalog()
