import { FolderNotice, CheckResult } from './WorkFolder'
import { OnlineMatch } from './OnlineSkills'
import { SkillBadge } from './SkillBadge'
import { useFlowLabels } from './flowLabels'
import { useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { kindOf, dependency, linkColors } from './diagram'
import { Background, ReactFlow, Position, Handle, MarkerType, type NodeProps, type Node } from '@xyflow/react'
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
  ShieldCheck,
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
  useApp,
  type Task,
  type RunSummary,
  type Provider,
  type Agent,
} from './model'
import { ClientInfo, useClient, LiveTime, ClientCheck } from './Launch'
import { Downloads } from './Results'
import { liveLabel } from './LiveBoard'
import { arrange } from './layout.js'

type Step = {
  title: string
  description: string
  skill?: Task['skill']
  agent: Pick<Agent, 'provider' | 'name' | 'instructions' | 'specialty'> | null
  depends: number[]
}
type Preview = {
  plan: { name: string; steps: Step[] }
  reserve?: { choices: Provider[]; at: string; zone: string; expires: number }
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

type Intent =
  | 'live-reserve'
  | 'live-reserve-approve'
  | 'live-create'
  | 'live-start'
  | 'start'
  | 'export'
  | 'schedule'
  | 'import'
const modes = {
  remote: 'On your friend’s Mac',
  peer: 'Via link',
  local: 'Manual',
  daily: 'Scheduled run',
  guest: 'Friend’s copy',
  returned: 'Friend’s response',
} as const
const states = {
  waiting: 'Waiting',
  syncing: 'Sending',
  running: 'In progress',
  manual: 'Input needed',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Error',
} as const
const tabs = [
  ['home', 'Run', Workflow],
  ['exchange', 'Transfer', Share2],
  ['history', 'History', History],
] as const
type Tab = (typeof tabs)[number][0] | 'hook'
const active = (r: RunSummary) => !['done', 'stopped'].includes(r.state)
function save(data: unknown, name: string) {
  const uri = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = uri
  a.download = name + '.potok'
  a.click()
  setTimeout(() => URL.revokeObjectURL(uri), 30000)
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
  const { tr } = useI18n()
  const { data } = useApp()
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
                  {s.agent ? s.agent.name + ' · ' + s.agent.provider : tr('Manual step on this Mac')}
                  {s.depends.length ? ' ' + tr('· After') + ' ' + s.depends.map((j) => j + 1).join(', ') : ''}
                </small>
                {s.description && <p>{s.description}</p>}
                {s.agent && <SkillBadge task={s} agent={s.agent} />}
                {s.agent && launch && !results && data.onlineSkills && (
                  <OnlineMatch
                    key={JSON.stringify([s.title, s.description])}
                    title={s.title}
                    description={s.description || ''}
                    available
                  />
                )}
                {s.agent?.instructions && (
                  <p>
                    {tr('Agent instructions')}
                    <br />
                    {s.agent.instructions}
                  </p>
                )}
                {results && <div className="answer">{results[i] || tr('No response')}</div>}
              </div>
            </details>
          ))}
        </div>
      </div>
      {launch && providers.length > 0 && (
        <div className="launch-box">
          {providers.map((provider) => (
            <ClientCheck
              key={provider}
              provider={provider}
              onReady={(value) => set((old) => ({ ...old, [provider]: value }))}
            />
          ))}
          <small>
            {tr('Clients use your subscription. Agent responses are passed to the next steps automatically.')}
          </small>
        </div>
      )}
      {launch && plan.steps.some((i) => !i.agent) && (
        <p>{tr('Steps without an agent need your input. That branch will wait for your response.')}</p>
      )}
    </>
  )
}

type StepNode = Node<{ task: Task; agent?: Agent; selected: boolean; stopped: boolean }, 'step'>
function NodeCard({ data: { task: t, agent, selected, stopped } }: NodeProps<StepNode>) {
  const { system, tr } = useI18n()
  const state =
    t.status === 'done' ? 'done' : stopped ? 'stopped' : t.execution?.state || (agent ? 'queued' : 'manual')
  return (
    <div data-kind={kindOf(t, agent)} className={'flow-node ' + state + (selected ? ' selected' : '')}>
      <Handle type="target" position={Position.Left} />
      <strong className="truncate">
        {agent ? <img src={models[agent.provider]} alt={agent.provider} /> : <UserRound size={16} />}
        <span className="truncate">{t.title}</span>
      </strong>
      <small>
        {state === 'done'
          ? tr('Done')
          : state === 'queued'
            ? tr('Queued')
            : state === 'manual'
              ? tr('Manual')
              : state === 'stopped'
                ? tr('Stopped')
                : state === 'failed'
                  ? tr('Error')
                  : system(t.execution?.stage)}
      </small>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { step: NodeCard }
function Diagram({ r, selected, pick }: { r: Run; selected: Task; pick: (id: string) => void }) {
  const labels = useFlowLabels(true)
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
      const stroke =
        linkColors[
          dependency(
            r.tasks.find((i) => i.id === source)!,
            t,
          )
        ]
      return {
        id: source + t.id,
        source,
        target: t.id,
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 7, height: 7 },
        style: { stroke, strokeWidth: 2 },
      }
    }),
  )
  return (
    <div className="flow-map">
      <ReactFlow
        id="pipeline-preview"
        ariaLabelConfig={labels}
        nodesFocusable={false}
        edgesFocusable={false}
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
  const { system, tr, time } = useI18n()
  const { dialog, close, watch } = useApp()
  const live = r.mode === 'peer' || r.mode === 'remote'
  const [chosen, pick] = useState(dialog?.id === r.id ? dialog.source || '' : '')
  const [answer, write] = useState('')
  // The action and the refreshed run arrive separately. Never let the previous
  // step take the next answer in between those two responses.
  const [submitted, markSubmitted] = useState('')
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
            {r.reserved ? tr('Backup ·') + ' ' : ''}
            {tr(modes[r.mode])} · {time(r.created)}
          </small>
        </div>
        <b className={'flow-status ' + r.state}>
          {tr(states[r.state])} · {r.done}/{r.total}
        </b>
      </div>
      {!active(r) && <Downloads runId={r.id} />}
      {live && (
        <div className="live-box stack compact">
          <div className="row">
            <Radio size={18} />
            <strong className="spacer">{liveLabel(r, tr)}</strong>
            <button
              className="secondary"
              onClick={() => {
                watch(r.id)
                close()
              }}
            >
              {tr('Fit workflow')}
            </button>
          </div>
          {r.url && active(r) && (
            <>
              <CopyBox value={r.url} label={tr('Copy link')} />
              <p>
                {tr(
                  'Share the link privately. Your friend will need to allow the browser to open Flockwork on their Mac and click “Run”. The link expires on',
                )}{' '}
                {time(r.until!)}.
              </p>
            </>
          )}
          {active(r) && !r.url && (
            <p>
              {r.mode === 'peer'
                ? tr('Your responses go to the owner automatically.')
                : tr('Responses appear here as they arrive.')}{' '}
              {tr('Keep the app open.')}
            </p>
          )}
        </div>
      )}
      <Diagram r={r} selected={item} pick={select} />
      <div className="stack compact">
        <select aria-label={tr('Pipeline step')} value={item.id} onChange={(e) => select(e.target.value)}>
          {r.tasks.map((t, i) => (
            <option key={t.id} value={t.id}>
              {i + 1}. {t.title}
            </option>
          ))}
        </select>
        <small>
          {agent ? agent.name + ' · ' + agent.provider : tr('Manual')}
          {job?.state === 'running' && (
            <>
              {' '}
              · {system(job.stage)} <LiveTime started={job.startedAt} />
            </>
          )}
        </small>
        {item.description && <p>{item.description}</p>}
        {agent && job?.skills && <SkillBadge task={item} agent={agent} />}
        {job?.online?.sources && (
          <OnlineMatch
            title={item.title}
            description={item.description}
            saved={job.online}
            available={false}
          />
        )}
        <CheckResult check={job?.verification} />
        {item.result && <div className="answer">{item.result}</div>}
        {active(r) && job?.state === 'failed' && (
          <>
            <p className="warning">{system(job.stage)}</p>
            {r.mode !== 'remote' && agent && <FailedClient key={agent.provider} provider={agent.provider} />}
            {r.mode !== 'remote' && !r.reserved && (
              <button className="secondary" onClick={() => act('retry', { ...action, taskId: item.id })}>
                {tr('Retry step')}
              </button>
            )}
            {['daily', 'local'].includes(r.mode) && (
              <button className="primary" onClick={share}>
                <Share2 />
                {tr('Share this workflow with a friend')}
              </button>
            )}
          </>
        )}
        {active(r) && manual(item) && submitted !== item.id && (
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
              aria-label={tr('Step result')}
              placeholder={tr('Your result for the next steps')}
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
              onClick={async () => {
                markSubmitted(item.id)
                let accepted = false
                await act('manual', { ...action, taskId: item.id, result: answer }, () => {
                  accepted = true
                  select('')
                })
                if (!accepted) markSubmitted('')
              }}
            >
              <Check />
              {tr('Complete step')}
            </button>
          </>
        )}
      </div>
      {r.mode === 'guest' && (
        <div className="info">
          {tr(
            'Return the file to the owner by {deadline}. It includes all responses. Review them before sharing.',
            { deadline: time(r.until!) },
          )}
        </div>
      )}
      {r.state === 'done' &&
        r.mode !== 'peer' &&
        (r.mode === 'guest' ? (
          <button
            className="primary"
            disabled={Date.now() >= r.until!}
            onClick={() => act('results', action, (v) => save(v, r.name + ' ' + tr('· responses')))}
          >
            <Download />
            {tr('Download result')}
          </button>
        ) : r.delivery ? (
          <p>
            {r.delivery === 'sent'
              ? tr('Delivered to webhook')
              : r.delivery === 'sending'
                ? tr('Sending…')
                : tr('Delivery unconfirmed. Check the service before starting another run.')}
          </p>
        ) : hook ? (
          <div className="info stack compact">
            <p>
              {tr('Review all responses. Once you confirm, all step titles and results will go to')}{' '}
              <b>{hook}</b> {tr('using the token stored in Keychain.')}
            </p>
            <button
              className="primary"
              onClick={() =>
                confirm === 'send' ? act('send', { ...action, host: hook }, () => set('')) : set('send')
              }
            >
              <Send />
              {confirm === 'send' ? tr('Confirm delivery') : tr('Send to webhook')}
            </button>
          </div>
        ) : (
          <p>{tr('Set up a webhook in this project to send results to a service.')}</p>
        ))}
      {confirm === 'remove' && (
        <small className="warning">
          {tr('Deleting this run also deletes its archives. Download any versions you need first.')}
        </small>
      )}
      <div className="row">
        <button className="secondary" onClick={back}>
          <ArrowLeft />
          {tr('Back to history')}
        </button>
        <div className="spacer" />
        {active(r) ? (
          <button className="danger" onClick={() => act('stop', action)}>
            <CircleStop />
            {r.mode === 'remote' && !r.reserved ? tr('Revoke link') : tr('Stop')}
          </button>
        ) : (
          <button
            className="danger"
            disabled={r.delivery === 'sending'}
            onClick={() =>
              confirm === 'remove'
                ? act('delete', action, () => {
                    back()
                    toast(tr('Run deleted'))
                  })
                : set('remove')
            }
          >
            <Trash2 />
            {confirm === 'remove' ? tr('Confirm deletion?') : tr('Delete')}
          </button>
        )}
      </div>
    </>
  )
}

export default function Pipeline() {
  const { system, tr, time } = useI18n()
  const { data, project, team, me, run, toast, dialog, watch, open } = useApp()
  const personalAgents = team.agents.filter((a) => a.owner === me.id)
  const deep = dialog?.action === 'link'
  const [paste, setPaste] = useState('')
  const [loading, setLoading] = useState(false)
  const flow = data.pipelines.find((f) => f.projectId === project.id)
  const [days, setDays] = useState(7)
  const [choices, setChoices] = useState<Provider[]>([])
  const [provider, setProvider] = useState<Provider>('Claude')
  const [approved, approve] = useState(false)
  const [invite, setInvite] = useState('')
  const { runs = [], grants = [], schedule, hook, reserve } = flow || {}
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
      setIntent(v.reserve ? 'live-reserve-approve' : 'live-start')
      if (v.reserve) setProvider(v.reserve.choices[0])
      approve(false)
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
      allow(intent === 'live-create' || intent === 'live-reserve')
      if (intent === 'live-reserve') setChoices([])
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
      {
        digest,
        file,
        sourceId,
        joinId,
        manualAgentId,
        ...(intent === 'start' && { folderId: data.workfolders?.[project.id]?.id }),
        schedule: { at, auto },
        host: hook,
        days,
        choices,
        provider,
        approved,
      },
      (value) => {
        if (intent === 'live-reserve' || intent === 'live-reserve-approve') {
          go('home')
          setInvite(value?.url || '')
          toast(intent === 'live-reserve' ? tr('Link ready') : tr('Permission saved on this Mac'))
        } else if (intent === 'export') {
          save(value, preview.plan.name + ' ' + tr('· run'))
          go('exchange')
          toast(tr('Copy valid for 24 hours'))
        } else if (intent === 'schedule') {
          go('home')
          toast(tr('Schedule enabled'))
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
            {r.reserved ? tr('Backup ·') + ' ' : ''}
            {tr(modes[r.mode])} · {time(r.created)}
          </small>
        </span>
        <span className={'flow-status ' + r.state}>
          {tr(states[r.state])} · {r.done}/{r.total}
        </span>
        <ChevronRight size={17} />
      </button>
    )
  }
  const importing = !!preview?.file
  const returned = !!preview?.results
  const pairing = intent === 'live-reserve'
  const accepting = intent === 'live-reserve-approve'
  const manualOnly = preview?.plan.steps.some((s) => !s.agent)
  const launch = !pairing && intent !== 'live-create' && intent !== 'export' && !returned
  const commands = {
    'live-reserve': tr('Create invitation'),
    'live-reserve-approve': tr('Allow backup'),
    'live-create': tr('Create link'),
    'live-start': tr('Start run'),
    start: tr('Run now'),
    schedule: tr('Enable schedule'),
    import: returned ? tr('Accept result') : tr('Run copy'),
    export: tr('Download copy'),
  }
  return (
    <Modal title={tr('Pipeline')}>
      <fieldset className="job-fields stack pipeline" disabled={busy}>
        <div className="flow-tabs">
          {tabs.map(([key, label, Icon]) => (
            <button key={key} className={tab === key ? 'on' : ''} onClick={() => go(key)}>
              <Icon size={16} />
              {tr(label)}
            </button>
          ))}
        </div>
        {busy && (
          <div className="inline muted">
            <LoaderCircle className="spin" size={16} />
            {loading
              ? tr('Getting the workflow from the owner…')
              : intent === 'live-create'
                ? tr('Creating a secure link…')
                : tr('Please wait…')}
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
            <p>{tr('Opening workflow…')}</p>
          )
        ) : preview ? (
          <>
            {intent === 'live-create' && (
              <>
                <div className="info stack compact">
                  <strong>{tr('One run per link · 2 hours')}</strong>
                  {tr(
                    'Review descriptions and instructions. Anyone with the full link can see them. The webhook and its token stay on your Mac.',
                  )}
                  <small>
                    {tr(
                      'Your Mac encrypts messages before sending them through the public EMQX server. Keep both apps open.',
                    )}
                  </small>
                </div>
                {!!preview.manualCount && personalAgents.length > 0 && (
                  <div className="stack compact">
                    <label>
                      {tr('Steps without agents ·')} {preview.manualCount}
                      <select
                        value={preview.manualAgentId || ''}
                        onChange={(e) =>
                          inspect('live-create', undefined, preview.sourceId, e.target.value || undefined)
                        }
                      >
                        <option value="">{tr('Friend will respond manually')}</option>
                        {personalAgents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {tr('Assign to agent ·')} {a.name}
                            {a.name !== a.provider ? ' · ' + a.provider : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      {preview.manualAgentId
                        ? tr('All steps will run automatically. This change applies only to this link.')
                        : tr('Choose an agent to run without pauses. Keep manual steps for human review.')}
                    </small>
                  </div>
                )}
              </>
            )}
            {intent === 'start' && <FolderNotice />}
            {intent !== 'start' && data.workfolders?.[project.id] && (
              <p className="info">
                {tr(
                  'Only manual local runs use the working folder. Scheduled and shared runs use text only.',
                )}
              </p>
            )}
            {intent === 'live-start' && (
              <div className="info stack compact">
                <strong>{tr('You’ve been invited to run a pipeline')}</strong>
                {tr(
                  'Review the tasks and instructions. The owner will see progress and receive all responses. Keep secrets out of your answers. This connection expires on',
                )}{' '}
                {time(preview.until!)}.
                <small>
                  {preview.plan.steps.every((s) => s.agent)
                    ? tr('All steps will run automatically through your clients.')
                    : tr('Steps requiring manual input ·') +
                      ' ' +
                      preview.plan.steps.filter((s) => !s.agent).length +
                      '.'}
                </small>
              </div>
            )}
            {intent === 'export' && (
              <div className="info">
                {tr(
                  'Your friend will see all titles, descriptions, connections and agent instructions. Check for personal data and keys. Previous responses, webhook settings and schedules stay on your Mac.',
                )}
              </div>
            )}
            {importing && (
              <div className="info">
                {returned
                  ? tr(
                      'These responses came from a file. Review them before accepting. Sending to a service requires separate confirmation.',
                    )
                  : tr(
                      'Review the tasks and instructions before running them on your Mac. Return the result by',
                    ) +
                    ' ' +
                    time(preview.until!) +
                    '.'}
              </div>
            )}
            {pairing && (
              <div className="stack compact">
                <h3>{tr('Backup runner')}</h3>
                <p>
                  {tr(
                    'If you reach your limit, a different service on your friend’s Mac will restart the entire workflow. It will then run on their Mac every day at {time} until permission expires or is revoked. The schedule pauses if the backup service also reaches its limit.',
                    { time: schedule?.at },
                  )}
                </p>
                {manualOnly ? (
                  <p className="warning">{tr('Assign an agent to every step and update the schedule.')}</p>
                ) : (
                  <>
                    <label>
                      {tr('Permission duration')}
                      <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                        <option value={1}>{tr('24 hours')}</option>
                        <option value={7}>{tr('7 days')}</option>
                        <option value={30}>{tr('30 days')}</option>
                      </select>
                    </label>
                    <strong>{tr('Allowed services')}</strong>
                    <small>
                      {tr('Select the services you trust. Your friend will choose one for all steps.')}
                    </small>
                    {(Object.keys(models) as Provider[])
                      .filter((p) => preview.plan.steps.some((s) => s.agent?.provider !== p))
                      .map((p) => (
                        <label key={p} className="run-option">
                          <input
                            type="checkbox"
                            checked={choices.includes(p)}
                            onChange={(e) =>
                              setChoices(e.target.checked ? [...choices, p] : choices.filter((c) => c !== p))
                            }
                          />
                          <img src={models[p]} width={17} height={17} />
                          {p}
                        </label>
                      ))}
                  </>
                )}
                <div className="info">
                  {tr(
                    'Check titles, descriptions and instructions for secrets. Anyone with the link can see them until the first Mac connects. The link expires in 2 hours. Messages travel through the public EMQX server. Your webhook stays on your Mac.',
                  )}
                </div>
              </div>
            )}
            {accepting && preview.reserve && (
              <div className="stack compact">
                <h3>{tr('Become a backup runner')}</h3>
                <div className="info">
                  {tr(
                    'Once the owner reaches their limit, your Mac will run this workflow until {deadline}. Up to one run a day, on the owner’s schedule at {time} ({zone}). The first run may start as soon as the limit is reached. All responses automatically return to the owner.',
                    {
                      deadline: time(preview.reserve.expires),
                      time: preview.reserve.at,
                      zone: preview.reserve.zone,
                    },
                  )}
                </div>
                <label>
                  {tr('My client for all steps')}
                  <select
                    value={provider}
                    onChange={(e) => {
                      setProvider(e.target.value as Provider)
                      approve(false)
                      allow(false)
                    }}
                  >
                    {preview.reserve.choices.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <p>
                  {tr(
                    'This permission applies only to these tasks. Keep Flockwork open. You can revoke permission under Pipeline in this project.',
                  )}
                </p>
              </div>
            )}
            <CheckPlan
              key={accepting ? provider : intent}
              preview={
                accepting
                  ? {
                      ...preview,
                      plan: {
                        ...preview.plan,
                        steps: preview.plan.steps.map((s) => ({
                          ...s,
                          agent: s.agent ? { ...s.agent, provider, name: provider } : null,
                        })),
                      },
                    }
                  : preview
              }
              launch={launch}
              onReady={allow}
            />
            {accepting && (
              <label className="run-option">
                <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />
                {tr(
                  'I allow automatic runs using my subscription to {provider} and agree to send responses to the owner',
                  { provider },
                )}
              </label>
            )}
            {intent === 'schedule' && (
              <>
                <label>
                  {tr('Daily ·')} {data.timeZone}
                  <input type="time" value={at} onChange={(e) => change(e.target.value)} />
                </label>
                {hook && preview.plan.steps.every((s) => s.agent) && (
                  <label className="run-option">
                    <input type="checkbox" checked={auto} onChange={(e) => send(e.target.checked)} />
                    {tr('Automatically send all results to')} {hook}
                  </label>
                )}
                <p>
                  {tr(
                    'Keep Flockwork open. If your Mac is asleep, the run will start when it wakes up that day. Editing tasks pauses the schedule.',
                  )}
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
                {tr('Back')}
              </button>
              <div className="spacer" />
              <button
                className="primary"
                disabled={
                  !ready ||
                  (intent === 'schedule' && !at) ||
                  (pairing && (!choices.length || manualOnly)) ||
                  (accepting && !approved)
                }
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
                <p>{tr('All steps will restart in a separate workflow. Your board will stay as it is.')}</p>
                {current ? (
                  row(current)
                ) : (
                  <button
                    className="primary"
                    onClick={() => inspect('start')}
                    disabled={!project.tasks.length}
                  >
                    <Play />
                    {tr('Prepare run')}
                  </button>
                )}
              </div>
            </div>
            <div className="stack compact">
              <div className="row">
                <CalendarClock size={19} />
                <div className="spacer">
                  <strong>{schedule?.enabled ? tr('Daily at') + ' ' + schedule.at : tr('Daily run')}</strong>
                  <small>
                    {data.timeZone}
                    {schedule?.enabled
                      ? schedule.auto
                        ? ' ' + tr('· Webhook enabled')
                        : ''
                      : ' ' + tr('· Backup available')}
                  </small>
                </div>
                <button
                  className="secondary"
                  onClick={() => inspect('schedule')}
                  disabled={!project.tasks.length || reserve?.side === 'owner'}
                >
                  {schedule?.enabled ? tr('Edit') : tr('Configure')}
                </button>
              </div>
              {schedule?.notice && <p className="warning">{system(schedule.notice)}</p>}
              {schedule?.enabled && (
                <button className="login" onClick={() => act('disable')}>
                  {tr('Disable schedule')}
                </button>
              )}
            </div>
            {(reserve || schedule?.enabled) && (
              <div className="stack compact reserve-box">
                <div className="row">
                  <ShieldCheck size={20} />
                  <strong className="spacer">{tr('Backup runner')}</strong>
                  {reserve && (
                    <b className={'reserve-state' + (reserve.notice || !reserve.approved ? ' pending' : '')}>
                      {reserve.notice
                        ? tr('Offline')
                        : !reserve.approved
                          ? tr('Waiting')
                          : reserve.using
                            ? tr('In progress')
                            : tr('Connected')}
                    </b>
                  )}
                </div>
                {reserve ? (
                  <>
                    <p>
                      {reserve.side === 'owner'
                        ? reserve.approved
                          ? tr('On your friend’s Mac')
                          : tr('Share the link privately')
                        : tr('On my Mac')}{' '}
                      · {reserve.name} {tr('· Steps')} {reserve.count} ·{' '}
                      {reserve.provider || reserve.choices.join(' / ')}
                    </p>
                    <small>
                      {tr(
                        'Daily at {time} ({zone}) · until {deadline}. Sending your friend’s responses to a webhook requires the owner’s approval.',
                        { time: reserve.at, zone: reserve.zone, deadline: time(reserve.expires) },
                      )}
                    </small>
                    {reserve.notice && <p className="warning">{system(reserve.notice)}</p>}
                    {reserve.side === 'owner' && !reserve.approved && (
                      <>
                        {invite ? (
                          <CopyBox value={invite} label={tr('Copy invitation')} />
                        ) : (
                          <button
                            className="secondary"
                            onClick={() => act('live-reserve-link', {}, (v) => setInvite(v.url))}
                          >
                            {tr('Show invitation')}
                          </button>
                        )}
                        <small>
                          {tr('Connect by {deadline}. Both Macs need the latest version of Flockwork.', {
                            deadline: time(reserve.inviteUntil),
                          })}
                        </small>
                      </>
                    )}
                    {reserve.side === 'owner' && reserve.using && !current && (
                      <button
                        className="primary"
                        onClick={() =>
                          act('live-reserve-local', {}, () =>
                            toast(
                              tr('The next run will use your Mac. Your friend’s permission is still active.'),
                            ),
                          )
                        }
                      >
                        {tr('Switch back to my Mac')}
                      </button>
                    )}
                    <button
                      className="secondary"
                      onClick={() =>
                        act('live-reserve-revoke', {}, () => {
                          setInvite('')
                          toast(tr('Backup disabled'))
                        })
                      }
                    >
                      {reserve.side === 'friend' ? tr('Revoke permission') : tr('Disable backup')}
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      {tr(
                        'If you reach your limit, a friend can take over daily runs through a different service.',
                      )}
                    </p>
                    <button className="secondary" onClick={() => inspect('live-reserve')}>
                      {tr('Set up backup')}
                    </button>
                  </>
                )}
              </div>
            )}
            <button className="flow-row hook-link" aria-label={tr('Webhook')} onClick={() => go('hook')}>
              <KeyRound size={17} />
              <span className="spacer truncate">
                {hook ? tr('Webhook ·') + ' ' + hook : tr('Send results to webhook')}
              </span>
              <ChevronRight size={16} />
            </button>
            {runs[0] && !current && (
              <div>
                <h4>{tr('Latest run')}</h4>
                {row(runs[0])}
              </div>
            )}
          </>
        ) : tab === 'history' ? (
          <>
            <div className="row">
              <strong className="spacer truncate">{project.name}</strong>
              <button className="login" onClick={() => open('results')}>
                {tr('Results archive')}
              </button>
            </div>
            {runs.length ? (
              <div>{runs.map(row)}</div>
            ) : (
              <div className="info">{tr('Your first run will appear here.')}</div>
            )}
          </>
        ) : tab === 'exchange' ? (
          <>
            <div className="flow-feature">
              <div className="flow-glyph">
                <Share2 size={21} />
              </div>
              <div className="stack compact">
                <h3>{tr('Share with a friend')}</h3>
                <p>
                  {tr(
                    'Your friend opens the link and confirms one run in Flockwork on their Mac. Progress and responses appear in your workflow.',
                  )}
                </p>
                <button
                  className="primary"
                  disabled={!project.tasks.length}
                  onClick={() => inspect('live-create')}
                >
                  <Link2 />
                  {tr('Prepare link')}
                </button>
              </div>
            </div>
            <div className="inline muted">
              <LockKeyhole size={17} />
              {tr('Service credentials stay in Keychain on your Mac.')}
            </div>
            <form
              className="stack compact"
              onSubmit={(e) => {
                e.preventDefault()
                void fromLink(paste)
              }}
            >
              <label>{tr('Got a link?')}</label>
              <div className="row">
                <input
                  aria-label={tr('Flockwork link')}
                  value={paste}
                  placeholder={tr('Paste the link here')}
                  onChange={(e) => setPaste(e.target.value)}
                  autoComplete="off"
                />
                <button className="secondary" disabled={!paste.trim()}>
                  {tr('Open')}
                </button>
              </div>
            </form>
            <details className="flow-more">
              <summary>{tr('Exchange .potok files')}</summary>
              <div className="stack compact">
                <button
                  className="secondary"
                  disabled={!project.tasks.length}
                  onClick={() => inspect('export')}
                >
                  <Download />
                  {tr('Prepare copy')}
                </button>
                <input
                  ref={input}
                  type="file"
                  accept=".potok"
                  aria-label={tr('Flockwork file')}
                  hidden
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    if (file.size > 15000000) return fail(tr('File exceeds 15 MB.'))
                    try {
                      inspect('import', JSON.parse(await file.text()))
                    } catch {
                      fail(tr('Couldn’t read the Flockwork file.'))
                    }
                  }}
                />
                <button className="secondary" onClick={() => input.current?.click()}>
                  <FileUp />
                  {tr('Open .potok file')}
                </button>
              </div>
            </details>
            {!!grants.length && (
              <div className="stack compact">
                <h4>
                  {tr('Awaiting response ·')} {grants.length}
                </h4>
                {grants.map((a) => (
                  <div className="row" key={a.id}>
                    <span className="spacer">
                      <b>{a.name}</b>
                      <small>
                        {tr('Until')} {time(a.until)}
                      </small>
                    </span>
                    <button className="danger" onClick={() => act('revoke', { id: a.id })}>
                      {tr('Revoke')}
                    </button>
                  </div>
                ))}
                <p>
                  {tr(
                    'You can’t accept responses after revoking access. The recipient keeps any downloaded files.',
                  )}
                </p>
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
                <h3>{tr('Webhook from your Mac')}</h3>
                <p>
                  {tr(
                    'The webhook receives all step titles and responses via HTTPS POST. Your Mac stores the URL and token in Keychain. Agents and friends can’t access them. Your friend’s responses are sent only after you confirm.',
                  )}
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
                  {disconnect ? tr('Remove from Keychain?') : tr('Disconnect')}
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
                    toast(tr('Webhook connected'))
                  })
                }}
              >
                <label>
                  {tr('Webhook URL')}
                  <input
                    type="url"
                    name="url"
                    required
                    placeholder="https://example.org/webhook/…"
                    maxLength={2048}
                  />
                </label>
                <label>
                  {tr('Service bearer token')}
                  <input
                    name="token"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={4096}
                    placeholder={tr('Token only, without “Bearer”')}
                  />
                </label>
                <small>{tr('Use a dedicated token that can only send data to this service.')}</small>
                <button className="primary">
                  <KeyRound />
                  {tr('Save to Keychain')}
                </button>
              </form>
            )}
          </>
        )}
      </fieldset>
    </Modal>
  )
}
