import { useI18n, type Translate } from './i18n'
import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Radio } from 'lucide-react'
import { AppContext, request, useApp, type Run, type RunSummary } from './model'
import { ColorBoard } from './ColorBlocks'

export function liveLabel(r: RunSummary, tr: Translate) {
  if (r.sync === 'blocked') return tr('Possible secret in the response. Transfer stopped')
  if (r.sync === 'expired') return tr('Link expired')
  if (r.state === 'stopped') return tr('Connection closed')
  if (r.sync === 'received') return r.mode === 'peer' ? tr('Responses delivered') : tr('Responses received')
  if (r.sync === 'offline') return tr('Reconnecting…')
  if (r.sync === 'waiting') return tr('Waiting for your friend')
  if (r.sync === 'opened') return tr('Your friend opened the workflow')
  if (r.state === 'failed') return tr('Client error')
  if (r.state === 'syncing') return tr('Delivering responses…')
  if (r.state === 'manual')
    return r.mode === 'remote' ? tr('Your friend is working on a manual step') : tr('Your input is needed')
  return r.mode === 'remote' ? tr('Running on your friend’s Mac') : tr('Running on this Mac')
}

export function LiveBoard({ summary, back }: { summary: RunSummary; back: () => void }) {
  const { tr } = useI18n()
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
  const tasks = detail.tasks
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
            name: detail.mode === 'peer' ? tr('You') : tr('Friend'),
          },
        open: (_screen, params) => see(params?.id),
      }}
    >
      <div className="content blocks live-board">
        <div className="actions">
          <button className="secondary" onClick={back} title={tr('Back to project')}>
            <ArrowLeft />
            <span>{tr('To project')}</span>
          </button>
          <div className="spacer" />
          <button className="panel live-status" onClick={() => see()}>
            <Radio size={18} />
            <span className="truncate">{liveLabel(summary, tr)}</span>
            <b>
              {summary.done}/{summary.total}
            </b>
            <ChevronRight size={16} />
          </button>
        </div>
        <ColorBoard tasks={tasks} />
      </div>
    </AppContext.Provider>
  )
}
