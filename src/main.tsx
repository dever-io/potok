import { useState, useEffect, useRef } from 'react'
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
  Menu,
  PanelLeft,
  Play,
  CalendarClock,
  Plus,
  Search,
  Sparkles,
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
  Badge,
  type Status,
  type Data,
  type Task,
  type Dialog,
  type Screen,
} from './model'
import Board from './Board'
import { LiveBoard } from './LiveBoard'
import Dialogs from './Dialogs'
import '@fontsource-variable/manrope'
import '@xyflow/react/dist/style.css'
import './style.css'

const code = new URLSearchParams(location.hash.slice(1)).get('join')
function Init() {
  const [data, setData] = useState<Data>()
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
  if (data)
    return (
      <>
        {offline && (
          <div className="offline" role="status">
            Связь с сервером потеряна. Восстанавливаем подключение…
          </div>
        )}
        <Workspace
          data={data}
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
          Поток
        </div>
        {invite && (
          <>
            <h2>Команда «{invite.team}»</h2>
            {!invite.me ? (
              <label>
                Как вас зовут?
                <input
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  autoFocus
                />
              </label>
            ) : (
              <span>Вы вошли как {invite.me.name}</span>
            )}
            <button className="primary">
              {invite.joined ? 'Открыть' : 'Присоединиться'}
              <ArrowRight />
            </button>
          </>
        )}
        {error && (
          <>
            <p>{error}</p>
            {code && <a href="/">В рабочее пространство</a>}
          </>
        )}
      </form>
    </main>
  )
}

function Workspace({ data, setData }: { data: Data; setData: (d: Data) => void }) {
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
  const [view, setView] = useState<'map' | 'list'>('map')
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
      const r = await request(action, { teamId: team.id, ...args })
      if (action === 'apply_plan') setView('map')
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
        !e.metaKey &&
        !e.ctrlKey &&
        e.code === 'KeyN' &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault()
        open('new')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [dialog, watch])
  useEffect(() => {
    document.title = (project?.name || 'Команды') + ' · Поток'
  }, [project?.name])
  if (!team)
    return (
      <div className="intro">
        <div className="modal stack">
          <h2>У вас нет команд</h2>Откройте новое приглашение для доступа к проектам.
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
            Поток
            <button className="icon" title="Скрыть меню" onClick={() => setSide(false)}>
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
            <button onClick={() => open('search')}>
              <Search />
              Поиск<kbd>⌘ K</kbd>
            </button>
            <button onClick={() => open('mine')}>
              <CheckSquare />
              Мои задачи{mine > 0 && <small>{mine}</small>}
            </button>
            {data.canLaunch && (
              <button onClick={() => open('results')}>
                <FileArchive />
                Результаты
              </button>
            )}
            <h3>
              Проекты
              {data.canLaunch && (
                <button
                  title="Импорт проекта"
                  aria-label="Импорт проекта"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => open('import')}
                >
                  <FolderInput />
                </button>
              )}
              <button title="Создать проект" onClick={() => open('addProject')}>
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
              Агенты
              <button title="Добавить агента" onClick={() => open('agent')}>
                <Plus />
              </button>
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
                    ? localClients[a.provider]?.detail || 'Проверяем вход'
                    : a.demo
                      ? 'Демо'
                      : a.lastSeen
                        ? 'Есть обращения MCP'
                        : a.configured
                          ? 'Ожидает подключения'
                          : 'Не подключён')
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
            {!team.agents.length && (
              <button onClick={() => open('agent')}>
                <Plus />
                Подключить агента
              </button>
            )}
          </nav>
          <div className="bottom">
            <button
              className="profile"
              title="Настройки"
              aria-label="Настройки"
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
            <button className="icon toggle" title="Открыть меню" onClick={() => setSide(true)}>
              <Menu />
            </button>
            <button className="title" onClick={() => open('project')}>
              <span className="truncate">{project.name}</span>
              <ChevronDown size={17} />
            </button>
            {team.demo && (
              <span className="demo" title="Пример с демонстрационными задачами и участниками">
                Демо
              </span>
            )}
            <div className="spacer" />
            {data.canLaunch && !watched && (
              <button
                className="secondary flow-toggle plan-action"
                title="План с ИИ"
                aria-label="План с ИИ"
                onClick={() => open('plan')}
              >
                <Sparkles />
                <span>План с ИИ</span>
              </button>
            )}
            {!watched && data.fileProjects?.includes(project.id) && (
              <button
                className="secondary flow-toggle"
                title="Файлы проекта"
                aria-label="Файлы проекта"
                onClick={() => open('files')}
              >
                <Files />
                <span>Файлы</span>
              </button>
            )}
            {data.canLaunch && (
              <button
                className={'secondary flow-toggle ' + (running?.state || '')}
                title="Пайплайн"
                aria-label="Пайплайн"
                onClick={() => open('pipeline', watched ? { id: watched.id } : {})}
              >
                {flow?.schedule?.enabled ? <CalendarClock /> : <Play />}
                <span>
                  Пайплайн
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
                <button className="faces" title="Участники команды" onClick={() => open('team')}>
                  {team.members.slice(0, 2).map((p) => (
                    <Avatar item={p} key={p.id} size={30} />
                  ))}
                  {team.members.length > 2 && <span>+{team.members.length - 2}</span>}
                </button>
                <button className="invite" title="Пригласить участника" onClick={() => open('invite')}>
                  <UserRoundPlus size={17} />
                </button>
                <span className="divider" />
                <button className="primary new" title="Новая задача (N)" onClick={() => open('new')}>
                  <Plus /> <span>Новая задача</span>
                </button>
              </>
            )}
          </header>
          {watched ? (
            <LiveBoard key={watched.id} summary={watched} back={() => setWatch('')} />
          ) : (
            <div className={'content ' + view}>
              <div className="actions">
                <div className="panel tabs">
                  <button className={view === 'map' ? 'on' : ''} onClick={() => setView('map')}>
                    <Workflow />
                    Схема
                  </button>
                  <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
                    <List />
                    Список
                  </button>
                </div>
                <button
                  className={'panel filter' + (isFilter ? ' active' : '')}
                  onClick={() => showFilter(!filter)}
                  title="Фильтр"
                >
                  <SlidersHorizontal />
                  <span>Фильтр</span>
                  {isFilter && <b>{+!!status + +!!assigned}</b>}
                </button>
                {filter && (
                  <>
                    <div className="outside" onClick={() => showFilter(false)} />
                    <div className="popup stack">
                      <label>
                        Статус
                        <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                          <option value="">Все статусы</option>
                          {Object.entries(statuses).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Исполнитель
                        <select value={assigned} onChange={(e) => setAssigned(e.target.value)}>
                          <option value="">Все исполнители</option>
                          {[...team.members, ...team.agents].map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="row">
                        <button className="secondary" onClick={reset}>
                          Сбросить
                        </button>
                        <button className="primary" onClick={() => showFilter(false)}>
                          <Check />
                          Готово
                        </button>
                      </div>
                    </div>
                  </>
                )}
                <div className="spacer" />
                <div className="counter">
                  <div
                    className="ring"
                    style={{
                      background:
                        'conic-gradient(var(--blue) ' +
                        (100 * done) / (project.tasks.length || 1) +
                        '%, #dfe4ed 0)',
                    }}
                  />
                  <span>
                    {done} из {project.tasks.length} <span>готово</span>
                  </span>
                </div>
              </div>
              {view === 'map' ? (
                <Board key={project.id} tasks={tasks} fitKey={fitKey} isFilter={isFilter} />
              ) : (
                <div className="listview">
                  {tasks.map((t) => (
                    <button key={t.id} onClick={() => open('task', { id: t.id })}>
                      <Avatar item={who(t.assignee)} />
                      <strong>{t.title}</strong>
                      <span className="spacer muted">{who(t.assignee)?.name}</span>
                      <Badge status={t.status} />
                    </button>
                  ))}
                </div>
              )}
              {!tasks.length && (isFilter || !project.notes.length || view === 'list') && (
                <div className="blank">
                  <Empty>{isFilter ? 'По фильтру задач нет' : 'Создайте первую задачу проекта'}</Empty>
                  {!isFilter && data.canLaunch && (
                    <button className="primary start-plan" onClick={() => open('plan')}>
                      <Sparkles /> Составить план с ИИ
                    </button>
                  )}
                  <button className="secondary" onClick={() => (isFilter ? reset() : open('new'))}>
                    {isFilter ? <X /> : <Plus />}
                    {isFilter ? 'Сбросить фильтр' : 'Новая задача'}
                  </button>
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
createRoot(document.getElementById('root')!).render(<Init />)
