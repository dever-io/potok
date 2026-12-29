import { useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleStop, Clock3, MessageSquare, StickyNote } from 'lucide-react'
import { useI18n } from './i18n'
import { Avatar, Badge, isAgent, isBlocked, statuses, useApp, type Skill, type Task } from './model'
import { LiveTime, runMessage } from './Launch'
import { kindOf } from './diagram'
import { blockLabel, stageLayout } from './layout.js'
import { specialties } from './specialties'
import { SkillBadge } from './SkillBadge'

type Block = Pick<Task, 'id' | 'title' | 'description' | 'assignee' | 'depends' | 'skill'>
type GridProps = {
  rows: Block[]
  visible?: Set<string>
  select: (index: number) => void
  active?: number
  live?: boolean
}

function Activity({ task }: { task: Task }) {
  const { tr, system } = useI18n()
  const { project, tracking } = useApp()
  const job = task.execution
  return (
    <>
      <span className="block-status">
        {job?.state === 'failed' ? (
          <span className="badge failed" title={system(runMessage(job.stage))}>
            <CircleAlert size={15} />
            {tr('Error')}
          </span>
        ) : job?.state === 'stopped' ? (
          <span className="badge todo">
            <CircleStop size={15} />
            {tr('Stopped')}
          </span>
        ) : job?.state === 'queued' ? (
          <span className="badge running queued">
            <Clock3 size={15} />
            {isBlocked(task, project) ? tr('Waiting on steps') : tr('Scheduled')}
          </span>
        ) : (
          <Badge status={task.status} blocked={tracking ? undefined : isBlocked(task, project)} />
        )}
        {job?.state === 'running' && <LiveTime started={job.startedAt} />}
        {!!task.comments.length && (
          <span className="block-comments">
            <MessageSquare size={14} />
            {task.comments.length}
          </span>
        )}
      </span>
      {job?.state === 'failed' && <small className="block-progress">{system(runMessage(job.stage))}</small>}
      {job?.state === 'running' ? (
        <small className="block-progress">
          {system(runMessage(job.stage))}
          {job.chars ? ' · ' + job.chars + ' ' + tr('chars') : ''}
        </small>
      ) : (
        task.status === 'running' && (
          <small className="block-progress">
            <progress max={100} value={task.progress} /> {task.progress}%
          </small>
        )
      )}
    </>
  )
}

/** Answers to accept, failed runs and my own tasks that are free to start. */
function NeedsAttention() {
  const { tr } = useI18n()
  const { project, me, open, tracking } = useApp()
  if (tracking) return null
  const items = project.tasks.flatMap((task, index) => {
    const reason =
      task.status === 'done'
        ? ''
        : task.execution?.state === 'failed'
          ? tr('Error')
          : task.status === 'review'
            ? tr(statuses.review)
            : task.status === 'todo' && task.assignee === me.id && !isBlocked(task, project)
              ? tr('Ready to start')
              : ''
    return reason ? [{ task, index, reason }] : []
  })
  if (!items.length) return null
  return (
    <div className="needs-you" role="group" aria-label={tr('Needs attention')}>
      <span>{tr('Needs attention')}</span>
      {items.slice(0, 3).map(({ task, index, reason }) => (
        <button key={task.id} type="button" onClick={() => open('task', { id: task.id })}>
          <span className="truncate">
            {blockLabel(index)} · {task.title}
          </span>
          <small>{reason}</small>
        </button>
      ))}
      {items.length > 3 && <small>+{items.length - 3}</small>}
    </div>
  )
}

export function StageGrid({ rows, visible, select, active, live }: GridProps) {
  const { tr, lang } = useI18n()
  const { who, project } = useApp()
  const grid = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState('')
  const { stages, independent } = stageLayout(rows, visible)
  const labels = new Map(rows.map((row, i) => [row.id, blockLabel(i)]))
  const current = rows.find((r) => r.id === focus)
  useEffect(() => {
    if (active !== undefined) {
      grid.current
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [active])
  function block(index: number) {
    const row = rows[index]
    const person = who(row.assignee)
    const kind: string = kindOf(row, person)
    const category = Object.hasOwn(specialties, kind)
      ? specialties[kind as Skill].skill[lang]
      : kind === 'approval'
        ? tr('Acceptance')
        : kind === 'design'
          ? tr('Design')
          : kind === 'manual'
            ? tr('Manual')
            : tr('General task')
    const depends = row.depends.map((id) => labels.get(id) ?? '?').join(', ')
    const related = current && (row.depends.includes(current.id) || current.depends.includes(row.id))
    return (
      <button
        key={row.id}
        type="button"
        data-kind={kind}
        data-block={labels.get(row.id)}
        data-related={related || undefined}
        className="color-task"
        aria-pressed={active === undefined ? undefined : active === index}
        onClick={() => select(index)}
        onMouseEnter={() => setFocus(row.id)}
        onMouseLeave={() => setFocus('')}
        onFocus={() => setFocus(row.id)}
        onBlur={() => setFocus('')}
      >
        <span className="block-topline">
          <span className="color-letter" title={category} aria-label={category + ' ' + labels.get(row.id)}>
            {labels.get(row.id)}
          </span>
          {depends && (
            <span
              className={'block-after' + (live && !isBlocked(project.tasks[index], project) ? ' met' : '')}
            >
              {tr('After {blocks}', { blocks: depends })}
            </span>
          )}
        </span>
        <strong title={row.title}>{row.title || tr('Untitled')}</strong>
        <span className="identity inline">
          <Avatar item={person} size={18} bare />
          <span className="truncate">{person?.name || tr('Unassigned')}</span>
          {!live && isAgent(person) && <SkillBadge task={row} agent={person} compact />}
        </span>
        {live && <Activity task={project.tasks[index]} />}
      </button>
    )
  }
  return (
    <div className="stage-grid" ref={grid}>
      {!!stages.length && (
        <>
          {live && (
            <div className="stage-heading">
              <h2>{tr('Stage order')}</h2>
              <NeedsAttention />
            </div>
          )}
          <div className="stage-columns">
            {stages.map(({ rank, items }) => (
              <section
                key={rank}
                className="color-stage"
                data-palette={rank % 5}
                aria-label={tr('Stage {n}', { n: rank + 1 })}
              >
                <div className="stage-index">{String(rank + 1).padStart(2, '0')}</div>
                {items.map(block)}
              </section>
            ))}
          </div>
        </>
      )}
      {!!independent.length && (
        <section className="standalone">
          <h3>{tr('Independent tasks')}</h3>
          {independent.map(block)}
        </section>
      )}
    </div>
  )
}

export function ColorBoard({ tasks, isFilter = false }: { tasks: Task[]; isFilter?: boolean }) {
  const { tr } = useI18n()
  const { project, open, tracking } = useApp()
  const { notes } = project
  const showNotes = !tracking && !isFilter
  return (
    <div className="color-board">
      {!!tasks.length && (
        <StageGrid
          rows={project.tasks}
          live
          visible={isFilter ? new Set(tasks.map((t) => t.id)) : undefined}
          select={(i) => open('task', { id: project.tasks[i].id })}
        />
      )}
      {showNotes && (
        <div className="block-notes">
          {notes.map((note) => (
            <button key={note.id} onClick={() => open('note', { id: note.id })}>
              {note.text}
            </button>
          ))}
          <button
            title={tr('Add note')}
            onClick={() =>
              open('note', {
                position: { x: notes.length * 240, y: Math.max(0, ...project.tasks.map((t) => t.y)) + 200 },
              })
            }
          >
            <StickyNote size={16} />
            {tr('Add note')}
          </button>
        </div>
      )}
    </div>
  )
}
