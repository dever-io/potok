import { sampleText } from './localize'
import { kindOf } from './diagram'
import { StageGrid } from './ColorBlocks'
import { ClientInfo, useClient } from './Launch'
import { useFlowLabels } from './flowLabels'
import { useI18n } from './i18n'
import { useState, useEffect, useRef } from 'react'
import {
  BaseEdge,
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  MarkerType,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { Check, ArrowLeft, ArrowUp, LoaderCircle } from 'lucide-react'
import { Avatar, useApp, type Skill, isAgent, request, Modal, type Provider } from './model'
import { SkillBadge } from './SkillBadge'
import { arrange, blockLabel } from './layout.js'

export type PlannedTask = {
  id?: string
  title: string
  skill?: Skill
  description: string
  assignee: string
  depends: number[]
  enabled: boolean
}
export type Variant = { name: string; tasks: PlannedTask[] }
type PreviewNode = Node<{ row: PlannedTask; index: number; current: boolean; down: boolean }, 'draft'>

function DraftNode({ data: { row, index, current, down } }: NodeProps<PreviewNode>) {
  const { tr } = useI18n()
  const { who } = useApp()
  const person = who(row.assignee)
  return (
    <div
      data-kind={kindOf(row, person)}
      className={'plan-node' + (current ? ' current' : '') + (!row.enabled ? ' omitted' : '')}
    >
      <Handle type="target" position={down ? Position.Top : Position.Left} />
      <div className="row">
        <small className="block-code">{blockLabel(index)}</small>
        <strong>{row.title || tr('Untitled')}</strong>
      </div>
      <div className="inline">
        <Avatar item={person} size={17} bare />
        <span className="truncate">{row.enabled ? person?.name || tr('Unassigned') : tr('Excluded')}</span>
        {row.enabled && isAgent(person) && <SkillBadge task={row} agent={person} compact />}
      </div>
      <Handle type="source" position={down ? Position.Bottom : Position.Right} />
    </div>
  )
}
const nodeTypes = { draft: DraftNode }

// A link spanning several columns runs around intermediate cards.
function Bypass({ sourceX: x, sourceY: y, targetX: tx, targetY: ty, data, style, markerEnd }: EdgeProps) {
  const via = Number(data?.via)
  if (data?.down) {
    const path = `M ${x} ${y} C ${x} ${y + 26} ${via} ${y + 2} ${via} ${y + 30} V ${ty - 30} C ${via} ${ty - 2} ${tx} ${ty - 26} ${tx} ${ty}`
    return <BaseEdge path={path} style={style} markerEnd={markerEnd} />
  }
  const path = `M ${x} ${y} C ${x + 44} ${y} ${x + 6} ${via} ${x + 48} ${via} H ${tx - 48} C ${tx - 6} ${via} ${tx - 44} ${ty} ${tx} ${ty}`
  return <BaseEdge path={path} style={style} markerEnd={markerEnd} />
}
const edgeTypes = { bypass: Bypass }

function Preview({
  rows,
  active,
  select,
}: {
  rows: PlannedTask[]
  active: number
  select: (i: number) => void
}) {
  const { tr } = useI18n()
  const labels = useFlowLabels(true)
  const [narrow, resize] = useState(() => innerWidth < 600)
  useEffect(() => {
    const media = window.matchMedia('(max-width:599px)')
    const update = () => resize(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const items = rows.map((row, i) => ({
    id: String(i + 1),
    depends: row.enabled ? row.depends.filter((d) => rows[d - 1].enabled).map(String) : [],
  }))
  const points = arrange(items)
  const down = narrow && Math.max(...points.map((p) => p.x)) > Math.max(...points.map((p) => p.y))
  const main = down ? 'y' : 'x',
    cross = down ? 'x' : 'y'
  const nodes: PreviewNode[] = rows.map((row, i) => {
    const id = String(i + 1)
    const pos = points.find((pt) => pt.id === id)!
    return {
      id,
      type: 'draft',
      position: down ? { x: pos.y * 1.13, y: pos.x * 0.37 } : { x: pos.x * 0.685, y: pos.y * 0.635 },
      data: { row, index: i, current: active === i, down },
    }
  })
  const edges = items.flatMap((t) =>
    t.depends.map((source) => {
      const from = nodes[Number(source) - 1].position,
        to = nodes[Number(t.id) - 1].position
      const between = nodes
        .filter((n) => n.position[main] > from[main] && n.position[main] < to[main])
        .map((n) => n.position[cross])
      const size = down ? 210 : 110
      const upper = Math.min(...between) - 13,
        lower = Math.max(...between) + size + 13
      const via = from[cross] + to[cross] + size <= upper + lower ? upper : lower
      const selected = active + 1 === Number(source) || active + 1 === Number(t.id)
      const stroke = selected ? '#3566f6' : '#8fabef'
      return {
        id: source + '-' + t.id,
        source,
        target: t.id,
        ...(between.length ? { type: 'bypass', data: { via, down } } : {}),
        style: { stroke, strokeWidth: 2.2 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 7, height: 7 },
      }
    }),
  )
  return (
    <div className="plan-map" aria-label={tr('Plan diagram')} data-vertical={down}>
      <ReactFlow
        id="plan-preview"
        ariaLabelConfig={labels}
        nodesFocusable={false}
        edgesFocusable={false}
        key={String(down) + items.map((t) => t.depends.join('.')).join(',')}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={(_, node) => select(node.data.index)}
        fitView
        fitViewOptions={{ padding: 0.1, maxZoom: 1.05, minZoom: 0.12 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        minZoom={0.1}
        maxZoom={2}
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={16} size={1.2} color="#d4ddec" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  )
}

type Props = {
  variants: Variant[]
  variant: number
  pick?: (value: number) => void
  update: (v: Variant[]) => void
  back: () => void
  save?: (tasks: PlannedTask[]) => void
  saving: boolean
  fromChat?: boolean
  provider?: Provider
  target: string
  live?: boolean
}

export function usePlanSaved() {
  const { team, me, data, choose, open, toast } = useApp()
  const { tr } = useI18n()
  return (saved: { id: string; taskIds: string[] }, plan: { assignee: string | null }[]) => {
    choose(team.id, saved.id)
    const mine = team.agents.filter((a) => a.owner === me.id)
    if (data.canLaunch && plan.some((t) => mine.some((a) => a.id === t.assignee)))
      open('start-project', { taskIds: saved.taskIds })
    else toast(tr('Tasks added ·') + ' ' + plan.length)
  }
}

export function ProjectRevision() {
  const { project, close } = useApp()
  const { tr } = useI18n()
  const [variants, update] = useState<Variant[]>(() => [
    {
      name: project.name,
      tasks: project.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        skill: t.skill,
        assignee: t.assignee || '',
        enabled: true,
        depends: t.depends.map((id) => project.tasks.findIndex((r) => r.id === id) + 1),
      })),
    },
  ])
  return (
    <Modal title={tr('Edit project') + ' · ' + project.name}>
      <PlanReview
        live
        variants={variants}
        variant={0}
        update={update}
        target={project.name}
        back={close}
        saving={false}
      />
    </Modal>
  )
}

export function PlanReview({
  variants,
  variant,
  pick,
  update,
  back,
  save,
  saving,
  target,
  fromChat,
  live,
  provider,
}: Props) {
  const { tr, lang } = useI18n()
  const { team, project, who, run, close, toast, fit, readyProviders, open, me } = useApp()
  const [base] = useState(project)
  const [active, select] = useState(0)
  const [connections, showConnections] = useState(false)
  const [text, write] = useState('')
  const [ticket, setTicket] = useState('')
  const [error, fail] = useState('')
  const [working, start] = useState(false)
  const [applying, apply] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const agent =
    provider ||
    (['ChatGPT', 'Claude', 'Grok'] as Provider[]).find((p) => readyProviders.includes(p)) ||
    'ChatGPT'
  const client = useClient(agent)
  const rows = variants[variant].tasks
  const row = rows[active]
  const person = who(row?.assignee)
  const names = (i: number) => blockLabel(i) + ' · ' + rows[i].title
  const removed = live ? base.tasks.filter((t) => !rows.some((r) => r.id === t.id)) : []
  function differs(r: PlannedTask) {
    const t = base.tasks.find((t) => t.id === r.id)
    return (
      live &&
      (!t ||
        r.title !== t.title ||
        r.description !== t.description ||
        r.assignee !== (t.assignee || '') ||
        r.depends.map((n) => rows[n - 1]?.id).join() !== t.depends.join())
    )
  }
  const modified = rows.filter(differs)
  const changed = !!ticket && !!(removed.length + modified.length)
  const busy = applying || saving || working
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    const box = list.current
    const item = box?.children[active]
    if (!box || !item) return
    const rect = item.getBoundingClientRect(),
      scope = box.getBoundingClientRect()
    if (rect.bottom > scope.bottom) box.scrollTop += rect.bottom - scope.bottom
    if (rect.top < scope.top) box.scrollTop -= scope.top - rect.top
  }, [active, variant, rows])
  async function revise() {
    if (!text.trim() || busy || controller.current || client.status?.state !== 'ready') return
    const call = new AbortController()
    controller.current = call
    fail('')
    start(true)
    try {
      const response: { ticket?: string; tasks: PlannedTask[] } = await request(
        'revise',
        {
          confirmed: true,
          teamId: team.id,
          provider: agent,
          goal: text,
          ...(live
            ? {
                projectId: base.id,
                versions: base.tasks.map((t) => [t.id, t.version]),
                ticket: ticket || undefined,
              }
            : {
                draft: rows.map(({ title, description, assignee, depends, skill }) => ({
                  title,
                  description,
                  assignee,
                  depends,
                  skill,
                })),
              }),
        },
        call.signal,
      )
      if (call.signal.aborted) return
      const next = response.tasks.map((t) =>
        live && base.tasks.find((r) => r.id === t.id)?.demo
          ? { ...t, title: sampleText(lang, t.title), description: sampleText(lang, t.description) }
          : t,
      )
      const first = next.findIndex(
        (t, i) =>
          t.title !== rows[i]?.title ||
          t.description !== rows[i]?.description ||
          t.assignee !== rows[i]?.assignee ||
          t.depends.join() !== rows[i]?.depends.join(),
      )
      update(variants.map((v, i) => (i === variant ? { ...v, tasks: next } : v)))
      select(Math.max(0, first))
      setTicket(response.ticket || '')
      write('')
    } catch (e) {
      fail(
        call.signal.aborted
          ? tr('Request stopped. Anything already sent may count toward your limit.')
          : (e as Error).message,
      )
    } finally {
      controller.current = null
      start(false)
    }
  }
  async function commit() {
    if (busy || text.trim()) return
    if (!live) return save?.(rows)
    if (!changed) return
    apply(true)
    fail('')
    try {
      await run('apply-revision', { projectId: base.id, ticket })
      fit()
      const taskIds = rows.flatMap((r) => {
        const before = base.tasks.find((t) => t.id === r.id)
        if (!r.id || (before && (before.status !== 'todo' || before.assignee === r.assignee))) return []
        return team.agents.some((a) => a.owner === me.id && a.id === r.assignee) ? [r.id] : []
      })
      if (taskIds.length) open('start-project', { taskIds })
      else {
        close()
        toast(tr('Changes saved'))
      }
    } catch (e) {
      fail((e as Error).message)
      apply(false)
    }
  }
  return (
    <div className="stack job-fields plan-review">
      {variants.length > 1 && (
        <div className="plan-tabs">
          {variants.map((v, i) => (
            <button
              key={i}
              disabled={busy}
              aria-pressed={i === variant}
              onClick={() => {
                pick?.(i)
                select(0)
                fail('')
              }}
            >
              <span className="truncate">{v.name}</span>
              <small>{v.tasks.length}</small>
            </button>
          ))}
        </div>
      )}
      <section className="revision">
        <div className="row">
          <textarea
            autoFocus={live}
            aria-label={tr('What should change in the project?')}
            rows={2}
            maxLength={3500}
            placeholder={
              rows.length
                ? tr('In block A, remove the budget section. Add a summary after B.')
                : tr('Describe the project and the outcome you need.')
            }
            disabled={busy}
            value={text}
            onChange={(e) => {
              write(e.target.value)
              fail('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void revise()
            }}
          />
          <button
            className="primary"
            title={working ? tr('Stop') : tr('Preview changes')}
            aria-label={working ? tr('Stop') : tr('Preview changes')}
            disabled={!working && (busy || !text.trim() || client.status?.state !== 'ready')}
            onClick={() => (working ? controller.current?.abort() : void revise())}
          >
            {working ? <LoaderCircle className="spin" /> : <ArrowUp />}
            <span>{working ? tr('Stop') : tr('Preview changes')}</span>
          </button>
        </div>
        <small>
          {working
            ? tr('Preparing changes…')
            : tr(
                '{agent} receives your request, task titles, descriptions, roles and connections. Uses your subscription.',
                { agent },
              )}
        </small>
        {client.status && client.status.state !== 'ready' && <ClientInfo provider={agent} client={client} />}
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </section>
      {row && (
        <>
          <div className="plan-switch">
            <button aria-pressed={!connections} onClick={() => showConnections(false)}>
              {tr('Board')}
            </button>
            <button aria-pressed={connections} onClick={() => showConnections(true)}>
              {tr('Connections')}
            </button>
          </div>
          {connections ? (
            <Preview key={variant} rows={rows} active={active} select={select} />
          ) : (
            <div className="block-preview" aria-label={tr('Plan diagram')}>
              <StageGrid
                key={variant}
                rows={rows.map((r, i) => ({
                  ...r,
                  id: String(i + 1),
                  depends: r.depends.map(String),
                }))}
                active={active}
                select={select}
              />
            </div>
          )}
          <div className="plan-workspace">
            <div className="plan-rows" ref={list}>
              {rows.map((r, i) => (
                <div className={i === active ? 'current' : ''} key={i}>
                  <button type="button" onClick={() => select(i)} aria-pressed={i === active}>
                    <span className="truncate">{names(i)}</span>
                    <small className="truncate">
                      {differs(r) ? tr('Changed') : who(r.assignee)?.name || tr('Unassigned')}
                    </small>
                  </button>
                </div>
              ))}
            </div>
            <div className="stack compact plan-read">
              <strong>{names(active)}</strong>
              <div className="inline">
                <Avatar item={person} size={20} />
                {person?.name || tr('Unassigned')}
                {isAgent(person) && <SkillBadge task={row} agent={person} compact />}
              </div>
              <p className="task-text">{row.description}</p>
              <small>
                {row.depends.length
                  ? tr('Start after') + ' · ' + row.depends.map((n) => blockLabel(n - 1)).join(', ')
                  : tr('Independent step')}
              </small>
            </div>
          </div>
        </>
      )}
      {!!removed.length && (
        <p className="warning">
          {tr('These tasks and their archives will be deleted on save')} ·{' '}
          {removed.map((t) => t.title).join(', ')}
        </p>
      )}
      <div className="plan-footer">
        <button className="login" disabled={applying || saving} onClick={back}>
          {!live && <ArrowLeft size={15} />}
          {live ? tr('Cancel') : fromChat ? tr('Back to JSON') : tr('Back to prompt')}
        </button>
        <small>
          {live
            ? changed
              ? tr('Changed or added · {count}', { count: modified.length })
              : tr('Describe changes in one message. Nothing runs on save.')
            : team.name +
              ' / ' +
              target +
              ' ' +
              tr('· Your team will see these tasks. You can start your agents after saving.')}
        </small>
        <button className="primary" disabled={busy || !!text.trim() || (live && !changed)} onClick={commit}>
          <Check />
          {applying || saving
            ? tr('Saving…')
            : live
              ? tr('Apply changes')
              : tr('Create tasks ·') + ' ' + rows.length}
        </button>
      </div>
    </div>
  )
}
