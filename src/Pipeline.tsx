import { useEffect, useRef, useState } from 'react'
import { Background, ReactFlow, Position, Handle, type NodeProps, type Node } from '@xyflow/react'
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronRight,
  CircleAlert,
  CircleStop,
  Download,
  FileUp,
  History,
  KeyRound,
  Link2,
  Radio,
  LoaderCircle,
  LockKeyhole,
  Play,
  Send,
  Share2,
  Trash2,
  UserRound,
  Workflow,
} from 'lucide-react'
import {
  Modal,
  CopyBox,
  type Run,
  models,
  request,
  time,
  useApp,
  type Task,
  type RunSummary,
  type Provider,
  type Agent,
} from './model'
import { ClientInfo, useClient, LiveTime } from './Launch'
import { liveLabel } from './LiveBoard'
import { arrange } from './layout.js'

type Step = {
  title: string
  description: string
  agent: Pick<Agent, 'provider' | 'name' | 'instructions'> | null
  depends: number[]
}
type Preview = {
  plan: { name: string; steps: Step[] }
  joinId?: string
  sourceId?: string
  manualCount?: number
  manualAgentId?: string
  digest?: string
  format?: string
  results?: string[]
  until?: number
  file?: unknown
}

type Intent = 'live-create' | 'live-start' | 'start' | 'export' | 'schedule' | 'import'
const modes = {
  remote: 'На Mac друга',
  peer: 'По ссылке',
  local: 'Вручную',
  daily: 'По расписанию',
  guest: 'Копия друга',
  returned: 'Ответ друга',
}
const states = {
  waiting: 'Ожидание',
  syncing: 'Отправка',
  running: 'В работе',
  manual: 'Нужен ответ',
  done: 'Готово',
  stopped: 'Остановлено',
  failed: 'Ошибка',
}
const tabs = [
  ['home', 'Запуск', Workflow],
  ['exchange', 'Передача', Share2],
  ['hook', 'Вебхук', KeyRound],
  ['history', 'История', History],
] as const
type Tab = (typeof tabs)[number][0]
const active = (r: RunSummary) => !['done', 'stopped'].includes(r.state)
function save(data: unknown, name: string) {
  const uri = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = uri
  a.download = name + '.potok'
  a.click()
  setTimeout(() => URL.revokeObjectURL(uri), 30000)
}
function Client({ provider, onReady }: { provider: Provider; onReady: (ready: boolean) => void }) {
  const client = useClient(provider)
  const ready = client.status?.state === 'ready'
  useEffect(() => {
    onReady(ready)
  }, [ready])
  return <ClientInfo client={client} provider={provider} />
}
function FailedClient({ provider }: { provider: Provider }) {
  const client = useClient(provider)
  return <ClientInfo provider={provider} client={client} allowRelogin />
}
function CheckPlan({
  preview,
  launch,
  onReady,
}: {
  preview: Preview
  launch: boolean
  onReady: (ready: boolean) => void
}) {
  const { plan, results } = preview
  const providers = Array.from(new Set(plan.steps.flatMap((s) => (s.agent ? [s.agent.provider] : []))))
  const [ok, set] = useState<Record<string, boolean>>({})
  const ready = !launch || providers.every((p) => ok[p])
  useEffect(() => {
    onReady(ready)
  }, [ready])
  return (
    <>
      <div className="stack compact">
        <h3>{plan.name}</h3>
        <div className="flow-plan">
          {plan.steps.map((s, i) => (
            <details key={i} open={!!results}>
              <summary>
                <span className="flow-index">{i + 1}</span>
                <strong>{s.title}</strong>
                {s.agent ? (
                  <img src={models[s.agent.provider]} alt={s.agent.provider} />
                ) : (
                  <UserRound size={16} />
                )}
                <ChevronRight size={15} />
              </summary>
              <div className="stack compact">
                <small>
                  {s.agent ? s.agent.name + ' · ' + s.agent.provider : 'Вручную на этом Mac'}
                  {s.depends.length ? ' · После ' + s.depends.map((j) => j + 1).join(', ') : ''}
                </small>
                {s.description && <p>{s.description}</p>}
                {s.agent?.instructions && (
                  <p>
                    Инструкции агента
                    <br />
                    {s.agent.instructions}
                  </p>
                )}
                {results && <div className="answer">{results[i] || 'Нет ответа'}</div>}
              </div>
            </details>
          ))}
        </div>
      </div>
      {launch && providers.length > 0 && (
        <div className="launch-box">
          {providers.map((provider) => (
            <Client
              key={provider}
              provider={provider}
              onReady={(value) => set((old) => ({ ...old, [provider]: value }))}
            />
          ))}
          <small>
            Клиенты используют вашу подписку. Ответы агентов автоматически переходят в следующие шаги.
          </small>
        </div>
      )}
      {launch && plan.steps.some((i) => !i.agent) && (
        <p>Шаги без агента потребуют вашего ответа. Схема дождётся его, прежде чем продолжить ветку.</p>
      )}
    </>
  )
}

type StepNode = Node<{ task: Task; agent?: Agent; selected: boolean; stopped: boolean }, 'step'>
function NodeCard({ data: { task: t, agent, selected, stopped } }: NodeProps<StepNode>) {
  const state =
    t.status === 'done' ? 'done' : stopped ? 'stopped' : t.execution?.state || (agent ? 'queued' : 'manual')
  return (
    <div className={'flow-node ' + state + (selected ? ' selected' : '')}>
      <Handle type="target" position={Position.Left} />
      <strong className="truncate">
        {agent ? <img src={models[agent.provider]} alt={agent.provider} /> : <UserRound size={16} />}
        <span className="truncate">{t.title}</span>
      </strong>
      <small>
        {state === 'done'
          ? 'Готово'
          : state === 'queued'
            ? 'В очереди'
            : state === 'manual'
              ? 'Вручную'
              : state === 'stopped'
                ? 'Остановлено'
                : state === 'failed'
                  ? 'Ошибка'
                  : t.execution?.stage}
      </small>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { step: NodeCard }
function Diagram({ r, selected, pick }: { r: Run; selected: Task; pick: (id: string) => void }) {
  const points = arrange(r.tasks)
  const nodes: StepNode[] = r.tasks.map((task) => {
    const pt = points.find((n) => n.id === task.id)!
    return {
      id: task.id,
      type: 'step',
      position: { x: pt.x * 0.65, y: pt.y * 0.48 },
      data: {
        task,
        selected: selected.id === task.id,
        agent: r.agents.find((a) => a.id === task.assignee),
        stopped: r.state === 'stopped',
      },
    }
  })
  const edges = r.tasks.flatMap((t) =>
    t.depends.map((source) => {
      const done = r.tasks.find((i) => i.id === source)?.status === 'done'
      return {
        id: source + t.id,
        source,
        target: t.id,
        animated: done && t.status === 'running',
        style: { stroke: done ? '#5785fc' : '#aebbd1', strokeWidth: 2 },
      }
    }),
  )
  return (
    <div className="flow-map">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, n) => pick(n.id)}
        fitView
        fitViewOptions={{ padding: 0.14, minZoom: 0.38, maxZoom: 1.1 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        minZoom={0.1}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
      >
        <Background gap={17} size={1.25} color="#d5ddea" />
      </ReactFlow>
    </div>
  )
}

type Execute = (action: string, args?: Record<string, unknown>, done?: (v: any) => void) => Promise<void>
function RunDetail({
  r,
  hook,
  act,
  back,
  share,
}: {
  share: () => void
  r: Run
  hook?: string
  act: Execute
  back: () => void
}) {
  const { dialog, close, watch } = useApp()
  const live = r.mode === 'peer' || r.mode === 'remote'
  const [chosen, pick] = useState(dialog?.id === r.id ? dialog.source || '' : '')
  const [answer, write] = useState('')
  const [confirm, set] = useState('')
  const manual = (t: Task) =>
    r.mode !== 'remote' &&
    t.status === 'todo' &&
    !t.assignee &&
    t.depends.every((id) => r.tasks.find((t) => t.id === id)?.status === 'done')
  const item =
    r.tasks.find((t) => t.id === chosen) ||
    r.tasks.find((t) => t.execution?.state === 'failed') ||
    r.tasks.find(manual) ||
    r.tasks.find((t) => t.status === 'running') ||
    r.tasks.at(-1)!
  const job = item.execution
  const agent = r.agents.find((i) => i.id === item.assignee)
  const select = (id: string) => {
    pick(id)
    set('')
    write('')
  }
  const { toast } = useApp()
  const action = { runId: r.id }
  return (
    <>
      <div className="row">
        <div className="spacer">
          <h3>{r.name}</h3>
          <small>
            {modes[r.mode]} · {time(r.created)}
          </small>
        </div>
        <b className={'flow-status ' + r.state}>
          {states[r.state]} · {r.done}/{r.total}
        </b>
      </div>
      {live && (
        <div className="live-box stack compact">
          <div className="row">
            <Radio size={18} />
            <strong className="spacer">{liveLabel(r)}</strong>
            <button
              className="secondary"
              onClick={() => {
                watch(r.id)
                close()
              }}
            >
              На всю схему
            </button>
          </div>
          {r.url && active(r) && (
            <>
              <CopyBox value={r.url} label="Скопировать ссылку" />
              <p>
                Передайте ссылку лично. На Mac друга откроется приглашение. Ему нужно разрешить открыть
                «Поток» и нажать «Запустить». Ссылка действует до {time(r.until!)}.
              </p>
            </>
          )}
          {active(r) && !r.url && (
            <p>
              {r.mode === 'peer'
                ? 'Ваши ответы автоматически поступают владельцу.'
                : 'Ответы появляются здесь по мере готовности.'}{' '}
              Оставьте приложение включённым.
            </p>
          )}
        </div>
      )}
      <Diagram r={r} selected={item} pick={select} />
      <div className="stack compact">
        <select aria-label="Шаг пайплайна" value={item.id} onChange={(e) => select(e.target.value)}>
          {r.tasks.map((t, i) => (
            <option key={t.id} value={t.id}>
              {i + 1}. {t.title}
            </option>
          ))}
        </select>
        <small>
          {agent ? agent.name + ' · ' + agent.provider : 'Вручную'}
          {job?.state === 'running' && (
            <>
              {' '}
              · {job.stage} <LiveTime started={job.startedAt} />
            </>
          )}
        </small>
        {item.description && <p>{item.description}</p>}
        {item.result && <div className="answer">{item.result}</div>}
        {active(r) && job?.state === 'failed' && (
          <>
            <p className="warning">{job.stage}</p>
            {r.mode !== 'remote' && agent && <FailedClient key={agent.provider} provider={agent.provider} />}
            {r.mode !== 'remote' && (
              <button className="secondary" onClick={() => act('retry', { ...action, taskId: item.id })}>
                Повторить шаг
              </button>
            )}
            {['daily', 'local'].includes(r.mode) && (
              <button className="primary" onClick={share}>
                <Share2 />
                Передать другу эту схему
              </button>
            )}
          </>
        )}
        {active(r) && manual(item) && (
          <>
            {item.depends.map((id) => {
              const t = r.tasks.find((t) => t.id === id)!
              return (
                <details key={id}>
                  <summary>{t.title}</summary>
                  <div className="answer">{t.result}</div>
                </details>
              )
            })}
            <textarea
              aria-label="Результат шага"
              placeholder="Ваш результат для следующих шагов"
              value={answer}
              maxLength={120000}
              onChange={(e) => {
                pick(item.id)
                write(e.target.value)
              }}
            />
            <button
              className="primary"
              disabled={!answer.trim()}
              onClick={() => act('manual', { ...action, taskId: item.id, result: answer }, () => select(''))}
            >
              <Check />
              Завершить шаг
            </button>
          </>
        )}
      </div>
      {r.mode === 'guest' && (
        <div className="info">
          Верните файл владельцу до {time(r.until!)}. В него войдут все ответы. Проверьте их перед передачей.
        </div>
      )}
      {r.state === 'done' &&
        r.mode !== 'peer' &&
        (r.mode === 'guest' ? (
          <button
            className="primary"
            disabled={Date.now() >= r.until!}
            onClick={() => act('results', action, (v) => save(v, r.name + ' · ответы'))}
          >
            <Download />
            Скачать результат
          </button>
        ) : r.delivery ? (
          <p>
            {r.delivery === 'sent'
              ? 'Доставлено в вебхук'
              : r.delivery === 'sending'
                ? 'Идёт отправка…'
                : 'Доставка не подтверждена. Проверьте сервис перед новым запуском.'}
          </p>
        ) : hook ? (
          <div className="info stack compact">
            <p>
              Проверьте все ответы. После подтверждения названия и результаты всех шагов уйдут на{' '}
              <b>{hook}</b> с токеном из Связки ключей.
            </p>
            <button
              className="primary"
              onClick={() =>
                confirm === 'send' ? act('send', { ...action, host: hook }, () => set('')) : set('send')
              }
            >
              <Send />
              {confirm === 'send' ? 'Подтвердить отправку' : 'Отправить в вебхук'}
            </button>
          </div>
        ) : (
          <p>Для отправки в сервис настройте вебхук в этом проекте.</p>
        ))}
      <div className="row">
        <button className="secondary" onClick={back}>
          <ArrowLeft />К истории
        </button>
        <div className="spacer" />
        {active(r) ? (
          <button className="danger" onClick={() => act('stop', action)}>
            <CircleStop />
            {r.mode === 'remote' ? 'Отозвать ссылку' : 'Остановить'}
          </button>
        ) : (
          <button
            className="danger"
            disabled={r.delivery === 'sending'}
            onClick={() =>
              confirm === 'remove'
                ? act('delete', action, () => {
                    back()
                    toast('Запуск удалён')
                  })
                : set('remove')
            }
          >
            <Trash2 />
            {confirm === 'remove' ? 'Точно удалить?' : 'Удалить'}
          </button>
        )}
      </div>
    </>
  )
}

export default function Pipeline() {
  const { data, project, team, me, run, toast, dialog, watch } = useApp()
  const personalAgents = team.agents.filter((a) => a.owner === me.id)
  const deep = dialog?.action === 'link'
  const [paste, setPaste] = useState('')
  const [loading, setLoading] = useState(false)
  const flow = data.pipelines.find((f) => f.projectId === project.id)
  const { runs = [], grants = [], schedule, hook } = flow || {}
  const current = runs.find(active)
  const [tab, show] = useState<Tab>(deep ? 'exchange' : dialog?.id || current ? 'history' : 'home')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [intent, setIntent] = useState<Intent>('start')
  const [preview, view] = useState<Preview>()
  const [ready, allow] = useState(false)
  const [at, change] = useState(schedule?.at || '09:00')
  const [auto, send] = useState(false)
  const [runId, select] = useState(deep ? '' : dialog?.id || current?.id || '')
  const [detail, update] = useState<Run>()
  const [disconnect, setDisconnect] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  function go(next: Tab) {
    show(next)
    select('')
    update(undefined)
    view(undefined)
    fail('')
    allow(false)
    send(false)
    setDisconnect(false)
  }
  useEffect(() => {
    if (!runId) return
    let keep = true
    request('pipeline/run/' + runId)
      .then((v) => {
        if (keep) update(v)
      })
      .catch((e) => {
        if (keep) {
          go('history')
          fail(e.message)
        }
      })
    return () => {
      keep = false
    }
  }, [runId, data.revision])
  const act: Execute = async (action, args = {}, done) => {
    if (busy) return
    wait(true)
    fail('')
    try {
      const value = await run('pipeline/' + action, { projectId: project.id, ...args })
      done?.(value)
    } catch (e: any) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  async function fromLink(value: string) {
    const code = value.trim().split('#run=').at(-1)
    setLoading(true)
    await act('live-preview', { code }, (v) => {
      go('exchange')
      setIntent('live-start')
      view(v)
      setPaste('')
    })
    setLoading(false)
  }
  useEffect(() => {
    if (deep && dialog?.source) void fromLink(dialog.source)
  }, [])
  function inspect(intent: Intent, file?: unknown, sourceId?: string, manualAgentId?: string) {
    void act('preview', { file, sourceId, manualAgentId }, (v) => {
      if (sourceId) go('exchange')
      setIntent(intent)
      allow(intent === 'live-create')
      view({ ...v, file })
    })
  }
  function openRun(id: string) {
    go('history')
    select(id)
  }
  function submit() {
    if (!preview) return
    const { digest, file, sourceId, joinId, manualAgentId } = preview
    void act(
      intent,
      { digest, file, sourceId, joinId, manualAgentId, schedule: { at, auto }, host: hook },
      (value) => {
        if (intent === 'export') {
          save(value, preview.plan.name + ' · запуск')
          go('exchange')
          toast('Копия создана на 24 часа')
        } else if (intent === 'schedule') {
          go('home')
          toast('Расписание включено')
        } else {
          if (intent.startsWith('live-')) watch(value.id)
          openRun(value.id)
        }
      },
    )
  }
  function row(r: RunSummary) {
    return (
      <button className="flow-row" key={r.id} onClick={() => openRun(r.id)}>
        <span className="spacer">
          <strong className="truncate">{r.name}</strong>
          <small>
            {modes[r.mode]} · {time(r.created)}
          </small>
        </span>
        <span className={'flow-status ' + r.state}>
          {states[r.state]} · {r.done}/{r.total}
        </span>
        <ChevronRight size={17} />
      </button>
    )
  }
  const importing = !!preview?.file
  const returned = !!preview?.results
  const launch = intent !== 'live-create' && intent !== 'export' && !returned
  const commands = {
    'live-create': 'Создать ссылку',
    'live-start': 'Запустить',
    start: 'Запустить сейчас',
    schedule: 'Включить расписание',
    import: returned ? 'Принять результат' : 'Запустить копию',
    export: 'Скачать копию',
  }
  return (
    <Modal title="Пайплайн">
      <fieldset className="job-fields stack pipeline" disabled={busy}>
        <div className="flow-tabs">
          {tabs.map(([key, label, Icon]) => (
            <button key={key} className={tab === key ? 'on' : ''} onClick={() => go(key)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        {busy && (
          <div className="inline muted">
            <LoaderCircle className="spin" size={16} />
            {loading
              ? 'Получаем схему от владельца…'
              : intent === 'live-create'
                ? 'Создаём защищённую ссылку…'
                : 'Подождите…'}
          </div>
        )}
        {error && (
          <div role="alert" className="inline warning">
            <CircleAlert size={17} />
            {error}
          </div>
        )}
        {runId ? (
          detail?.id === runId ? (
            <RunDetail
              share={() => inspect('live-create', undefined, runId)}
              key={runId}
              r={detail}
              hook={hook}
              act={act}
              back={() => go('history')}
            />
          ) : (
            <p>Открываем схему…</p>
          )
        ) : preview ? (
          <>
            {intent === 'live-create' && (
              <>
                <div className="info stack compact">
                  <strong>Один запуск по ссылке · 2 часа</strong>
                  Проверьте описания и инструкции. Их увидит каждый, у кого есть полная ссылка. Вебхук и его
                  токен останутся на вашем Mac.
                  <small>
                    Сообщения шифруются на Mac и идут через публичный сервер EMQX. Оставьте оба приложения
                    открытыми.
                  </small>
                </div>
                {!!preview.manualCount && personalAgents.length > 0 && (
                  <div className="stack compact">
                    <label>
                      Шаги без агента · {preview.manualCount}
                      <select
                        value={preview.manualAgentId || ''}
                        onChange={(e) =>
                          inspect('live-create', undefined, preview.sourceId, e.target.value || undefined)
                        }
                      >
                        <option value="">Друг ответит вручную</option>
                        {personalAgents.map((a) => (
                          <option key={a.id} value={a.id}>
                            Передать агенту · {a.name}
                            {a.name !== a.provider ? ' · ' + a.provider : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      {preview.manualAgentId
                        ? 'Все шаги запустятся автоматически. Замена действует только для этой ссылки.'
                        : 'Для запуска без пауз выберите агента. Оставьте ручные шаги, если нужна проверка человеком.'}
                    </small>
                  </div>
                )}
              </>
            )}
            {intent === 'live-start' && (
              <div className="info stack compact">
                <strong>Вас пригласили запустить пайплайн</strong>
                Проверьте задания и инструкции. Владелец увидит прогресс и получит все ответы. Не вводите
                секреты. Связь действует до {time(preview.until!)}.
                <small>
                  {preview.plan.steps.every((s) => s.agent)
                    ? 'Все шаги выполнятся автоматически через ваши клиенты.'
                    : 'Шагов с ручным ответом — ' + preview.plan.steps.filter((s) => !s.agent).length + '.'}
                </small>
              </div>
            )}
            {intent === 'export' && (
              <div className="info">
                Друг увидит все названия, описания, связи и инструкции агентов. Проверьте текст на личные
                данные и ключи. Прошлые ответы, настройки вебхука и расписание останутся у вас.
              </div>
            )}
            {importing && (
              <div className="info">
                {returned
                  ? 'Это ответы из файла. Проверьте их перед приёмкой. Отправку в сервис вы подтвердите отдельно.'
                  : 'Проверьте задания и инструкции перед запуском на своём Mac. Верните результат до ' +
                    time(preview.until!) +
                    '.'}
              </div>
            )}
            <CheckPlan preview={preview} launch={launch} onReady={allow} />
            {intent === 'schedule' && (
              <>
                <label>
                  Ежедневно · {data.timeZone}
                  <input type="time" value={at} onChange={(e) => change(e.target.value)} />
                </label>
                {hook && preview.plan.steps.every((s) => s.agent) && (
                  <label className="run-option">
                    <input type="checkbox" checked={auto} onChange={(e) => send(e.target.checked)} />
                    Автоматически отправлять все результаты на {hook}
                  </label>
                )}
                <p>
                  Оставьте «Поток» включённым. Если Mac спит, запуск начнётся после пробуждения в тот же день.
                  Изменение заданий приостановит расписание.
                </p>
              </>
            )}
            <div className="row">
              <button
                className="secondary"
                onClick={() => {
                  if (preview.joinId) void act('live-dismiss', { joinId: preview.joinId })
                  go(tab)
                }}
              >
                Назад
              </button>
              <div className="spacer" />
              <button
                className="primary"
                disabled={!ready || (intent === 'schedule' && !at)}
                onClick={submit}
              >
                {commands[intent]}
              </button>
            </div>
          </>
        ) : tab === 'home' ? (
          <>
            <div className="flow-feature">
              <div className="flow-glyph">
                <Workflow size={23} />
              </div>
              <div className="stack compact">
                <h3>{project.name}</h3>
                <p>
                  Каждый запуск начинает все шаги с нуля. Исходная доска сохранится. Ход работы виден на
                  отдельной схеме.
                </p>
                {current ? (
                  row(current)
                ) : (
                  <button
                    className="primary"
                    onClick={() => inspect('start')}
                    disabled={!project.tasks.length}
                  >
                    <Play />
                    Подготовить запуск
                  </button>
                )}
              </div>
            </div>
            <div className="stack compact">
              <div className="row">
                <CalendarClock size={19} />
                <div className="spacer">
                  <strong>{schedule?.enabled ? 'Ежедневно в ' + schedule.at : 'Ежедневный запуск'}</strong>
                  <small>
                    {data.timeZone}
                    {schedule?.enabled && schedule.auto ? ' · с вебхуком' : ''}
                  </small>
                </div>
                <button
                  className="secondary"
                  onClick={() => inspect('schedule')}
                  disabled={!project.tasks.length}
                >
                  {schedule?.enabled ? 'Изменить' : 'Настроить'}
                </button>
              </div>
              {schedule?.notice && <p className="warning">{schedule.notice}</p>}
              {schedule?.enabled && (
                <button className="login" onClick={() => act('disable')}>
                  Отключить расписание
                </button>
              )}
            </div>
            <button className="flow-row" onClick={() => go('exchange')}>
              <Share2 size={19} />
              <span className="spacer">
                <strong>Передать другу</strong>
                <small>Одна ссылка и совместный просмотр прогресса</small>
              </span>
              <ChevronRight size={17} />
            </button>
            {runs[0] && !current && (
              <div>
                <h4>Последний запуск</h4>
                {row(runs[0])}
              </div>
            )}
          </>
        ) : tab === 'history' ? (
          <>
            <p>Личные запуски в проекте «{project.name}». Откройте схему, чтобы посмотреть каждый ответ.</p>
            {runs.length ? (
              <div>{runs.map(row)}</div>
            ) : (
              <div className="info">Здесь появится ваш первый запуск.</div>
            )}
          </>
        ) : tab === 'exchange' ? (
          <>
            <div className="flow-feature">
              <div className="flow-glyph">
                <Share2 size={21} />
              </div>
              <div className="stack compact">
                <h3>Передать другу</h3>
                <p>
                  Друг откроет ссылку в браузере и подтвердит запуск в «Потоке» на Mac. Его клиенты выполнят
                  задания. Прогресс и ответы появятся на вашей схеме.
                </p>
                <button
                  className="primary"
                  disabled={!project.tasks.length}
                  onClick={() => inspect('live-create')}
                >
                  <Link2 />
                  Подготовить ссылку
                </button>
              </div>
            </div>
            <div className="inline muted">
              <LockKeyhole size={17} />
              Доступы к сервисам остаются в Связке ключей на вашем Mac.
            </div>
            <form
              className="stack compact"
              onSubmit={(e) => {
                e.preventDefault()
                void fromLink(paste)
              }}
            >
              <label>Получили ссылку?</label>
              <div className="row">
                <input
                  aria-label="Ссылка Потока"
                  value={paste}
                  placeholder="Вставьте ссылку сюда"
                  onChange={(e) => setPaste(e.target.value)}
                  autoComplete="off"
                />
                <button className="secondary" disabled={!paste.trim()}>
                  Открыть
                </button>
              </div>
            </form>
            <div className="stack compact">
              <small>Если нет связи, можно обменяться файлами .potok</small>
              <button
                className="secondary"
                disabled={!project.tasks.length}
                onClick={() => inspect('export')}
              >
                <Download />
                Подготовить копию
              </button>
              <input
                ref={input}
                type="file"
                accept=".potok"
                aria-label="Файл Потока"
                hidden
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  if (file.size > 15000000) return fail('Файл больше 15 МБ.')
                  try {
                    inspect('import', JSON.parse(await file.text()))
                  } catch {
                    fail('Не удалось прочитать файл Потока.')
                  }
                }}
              />
              <button className="secondary" onClick={() => input.current?.click()}>
                <FileUp />
                Открыть файл .potok
              </button>
            </div>
            {!!grants.length && (
              <div className="stack compact">
                <h4>Ожидают ответа · {grants.length}</h4>
                {grants.map((a) => (
                  <div className="row" key={a.id}>
                    <span className="spacer">
                      <b>{a.name}</b>
                      <small>До {time(a.until)}</small>
                    </span>
                    <button className="danger" onClick={() => act('revoke', { id: a.id })}>
                      Отозвать
                    </button>
                  </div>
                ))}
                <p>После отзыва принять ответы нельзя. Скачанный файл останется у получателя.</p>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flow-feature">
              <div className="flow-glyph">
                <LockKeyhole size={22} />
              </div>
              <div className="stack compact">
                <h3>Отправка с вашего Mac</h3>
                <p>
                  Вебхук принимает названия и ответы всех шагов через HTTPS POST. Адрес и токен хранятся в
                  Связке ключей macOS. Агентам и другу они недоступны. Ответы друга отправляются только с
                  вашего подтверждения.
                </p>
              </div>
            </div>
            {hook ? (
              <div className="row">
                <strong className="spacer">{hook}</strong>
                <button
                  className="danger"
                  onClick={() =>
                    disconnect ? act('unhook', {}, () => setDisconnect(false)) : setDisconnect(true)
                  }
                >
                  {disconnect ? 'Удалить из Связки ключей?' : 'Отключить'}
                </button>
              </div>
            ) : (
              <form
                className="stack"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault()
                  const form = e.currentTarget
                  void act('hook', { hook: Object.fromEntries(new FormData(form)) }, () => {
                    form.reset()
                    toast('Вебхук подключён')
                  })
                }}
              >
                <label>
                  Адрес вебхука
                  <input
                    type="url"
                    name="url"
                    required
                    placeholder="https://example.org/webhook/…"
                    maxLength={2048}
                  />
                </label>
                <label>
                  Bearer-токен сервиса
                  <input
                    name="token"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={4096}
                    placeholder="Только токен, без слова Bearer"
                  />
                </label>
                <small>Используйте отдельный токен с правом отправки только в этот сервис.</small>
                <button className="primary">
                  <KeyRound />
                  Сохранить в Связке ключей
                </button>
              </form>
            )}
          </>
        )}
      </fieldset>
    </Modal>
  )
}
