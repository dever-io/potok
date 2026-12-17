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
import { Check, Plus, ArrowLeft, ArrowRight } from 'lucide-react'
import { Avatar, useApp } from './model'
import { arrange } from './layout.js'
import { Assignee } from './Tasks'

export type PlannedTask = {
  title: string
  description: string
  assignee: string
  depends: number[]
  enabled: boolean
}
export type Variant = { name: string; tasks: PlannedTask[] }
type PreviewNode = Node<{ row: PlannedTask; index: number; current: boolean; down: boolean }, 'draft'>

function DraftNode({ data: { row, index, current, down } }: NodeProps<PreviewNode>) {
  const { who } = useApp()
  const person = who(row.assignee)
  return (
    <div className={'plan-node' + (current ? ' current' : '') + (!row.enabled ? ' omitted' : '')}>
      <Handle type="target" position={down ? Position.Top : Position.Left} />
      <div className="row">
        <small>{index + 1}</small>
        <strong>{row.title || 'Без названия'}</strong>
      </div>
      <div className="inline">
        <Avatar item={person} size={17} bare />
        <span className="truncate">{row.enabled ? person?.name || 'Без исполнителя' : 'Исключена'}</span>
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
    <div className="plan-map" aria-label="Схема плана" data-vertical={down}>
      <ReactFlow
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

export function PlanReview({
  variants,
  variant,
  pick,
  update,
  back,
  save,
  saving,
  target,
}: {
  variants: Variant[]
  variant: number
  pick: (value: number) => void
  update: (v: Variant[]) => void
  back: () => void
  save: (tasks: PlannedTask[]) => void
  saving: boolean
  target: string
}) {
  const [active, select] = useState(0)
  const { team, who } = useApp()
  const rows = variants[variant].tasks
  const row = rows[active]
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const current = box?.children[active]
    if (!box || !current) return
    const rect = current.getBoundingClientRect(),
      scope = box.getBoundingClientRect()
    if (rect.bottom > scope.bottom) box.scrollTop += rect.bottom - scope.bottom
    if (rect.top < scope.top) box.scrollTop -= scope.top - rect.top
  }, [active, variant])
  function edit(tasks: PlannedTask[]) {
    update(variants.map((v, i) => (i === variant ? { ...v, tasks } : v)))
  }
  function change(fields: Partial<PlannedTask>, n = active) {
    edit(rows.map((t, i) => (n === i ? { ...t, ...fields } : t)))
  }
  const count = rows.filter((t) => t.enabled).length
  const invalid = rows.findIndex((t) => t.enabled && (!t.title.trim() || (!!t.assignee && !who(t.assignee))))
  return (
    <fieldset className="stack job-fields plan-review" disabled={saving}>
      <div className="plan-tabs">
        {variants.map((v, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={i === variant}
            onClick={() => {
              pick(i)
              select(0)
            }}
          >
            <span className="truncate">{v.name}</span>
            <small>{v.tasks.filter((t) => t.enabled).length}</small>
          </button>
        ))}
      </div>
      <Preview key={variant} rows={rows} active={active} select={select} />
      <div className="plan-workspace">
        <div className="stack compact plan-left">
          <div className="plan-rows" ref={list}>
            {rows.map((r, i) => (
              <div key={i} className={i === active ? 'current' : ''}>
                <label className="run-option">
                  <input
                    type="checkbox"
                    aria-label={'Включить задачу ' + (i + 1)}
                    checked={r.enabled}
                    onChange={(e) => change({ enabled: e.target.checked }, i)}
                  />
                </label>
                <button type="button" onClick={() => select(i)} aria-pressed={i === active}>
                  <span className="truncate">
                    {i + 1}. {r.title || 'Без названия'}
                  </span>
                  <small className="truncate">{who(r.assignee)?.name || 'Без исполнителя'}</small>
                </button>
              </div>
            ))}
          </div>
          {rows.length < 20 && (
            <button
              type="button"
              className="login"
              onClick={() => {
                edit([...rows, { title: '', description: '', depends: [], assignee: '', enabled: true }])
                select(rows.length)
              }}
            >
              <Plus size={15} />
              Добавить шаг
            </button>
          )}
        </div>
        <div className="stack plan-fields" key={variant + '-' + active}>
          <div className="row">
            <h3 className="spacer">
              Шаг {active + 1} из {rows.length}
            </h3>
            {!row.enabled && (
              <button type="button" className="login" onClick={() => change({ enabled: true })}>
                Вернуть шаг
              </button>
            )}
            <button
              type="button"
              title="Предыдущая задача"
              className="icon"
              disabled={!active}
              onClick={() => select(active - 1)}
            >
              <ArrowLeft />
            </button>
            <button
              type="button"
              title="Следующая задача"
              className="icon"
              disabled={active === rows.length - 1}
              onClick={() => select(active + 1)}
            >
              <ArrowRight />
            </button>
          </div>
          <label className="plan-title">
            Название задачи
            <input value={row.title} maxLength={90} onChange={(e) => change({ title: e.target.value })} />
          </label>
          <label className="plan-description">
            Описание и результат
            <textarea
              rows={3}
              maxLength={1500}
              value={row.description}
              onChange={(e) => change({ description: e.target.value })}
            />
          </label>
          <label className="plan-assignee">
            Исполнитель
            <Assignee value={row.assignee} onChange={(assignee) => change({ assignee })} />
          </label>
          {active > 0 && (
            <div className="stack compact plan-deps">
              <strong>Начать после</strong>
              {rows.slice(0, active).map((prior, i) => (
                <label key={i} className="run-option">
                  <input
                    type="checkbox"
                    disabled={!prior.enabled}
                    checked={prior.enabled && row.depends.includes(i + 1)}
                    onChange={(e) =>
                      change({
                        depends: e.target.checked
                          ? [...row.depends, i + 1]
                          : row.depends.filter((n) => n !== i + 1),
                      })
                    }
                  />
                  <span>
                    {i + 1}. {prior.title || 'Без названия'}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
      {invalid >= 0 && (
        <button type="button" className="login" onClick={() => select(invalid)}>
          Проверьте заголовок и исполнителя шага {invalid + 1}
        </button>
      )}
      <div className="plan-footer">
        <button className="login" type="button" onClick={back}>
          <ArrowLeft size={15} /> К запросу
        </button>
        <small>
          «{team.name}» / {target} · Карточки увидит команда. Агенты не запустятся.
        </small>
        <button
          className="primary"
          disabled={!count || invalid >= 0}
          type="button"
          onClick={() => save(rows)}
        >
          <Check />
          {saving ? 'Сохраняем…' : 'Создать задачи · ' + count}
        </button>
      </div>
    </fieldset>
  )
}
