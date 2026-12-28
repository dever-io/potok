import { taskClauses } from '../src/taskClauses.js'
// Sources, not skill IDs. New skills listed by these repositories appear at the next refresh.
const sources = new Set(
  (
    'anthropics/skills anthropics/knowledge-work-plugins openai/skills vercel-labs/agent-skills ' +
    'github/awesome-copilot google/skills google-gemini/gemini-skills google-labs-code/stitch-skills ' +
    'cloudflare/skills microsoft/azure-skills microsoft/playwright-cli dotnet/skills firebase/agent-skills ' +
    'vercel/next.js vercel/ai vercel/turborepo expo/skills remotion-dev/skills greensock/gsap-skills ' +
    'supabase/agent-skills prisma/skills neondatabase/agent-skills redis/agent-skills mongodb/agent-skills ' +
    'stripe/ai twilio/ai elevenlabs/skills hashicorp/agent-skills huggingface/skills docker/skills ' +
    'figma/mcp-server-guide langchain-ai/langchain-skills langchain-ai/langsmith-skills ' +
    'coreyhaines31/marketingskills addyosmani/web-quality-skills addyosmani/agent-skills ' +
    'pbakaus/impeccable nextlevelbuilder/ui-ux-pro-max-skill obra/superpowers mattpocock/skills'
  ).split(' '),
)

// Only the public index feeds outbound URLs. Task text is matched in memory, never sent as a query.
export function parseIndex(xml) {
  const rows = []
  for (const [, source, slug] of xml.matchAll(
    /<loc>https:\/\/(?:www\.)?skills\.sh\/([a-z0-9.-]+\/[a-z0-9.-]+)\/([a-z0-9-]{1,64})<\/loc>/g,
  )) {
    if (!sources.has(source) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) continue
    const terms = [...new Set(slug.split('-').filter((word) => !noise.has(word)))]
    if (terms.length || slug.includes('-')) rows.push({ source, slug, terms })
  }
  return rows
}
const noise = new Set(
  'the that from this with into using how and are for can not all ask skill skills agent agents tools tool plugin plugins best practices basic basics create build generation generate use writing write file files work setup app application ai guide guidelines helper quick start project task general template example cli api server code review pro mcps mcp new to on in of a an or do ui test tests testing developer development get make add update fix run install manage help your my what is as it by top editors me them we you our their about on improve without more better support only'.split(
    ' ',
  ),
)
const synonyms = [
  [
    /фронтенд|лендинг|(?:сделай|создай|разработай|сверстай) (?:веб[- ])?сайт|веб.?дизайн|интерфейс|главн[а-я]+ страниц|дизайн[а-я]* (?:сайта|страниц|приложен)|landing page|website design|user interface|web design|ui design|design a (?:site|website)/,
    'frontend design',
  ],
  [/доступност[ьи]|wcag|a11y/, 'accessibility'],
  [/презентац|слайд|powerpoint|slide deck|presentation/, 'pptx slides presentation'],
  [/таблиц|эксел|excel|спредшит/, 'xlsx spreadsheet'],
  [/документ word|ворд|word document/, 'docx'],
  [/дизайн/, 'design'],
  [/фигм/, 'figma'],
  [/пдф/, 'pdf'],
  [/реакт/, 'react'],
  [/некст[ .]?джс/, 'nextjs'],
  [/ремоуш|ремош/, 'remotion'],
  [/питон|пайтон/, 'python'],
  [/тайпскрипт/, 'typescript'],
  [/джаваскрипт/, 'javascript'],
  [/докер/, 'docker'],
  [/постгрес|postgresql/, 'postgres'],
  [/баз[аыуе] данных/, 'database'],
  [/оптимиз|ускор|производительн/, 'performance'],
  [/поисков[а-я]+ (?:оптимизац|выдач)|сео|seo/, 'seo'],
  [/аудит/, 'audit'],
  [
    /продающ|рекламн[а-я]* текст|копирайт|текст для (?:лендинг|сайта)|sales copy|landing page copy/,
    'copywriting',
  ],
  [/контент.?план|контент.?стратег|стратеги[яию] контент/, 'content strategy'],
  [/соцсет|социальн[а-я]+ сет|social media/, 'social content'],
  [/маркетинг/, 'marketing'],
  [/психологи/, 'psychology'],
  [/рассылк|цепочк[а-я]* писем|email campaign/, 'email sequence'],
  [/холодн[а-я]* пись/, 'cold email'],
  [/брендбук|фирменн[а-я]+ стил/, 'brand guidelines'],
  [/анимаци/, 'animation'],
  [/мозгов[а-я]+ штурм|генераци[яи] идей/, 'brainstorming'],
  [/отладк|найди причин[уы] (?:баг|ошибк)/, 'systematic debugging'],
  [/юнит.?тест|модульн[а-я]* тест/, 'unit testing'],
  [/продуктов[а-я]+ стратеги/, 'product strategy'],
  [/исследовани[ея] (?:рынк|конкурент)/, 'competitive analysis'],
  [/статистич|статистик[ауи]/, 'statistical analysis'],
  [/диаграмм|визуализаци[июя] данн|график[аи]? (?:по|продаж|из)/, 'data visualization'],
  [/исследовани[ея] пользовател|интервью с пользовател/, 'user research'],
  [/ценов[а-я]+ стратеги|ценообразовани|тарифн[а-я]+ план/, 'pricing strategy'],
  [
    /рекламн[а-я]+ кампани|маркетингов[а-я]+ (?:кампани|план|стратеги)|стратеги[яию] маркетинг/,
    'campaign plan',
  ],
  [/созда[йт][а-я]* контент|подготов[а-яь]* контент/, 'content creation'],
  [/фирменн[а-я]+ цвет|гайдлайн[а-я]* бренд/, 'brand guidelines'],
  [/дизайн.?систем/, 'design system'],
  [/типографик/, 'typeset'],
  [/транскри[бп]|расшифр[а-я]* (?:запись|аудио)/, 'transcribe'],
  [/мерж.конфликт|конфликт[а-я]* слияни/, 'resolving merge conflicts'],
]
function normalize(text) {
  return (text || '')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/next\.js/g, 'nextjs')
    .replace(/(?:^|\s)(?:без|не используй|without|do not use) [a-zа-я0-9-]+/g, ' ')
}
function words(normalized) {
  const tokens = normalized.match(/[a-z][a-z0-9]{1,34}/g) || []
  for (const [match, extra] of synonyms) if (match.test(normalized)) tokens.push(...extra.split(' '))
  // Deliverable beats subject: writing copy for a landing page isn't a layout task.
  if (tokens.includes('copywriting') && !/дизайн|design|сверст|разработ/.test(normalized))
    return new Set(tokens.filter((t) => !noise.has(t) && !['design', 'frontend'].includes(t)))
  return new Set(tokens.filter((t) => !noise.has(t)))
}
const vague = new Set(
  (
    'design content performance database strategy system web native audit analysis developer data research ' +
    'optimization planning quality marketing model business product technical software video social slides email ' +
    'team local language mobile page visual template animation user text application library idea saas account ' +
    'report prepare plan documentation architecture first free great brief clarify implement analyze doublecheck ' +
    'driven optimize launch image events wait issues handoff custom automate validation shape search teach ' +
    'receiving creator discovery dev key pipeline plans remember adapt arrange comparison artifacts cloud ' +
    'query installer requesting extract'
  ).split(' '),
)
export function topicWords(value) {
  return words(normalize(value))
}
export function rankSkills(catalog, task) {
  const heading = normalize(task.title),
    description = normalize(task.description)
  const title = words(heading),
    body = words(description)
  const all = new Set([...title, ...body])
  const exact = new Set([heading, description].join(' ').match(/\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g))
  const scores = []
  for (const item of catalog) {
    if (exact.has(item.slug)) {
      scores.push({ ...item, score: 100 })
      continue
    }
    const matches = item.terms.filter((t) => all.has(t))
    if (!matches.length || (matches.length === 1 && vague.has(matches[0]))) continue
    const missing = item.terms.filter((t) => !all.has(t))
    // A single keyword must identify a skill, not just an unrelated integration with that technology.
    if (
      matches.length === 1 &&
      missing.length &&
      !(
        missing.length === 1 &&
        /-best-practices$/.test(item.slug) &&
        item.source.split('/')[0].startsWith(missing[0])
      )
    )
      continue
    if (missing.length > matches.length) continue
    const hits = matches.reduce((n, t) => n + (title.has(t) ? 6 : 3), 0)
    const score =
      hits + (3 * matches.length) / item.terms.length - 0.55 * (item.terms.length - matches.length)
    scores.push({ ...item, score })
  }
  return scores.sort((a, b) => b.score - a.score)
}

// Discover a candidate pool for each distinct topic. Publishers covering the same topic
// are fallbacks. One clause may have several unrelated topics, e.g. React with PostgreSQL.
export function rankGroups(items, task) {
  const groups = []
  const clauses = [...new Set([...taskClauses(task.title), ...taskClauses(task.description)])]
  if (!clauses.length) return []
  const byTerm = new Map()
  for (const item of items) {
    for (const term of [...item.terms, item.slug]) {
      if (!byTerm.has(term)) byTerm.set(term, new Set())
      byTerm.get(term).add(item)
    }
  }
  const signatures = new Set()
  for (const clause of clauses) {
    const terms = topicWords(clause)
    const exact = normalize(clause).match(/\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g) || []
    const candidates = new Set()
    for (const word of [...terms, ...exact]) for (const item of byTerm.get(word) || []) candidates.add(item)
    if (!candidates.size) continue
    const signature = [...terms, ...exact].join(' ')
    if (signatures.has(signature)) continue
    signatures.add(signature)
    const ranked = rankSkills(candidates, { title: clause })
    for (const item of ranked) {
      const hits = item.terms.filter((t) => terms.has(t))
      const topic = exact.includes(item.slug) ? item.terms : hits
      const tags = (topic.length ? topic : [item.slug]).map((t) =>
        t === 'postgresql' ? 'postgres' : t === 'xlsx' ? 'spreadsheet' : t,
      )
      // Do not collapse two specialties just because they share a word like "design".
      const same = groups.find((g) => g.items[0].slug === item.slug || tags.every((t) => g.tags.has(t)))
      if (same) {
        if (
          !same.names.has(item.slug + '@' + item.source) &&
          (item.slug === same.items[0].slug || item.score >= same.items[0].score * 0.65)
        ) {
          same.items.push(item)
          same.names.add(item.slug + '@' + item.source)
        }
        continue
      }
      groups.push({ tags: new Set(tags), items: [item], names: new Set([item.slug + '@' + item.source]) })
    }
  }
  // Some compound skill names are split between the task heading and the brief.
  if (!groups.length) {
    const ranked = rankSkills(items, { title: clauses.join(' ') })
    if (ranked.length) return [ranked.filter((item) => item.score >= ranked[0].score * 0.65)]
  }
  return groups.map((g) => g.items)
}
