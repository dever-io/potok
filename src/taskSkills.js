import { taskClauses } from './taskClauses.js'
import { specialties, specialtyKeys } from './specialties.js'

/** @typedef {keyof typeof specialties} Skill */
// Match the requested operation before its subject ("translate a post", "review a draft").
// These cues are shared by the offline preview and the server. Never inspect predecessor output.
const cues = [
  ['translator', /перевед|перевест|перевод|локализ|translate|translation|locali[zs]e/],
  [
    'summarizer',
    /резюмиру|кратк[а-я]* пересказ|кратк[а-я]* (?:итог|излож|содерж)|выжимк|сводк|конспект|подве(?:ди|сти) итог|саммари|summari[sz]|summary|recap|meeting notes/,
  ],
  [
    'editor',
    /редакт|отредакт|перепиш|перепис|вычит|(?:^| )правк[аиу]|исправ[а-яь]* (?:текст|ошибки в текст|опечатк)|сократ[а-я]* текст|финальн[а-я]* верси|(?:собери|собрать) (?:одну|единый|итогов)|\b(?:edit|editing|rewrite|revise|proofread|polish|shorten)\b|final (?:copy|draft)|consolidate (?:the )?drafts/,
  ],
  [
    'reader',
    /глазами|нович|заблуждени|непонятн|взгляд читателя|неп[оа]нимани|misunderstand|newcomer|first time user|reader perspective|confus(?:e|ion|ing)/,
  ],
  [
    'tester',
    /план тест|(?:^| )тест(?:ы|ов|а|у|ам|ирован| кейс| план|$| )|протестир|покрыти[ея] тест|чек ?лист|план провер|провер[а-яь]* (?:работу|работоспособность)|сценари[а-я]* провер|регресси|\b(?:tests?|testing|checklist|qa|regression)\b/,
  ],
  [
    'scriptwriter',
    /сценари[йяюе]|раскадров|рилс|видеоролик|реплики|\b(?:storyboard|screenplay|reels?|voiceover)\b|(?:video|film|podcast|youtube) script|script for (?:a )?(?:video|film|podcast)/,
  ],
  [
    'developer',
    /(?:^| )код(?:[ауеом]+)?(?: |$)|скрипт|функци|класс[а-я]* на |реализ[а-я]+ (?:форм|метод|модул|алгоритм)|программир|ревью|(?:про)?анализ[а-я]* код|(?:review|analyze|analyse) (?:the )?code|рефактор|отлад|исправ[а-яь]* (?:баг|ошибк)|верстк|сверст|компонент|разработ[а-я]* (?:сайт|приложени)|\b(?:code|coding|debug|refactor|implement|function|script|python|typescript|javascript|sql|html|css|react|api|tsx|node js)\b|fix (?:a |the )?(?:bug|error)/,
  ],
  [
    'planner',
    /план(?:а|у|ом|ы)?(?: |$)|этап[ыа]|разбе[йи]|список (?:дел|задач)|запланир|планир|разбить|декомпоз|дорожн[а-я]* карт|зависимост[ия] задач|\b(?:plan|planning|roadmap|milestones|break down)\b/,
  ],
  [
    'analyst',
    /анализ|проанализ|сравн|сопостав|исследу|статистик|метрик|выручк|рассчита|посчита|конверси|(?:^| )данны[ехм]|аналитик|продаж|выводы|\b(?:analy[sz]\w*|compare|comparison|metrics?|calculate|statistics|conversion|sales|revenue|data|dataset|trends?|csv)\b/,
  ],
  [
    'writer',
    /текст|копирайт|слоган|придум[а-я]* названи|письм|пост(?:а|ы|ов)?(?: |$)|стать[яюие]|заголов|офер|приглашени|подсказк|описание товар|описани[ея] продукт|анонс|публикаци|\b(?:copy|copywriting|headlines?|slogans?|posts?|articles?|email|newsletter|hints?|taglines?|invitation|product description)\b/,
  ],
]
const normalize = (value = '') =>
  value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\+/g, ' и ')
    .replace(/[^а-яa-z0-9]+/g, ' ')
    .trim()
const operation =
  /^(?:(?:также|затем|пожалуйста|also|then) )?(?:добав|напиш|состав|переве|перевод|протест|тест|проверь|проверить|отредакт|редакт|сравн|привед|проанализ|анализ |сдела|подготов|собери|собрат|созда|оптимиз|разработ|сверст|реализ|опиш|сократ|перепиш|покро|покры|исправ|резюмир|сводк|код |текст |план |include |add |write |create |translate |implement |tests?\b|compare |summari[sz]e |plan |analy[zs]e |review |edit |proofread |rewrite |check |debug |fix |code |design |draft )/
function matches(value, requestsOnly = false) {
  const found = []
  for (const clause of taskClauses(value)) {
    const part = normalize(clause)
    if (requestsOnly && !operation.test(part)) continue
    // Use the first relevant phrase so a brief about Python can still be a writing task.
    let key,
      best = Infinity
    for (const [name, pattern] of cues) {
      const index = part.search(pattern)
      if (index >= 0 && index < best) {
        best = index
        key = name
      }
    }
    if (key && !found.includes(key)) found.push(key)
  }
  return found
}
/**
 * @param {{ title: string, description?: string, skill?: string | null }} task
 * @param {{ specialty?: string | null }} [agent]
 * @returns {Skill[]}
 */
export function taskSkills(task, agent = {}) {
  const title = matches(task.title)
  const hint = specialtyKeys.includes(task.skill) ? task.skill : undefined
  const keys = new Set(hint ? [hint] : [])
  // A plan hint identifies the main operation. Additional requests can occur in either field.
  for (const key of title) keys.add(key)
  // Ignore incidental subjects in a descriptive brief unless they are separate requests.
  for (const key of matches(task.description, !!keys.size)) keys.add(key)
  if (!keys.size && specialtyKeys.includes(agent.specialty)) keys.add(agent.specialty)
  return [...keys]
}

// A legacy template is a fallback for an unclear task. Preserve all user-written profile instructions.
export function profileInstructions(agent, keys) {
  const preset = specialties[agent.specialty]
  if (
    preset &&
    keys.length &&
    !keys.includes(agent.specialty) &&
    [preset.en[2], preset.ru[2]].includes(agent.instructions)
  )
    return ''
  return agent.instructions || ''
}

export function chatAgent(agents, specialty, ready = []) {
  const available = agents.filter((a) => ready.includes(a.provider) || a.configured)
  const pool = available.length ? available : agents
  return (
    (
      pool.find((a) => a.specialty === specialty) ||
      pool.find((a) => !a.specialty && !a.instructions) ||
      pool.find((a) => !a.specialty) ||
      pool[0]
    )?.id || ''
  )
}
