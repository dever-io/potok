import { useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, ClipboardList, RefreshCw } from 'lucide-react'
import type { Task } from './model'
import './chatTasks.css'

type Row = Pick<Task, 'id' | 'title' | 'assignee' | 'status' | 'progress' | 'depends'> & {
  projectId: string
  ready: boolean
}
export type BoardList = {
  rows: Row[]
  team: string
  defaultUser?: string
  people: Record<string, string>
  projects: Record<string, string>
  filters?: { ready?: boolean; mine?: boolean; projectId?: string }
}
export type Detail = Pick<Task, 'title' | 'description' | 'result' | 'progress' | 'status'> & {
  inputs?: { title: string; result?: string }[]
}
type Props = {
  data: BoardList
  ru: boolean
  reload?: () => Promise<void>
  load: (row: Row) => Promise<Detail>
}

export function ChatTasks({ data, ru, load, reload }: Props) {
  const [filter, pick] = useState('all')
  const [detail, select] = useState<Detail>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const lock = useRef(false)
  const labels = ru
    ? {
        all: 'Все',
        ready: 'Можно начать',
        running: 'В работе',
        review: 'На проверке',
        done: 'Готово',
        todo: 'В очереди',
      }
    : { all: 'All', ready: 'Ready', running: 'In progress', review: 'Review', done: 'Done', todo: 'Queued' }
  const rows = data.rows.filter(
    (t) => filter === 'all' || (filter === 'ready' ? t.ready : t.status === filter),
  )
  async function handle(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    wait(true)
    fail(false)
    try {
      await action()
    } catch {
      fail(true)
    } finally {
      wait(false)
      lock.current = false
    }
  }
  return (
    <section className="chat-tasks" lang={ru ? 'ru' : 'en'} aria-busy={busy}>
      <div className="ct-head">
        {detail ? (
          <button
            className="ct-icon"
            aria-label={ru ? 'К списку' : 'Back to tasks'}
            onClick={() => select(undefined)}
          >
            <ArrowLeft size={18} />
          </button>
        ) : (
          <ClipboardList size={20} />
        )}
        <strong>{data.team || 'Flockwork'}</strong>
        <span>
          {data.filters?.mine ? (ru ? 'Мои задачи' : 'My tasks') : ru ? 'Задачи' : 'Tasks'} ·{' '}
          {data.rows.length}
        </span>
        {reload && !detail && (
          <button
            className="ct-icon"
            aria-label={ru ? 'Обновить' : 'Refresh'}
            disabled={busy}
            onClick={() => handle(reload)}
          >
            <RefreshCw size={16} />
          </button>
        )}
      </div>
      {detail ? (
        <div className="ct-detail">
          <span className={'ct-state ' + detail.status}>
            {labels[detail.status]} · {detail.progress}%
          </span>
          <h3>{detail.title}</h3>
          <p>{detail.description}</p>
          {!!detail.inputs?.length && (
            <div className="ct-inputs">
              <b>{ru ? 'Предыдущие задачи' : 'Previous tasks'}</b>
              {detail.inputs.map((t, i) => (
                <details key={i}>
                  <summary>{t.title}</summary>
                  <p>{t.result || '—'}</p>
                </details>
              ))}
            </div>
          )}
          {detail.result && (
            <>
              <b>{ru ? 'Результат' : 'Result'}</b>
              <p>{detail.result}</p>
            </>
          )}
        </div>
      ) : (
        <>
          {!data.filters?.ready && (
            <div className="ct-filter">
              {(['all', 'ready', 'running', 'review', 'done'] as const).map((key) => (
                <button
                  key={key}
                  aria-pressed={filter === key}
                  onClick={() => {
                    pick(key)
                    fail(false)
                  }}
                >
                  {labels[key]}
                </button>
              ))}
            </div>
          )}
          {busy && (
            <div className="ct-info" role="status">
              {ru ? 'Загрузка…' : 'Loading…'}
            </div>
          )}
          {error && (
            <div className="ct-info" role="alert">
              {ru
                ? 'Не удалось загрузить данные. Проверьте доступ и повторите.'
                : 'Could not load tasks. Check access and try again.'}
            </div>
          )}
          <div className="ct-list">
            {rows.map((t) => (
              <button key={t.id} disabled={busy} onClick={() => handle(async () => select(await load(t)))}>
                <span className={'ct-dot ' + (t.ready ? 'ready' : t.status)} />
                <span className="ct-task">
                  <strong>{t.title}</strong>
                  <span>
                    {[
                      data.projects[t.projectId],
                      (t.assignee &&
                        (t.assignee === data.defaultUser ? (ru ? 'Я' : 'Me') : data.people[t.assignee])) ||
                        (ru ? 'Без исполнителя' : 'Unassigned'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="ct-progress">
                  <span className={'ct-state ' + (t.ready ? 'ready' : t.status)}>
                    {t.ready ? labels.ready : labels[t.status]}
                    {t.status === 'running' ? ' · ' + t.progress + '%' : ''}
                  </span>
                  {t.status === 'running' && <progress value={t.progress} max={100} aria-label={t.title} />}
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
            {!rows.length && (
              <div className="ct-info">
                {ru ? 'Нет задач по этому фильтру' : 'No tasks match this filter'}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
