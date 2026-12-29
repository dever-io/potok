import { boardId, boardCode, SharedPage } from './SharedBoard'
import { FolderCode } from 'lucide-react'
import { LanguageSwitch, useI18n } from './i18n'
import { localizedWorkspace } from './localize'
import { useMemo, useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  FileArchive,
  ArrowRight,
  CheckSquare,
  ChevronsUpDown,
  ChevronDown,
  Folder,
  FolderInput,
  Files,
  GalleryVerticalEnd,
  List,
  Columns3,
  Menu,
  PenLine,
  PanelLeft,
  Play,
  CalendarClock,
  Plus,
  Search,
  ListTree,
  MessageSquare,
  Settings2,
  SlidersHorizontal,
  Workflow,
  X,
  Check,
  UserRoundPlus,
} from 'lucide-react'
import {
  AppContext,
  request,
  Avatar,
  colors,
  Empty,
  statuses,
  isBlocked,
  Badge,
  type Status,
  type Data,
  type Task,
  type Dialog,
  type Screen,
} from './model'
import Board from './Board'
import { blockLabel } from './layout.js'
import { ProjectStartButton } from './Launch'
import { ColorBoard } from './ColorBlocks'
import { LiveBoard } from './LiveBoard'
import Dialogs from './Dialogs'
import '@fontsource-variable/manrope'
import '@xyflow/react/dist/style.css'
import './style.css'
import './colorBlocks.css'

const code = new URLSearchParams(location.hash.slice(1)).get('join')
function Init() {
  const { tr, lang, system } = useI18n()
  const [data, setData] = useState<Data>()
  const workspace = useMemo(() => data && localizedWorkspace(data, lang), [data, lang])
  const [offline, setOffline] = useState(false)
  const [invite, setInvite] = useState<any>()
  const [error, fail] = useState('')
  const [name, rename] = useState('')
  useEffect(() => {
    if (code)
      request('invite/' + code)
        .then(setInvite)
        .catch((e) => fail(e.message))
    else
      request('session', {})
        .then(setData)
        .catch((e) => fail(e.message))
  }, [])
  useEffect(() => {
    if (!data?.me.id) return
    const stream = new EventSource('/api/events')
    stream.onerror = () => setOffline(true)
    stream.onopen = () => setOffline(false)
    stream.onmessage = (e) => {
      if (+e.data > data.revision)
        request('state')
          .then((d) => {
            setData((old) => (old && old.revision >= d.revision ? old : d))
            setOffline(false)
          })
          .catch(() => setOffline(true))
    }
    return () => stream.close()
  }, [data?.me.id])
  useEffect(() => {
    if (!data) document.title = 'Flockwork · ' + tr('Workspace')
  }, [data, tr])
  if (workspace)
    return (
      <>
        {offline && (
          <div className="offline" role="status">
            {tr('Lost connection to the server. Reconnecting…')}
          </div>
        )}
        <Workspace
          data={workspace}
          setData={(d) => setData((old) => (old && old.revision >= d.revision ? old : d))}
        />
      </>
    )
  return (
    <main className="intro">
      <form
        className="modal stack"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            const d = await request('session', invite.joined ? {} : { code, name })
            localStorage.setItem('team', invite.teamId)
            if (invite.projectId) localStorage.setItem(invite.teamId, invite.projectId)
            history.replaceState(null, '', '/')
            setData(d)
          } catch (e: any) {
            fail(e.message)
          }
        }}
      >
        <div className="brand">
          <img src="/potok.svg" alt="" />
          Flockwork
        </div>
        <LanguageSwitch />
        {invite && (
          <>
            <h2>{tr('Team “{team}”', { team: invite.team })}</h2>
            {!invite.me ? (
              <label>
                {tr('What’s your name?')}
                <input
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  autoFocus
                />
              </label>
            ) : (
              <span>
                {tr('Signed in as')} {invite.me.name}
              </span>
            )}
            <button className="primary">
              {invite.joined ? tr('Open') : tr('Join team')}
              <ArrowRight />
            </button>
          </>
        )}
        {error && (
          <>
            <p>{system(error)}</p>
            {code && <a href="/">{tr('Go to workspace')}</a>}
          </>
        )}
      </form>
    </main>
  )
}

function Workspace({ data, setData }: { data: Data; setData: (d: Data) => void }) {
  const { tr, system } = useI18n()
  const [group, switchGroup] = useState(localStorage.getItem('team'))
  const team = data.teams.find((t) => t.id === group) || data.teams[0]
  const [pid, switchProject] = useState(localStorage.getItem(team?.id || ''))
  const project = team?.projects.find((p) => p.id === pid) || team?.projects[0]
  const me = data.me
  const [dialog, show] = useState<Dialog | null>(null)
  const [watch, setWatch] = useState('')
  useEffect(() => {
    if (!data.canLaunch) return
    const receive = () => {
      const screen = location.hash.slice(1)
      if (screen === 'skills-demo') {
        show({ type: 'chat-plan', action: 'example' })
        history.replaceState(null, '', '/')
        return
      }
      if (screen === 'specialists') {
        show({ type: 'agent' })
        history.replaceState(null, '', '/')
        return
      }
      if (screen === 'plan-demo') {
        show({ type: 'plan', action: 'example' })
        history.replaceState(null, '', '/')
        return
      }
      if (
        screen === 'pipeline' ||
        screen === 'results' ||
        screen === 'experiments' ||
        screen === 'import' ||
        screen === 'online-skills' ||
        screen === 'chat-plan' ||
        screen === 'chat-preview' ||
        screen === 'plan'
      ) {
        show({ type: screen })
        history.replaceState(null, '', '/')
        return
      }
      const token = new URLSearchParams(location.hash.slice(1)).get('run')
      if (!token) return
      history.replaceState(null, '', '/')
      show({ type: 'pipeline', source: token, action: 'link', id: crypto.randomUUID() })
    }
    receive()
    window.addEventListener('hashchange', receive)
    return () => window.removeEventListener('hashchange', receive)
  }, [data.canLaunch])
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const [localClients, setClients] = useState<Record<string, { state: string; detail: string }>>({})
  const providers = Array.from(new Set(team?.agents.filter((a) => a.owner === me.id).map((a) => a.provider)))
    .sort()
    .join(',')
  useEffect(() => {
    if (!data.canLaunch || !providers) return
    let enabled = true
    function refresh() {
      for (const provider of providers.split(',')) {
        request('client/' + provider)
          .then((health) => {
            if (enabled) setClients((current) => ({ ...current, [provider]: health }))
          })
          .catch(() => {})
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('client-auth', refresh)
    return () => {
      enabled = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('client-auth', refresh)
    }
  }, [providers, data.canLaunch])
  const [message, setMessage] = useState('')
  const [side, setSide] = useState(innerWidth > 980)
  useEffect(() => {
    const query = window.matchMedia('(max-width:980px)')
    const update = () => setSide(!query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [view, setView] = useState<'blocks' | 'map' | 'list'>('blocks')
  const [filter, showFilter] = useState(false)
  const [status, setStatus] = useState<Status | ''>('')
  const [assigned, setAssigned] = useState('')
  const [fitKey, refit] = useState(0)
  const timer = useRef(0)
  const toast = (text: string) => {
    setMessage(text)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 3600)
  }
  function open(type: Screen, params: Omit<Dialog, 'type'> = {}) {
    setMessage('')
    show({ type, ...params })
    showFilter(false)
    if (innerWidth <= 980) setSide(false)
  }
  function close() {
    show(null)
  }
  function choose(id: string, pr?: string) {
    setWatch('')
    switchGroup(id)
    localStorage.setItem('team', id)
    if (pr) localStorage.setItem(id, pr)
    switchProject(pr || localStorage.getItem(id))
    setStatus('')
    setAssigned('')
    showFilter(false)
    close()
    if (innerWidth <= 980) setSide(false)
    refit((k) => k + 1)
  }
  async function run(action: string, args: Record<string, unknown> = {}) {
    try {
      const input = { teamId: team.id, ...args }
      const r = data.boardId
        ? await request('board/edit', { id: data.boardId, action, input })
        : await request(action, input)
      if (action === 'apply_plan') setView('blocks')
      setData(r.data)
      return r.value
    } catch (e: any) {
      toast(e.message)
      throw e
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        close()
        showFilter(false)
        if (innerWidth <= 980) setSide(false)
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        open('search')
      }
      if (
        !dialog &&
        !watch &&
        data.canLaunch &&
        !e.metaKey &&
        !e.ctrlKey &&
        e.code === 'KeyN' &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault()
        open('revise')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [dialog, watch])
  useEffect(() => {
    document.title = (project?.name || tr('Teams')) + ' · Flockwork'
  }, [project?.name, tr])
  if (!team)
    return (
      <div className="intro">
        <div className="modal stack">
          <LanguageSwitch />
          <h2>{tr('You have no teams')}</h2>
          {tr('Open a new invitation to access projects.')}
        </div>
      </div>
    )
  const who = (id?: string | null) => [...team.members, ...team.agents].find((m) => m.id === id)
  const mine = team.projects
    .flatMap((p) => p.tasks)
    .filter((t) => t.assignee === me.id && t.status !== 'done').length
  const filtered = (t: Task) => (!status || status === t.status) && (!assigned || assigned === t.assignee)
  const tasks = !status && !assigned ? project.tasks : project.tasks.filter(filtered)
  const flow = data.pipelines?.find((f) => f.projectId === project.id)
  const watched = flow?.runs.find((r) => r.id === watch)
  const running = flow?.runs.find((r) => !['done', 'stopped'].includes(r.state))
  const done = project.tasks.filter((t) => t.status === 'done').length
  const reset = () => {
    setStatus('')
    setAssigned('')
    showFilter(false)
  }
  const isFilter = !!(status || assigned)
  return (
    <AppContext.Provider
      value={{
        readyProviders: Object.keys(localClients).filter((key) => localClients[key].state === 'ready'),
        data,
        team,
        project,
        me,
        dialog,
        who,
        choose,
        open,
        close,
        toast,
        run,
        watch: setWatch,
        fit: () => refit((k) => k + 1),
      }}
    >
      <main className={'workspace ' + (side ? 'expanded' : 'collapsed')}>
        {side && <div className="scrim" onClick={() => setSide(false)} />}
        <aside>
          <div className="brand">
            <img src="/potok.svg" alt="" />
            Flockwork
            <button className="icon" title={tr('Hide menu')} onClick={() => setSide(false)}>
              <PanelLeft />
            </button>
          </div>
          <button className="switcher" onClick={() => open('workspace')}>
            <span className="studio">
              <GalleryVerticalEnd size={17} />
            </span>
            <span className="truncate">{team.name}</span>
            <ChevronsUpDown size={16} />
          </button>
          <nav>
            {data.boardId && (
              <button onClick={() => location.assign('/')}>
                <ArrowRight style={{ transform: 'rotate(180deg)' }} />
                {tr('Go to workspace')}
              </button>
            )}
            <button onClick={() => open('search')}>
              <Search />
              {tr('Search')}
              <kbd>⌘ K</kbd>
            </button>
            <button onClick={() => open('mine')}>
              <CheckSquare />
              {tr('My tasks')}
              {mine > 0 && <small>{mine}</small>}
            </button>
            {data.canLaunch && (
              <button onClick={() => open('results')}>
                <FileArchive />
                {tr('Results')}
              </button>
            )}
            <h3>
              {tr('Projects')}
              {data.canLaunch && (
                <button
                  title={tr('Import project')}
                  aria-label={tr('Import project')}
                  style={{ marginLeft: 'auto' }}
                  onClick={() => open('import')}
                >
                  <FolderInput />
                </button>
              )}
              <button title={tr('Create project')} onClick={() => open('addProject')}>
                <Plus />
              </button>
            </h3>
            {team.projects.map((p) => (
              <button
                key={p.id}
                className={p.id === project.id ? 'current' : ''}
                onClick={() => choose(team.id, p.id)}
              >
                <Folder style={{ color: colors[p.color] }} fill="currentColor" fillOpacity={0.16} />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
            <h3>
              {tr('Agents')}
              {!data.boardId && (
                <button title={tr('Add agent')} onClick={() => open('agent')}>
                  <Plus />
                </button>
              )}
            </h3>
            {team.agents.map((a) => (
              <button
                key={a.id}
                title={
                  a.name +
                  ' · ' +
                  who(a.owner)?.name +
                  ' · ' +
                  (data.canLaunch && a.owner === me.id
                    ? system(localClients[a.provider]?.detail) || tr('Checking sign-in')
                    : a.demo
                      ? tr('Demo')
                      : a.lastSeen
                        ? tr('MCP activity')
                        : a.configured
                          ? tr('Waiting for connection')
                          : tr('Not connected'))
                }
                onClick={() => open('agent', { id: a.id })}
              >
                <Avatar item={a} bare size={20} />
                <span className="truncate">{a.name}</span>
                <i
                  className={
                    'online ' +
                    ((a.lastSeen && now - a.lastSeen < 120000) ||
                    (data.canLaunch && a.owner === me.id
                      ? localClients[a.provider]?.state === 'ready'
                      : false)
                      ? 'yes'
                      : '')
                  }
                />
              </button>
            ))}
            {!data.boardId && !team.agents.length && (
              <button onClick={() => open('agent')}>
                <Plus />
                {tr('Connect an agent')}
              </button>
            )}
          </nav>
          <div className="bottom">
            <LanguageSwitch />
            <button
              className="profile"
              title={tr('Settings')}
              aria-label={tr('Settings')}
              onClick={() => open('settings')}
            >
              <Avatar item={me} size={33} />
              <span className="truncate">{me.name}</span>
              <Settings2 />
            </button>
          </div>
        </aside>
        <div className="main">
          <header className="top">
            <button className="icon toggle" title={tr('Open menu')} onClick={() => setSide(true)}>
              <Menu />
            </button>
            <button className="title" onClick={() => open('project')}>
              {data.workfolders?.[project.id] && (
                <FolderCode size={17} aria-label={tr('Local development')} />
              )}
              <span className="truncate">{project.name}</span>
              <ChevronDown size={17} />
            </button>
            {team.demo && (
              <span className="demo" title={tr('Sample workspace with demo tasks and members')}>
                {tr('Demo')}
              </span>
            )}
            <div className="spacer" />
            {data.canLaunch && !watched && (
              <button
                className="secondary flow-toggle plan-action"
                title={tr('AI planner')}
                aria-label={tr('AI planner')}
                onClick={() => open('plan')}
              >
                <ListTree />
                <span>{tr('AI planner')}</span>
              </button>
            )}
            {!watched && data.fileProjects?.includes(project.id) && (
              <button
                className="secondary flow-toggle"
                title={tr('Project files')}
                aria-label={tr('Project files')}
                onClick={() => open('files')}
              >
                <Files />
                <span>{tr('Files')}</span>
              </button>
            )}
            {data.canLaunch && (
              <button
                className={'secondary flow-toggle ' + (running?.state || '')}
                title={tr('Pipeline')}
                aria-label={tr('Pipeline')}
                onClick={() => open('pipeline', watched ? { id: watched.id } : {})}
              >
                {flow?.schedule?.enabled ? <CalendarClock /> : <Play />}
                <span>
                  {tr('Pipeline')}
                  {running
                    ? ' · ' + running.done + '/' + running.total
                    : flow?.schedule?.enabled
                      ? ' · ' + flow.schedule.at
                      : ''}
                </span>
              </button>
            )}
            {!watched && (
              <>
                <button className="faces" title={tr('Team members')} onClick={() => open('team')}>
                  {team.members.slice(0, 2).map((p) => (
                    <Avatar item={p} key={p.id} size={30} />
                  ))}
                  {team.members.length > 2 && <span>+{team.members.length - 2}</span>}
                </button>
                {!data.boardId && (
                  <button className="invite" title={tr('Invite member')} onClick={() => open('invite')}>
                    <UserRoundPlus size={17} />
                  </button>
                )}
                <span className="divider" />
                {(data.boardId || data.canLaunch) && (
                  <button
                    className={data.boardId ? 'primary new' : 'icon'}
                    title={tr('New task')}
                    aria-label={tr('New task')}
                    onClick={() => open('new-task')}
                  >
                    <Plus />
                    {data.boardId && <span>{tr('New task')}</span>}
                  </button>
                )}
                {data.canLaunch && (
                  <button
                    className="primary new"
                    aria-label={tr('Edit project')}
                    title={tr('Edit project') + ' (N)'}
                    onClick={() => open('revise')}
                  >
                    <PenLine /> <span>{tr('Edit project')}</span>
                  </button>
                )}
              </>
            )}
          </header>
          {watched ? (
            <LiveBoard key={watched.id} summary={watched} back={() => setWatch('')} />
          ) : (
            <div className={'content ' + view}>
              <div className="actions">
                <div className="panel tabs">
                  <button
                    className={view === 'blocks' ? 'on' : ''}
                    onClick={() => setView('blocks')}
                    aria-label={tr('Board')}
                  >
                    <Columns3 />
                    <span>{tr('Board')}</span>
                  </button>
                  <button
                    className={view === 'map' ? 'on' : ''}
                    onClick={() => setView('map')}
                    aria-label={tr('Connections')}
                    title={tr('Connections')}
                  >
                    <Workflow />
                    <span>{tr('Connections')}</span>
                  </button>
                  <button
                    className={view === 'list' ? 'on' : ''}
                    onClick={() => setView('list')}
                    aria-label={tr('List')}
                    title={tr('List')}
                  >
                    <List />
                    <span>{tr('List')}</span>
                  </button>
                </div>
                <button
                  className={'panel filter' + (isFilter ? ' active' : '')}
                  onClick={() => showFilter(!filter)}
                  title={tr('Filter')}
                >
                  <SlidersHorizontal />
                  <span>{tr('Filter')}</span>
                  {isFilter && <b>{+!!status + +!!assigned}</b>}
                </button>
                {filter && (
                  <>
                    <div className="outside" onClick={() => showFilter(false)} />
                    <div className="popup stack">
                      <label>
                        {tr('Status')}
                        <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                          <option value="">{tr('All statuses')}</option>
                          {Object.entries(statuses).map(([k, v]) => (
                            <option key={k} value={k}>
                              {tr(v)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {tr('Assignee')}
                        <select value={assigned} onChange={(e) => setAssigned(e.target.value)}>
                          <option value="">{tr('All assignees')}</option>
                          {[...team.members, ...team.agents].map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="row">
                        <button className="secondary" onClick={reset}>
                          {tr('Reset')}
                        </button>
                        <button className="primary" onClick={() => showFilter(false)}>
                          <Check />
                          {tr('Done')}
                        </button>
                      </div>
                    </div>
                  </>
                )}
                <div className="spacer" />
                {data.canLaunch && <ProjectStartButton />}
                <div className="counter">
                  <div
                    className="ring"
                    style={{
                      background:
                        'conic-gradient(var(--blue) ' +
                        (100 * done) / (project.tasks.length || 1) +
                        '%, var(--track) 0)',
                    }}
                  />
                  <span>
                    {done} {tr('of')} {project.tasks.length} <span>{tr('done')}</span>
                  </span>
                </div>
              </div>
              {view === 'blocks' ? (
                <ColorBoard key={project.id} tasks={tasks} isFilter={isFilter} />
              ) : view === 'map' ? (
                <Board key={project.id} tasks={tasks} fitKey={fitKey} isFilter={isFilter} />
              ) : (
                <div className="listview">
                  <div className="list-rows">
                    {tasks.map((t) => {
                      const person = who(t.assignee)
                      const after = t.depends
                        .map((id) => blockLabel(project.tasks.findIndex((d) => d.id === id)))
                        .join(', ')
                      return (
                        <button key={t.id} onClick={() => open('task', { id: t.id })}>
                          <span className="muted">{blockLabel(project.tasks.indexOf(t))}</span>
                          <strong>{t.title}</strong>
                          <span className="identity">
                            <Avatar item={person} size={24} />
                            <span className="truncate">{person?.name || tr('Unassigned')}</span>
                          </span>
                          <span className="muted">{after && tr('After {blocks}', { blocks: after })}</span>
                          <span className="comments">
                            {!!t.comments.length && (
                              <>
                                <MessageSquare size={16} />
                                {t.comments.length}
                              </>
                            )}
                          </span>
                          <Badge status={t.status} blocked={isBlocked(t, project)} />
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              {!tasks.length && (isFilter || !project.notes.length || view === 'list') && (
                <div className="blank">
                  <Empty>{isFilter ? tr('No tasks match your filters') : tr('Create your first task')}</Empty>
                  {!isFilter && data.canLaunch && (
                    <button className="primary start-plan" onClick={() => open('plan')}>
                      <ListTree /> {tr('Plan with AI')}
                    </button>
                  )}
                  {(isFilter || data.canLaunch) && (
                    <button className="secondary" onClick={() => (isFilter ? reset() : open('revise'))}>
                      {isFilter ? <X /> : <Plus />}
                      {isFilter ? tr('Clear filters') : tr('Edit project')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
      {dialog && <Dialogs key={dialog.type + dialog.id} />}
      {message && (
        <div role="status" className="toast" onClick={() => setMessage('')}>
          {message}
        </div>
      )}
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(
  boardCode || boardId ? (
    <SharedPage>{(data, setData) => <Workspace data={data} setData={setData} />}</SharedPage>
  ) : (
    <Init />
  ),
)
