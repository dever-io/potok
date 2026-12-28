import { topicWords } from './skillCatalog.mjs'

// Only the executing model knows the full task and predecessor outputs. Let it decide
// which candidates contribute in its existing turn, without another billable invocation.
export const blendRule =
  'For this step, decide which of the suggested skills and excerpts are useful. Choose any number including none. Take the strongest concrete techniques that complement each other, discard repetition and unrelated or conflicting advice, and combine them into one coherent approach. Follow the user’s brief and requested output. Deliver the work, without a separate description of the skills.'

const actionable =
  /\b(?:avoid|use|prefer|keep|compare|check|provide|start|write|make|prevent|combine|choose|ensure|prioritize|measure|focus|reduce|remove|limit|defer|replace|supply|add|verify|test|apply|always|never|instead|only when|must|should)\b|провер|сравн|избег|используй|выбер|упрост|замени/i
const filler =
  /^(?:you are|your (?:role|goal)|this (?:skill|guide|document)|when to use|read the|ask (?:the |your )?user|as an? |see also|when to apply)\b/i
const key = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const size = (value) => JSON.stringify(value).length

function fragments(match, topics) {
  const unique = new Map()
  for (const raw of match.guidance.split('\n')) {
    const line = raw.replace(/^(?:[-•]|\d+[.)])\s+/, '').trim()
    if (line.length < 22 || line.endsWith(':') || filler.test(line)) continue
    const fingerprint = key(line)
    if (unique.has(fingerprint)) continue
    const words = new Set(fingerprint.split(' '))
    const overlap = [...words].filter((word) => topics.has(word)).length
    const concrete = actionable.test(line)
    if (!concrete && !/[.!?。]$|:\s| — | - /.test(line) && !overlap) continue
    const score =
      overlap * 2 +
      (concrete ? 3 : 0) +
      (line.length >= 55 && line.length <= 300 ? 2 : 0) +
      (raw.startsWith('- ') ? 1 : 0)
    unique.set(fingerprint, { line, fingerprint, score })
  }
  return [...unique.values()].sort((a, b) => b.score - a.score)
}

// The shared budget is in serialized prompt characters. Give each source a chance
// before adding another excerpt from the same source. Never cut text mid-instruction.
export function compose(task, matches, room = 12000) {
  let left = Math.min(room, 12000) - 2
  const topics = topicWords([task.title, task.description].join(' '))
  const distinct = new Map(matches.map((match) => [match.info.name, match]))
  const pools = [...distinct.values()].map((match) => ({
    info: match.info,
    queue: fragments(match, topics),
    lines: [],
    index: 0,
    chars: 0,
  }))
  const seen = new Set()
  const refs = ({ info, lines }) => ({ name: info.name, source: info.source, guidance: lines.join('\n') })
  let more = true
  while (more && left > 0) {
    more = false
    for (const pool of pools) {
      while (pool.index < pool.queue.length) {
        const { fingerprint, line } = pool.queue[pool.index++]
        if (seen.has(fingerprint)) continue
        // JSON encodes a line break as two characters, the same cost as the outer quotes.
        const cost = pool.lines.length ? size(line) : size(refs(pool)) + size(line) - 2 + 1
        if (cost > left || pool.chars + line.length > 1600) continue
        pool.lines.push(line)
        pool.chars += line.length + 1
        seen.add(fingerprint)
        left -= cost
        more = true
        break
      }
    }
  }
  const used = pools.filter((p) => p.lines.length)
  return {
    externalReferences: used.map(refs),
    sources: used.map(({ info, lines }) => ({ ...info, excerpts: lines.length })),
    limited: pools.some(
      (p) => p.queue.length && !p.lines.length && p.queue.some((f) => !seen.has(f.fingerprint)),
    ),
  }
}

// A per-job trailer is optional bookkeeping. Only known candidate IDs can affect
// the UI. Never store a control line in results, webhooks or the next task's inputs.
export function reportRule(id) {
  return (
    'On a separate final line after the deliverable append [[FW-' +
    id +
    ':<names>]] replacing <names> with only the exact name fields of candidates you actually applied, comma separated. For none use [[FW-' +
    id +
    ':]]. This private line is stripped by the app.'
  )
}
export function readReport(text, id, candidates) {
  const offset = text.lastIndexOf('\n')
  const last = text.slice(offset + 1).trim()
  const prefix = '[[FW-' + id + ':'
  if (!last.startsWith(prefix) || !last.endsWith(']]')) return { result: text }
  const result = text.slice(0, Math.max(0, offset)).trimEnd()
  if (!result) throw new Error('Клиент не вернул текст ответа.')
  const names = last
    .slice(prefix.length, -2)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (names.some((name) => !candidates.has(name))) return { result }
  return { result, used: [...new Set(names)] }
}
