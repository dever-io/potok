import { useFlowLabels } from './flowLabels'
import { useI18n } from './i18n'
import { LiveTime, runMessage } from './Launch'
import { dependency, kindOf, linkColors } from './diagram'
import { arrange, blockLabel } from './layout.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  BaseEdge,
  MarkerType,
  Handle,
  Position,
  Background,
  MiniMap,
  useReactFlow,
  useNodesState,
  useViewport,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Edge,
} from '@xyflow/react'
import {
  CircleAlert,
  Clock3,
  CircleStop,
  Hand,
  Maximize,
  MessageSquare,
  Minus,
  MousePointer2,
  Plus,
  StickyNote,
  Workflow,
  Map as MapIcon,
  LockKeyhole,
} from 'lucide-react'
import { SkillBadge } from './SkillBadge'
import { Avatar, Badge, isAgent, isBlocked, useApp, type Note, type Task, type Point } from './model'

const W = 268,
  H = 148
type CardNode = Node<
  {
    task?: Task
    note?: Note
    portrait?: boolean
    lines?: number
    reverse?: boolean
  },
  'card'
>
function Card({ data }: NodeProps<CardNode>) {
  const { system, tr } = useI18n()
  const { who, project, tracking } = useApp()
  if (data.note) return <div className="note">{data.note.text}</div>
  const t = data.task!
  const person = who(t.assignee)
  const job = t.execution
  return (
    <>
      <Handle type="target" position={data.reverse ? Position.Right : Position.Left} />
      <article
        data-kind={kindOf(t, person)}
        className={'taskcard ' + t.status + (job?.state === 'failed' ? ' failed' : '')}
      >
        <div className="identity">
          <Avatar item={person} size={32} />
          <span className="truncate">{person?.name || tr('Unassigned')}</span>
          {isAgent(person) && <SkillBadge task={t} agent={person} compact />}
          <span className="block-code">{blockLabel(project.tasks.findIndex((r) => r.id === t.id))}</span>
        </div>
        <strong style={{ WebkitLineClamp: data.lines }} title={t.title}>
          {t.title}
        </strong>
        {job?.state === 'running' ? (
          <div className="stage-line">
            <span className="pulse-line" />
            <small className="truncate">
              {system(job.stage)}
              {job.chars ? ' · ' + job.chars + ' ' + tr('chars') : ''}
            </small>
          </div>
        ) : (
          t.status === 'running' && (
            <div className="progress">
              <span>
                <i style={{ width: t.progress + '%' }} />
              </span>
              {t.progress}%
            </div>
          )
        )}
        <footer>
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
              {isBlocked(t, project) ? tr('Waiting on steps') : tr('Scheduled')}
            </span>
          ) : (
            <Badge status={t.status} blocked={tracking ? undefined : isBlocked(t, project)} />
          )}
          {job?.state === 'running' && <LiveTime started={job.startedAt} />}
          <div className="spacer" />
          {isBlocked(t, project) && <LockKeyhole className="lock" size={16} />}
          {t.comments.length > 0 && (
            <span className="comments">
              <MessageSquare size={16} />
              {t.comments.length}
            </span>
          )}
        </footer>
      </article>
      <Handle type="source" position={data.reverse ? Position.Left : Position.Right} />
    </>
  )
}

function Link({ id, sourceX: x, sourceY: y, targetX: u, targetY: v, data, markerEnd, style }: EdgeProps) {
  const left = data?.left ? -1 : 1
  const end = data?.endLeft ? -1 : 1
  y += Number(data?.fromOffset)
  v += Number(data?.toOffset)
  u += end * 4
  const lane = x + left * Number(data?.lane ?? 22)
  const delta = Math.max(48, (u - x) * 0.48)
  const gapY = Number(data?.gapY)
  const via = Number(data?.via)
  const path = data?.portrait
    ? left === end
      ? `M${x} ${y} Q${lane} ${y} ${lane} ${y + 26} V${v - 26} Q${lane} ${v} ${u} ${v}`
      : `M${x} ${y} Q${lane} ${y} ${lane} ${y + 26} V${gapY - 10} Q${lane} ${gapY} ${x} ${gapY} H${u} Q${u + end * 25} ${gapY} ${u + end * 25} ${gapY + 10} V${v - 26} Q${u + end * 25} ${v} ${u} ${v}`
    : Number.isFinite(via)
      ? `M${x} ${y} C${x + 50} ${y} ${x + 24} ${via} ${x + 78} ${via} H${u - 78} C${u - 24} ${via} ${u - 50} ${v} ${u} ${v}`
      : `M${x} ${y} C${x + delta} ${y} ${u - delta} ${v} ${u} ${v}`
  return (
    <g className={'link ' + data?.state} opacity={style?.opacity}>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ ...style, opacity: 1 }}
        interactionWidth={16}
      />
      <circle cx={x} cy={y} r={3.6} stroke={style?.stroke} strokeWidth={2} fill="white" />
      {data?.state === 'running' && (
        <circle className="signal" r={3.5}>
          <animateMotion path={path} dur="3s" repeatCount="indefinite" />
        </circle>
      )}
    </g>
  )
}
const nodeTypes = { card: Card }
const edgeTypes = { link: Link }
const height = (n: CardNode) => n.height || H
function Controls({
  fit,
  hand,
  setHand,
  center,
}: {
  fit: () => void
  hand: boolean
  setHand: (v: boolean) => void
  center: () => Point
}) {
  const { tr } = useI18n()
  const { open, run, project, fit: reframe, toast, tracking } = useApp()
  const { zoomIn, zoomOut, zoomTo } = useReactFlow()
  const { zoom } = useViewport()
  const [mapChoice, showMap] = useState(() => localStorage.getItem('potok-minimap'))
  const map = mapChoice === null ? project.tasks.length > 9 : mapChoice === 'on'
  return (
    <>
      <div className="panel zoom">
        <button title={tr('Zoom out')} onClick={() => zoomOut({ duration: 180 })}>
          <Minus />
        </button>
        <button
          className="percentage"
          title={tr('Zoom to 100%')}
          onClick={() => zoomTo(1, { duration: 180 })}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button title={tr('Zoom in')} onClick={() => zoomIn({ duration: 180 })}>
          <Plus />
        </button>
        <span className="divider" />
        <button title={tr('Fit to view')} onClick={fit}>
          <Maximize />
        </button>
      </div>
      {!tracking && (
        <div className="panel tools">
          <button
            className={!hand ? 'on' : ''}
            title={tr('Select and move tasks')}
            onClick={() => setHand(false)}
          >
            <MousePointer2 fill={!hand ? 'currentColor' : 'none'} />
          </button>
          <button className={hand ? 'on' : ''} title={tr('Pan canvas')} onClick={() => setHand(true)}>
            <Hand />
          </button>
          <span className="divider" />
          <button title={tr('Add note')} onClick={() => open('note', { position: center() })}>
            <StickyNote />
          </button>
          <button
            className="arrange"
            title={tr('Arrange tasks')}
            onClick={async () => {
              if (!project.tasks.length) return toast(tr('Add tasks first'))
              await run('arrange_tasks', { projectId: project.id })
              reframe()
              toast(tr('Tasks arranged by dependency'))
            }}
          >
            <Workflow />
          </button>
        </div>
      )}
      {map && (
        <MiniMap
          className="mapbox"
          maskColor="#efeee88c"
          nodeBorderRadius={7}
          pannable
          zoomable
          nodeColor={(n) => {
            const t = (n as CardNode).data.task
            return t
              ? { running: '#5686ff', todo: '#ccd3e0', done: '#89d6bc', review: '#f6c274' }[t.status]
              : '#f7df8f'
          }}
        />
      )}
      <button
        title={map ? tr('Hide minimap') : tr('Show minimap')}
        className={'maptoggle panel ' + (map ? 'hideMap' : '')}
        aria-pressed={map}
        onClick={() => {
          const choice = map ? 'off' : 'on'
          localStorage.setItem('potok-minimap', choice)
          showMap(choice)
        }}
      >
        <MapIcon size={15} />
      </button>
    </>
  )
}
function Diagram({ tasks, fitKey, isFilter }: { tasks: Task[]; fitKey: number; isFilter: boolean }) {
  const { tr } = useI18n()
  const labels = useFlowLabels()
  const { project, open, run, tracking } = useApp()
  const [hover, focus] = useState('')
  const container = useRef<HTMLDivElement>(null)
  const { setViewport, screenToFlowPosition } = useReactFlow()
  const [hand, setHand] = useState(false)
  const [narrow, resize] = useState(innerWidth < 670)
  useEffect(() => {
    const query = window.matchMedia('(max-width:669px)')
    const update = () => resize(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const portrait = narrow && !hand
  // Derive a single column on small screens without persisting changes to the shared canvas.
  const vertical = useMemo(() => {
    const mobile = new Map<string, { y: number; reverse: boolean; h: number; lines: number }>()
    if (!portrait) return mobile
    let y = 0
    for (const pos of arrange(tasks)) {
      const task = tasks.find((t) => t.id === pos.id)!
      // Account for wrapping at spaces, especially long words in narrow cards.
      const lines = task.title.length > 36 ? 3 : task.title.length > 18 ? 2 : 1
      const h = (task.status === 'running' ? 134 : 110) + (lines - 1) * 20
      mobile.set(task.id, { y, lines, reverse: (pos.x / 386) % 2 === 0, h })
      y += h + 21
    }
    return mobile
  }, [tasks, portrait])
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([])
  const drag = useRef(false)
  const edges = useMemo<Edge[]>(() => {
    const sorted = [...tasks].sort((a, b) => (vertical.get(a.id)?.y ?? a.y) - (vertical.get(b.id)?.y ?? b.y))
    const outgoing = new Map<string, Task[]>()
    for (const t of sorted)
      for (const id of t.depends) {
        if (!outgoing.has(id)) outgoing.set(id, [])
        outgoing.get(id)!.push(t)
      }
    // Route short vertical links first. Overlapping connections need separate lanes.
    const lanes = new Map<string, number>()
    if (portrait) {
      const spans = sorted
        .flatMap((t) =>
          t.depends.flatMap((id) => {
            const source = vertical.get(id)
            return source
              ? [{ id: id + '-' + t.id, side: source.reverse, start: source.y, end: vertical.get(t.id)!.y }]
              : []
          }),
        )
        .sort((a, b) => a.end - a.start - (b.end - b.start))
      const tracks: (typeof spans)[] = []
      for (const span of spans) {
        let i = tracks.findIndex((track) =>
          track.every(
            (other) => other.side !== span.side || other.end <= span.start || other.start >= span.end,
          ),
        )
        if (i < 0) i = tracks.length
        ;(tracks[i] ??= []).push(span)
        lanes.set(span.id, i)
      }
      const gap = Math.min(7, 24 / Math.max(1, tracks.length - 1))
      lanes.forEach((i, id) => lanes.set(id, 20 + i * gap))
    }
    const offset = (peers: Task[], peer: Task) =>
      (portrait ? -1 : 1) *
      (peers.indexOf(peer) - (peers.length - 1) / 2) *
      Math.min(23, 72 / Math.max(1, peers.length - 1))
    return tasks.flatMap((t) => {
      const incoming = sorted.filter((a) => t.depends.includes(a.id))
      return incoming.map((a) => {
        const targets = outgoing.get(a.id)!
        const state = dependency(a, t)
        const connected = hover === a.id || hover === t.id
        const stroke = linkColors[state]
        const middle = portrait ? [] : tasks.filter((n) => n.x > a.x + W && n.x + W < t.x)
        const high = Math.min(...middle.map((n) => n.y)) - 32
        const low = Math.max(...middle.map((n) => n.y)) + H + 32
        const via = middle.length ? (a.y + t.y + H <= high + low ? high : low) : undefined
        return {
          style: { stroke, strokeWidth: connected ? 3 : 2.1, opacity: !hover || connected ? 1 : 0.18 },
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 8, height: 8 },
          id: a.id + '-' + t.id,
          source: a.id,
          target: t.id,
          ariaLabel: a.title + ' → ' + t.title,
          type: 'link',
          data: {
            portrait,
            left: vertical.get(a.id)?.reverse,
            gapY: (vertical.get(t.id)?.y ?? 0) - 10,
            endLeft: portrait ? !vertical.get(t.id)?.reverse : true,
            fromOffset: offset(targets, t),
            toOffset: offset(incoming, a),
            lane: lanes.get(a.id + '-' + t.id),
            via,
            state,
          },
        }
      })
    })
  }, [tasks, portrait, vertical, hover])
  const cards = useMemo<CardNode[]>(
    () => [
      ...tasks.map((t) => {
        const slot = vertical.get(t.id)
        const h = slot?.h || (t.status === 'running' ? 176 : H)
        return {
          id: t.id,
          type: 'card' as const,
          width: W,
          height: h,
          position: slot ? { x: 0, y: slot.y } : { x: t.x, y: t.y + (H - h) / 2 },
          ariaLabel: t.title,
          data: {
            task: t,
            portrait,
            reverse: slot?.reverse,
            lines: slot?.lines,
          },
        }
      }),
      ...(isFilter ? [] : project.notes).map((n, index) => ({
        id: n.id,
        type: 'card' as const,
        width: 222,
        height: H,
        position: portrait
          ? { x: 23, y: [...vertical.values()].reduce((s, v) => s + v.h + 21, 0) + index * 170 }
          : { x: n.x, y: n.y },
        data: { note: n },
      })),
    ],
    [tasks, isFilter, project.notes, portrait, vertical],
  )
  const latest = useRef(cards)
  latest.current = cards
  useEffect(() => {
    if (!drag.current) setNodes(cards)
  }, [cards, setNodes])
  const fit = useCallback(
    (duration = 0) => {
      const el = container.current
      const ns = latest.current
      if (!el || !ns.length) return
      const w = el.clientWidth,
        h = el.clientHeight
      const x = Math.min(...ns.map((n) => n.position.x)),
        y = Math.min(...ns.map((n) => n.position.y))
      const r = Math.max(...ns.map((n) => n.position.x + n.width!)),
        b = Math.max(...ns.map((n) => n.position.y + height(n)))
      const margin = portrait ? Math.min(w * 0.25, 101) : Math.min(140, w * 0.11)
      const scale = Math.max(
        0.1,
        Math.min(1.08, (w - margin) / (r - x), (h - (portrait ? 148 : 188)) / (b - y)),
      )
      const zoom = portrait && duration === 0 ? Math.max(0.81, scale) : scale
      void setViewport(
        {
          x: Math.round((w - (x + r) * zoom) / 2),
          y: portrait && zoom > scale ? 76 : Math.round((h - (y + b) * zoom) / 2) - 1,
          zoom,
        },
        { duration },
      )
    },
    [setViewport, portrait],
  )
  const shape = cards.map((c) => c.id + (portrait ? '-' + c.height : '')).join(',')
  useEffect(() => {
    const ob = new ResizeObserver(() => fit())
    ob.observe(container.current!)
    return () => ob.disconnect()
  }, [fit, shape, fitKey])
  function center() {
    const box = container.current!.getBoundingClientRect()
    const pos = screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
    const x = pos.x - 111
    let y = pos.y - H / 2
    while (cards.some((c) => Math.abs(c.position.x - x) < 240 && Math.abs(c.position.y - y) < 175)) y += 218
    return { x, y }
  }
  return (
    <div ref={container} className={'diagram ' + (hand ? 'hand' : portrait ? 'portrait' : '')}>
      <ReactFlow
        ariaLabelConfig={labels}
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeDragStart={() => {
          drag.current = true
        }}
        onNodeDragStop={async (_, node, selection) => {
          const positions = selection.map((n) => ({
            id: n.id,
            x: n.position.x,
            y: n.position.y + (height(n) - H) / 2,
          }))
          drag.current = false
          try {
            await run('move_nodes', { projectId: project.id, positions })
          } catch {
            setNodes(latest.current)
          }
        }}
        onNodeClick={(_, node) => {
          if (!hand || narrow) open(node.data.note ? 'note' : 'task', { id: node.id })
        }}
        onNodeMouseEnter={(_, n) => focus(n.data.task ? n.id : '')}
        onNodeMouseLeave={() => focus('')}
        onInit={() => fit()}
        onNodeContextMenu={(e, n) => {
          e.preventDefault()
          open(n.data.note ? 'note' : 'task', { id: n.id })
        }}
        minZoom={0.1}
        maxZoom={2}
        deleteKeyCode={null}
        nodesDraggable={!tracking && !hand && !portrait}
        nodesConnectable={false}
        panOnDrag={true}
        selectNodesOnDrag={false}
        nodesFocusable
        edgesFocusable={false}
        proOptions={{ hideAttribution: true }}
        zoomOnDoubleClick={false}
      >
        <Background gap={22} size={1.35} color="#d7dce7" />
        <Controls hand={hand} setHand={setHand} fit={() => fit(240)} center={center} />
      </ReactFlow>
    </div>
  )
}
export default function Board(props: { tasks: Task[]; fitKey: number; isFilter: boolean }) {
  return (
    <ReactFlowProvider>
      <Diagram {...props} />
    </ReactFlowProvider>
  )
}
