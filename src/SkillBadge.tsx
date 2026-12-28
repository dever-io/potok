import { Sparkles } from 'lucide-react'
import { useI18n } from './i18n'
import { specialties } from './specialties'
import { taskSkills } from './taskSkills'
import type { Agent, Task, Skill } from './model'

export function SkillBadge({
  task,
  agent,
  compact = false,
}: {
  task: Pick<Task, 'title' | 'description' | 'skill' | 'execution'>
  agent: Pick<Agent, 'specialty'>
  compact?: boolean
}) {
  const { tr, lang } = useI18n()
  const sent = task.execution?.state === 'success' ? task.execution : undefined
  const local = sent?.skills ?? taskSkills(task, agent)
  const offered = [...local, ...(sent?.online?.sources?.map((s) => s.name) ?? [])]
  const names = sent?.usedSkills ?? offered
  const labels = names.map((k) => (Object.hasOwn(specialties, k) ? specialties[k as Skill].skill[lang] : k))
  const label = sent?.usedSkills
    ? tr('Selected by the agent')
    : sent
      ? tr('Sent to the agent')
      : tr('Automatic skills')
  if (compact && !labels.length) return null
  return compact ? (
    <span className="skill-mini" title={label + ' · ' + labels.join(' + ')}>
      {labels[0]}
      {labels.length > 1 ? ' +' + (labels.length - 1) : ''}
    </span>
  ) : (
    <div className="task-skills" role="status">
      <Sparkles size={15} />
      <span>{label}</span>
      {labels.length ? (
        labels.map((name) => (
          <span key={name} className="skill-mini">
            {name}
          </span>
        ))
      ) : (
        <span className="muted">{sent?.usedSkills ? tr('No skills selected') : tr('General task')}</span>
      )}
    </div>
  )
}
