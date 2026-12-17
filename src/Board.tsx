import { LiveTime } from './Launch'
import { arrange } from './layout.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  BaseEdge,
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
  Ellipsis,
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
import { Avatar, Badge, isBlocked, useApp, type Note, type Task, type Point } from './model'

const W = 268,
  H = 148
type CardNode = Node<
  {
    task?: Task
    note?: Note
    portrait?: boolean
    reverse?: boolean
    inlet?: 'live' | 'pending'
    outlet?: 'live' | 'pending'
  },
  'card'
>
function Card({ data }: NodeProps<CardNode>) {
  const { who, open, project, tracking } = useApp()
  if (data.note) return <div className="note">{data.note.text}</div>
  const t = data.task!
  const person = who(t.assignee)
  const job = t.execution
  return (
    <>
      <Handle
        type="target"
        position={data.reverse ? Position.Right : Position.Left}
        className={data.inlet || ''}
        title="Входящая связь"
      />
      <article className={'taskcard ' + t.status + (job?.state === 'failed' ? ' failed' : '')}>
        <div className="identity">
          <Avatar item={person} size={32} />
          <span className="truncate">{person?.name || 'Без исполнителя'}</span>
          <button
            className="icon nodrag"
            aria-label={'Действия · ' + t.title}
            onClick={(e) => {
              e.stopPropagation()
              open('task', { id: t.id })
            }}
          >
            <Ellipsis />
          </button>
        </div>
        <strong title={t.title}>{t.title}</strong>
        {job?.state === 'running' ? (
          <div className="stage-line">
            <span className="pulse-line" />
            <small className="truncate">
              {job.stage}
              {job.chars ? ' · ' + job.chars + ' зн.' : ''}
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
            <span className="badge failed" title={job.stage}>
              <CircleAlert size={15} />
              Ошибка
            </span>
          ) : job?.state === 'stopped' ? (
            <span className="badge todo">
              <CircleStop size={15} />
              Остановлено
            </span>
          ) : job?.state === 'queued' ? (
            <span className="badge running queued">
              <Clock3 size={15} />
              {isBlocked(t, project) ? 'Ждёт этапы' : 'Запланировано'}
            </span>
          ) : (
            <Badge status={t.status} />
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
      <Handle
        type="source"
        position={data.reverse ? Position.Left : Position.Right}
        className={data.outlet || ''}
        title="Перетащите к следующей задаче"
      />
      {!tracking && !data.outlet && (
        <button
          className="extend nodrag"
          title="Добавить следующий этап"
          onClick={(e) => {
            e.stopPropagation()
            open('new', { source: t.id })
          }}
        >
          <Plus size={16} />
        </button>
      )}
    </>
  )
}

function Link({ id, sourceX: x, sourceY: y, targetX: u, targetY: v, data }: EdgeProps) {
  const delta = Math.max(55, (u - x) * 0.55)
  const offset = data?.left ? -36 : 36
  const lane = x + offset
  const mobilePath =
    'M ' +
    x +
    ' ' +
    y +
    ' Q ' +
    lane +
    ' ' +
    y +
    ' ' +
    lane +
    ' ' +
    (y + 32) +
    ' L ' +
    lane +
    ' ' +
    (v - 32) +
    ' Q ' +
    lane +
    ' ' +
    v +
    ' ' +
    u +
    ' ' +
    v
  const path = data?.portrait
    ? mobilePath
    : u >= x + 10
      ? 'M ' + x + ' ' + y + ' C ' + (x + delta) + ' ' + y + ' ' + (u - delta) + ' ' + v + ' ' + u + ' ' + v
      : 'M ' + x + ' ' + y + ' C ' + (x + 140) + ' ' + y + ' ' + (u - 140) + ' ' + v + ' ' + u + ' ' + v
  const live = !!data?.live
  return (
    <g className={'link ' + (live ? 'live' : 'pending')}>
      <BaseEdge id={id} path={path} interactionWidth={22} />
      {live && (
        <circle className="signal" r={3.5}>
          <animateMotion path={path} dur={Math.abs(v - y) > 40 ? '4.5s' : '2.8s'} repeatCount="indefinite" />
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
  const { open, run, project, fit: reframe, toast, tracking } = useApp()
  const { zoomIn, zoomOut, zoomTo } = useReactFlow()
  const { zoom } = useViewport()
  const [mapChoice, showMap] = useState(() => localStorage.getItem('potok-minimap'))
  const map = mapChoice === null ? project.tasks.length > 9 : mapChoice === 'on'
  return (
    <>
      <div className="panel zoom">
        <button title="Уменьшить" onClick={() => zoomOut({ duration: 180 })}>
          <Minus />
        </button>
        <button className="percentage" title="Масштаб 100%" onClick={() => zoomTo(1, { duration: 180 })}>
          {Math.round(zoom * 100)}%
        </button>
        <button title="Увеличить" onClick={() => zoomIn({ duration: 180 })}>
          <Plus />
        </button>
        <span className="divider" />
        <button title="Показать всю схему" onClick={fit}>
          <Maximize />
        </button>
      </div>
      {!tracking && (
        <div className="panel tools">
          <button
            className={!hand ? 'on' : ''}
            title="Выделение и перемещение задач"
            onClick={() => setHand(false)}
          >
            <MousePointer2 fill={!hand ? 'currentColor' : 'none'} />
          </button>
          <button className={hand ? 'on' : ''} title="Перемещение холста" onClick={() => setHand(true)}>
            <Hand />
          </button>
          <span className="divider" />
          <button title="Добавить заметку" onClick={() => open('note', { position: center() })}>
            <StickyNote />
          </button>
          <button
            title="Упорядочить схему"
            onClick={async () => {
              if (!project.tasks.length) return toast('Сначала добавьте задачи')
              await run('arrange_tasks', { projectId: project.id })
              reframe()
              toast('Задачи упорядочены по зависимостям')
            }}
          >
            <Workflow />
          </button>
        </div>
      )}
      {map && (
        <MiniMap
          className="mapbox"
          maskColor="#edf1f98c"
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
        title={map ? 'Скрыть мини-карту' : 'Показать мини-карту'}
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
  const { project, open, run, toast, tracking } = useApp()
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
    const mobile = new Map<string, { y: number; reverse: boolean; h: number }>()
    if (!portrait) return mobile
    let y = 0
    for (const pos of arrange(tasks)) {
      const task = tasks.find((t) => t.id === pos.id)!
      const h = task.status === 'running' ? 134 : 110
      mobile.set(task.id, { y, reverse: (pos.x / 386) % 2 === 0, h })
      y += h + 21
    }
    return mobile
  }, [tasks, portrait])
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([])
  const drag = useRef(false)
  const edges = useMemo<Edge[]>(
    () =>
      tasks.flatMap((t) =>
        tasks
          .filter((a) => t.depends.includes(a.id))
          .map((a) => ({
            id: a.id + '-' + t.id,
            source: a.id,
            target: t.id,
            type: 'link',
            data: {
              portrait,
              left: vertical.get(a.id)?.reverse,
              live: a.status === 'done' && t.status !== 'todo',
            },
          })),
      ),
    [tasks, portrait, vertical],
  )
  const cards = useMemo<CardNode[]>(
    () => [
      ...tasks.map((t) => {
        const incoming = edges.filter((e) => e.target === t.id),
          outgoing = edges.filter((e) => e.source === t.id)
        const style = (edges: Edge[]) =>
          edges.length
            ? edges.some((e) => e.data?.live)
              ? ('live' as const)
              : ('pending' as const)
            : undefined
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
            inlet: style(incoming),
            outlet: style(outgoing),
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
    [tasks, edges, isFilter, project.notes, portrait, vertical],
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
        onEdgeClick={(_, e) => !tracking && open('unlink', { id: e.target, source: e.source })}
        onConnect={async (e) => {
          const target = project.tasks.find((i) => i.id === e.target)!
          if (target.depends.includes(e.source)) return toast('Связь уже существует')
          try {
            await run('update_task', {
              projectId: project.id,
              taskId: e.target,
              depends: [...target.depends, e.source],
              version: target.version,
            })
          } catch {
            /* Toast is already visible. */
          }
        }}
        onInit={() => fit()}
        onNodeContextMenu={(e, n) => {
          e.preventDefault()
          open(n.data.note ? 'note' : 'task', { id: n.id })
        }}
        minZoom={0.1}
        maxZoom={2}
        deleteKeyCode={null}
        nodesDraggable={!tracking && !hand && !portrait}
        nodesConnectable={!tracking && !hand && !portrait}
        panOnDrag={true}
        selectNodesOnDrag={false}
        nodesFocusable
        edgesFocusable
        proOptions={{ hideAttribution: true }}
        connectionLineStyle={{ stroke: '#4776ff', strokeWidth: 2.4 }}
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
