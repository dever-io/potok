import { FolderNotice } from './WorkFolder'
import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleStop,
  Clock3,
  ExternalLink,
  LoaderCircle,
  Play,
  RefreshCw,
} from 'lucide-react'
import { blockLabel } from './layout'
import { clients, request, useApp, isBlocked, Modal, models, type Provider, type Task } from './model'

type Health = {
  state: 'checking' | 'ready' | 'missing' | 'login' | 'waiting' | 'error' | 'outdated'
  detail: string
}
export function useClient(provider?: Provider) {
  const { tr } = useI18n()
  const [step, refresh] = useState(0)
  const [status, update] = useState<Health>()
  const { data } = useApp()
  useEffect(() => {
    if (!provider || !data.canLaunch) return
    const controller = new AbortController()
    let timer = 0
    update(undefined)
    let waiting = step > 0
    async function check() {
      try {
        const info = await request('client/' + provider)
        if (!controller.signal.aborted) {
          update(info)
          if (info.state === 'waiting') {
            waiting = true
            timer = window.setTimeout(check, 1800)
          } else if (waiting) window.dispatchEvent(new Event('client-auth'))
        }
      } catch {
        if (!controller.signal.aborted) update({ state: 'error', detail: tr('Couldn’t check the client') })
      }
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [provider, step, data.canLaunch])
  async function login() {
    try {
      update({ state: 'waiting', detail: tr('Opening sign-in…') })
      await request('client/' + provider + '/login', {})
      refresh((i) => i + 1)
    } catch (e: any) {
      update({ state: 'error', detail: e.message })
    }
  }
  async function updateGrok() {
    if (provider !== 'Grok' || status?.state !== 'outdated') return
    update({ state: 'waiting', detail: tr('Updating Grok CLI…') })
    try {
      await request('client/Grok/update', { confirm: true })
      refresh((i) => i + 1)
    } catch (e: any) {
      update({ state: 'error', detail: e.message })
    }
  }
  return { status, login, updateGrok, recheck: () => refresh((i) => i + 1) }
}

export function ClientInfo({
  client,
  provider,
  allowRelogin,
}: {
  client: ReturnType<typeof useClient>
  provider: Provider
  allowRelogin?: boolean
}) {
  const { tr, system } = useI18n()
  const { status, login, updateGrok, recheck } = client
  const [confirm, ask] = useState(false)
  const pending = !status || status.state === 'checking' || status.state === 'waiting'
  const good = status?.state === 'ready'
  const Icon = pending ? LoaderCircle : good ? Check : CircleAlert
  return (
    <div className="client-line">
      <Icon size={16} className={pending ? 'spin' : good ? 'ready' : 'warning'} />
      <small>
        {clients[provider]} · {system(status?.detail) || tr('Checking sign-in…')}
      </small>
      {provider === 'Grok' && status?.state === 'outdated' ? (
        <button
          type="button"
          className="login"
          onClick={() => {
            if (confirm) void updateGrok()
            ask(!confirm)
          }}
        >
          {confirm ? tr('Update for everyone on this Mac?') : tr('Update')}
        </button>
      ) : status?.state === 'login' || (good && allowRelogin) ? (
        <button type="button" className="login" onClick={login}>
          {good ? tr('Sign in again') : tr('Sign in')}
          <ExternalLink size={13} />
        </button>
      ) : (
        !pending && (
          <button type="button" className="recheck" title={tr('Check connection')} onClick={recheck}>
            <RefreshCw size={14} />
          </button>
        )
      )}
    </div>
  )
}

export function ClientCheck({
  provider,
  onReady,
}: {
  provider: Provider
  onReady: (ready: boolean) => void
}) {
  const client = useClient(provider)
  const ready = client.status?.state === 'ready'
  useEffect(() => {
    onReady(ready)
  }, [ready])
  return <ClientInfo client={client} provider={provider} />
}

// Failed runs saved before large inputs were supported still carry the old error text.
export function runMessage(stage: string) {
  return stage === 'Материалы предыдущих этапов слишком объёмные. Сократите их.'
    ? 'Прежний лимит превышен. Запустите задачу повторно — объём теперь подбирается автоматически.'
    : stage
}

export function LocalLaunch({
  provider,
  task,
  blocked,
  client,
}: {
  provider: Provider
  task: Task
  blocked: boolean
  client: ReturnType<typeof useClient>
}) {
  const { tr, system } = useI18n()
  const { data, project, run, toast, close } = useApp()
  const [busy, setBusy] = useState(false)
  async function start() {
    if (!task || busy) return
    setBusy(true)
    try {
      await run('start_task', {
        folderId: data.workfolders?.[project.id]?.id,
        taskId: task.id,
        projectId: project.id,
        version: task.version,
      })
      close()
      toast(blocked ? tr('Run scheduled') : tr('Task sent to') + ' ' + clients[provider])
    } catch {
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="launch-box">
      <FolderNotice />
      <ClientInfo client={client} provider={provider} />
      {task?.execution?.state === 'failed' && (
        <p className="warning">{system(runMessage(task.execution.stage))}</p>
      )}
      <button className="primary" disabled={busy || client.status?.state !== 'ready'} onClick={start}>
        <Play size={16} />
        {blocked ? tr('Run after dependencies') : task?.execution ? tr('Run again') : tr('Run agent')}
      </button>
      <small>
        {tr(
          'Uses your subscription on this Mac. The client receives the task, instructions and results from previous steps.',
        )}
      </small>
    </div>
  )
}

export function isActive(t?: Task) {
  return t?.execution?.state === 'running' || t?.execution?.state === 'queued'
}

export function LiveTime({ started }: { started?: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!started) return
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [started])
  if (!started) return null
  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  return (
    <span className="run-time">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

export function LivePanel({ task, blocked }: { task: Task; blocked: boolean }) {
  const { system, tr } = useI18n()
  const { project, run, me, data, toast } = useApp()
  const job = task.execution!
  const running = job.state === 'running'
  const stop = async () => {
    try {
      await run('cancel_run', { projectId: project.id, taskId: task.id, runId: job.id })
      toast(tr('Run canceled'))
    } catch {}
  }
  return (
    <div className="launch-box">
      <div className="row">
        <strong className="inline spacer">
          {running ? <LoaderCircle className="spin" size={17} /> : <Clock3 size={17} />}
          {clients[job.provider]}
        </strong>
        <LiveTime started={job.startedAt} />
      </div>
      {running && <div className="pulse-line" />}
      <p role="status">
        {running
          ? system(job.stage)
          : blocked
            ? tr('Waiting for previous tasks')
            : data.workfolders?.[project.id]
              ? tr('Waiting for the folder or client')
              : tr('Waiting for the client')}
        {job.chars ? ' · ' + job.chars + ' ' + tr('chars') : ''}
      </p>
      {me.id === job.owner && data.canLaunch && (
        <button className="secondary" onClick={stop}>
          <CircleStop size={16} />
          {running ? tr('Stop') : tr('Cancel run')}
        </button>
      )}
    </div>
  )
}

function useProjectQueue(ids?: string[]) {
  const { me, team, project } = useApp()
  const scope = ids && new Set(ids)
  const mine = new Map(team.agents.filter((a) => a.owner === me.id).map((a) => [a.id, a]))
  return project.tasks.flatMap((task, index) => {
    if ((scope && !scope.has(task.id)) || task.status !== 'todo' || isActive(task)) return []
    const agent = mine.get(task.assignee || '')
    return agent ? [{ task, agent, label: blockLabel(index) }] : []
  })
}

export function ProjectStartButton() {
  const { tr } = useI18n()
  const { open } = useApp()
  const queue = useProjectQueue()
  if (!queue.length) return null
  return (
    <button
      className="primary start-project"
      title={tr('Start project')}
      aria-label={tr('Start project')}
      onClick={() => open('start-project', { taskIds: queue.map(({ task }) => task.id) })}
    >
      <Play size={16} />
      <span>{tr('Start project')}</span>
      <span className="short-start">{tr('Start')}</span>
    </button>
  )
}

export function ProjectLaunch() {
  const { tr, system } = useI18n()
  const { data, project, run, dialog, toast, close } = useApp()
  const queue = useProjectQueue(dialog?.taskIds)
  const providers = Array.from(new Set(queue.map(({ agent }) => agent.provider)))
  const [ready, setReady] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const allowed = queue.length > 0 && providers.every((p) => ready[p])
  async function start() {
    if (busy || !allowed) return
    setBusy(true)
    try {
      const { count } = await run('start_project', {
        folderId: data.workfolders?.[project.id]?.id,
        projectId: project.id,
        tasks: queue.map(({ task: { id, version } }) => ({ id, version })),
      })
      close()
      toast(tr('Agent tasks scheduled · {count}', { count }))
    } catch {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr('Start project?')}>
      <div className="stack">
        <h3 className="task-text">{project.name}</h3>
        <FolderNotice />
        {!queue.length ? (
          <p>{tr('No agent tasks left to schedule.')}</p>
        ) : (
          <>
            <p>
              {tr(
                'Your agents will start as soon as their dependencies are complete. People handle their own tasks.',
              )}
            </p>
            {project.requireReview && (
              <p>{tr('Dependent tasks will wait for you to accept each response.')}</p>
            )}
            <div className="flow-plan launch-tasks">
              {queue.map(({ task, agent, label }) => (
                <details key={task.id}>
                  <summary>
                    <span className="flow-index">{label}</span>
                    <strong>
                      {task.title}
                      <small>
                        {agent.name} ·{' '}
                        {task.execution
                          ? tr('Run again')
                          : isBlocked(task, project)
                            ? tr('Waiting on steps')
                            : tr('Ready to start')}
                      </small>
                    </strong>
                    <img src={models[agent.provider]} alt={agent.provider} />
                    <ChevronRight size={16} />
                  </summary>
                  <div className="stack compact">
                    {task.execution && (
                      <small className="warning">{system(runMessage(task.execution.stage))}</small>
                    )}
                    {task.description && <p className="task-text">{task.description}</p>}
                    {!!task.depends.length && (
                      <small>
                        {tr('After {blocks}', {
                          blocks: task.depends
                            .map((id) => blockLabel(project.tasks.findIndex((t) => t.id === id)))
                            .join(', '),
                        })}
                      </small>
                    )}
                  </div>
                </details>
              ))}
            </div>
            <div className="launch-box">
              {providers.map((provider) => (
                <ClientCheck
                  key={provider}
                  provider={provider}
                  onReady={(ok) => setReady((prev) => ({ ...prev, [provider]: ok }))}
                />
              ))}
              <small>
                {tr(
                  'Clients use your subscription. Agent responses are passed to the next steps automatically.',
                )}
              </small>
            </div>
          </>
        )}
        <div className="row savebar">
          <button className="secondary" disabled={busy} onClick={close}>
            {tr('Not now')}
          </button>
          <span className="spacer" />
          {!!queue.length && (
            <button className="primary" disabled={busy || !allowed} onClick={start}>
              <Play />
              {tr('Start tasks · {count}', { count: queue.length })}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
