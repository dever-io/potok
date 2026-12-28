import { privateText } from './planContext.js'
import { specialtyKeys } from './specialties.js'

const roles = [...specialtyKeys, 'human']
export const maxChatSize = 256 * 1024
export function chatInstructions(ru) {
  const schema =
    '{"name":"…","plan":[{"title":"…","description":"…","specialty":"writer","depends":[]},{"title":"…","description":"…","specialty":"human","depends":[1]}]}'
  return (
    (ru
      ? 'Преобразуй нашу идею в план Flockwork. Верни только JSON без личных данных и секретов. От 1 до 20 шагов, название проекта и заголовки до 90 знаков, описания до 1500. Укажи проверяемый результат каждого шага. Разреши независимым задачам идти параллельно. В depends перечисли уникальные номера прямых предшественников с 1, только более ранние шаги. Агент получает данные карточки и ответы прямых предшественников. Внешние действия оставь человеку. Добавляй приёмку только по запросу. Подбери навык под каждую задачу. Один агент может выполнять разные шаги. Для specialty используй null или '
      : 'Turn our idea into a Flockwork plan. Return only JSON without private data or secrets. Use 1–20 steps, project and task titles up to 90 characters, descriptions up to 1500. Specify a testable outcome per step. Keep independent branches parallel. In depends list the unique 1-based indices of earlier direct inputs. Agents only receive the card and direct predecessor results. Assign external actions to a human. Only add a review step when requested. Pick a skill for each step. One agent can use different skills on different steps. For specialty use null or ') +
    roles.join(', ') +
    '.\n' +
    schema
  )
}

// Files from chat are drafts. Never accept arbitrary action fields or account IDs.
export function hasChatPlan(text) {
  try {
    const value = JSON.parse(text.trim())
    return !!value && Array.isArray(value.plan) && !Array.isArray(value.tasks)
  } catch {
    return false
  }
}
export function parseChatPlan(text) {
  if (text.length > maxChatSize) throw Error('size')
  const value = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  )
  const only = (v, keys) =>
    v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k))
  const label = (x, max) => typeof x === 'string' && x.trim() && x.trim().length <= max
  if (
    !only(value, ['name', 'plan']) ||
    !label(value.name, 90) ||
    !Array.isArray(value.plan) ||
    value.plan.length < 1 ||
    value.plan.length > 20
  )
    throw Error('format')
  if (privateText(value.name)) throw Error('private')
  const plan = value.plan.map((row, i) => {
    if (
      !only(row, ['title', 'description', 'depends', 'specialty', 'assignee']) ||
      !label(row.title, 90) ||
      !label(row.description, 1500) ||
      row.assignee != null ||
      (row.specialty != null && !roles.includes(row.specialty))
    )
      throw Error('row/' + (i + 1))
    const deps = row.depends
    if (
      !Array.isArray(deps) ||
      deps.some((n) => !Number.isInteger(n) || n < 1 || n > i) ||
      new Set(deps).size !== deps.length
    )
      throw Error('depends/' + (i + 1))
    if (privateText(row.title + '\n' + row.description)) throw Error('private')
    return {
      title: row.title.trim(),
      description: row.description.trim(),
      depends: deps,
      specialty: row.specialty || null,
    }
  })
  return { name: value.name.trim(), plan }
}
/** @param {import('./PlanReview').PlannedTask[]} rows */
export function selectedSteps(rows) {
  const numbers = new Map()
  return rows.flatMap((r, i) => {
    if (!r.enabled) return []
    numbers.set(i + 1, numbers.size + 1)
    return [
      {
        title: r.title.trim(),
        description: r.description.trim(),
        assignee: r.assignee || null,
        ...(r.assignee && r.skill && { skill: r.skill }),
        depends: r.depends.filter((d) => numbers.has(d)).map((d) => numbers.get(d)),
      },
    ]
  })
}
