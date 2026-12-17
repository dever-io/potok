import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Radio } from 'lucide-react'
import { AppContext, request, useApp, type Run, type RunSummary } from './model'
import Board from './Board'
import { arrange } from './layout.js'

export function liveLabel(r: RunSummary) {
  if (r.sync === 'blocked') return 'В ответе возможен секрет. Передача остановлена'
  if (r.sync === 'expired') return 'Срок ссылки истёк'
  if (r.state === 'stopped') return 'Связь закрыта'
  if (r.sync === 'received') return r.mode === 'peer' ? 'Ответы доставлены' : 'Ответы получены'
  if (r.sync === 'offline') return 'Восстанавливаем связь…'
  if (r.sync === 'waiting') return 'Ждём друга'
  if (r.sync === 'opened') return 'Друг открыл схему'
  if (r.state === 'failed') return 'Ошибка клиента'
  if (r.state === 'syncing') return 'Доставляем ответы…'
  if (r.state === 'manual') return r.mode === 'remote' ? 'Друг выполняет ручной шаг' : 'Нужен ваш ответ'
  return r.mode === 'remote' ? 'Запуск у друга' : 'Запуск на этом Mac'
}

export function LiveBoard({ summary, back }: { summary: RunSummary; back: () => void }) {
  const app = useApp()
  const [detail, set] = useState<Run>()
  useEffect(() => {
    let alive = true
    request('pipeline/run/' + summary.id)
      .then((r) => {
        if (alive) set(r)
      })
      .catch(() => {
        if (alive) back()
      })
    return () => {
      alive = false
    }
  }, [app.data.revision, summary.id])
  if (!detail) return <div className="content" />
  const layout = arrange(detail.tasks)
  const tasks = detail.tasks.map((t, i) => {
    const source = app.project.tasks[i]
    const { x, y } =
      detail.mode === 'remote' && source?.title === t.title ? source : layout.find((pt) => pt.id === t.id)!
    return { ...t, x, y }
  })
  const see = (source?: string) => app.open('pipeline', { id: summary.id, source })
  return (
    <AppContext.Provider
      value={{
        ...app,
        tracking: true,
        project: { ...app.project, tasks, notes: [] },
        who: (id) =>
          detail.agents.find((a) => a.id === id) || {
            id: 'manual',
            name: detail.mode === 'peer' ? 'Вы' : 'Друг',
          },
        open: (_screen, params) => see(params?.id),
      }}
    >
      <div className="content map live-board">
        <div className="actions">
          <button className="secondary" onClick={back} title="Вернуться к проекту">
            <ArrowLeft />
            <span>К проекту</span>
          </button>
          <div className="spacer" />
          <button className="panel live-status" onClick={() => see()}>
            <Radio size={18} />
            <span className="truncate">{liveLabel(summary)}</span>
            <b>
              {summary.done}/{summary.total}
            </b>
            <ChevronRight size={16} />
          </button>
        </div>
        <Board tasks={tasks} fitKey={0} isFilter={false} />
      </div>
    </AppContext.Provider>
  )
}
