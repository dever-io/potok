import { taskSkills } from './taskSkills'
import { isAgent, type Agent, type Person, type Task } from './model'

export function kindOf(t: Pick<Task, 'title' | 'description' | 'skill'>, person?: Person | Agent) {
  const [skill] = taskSkills(t, isAgent(person) ? person : {})
  if (t.skill) return t.skill
  if (/\b(website|landing page|ad|product|marketing) copy\b/i.test(t.title)) return 'writer'
  if (/\b(build|implement|develop) (?:the |a )?(website|app|component|api|page)\b/i.test(t.title))
    return 'developer'
  if (/дизайн|макет|design|mockup/i.test(t.title)) return 'design'
  if (/бриф|\bbrief\b/i.test(t.title)) return 'planner'
  if (/при[её]мк|утверд|approve|проверить итог/i.test(t.title)) return 'approval'
  return skill ?? (isAgent(person) ? 'general' : 'manual')
}
export function dependency(a: Task, b: Task) {
  if ([a, b].some((t) => t.execution?.state === 'failed' || t.execution?.state === 'stopped')) return 'failed'
  if (a.status !== 'done') return a.status === 'review' ? 'review' : 'waiting'
  if (b.status === 'done') return 'done'
  if (b.status === 'running') return 'running'
  if (b.status === 'review') return 'review'
  return 'ready'
}
export const linkColors = {
  failed: '#c85b62',
  waiting: '#99a6ba',
  ready: '#5983c3',
  running: '#3168ed',
  review: '#b58639',
  done: '#359a83',
}
