import { useI18n, getLanguage, translate } from './i18n'
import { createContext, useContext, useState, type ReactNode } from 'react'
import {
  Check,
  CircleDashed,
  CirclePlay,
  Clock3,
  Copy,
  Eye,
  LoaderCircle,
  X,
  UserRound,
  CircleCheck,
} from 'lucide-react'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
export { default as mcp } from '@lobehub/icons-static-svg/icons/mcp.svg'

export const models = { ChatGPT: openai, Claude: claude, Grok: grok }
export const clients = { ChatGPT: 'Codex', Claude: 'Claude Code', Grok: 'Grok CLI' }
export const statuses = { todo: 'Queued', running: 'In progress', review: 'In review', done: 'Done' } as const
export const colors = {
  blue: '#4c7eff',
  purple: '#9970f7',
  orange: '#fa9c40',
  green: '#25b486',
  pink: '#ed6d9d',
}
export type Provider = keyof typeof models
export type Status = keyof typeof statuses
export type Point = { x: number; y: number }
export type Person = { id: string; name: string; photo?: number; defaultName?: boolean; demo?: boolean }
export type Agent = Person & {
  provider: Provider
  owner: string
  configured: boolean
  lastSeen?: number
  specialty?: keyof typeof import('./specialties.json') | null
  instructions: string
}
export type Skill = keyof typeof import('./specialties.json')
export type OnlineResult = {
  state: 'found' | 'disabled' | 'none' | 'offline' | 'filtered' | 'limit'
  count?: number
  partial?: boolean
  sources?: {
    name: string
    source: string
    path: string
    sha256: string
    cached: boolean
    excerpts?: number
  }[]
}
export type Task = Point & {
  skill?: Skill
  demo?: boolean
  id: string
  title: string
  description: string
  result: string
  status: Status
  execution?: {
    id: string
    provider: Provider
    owner: string
    state: 'queued' | 'running' | 'stopped' | 'success' | 'failed'
    stage: string
    chars?: number
    verification?: { count: number; exit: number }
    shortenedInputs?: number
    skills?: Skill[]
    usedSkills?: string[]
    online?: OnlineResult
    startedAt?: number
    finishedAt?: number
  }
  progress: number
  depends: string[]
  assignee: string | null
  version: number
  comments: { demo?: boolean; id: string; actor: string; text: string; at: number }[]
}
export type Note = Point & { id: string; text: string }
export type Project = {
  requireReview?: boolean
  originalName?: string
  demo?: boolean
  id: string
  name: string
  color: keyof typeof colors
  tasks: Task[]
  notes: Note[]
}
export type Team = {
  demoVersion?: number
  id: string
  name: string
  demo?: boolean
  owner: string
  members: Person[]
  agents: Agent[]
  projects: Project[]
  history: { id: string; actor: string; text: string; at: number; projectId?: string; taskId?: string }[]
  keys: { id: string; agentId?: string; created: number; lastSeen?: number }[]
}
export type RunSummary = {
  id: string
  name: string
  reserved?: boolean
  mode: 'guest' | 'returned' | 'local' | 'daily' | 'remote' | 'peer'
  sync?: 'waiting' | 'opened' | 'connected' | 'offline' | 'closed' | 'expired' | 'received' | 'blocked'
  created: number
  until?: number
  total: number
  done: number
  state: 'waiting' | 'syncing' | 'running' | 'manual' | 'failed' | 'done' | 'stopped'
  delivery?: 'sending' | 'sent' | 'unknown'
}
export type Run = RunSummary & { tasks: Task[]; agents: Agent[]; url?: string }
export type PipelineState = {
  projectId: string
  hook?: string
  reserve?: {
    side: 'owner' | 'friend'
    name: string
    count: number
    approved: boolean
    using?: boolean
    provider?: Provider
    choices: Provider[]
    inviteUntil: number
    expires: number
    notice?: string
    at: string
    zone: string
  }
  grants: { id: string; until: number; name: string }[]
  runs: RunSummary[]
  schedule?: { at: string; auto: boolean; enabled: boolean; notice?: string }
}
export type FolderSelection = { ticket: string; path: string }
export type Data = {
  boardId?: string
  invitations?: { id: string; teamId: string; projectId: string; link: string; until: number }[]
  boards?: { id: string; name: string }[]
  workfolders?: Record<string, { id: string; path: string }>
  fileProjects: string[]
  pipelines: PipelineState[]
  timeZone: string
  me: Person
  teams: Team[]
  revision: number
  local: boolean
  canLaunch: boolean
  onlineSkills: boolean
  offlineOnly: boolean
  lanAddress?: string
  shareOrigin?: string
}
export type Screen =
  | 'start-project'
  | 'pipeline'
  | 'task'
  | 'new-task'
  | 'revise'
  | 'note'
  | 'team'
  | 'invite'
  | 'workspace'
  | 'addTeam'
  | 'project'
  | 'addProject'
  | 'import'
  | 'experiments'
  | 'results'
  | 'plan'
  | 'online-skills'
  | 'chat-plan'
  | 'chat-preview'
  | 'files'
  | 'agent'
  | 'mcp'
  | 'settings'
  | 'activity'
  | 'search'
  | 'mine'
  | 'delete'
  | 'connect'
export type Dialog = {
  selection?: FolderSelection
  type: Screen
  taskIds?: string[]
  id?: string
  position?: Point
  source?: string
  project?: string
  action?: string
  label?: string
  args?: Record<string, unknown>
}
type Context = {
  readyProviders: string[]
  data: Data
  team: Team
  project: Project
  me: Person
  who: (id?: string | null) => Person | Agent | undefined
  choose: (teamId: string, projectId?: string) => void
  dialog: Dialog | null
  open: (type: Screen, params?: Omit<Dialog, 'type'>) => void
  close: () => void
  run: (action: string, args?: Record<string, unknown>) => Promise<any>
  toast: (message: string) => void
  fit: () => void
  watch: (runId: string) => void
  tracking?: boolean
}
export const AppContext = createContext<Context>(null!)
export const useApp = () => useContext(AppContext)
export const isAgent = (a?: Person | Agent): a is Agent => !!a && 'provider' in a
export const isBlocked = (t: Task, p: Project) =>
  t.depends.some((id) => p.tasks.find((i) => i.id === id)?.status !== 'done')
export async function request(route: string, body?: object, signal?: AbortSignal) {
  if (
    (route === 'import_project' || route === 'apply_plan') &&
    body &&
    'archive' in body &&
    body.archive instanceof Blob
  ) {
    const { archive, ...input } = body
    const form = new FormData()
    form.append('project', JSON.stringify(input))
    form.append('archive', archive, 'project.zip')
    route = 'project-files'
    body = form
  }
  const headers = { 'Accept-Language': getLanguage() }
  const r = await fetch(
    '/api/' + route,
    body instanceof FormData
      ? { method: 'POST', body, headers, signal }
      : body
        ? {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
          }
        : { headers, signal },
  )
  const json = await r.json()
  if (!r.ok)
    throw Object.assign(new Error(json.error || translate(getLanguage(), 'Couldn’t save changes')), {
      status: r.status,
    })
  return json
}
export function Avatar({
  item,
  size = 30,
  bare = false,
}: {
  item?: Person | Agent
  size?: number
  bare?: boolean
}) {
  const style = { width: size, height: size, fontSize: size * 0.4 }
  if (isAgent(item))
    return (
      <span className={'avatar model ' + item.provider + (bare ? ' bare' : '')} style={style}>
        <img src={models[item.provider]} alt="" />
      </span>
    )
  if (item?.photo)
    return <img className="avatar" style={style} src={'/people/' + item.photo + '.jpg'} alt="" />
  return (
    <span style={style} className="avatar initials">
      {item ? (
        item.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0])
          .join('')
          .toUpperCase()
      ) : (
        <UserRound size={size * 0.62} />
      )}
    </span>
  )
}
/** `blocked` tells a queued task that can start now from one still waiting on earlier steps. */
export function Badge({ status, blocked }: { status: Status; blocked?: boolean }) {
  const { tr } = useI18n()
  if (status === 'todo' && blocked !== undefined)
    return (
      <span className={'badge ' + (blocked ? 'todo' : 'ready')}>
        {blocked ? <Clock3 size={16} /> : <CirclePlay size={16} />}
        {blocked ? tr('Waiting on steps') : tr('Ready to start')}
      </span>
    )
  const Icon = { todo: CircleDashed, running: LoaderCircle, review: Eye, done: CircleCheck }[status]
  return (
    <span className={'badge ' + status}>
      <Icon size={16} />
      {tr(statuses[status])}
    </span>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
export function Modal({
  title,
  children,
  drawer = false,
  small = false,
}: {
  title: string
  children: ReactNode
  drawer?: boolean
  small?: boolean
}) {
  const { tr } = useI18n()
  const { close } = useApp()
  return (
    <div
      className={'overlay' + (drawer ? ' drawer' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section
        className={'modal' + (small ? ' small' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon" title={tr('Close')} onClick={close}>
            <X size={20} />
          </button>
        </header>
        <div className="modalbody">{children}</div>
      </section>
    </div>
  )
}
export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const tmp = document.createElement('textarea')
    tmp.value = text
    document.body.append(tmp)
    tmp.select()
    const ok = document.execCommand('copy')
    tmp.remove()
    if (!ok) throw new Error(translate(getLanguage(), 'Copy the text manually'))
  }
}
export function CopyBox({ value, label }: { value: string; label?: string }) {
  const { tr } = useI18n()
  const [ok, set] = useState(false)
  const { toast } = useApp()
  return (
    <div className="copybox">
      <code>{value}</code>
      <button
        className="secondary"
        onClick={() =>
          copy(value)
            .then(() => {
              set(true)
              setTimeout(() => set(false), 1800)
            })
            .catch((e) => toast(e.message))
        }
      >
        {ok ? <Check /> : <Copy />}
        {ok ? tr('Copied') : (label ?? tr('Copy'))}
      </button>
    </div>
  )
}
export function LastSeen({ at }: { at?: number }) {
  const { tr, time } = useI18n()
  return (
    <span className="muted inline">
      <Clock3 size={14} />
      {at ? tr('Last request ·') + ' ' + time(at) : tr('Waiting for the first request')}
    </span>
  )
}
