import { useEffect, useState } from 'react'
import {
  Check,
  CircleAlert,
  CircleStop,
  Clock3,
  ExternalLink,
  LoaderCircle,
  Play,
  RefreshCw,
  Zap,
} from 'lucide-react'
import { clients, request, useApp, type Provider, type Task } from './model'

type Health = {
  state: 'checking' | 'ready' | 'missing' | 'login' | 'waiting' | 'error' | 'outdated'
  detail: string
}
export function useClient(provider?: Provider) {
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
        if (!controller.signal.aborted) update({ state: 'error', detail: 'Не удалось проверить клиент' })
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
      update({ state: 'waiting', detail: 'Открываем вход…' })
      await request('client/' + provider + '/login', {})
      refresh((i) => i + 1)
    } catch (e: any) {
      update({ state: 'error', detail: e.message })
    }
  }
  async function updateGrok() {
    if (provider !== 'Grok' || status?.state !== 'outdated') return
    update({ state: 'waiting', detail: 'Обновляем Grok CLI…' })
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
  const { status, login, updateGrok, recheck } = client
  const [confirm, ask] = useState(false)
  const pending = !status || status.state === 'checking' || status.state === 'waiting'
  const good = status?.state === 'ready'
  const Icon = pending ? LoaderCircle : good ? Check : CircleAlert
  return (
    <div className="client-line">
      <Icon size={16} className={pending ? 'spin' : good ? 'ready' : 'warning'} />
      <small>
        {clients[provider]} · {status?.detail || 'Проверяем вход…'}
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
          {confirm ? 'Обновить на всём Mac?' : 'Обновить'}
        </button>
      ) : status?.state === 'login' || (good && allowRelogin) ? (
        <button type="button" className="login" onClick={login}>
          {good ? 'Войти заново' : 'Войти'}
          <ExternalLink size={13} />
        </button>
      ) : (
        !pending && (
          <button type="button" className="recheck" title="Проверить подключение" onClick={recheck}>
            <RefreshCw size={14} />
          </button>
        )
      )}
    </div>
  )
}

export function RunOption({
  on,
  toggle,
  blocked,
}: {
  on: boolean
  toggle: (v: boolean) => void
  blocked: boolean
}) {
  return (
    <label className="run-option">
      <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
      <span>{blocked ? 'Запустить после завершения зависимостей' : 'Запустить при сохранении'}</span>
    </label>
  )
}

export function LocalLaunch({
  provider,
  task,
  blocked,
  changed,
  on,
  toggle,
  client,
}: {
  provider: Provider
  task?: Task
  blocked: boolean
  changed: boolean
  on: boolean
  toggle: (v: boolean) => void
  client: ReturnType<typeof useClient>
}) {
  const { project, run, toast, close } = useApp()
  const [busy, setBusy] = useState(false)
  async function start() {
    if (!task || busy) return
    setBusy(true)
    try {
      await run('start_task', { taskId: task.id, projectId: project.id, version: task.version })
      close()
      toast(blocked ? 'Запуск запланирован' : 'Задача отправлена в ' + clients[provider])
    } catch {
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="launch-box">
      <strong className="inline">
        <Zap size={17} /> Запуск на этом Mac
      </strong>
      <ClientInfo client={client} provider={provider} />
      {task?.execution?.state === 'failed' && <p className="warning">{task.execution.stage}</p>}
      {changed ? (
        <RunOption on={on} toggle={toggle} blocked={blocked} />
      ) : (
        <button className="primary" disabled={busy || client.status?.state !== 'ready'} onClick={start}>
          <Play size={16} />
          {blocked
            ? 'Запустить после зависимостей'
            : task?.execution
              ? 'Запустить повторно'
              : 'Запустить агента'}
        </button>
      )}
      <small>
        Клиент получит текст задания, инструкции и результаты предыдущих этапов. Расход по тарифу клиента.
        Ответ появится в карточке.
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
  const { project, run, me, data, toast } = useApp()
  const job = task.execution!
  const running = job.state === 'running'
  const stop = async () => {
    try {
      await run('cancel_run', { projectId: project.id, taskId: task.id, runId: job.id })
      toast('Запуск отменён')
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
        {running ? job.stage : blocked ? 'Ждёт готовности предыдущих задач' : 'Ждёт освобождения клиента'}
        {job.chars ? ' · ' + job.chars + ' зн.' : ''}
      </p>
      {me.id === job.owner && data.canLaunch && (
        <button className="secondary" onClick={stop}>
          <CircleStop size={16} />
          {running ? 'Остановить' : 'Отменить запуск'}
        </button>
      )}
    </div>
  )
}
