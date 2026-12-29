import { useFolderPicker } from './WorkFolder'
import type { FolderSelection } from './model'
import { selectedSteps } from './chatDraft'
import { planningRole, proposedAssignee, specialties } from './specialties'
import { useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, FileText, LoaderCircle, PenLine, ScanText, ListTree } from 'lucide-react'
import { ClientInfo, useClient } from './Launch'
import { Modal, models, request, useApp, type Provider, type Skill } from './model'
import { usePlanSaved, PlanReview, type PlannedTask, type Variant } from './PlanReview'
import { pack, unpack } from './archive'
import englishPlan from './planExample.json'
import russianPlan from './planExample.ru.json'
import { excerpts, privateText } from './planContext'

type Mode = 'analyze' | 'prompt'
type Entry = { path: string; file: File }
type Props = {
  selection?: FolderSelection
  initial?: Mode
  entries?: Entry[]
  initialName?: string
  back?: () => void
  newProject?: boolean
  example?: boolean
}
type Proposal = {
  name: string
  tasks: { title: string; description: string; depends: number[]; role: string; skill?: Skill }[]
}

function Progress({ cancel, provider }: { cancel: () => void; provider: Provider }) {
  const { tr } = useI18n()
  const [seconds, set] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => set((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="stack plan-progress" role="status">
      <LoaderCircle className="spin" size={24} />
      <h3>
        {provider} {tr('is preparing two options ·')} {seconds} {tr('s')}
      </h3>
      <p>{tr('You can request changes to the entire plan before saving.')}</p>
      <button type="button" className="secondary" onClick={cancel}>
        {tr('Stop')}
      </button>
    </div>
  )
}
export function Planner({
  selection,
  initial = 'prompt',
  entries,
  initialName = '',
  back,
  newProject = false,
  example = false,
}: Props) {
  const { tr, lang } = useI18n()
  const planSaved = usePlanSaved()
  const examplePlan = lang === 'ru' ? russianPlan : englishPlan
  const { project, team, me, run, data, open, readyProviders } = useApp()
  const agents = team.agents.filter((a) => a.owner === me.id)
  const folder = useFolderPicker(selection)
  const [create, setCreate] = useState(newProject || !!back || example)
  const [name, rename] = useState(() => {
    if (!example) return initialName
    const base = tr('Moonwatching night')
    let title = base,
      number = 1
    while (team.projects.some((p) => p.name.toLowerCase() === title.toLowerCase()))
      title = base + ' · ' + ++number
    return title
  })
  const [mode, modeSet] = useState<Mode>(initial)
  const [goal, write] = useState(example ? examplePlan.goal : '')
  const [provider, select] = useState<Provider>('ChatGPT')
  const [offer, auto] = useState(true)
  const [include, useExisting] = useState(false)
  const [parts, setParts] = useState<Awaited<ReturnType<typeof excerpts>>>()
  const [excluded, exclude] = useState(new Set<string>())
  const [variants, setVariants] = useState<Variant[]>(() => (example ? drafts(examplePlan.variants) : []))
  const [review, showReview] = useState(example)
  const [variant, pick] = useState(0)
  const [sample, setSample] = useState(example)
  const client = useClient(review ? undefined : provider)
  const [working, start] = useState(false)
  const [saving, busy] = useState(false)
  const [error, fail] = useState('')
  const call = useRef<AbortController | null>(null)
  const analyze = mode === 'analyze'
  const canAnalyze = back ? !!entries?.length : !create && data.fileProjects?.includes(project.id)
  const available = agents.filter((a) => readyProviders.includes(a.provider) || a.configured)
  const roles = Array.from(new Set((available.length ? available : agents).map(planningRole)))
  const existing = project.tasks
    .slice(0, 30)
    .map((t) => t.title)
    .filter((t) => !privateText(t))
  const files = analyze
    ? (parts || []).filter((f) => !excluded.has(f.path)).map(({ path, text }) => ({ path, text }))
    : []
  const duplicate = create && team.projects.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  const ready =
    !folder.busy &&
    client.status?.state === 'ready' &&
    (!create || (!!name.trim() && !duplicate)) &&
    (analyze ? files.length > 0 : !!goal.trim()) &&
    !privateText(goal)
  useEffect(() => () => call.current?.abort(), [])
  useEffect(() => {
    if (!analyze || parts) return
    let current = true
    async function read() {
      let list = entries
      if (!list) {
        const response = await fetch('/api/project-files/' + project.id)
        if (!response.ok) throw Error()
        const { data } = unpack(new Uint8Array(await response.arrayBuffer()))
        list = Object.entries(data).map(([path, bytes]) => ({ path, file: new File([bytes], path) }))
      }
      const files = await excerpts(list)
      if (current) setParts(files)
    }
    read().catch(() => {
      if (current) setParts([])
    })
    return () => {
      current = false
    }
  }, [analyze, entries, parts, project.id])
  function changeMode(next: Mode) {
    modeSet(next)
    fail('')
  }
  function drafts(proposals: Proposal[]) {
    return proposals.map((v) => ({
      name: v.name,
      tasks: v.tasks.map(({ role, ...item }) => ({
        ...item,
        skill: item.skill || (role.split('/')[1] as Skill | undefined),
        enabled: true,
        assignee: offer ? proposedAssignee(agents, role, me.id) : '',
      })),
    }))
  }
  async function generate() {
    if (call.current || !ready) return
    const controller = new AbortController()
    call.current = controller
    start(true)
    fail('')
    try {
      const result: { variants: Proposal[] } = await request(
        'plan',
        {
          confirmed: true,
          ...((create ? folder.path : data.workfolders?.[project.id]) && { development: true }),
          mode,
          goal,
          provider,
          roles: offer ? roles : [],
          files,
          existing: !create && include ? existing : [],
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      setVariants(drafts(result.variants))
      pick(0)
      setSample(false)
      showReview(true)
    } catch (e) {
      fail(
        controller.signal.aborted
          ? tr('Request stopped. Anything already sent may count toward your limit.')
          : (e as Error).message,
      )
    } finally {
      call.current = null
      start(false)
    }
  }
  async function save(rows: PlannedTask[]) {
    if (saving) return
    fail('')
    busy(true)
    try {
      const plan = selectedSteps(rows)
      const archive = entries?.length ? await pack(entries) : undefined
      const saved = await run('apply_plan', {
        ...(create ? { name, workfolder: folder.workfolder } : { projectId: project.id }),
        plan,
        archive,
      })
      planSaved(saved, plan)
    } catch (e) {
      fail((e as Error).message)
      busy(false)
    }
  }
  const target = create ? name : project.name
  return (
    <Modal
      title={
        review ? (sample ? tr('Sample plan · Moonwatching night') : tr('Review your plan')) : tr('AI planner')
      }
    >
      <div className="stack planner">
        {working ? (
          <Progress provider={provider} cancel={() => call.current?.abort()} />
        ) : review ? (
          <PlanReview
            provider={provider}
            variants={variants}
            variant={variant}
            pick={pick}
            update={setVariants}
            target={target}
            saving={saving}
            save={save}
            back={() => {
              showReview(false)
              fail('')
            }}
          />
        ) : (
          <>
            {!back && !goal && !variants.length && !analyze && !create && (
              <button className="login plan-back" onClick={() => open('chat-plan')}>
                {tr('Open a plan from chat')} <ChevronRight size={14} />
              </button>
            )}
            {back ? (
              <button className="login plan-back" onClick={back}>
                <ArrowLeft size={15} />
                {tr('Back to import')}
              </button>
            ) : (
              <label>
                {tr('Where to add tasks')}
                <select
                  value={create ? 'new' : 'current'}
                  onChange={(e) => {
                    setCreate(e.target.value === 'new')
                    changeMode('prompt')
                    setVariants([])
                  }}
                >
                  <option value="current">
                    {tr('Current project ·')} {project.name}
                  </option>
                  <option value="new">{tr('New project')}</option>
                </select>
              </label>
            )}
            {create && (
              <label>
                {tr('Project name')}
                <input
                  value={name}
                  maxLength={90}
                  placeholder={tr('My project')}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
            )}
            {create && folder.field}
            {duplicate && (
              <p className="warning">
                {tr('Your team already has a project with this name. Choose another.')}
              </p>
            )}
            {canAnalyze && (
              <div className="plan-tabs">
                <button type="button" aria-pressed={analyze} onClick={() => changeMode('analyze')}>
                  <ScanText size={16} />
                  {tr('From files')}
                </button>
                <button type="button" aria-pressed={!analyze} onClick={() => changeMode('prompt')}>
                  <PenLine size={16} />
                  {tr('Custom prompt')}
                </button>
              </div>
            )}
            <label>
              {analyze ? tr('Analysis goal (optional)') : tr('What needs to be done?')}
              <textarea
                autoFocus={!analyze}
                rows={analyze ? 2 : 4}
                maxLength={3500}
                placeholder={
                  analyze
                    ? tr('For example, what’s left to do before the first release?')
                    : tr(
                        'For example, launch a coffee shop website in a week. Include a menu, an order form and mobile testing.',
                      )
                }
                value={goal}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            {!back && !create && !analyze && !variants.length && !goal && (
              <button
                type="button"
                className="login plan-back"
                onClick={() => open('plan', { action: 'example' })}
              >
                {tr('Preview an example without using your subscription')}
                <ChevronRight size={14} />
              </button>
            )}
            {privateText(goal) && (
              <p className="warning">{tr('Your prompt may contain a secret. Remove it before sending.')}</p>
            )}
            {analyze &&
              (!parts ? (
                <p>{tr('Preparing excerpts on your Mac…')}</p>
              ) : !parts.length ? (
                <div className="info stack compact">
                  <p>{tr('No suitable excerpts. Files may be binary, too large or contain secrets.')}</p>
                  <button className="secondary" onClick={() => changeMode('prompt')}>
                    {tr('Describe your goal')}
                  </button>
                </div>
              ) : (
                <div className="stack compact">
                  <strong>
                    {tr('Excerpts for')} {provider} · {files.length} {tr('of')} {parts.length}
                  </strong>
                  <div className="plan-excerpts">
                    {parts.map((f) => (
                      <div className="plan-source" key={f.path}>
                        <label className="run-option">
                          <input
                            type="checkbox"
                            aria-label={tr('Send') + ' ' + f.path}
                            checked={!excluded.has(f.path)}
                            onChange={(e) => {
                              const update = new Set(excluded)
                              if (e.target.checked) update.delete(f.path)
                              else update.add(f.path)
                              exclude(update)
                            }}
                          />
                        </label>
                        <details>
                          <summary>
                            <FileText size={14} />
                            <span>{f.path}</span>
                            <small>
                              {f.text.length} {tr('chars')}
                              {f.truncated ? ' ' + tr('· beginning') : ''}
                            </small>
                          </summary>
                          <pre>{f.text}</pre>
                        </details>
                      </div>
                    ))}
                  </div>
                  <small>
                    {tr(
                      'Expand each row to check for secrets. The agent receives paths and text only for selected excerpts.',
                    )}
                  </small>
                </div>
              ))}
            {!create && existing.length > 0 && (
              <div className="stack compact">
                <label className="run-option">
                  <input type="checkbox" checked={include} onChange={(e) => useExisting(e.target.checked)} />
                  {tr('Include task titles from the board ·')} {existing.length}
                </label>
                {include && (
                  <div className="plan-excerpts">
                    {existing.map((t, i) => (
                      <div className="plan-source" key={i}>
                        {t}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="stack compact plan-client">
              <label>
                {tr('Planning agent')}
                <select value={provider} onChange={(e) => select(e.target.value as Provider)}>
                  {Object.keys(models).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <div className="launch-box">
                <ClientInfo key={provider} provider={provider} client={client} />
              </div>
              <label className="run-option">
                <input type="checkbox" checked={offer} onChange={(e) => auto(e.target.checked)} />
                {tr('Suggest assignees')}
              </label>
              <small>
                {offer
                  ? roles.length
                    ? tr('We’ll share these agent types for assignment ·') +
                      ' ' +
                      roles
                        .map((role) => {
                          const a = agents.find((a) => planningRole(a) === role)!
                          return a.specialty
                            ? a.provider + ' · ' + specialties[a.specialty][lang][0]
                            : a.provider
                        })
                        .join(', ')
                    : tr('You have no agents on this team. Tasks will be assigned to you by default.')
                  : tr('Tasks will be unassigned.')}
              </small>
            </div>
            <div className="stack compact plan-actions">
              {error && (
                <p className="warning" role="alert">
                  {error}
                </p>
              )}
              <p>
                {analyze ? tr('Selected excerpts') : tr('No files')} {tr('· 1 subscription request')}{' '}
                {provider} {tr('· 2 options')}
              </p>
              {variants.length > 0 && (
                <small>{tr('A new response will replace both drafts and your edits.')}</small>
              )}
              <button className="primary" disabled={!ready} onClick={generate}>
                <ListTree />
                {variants.length ? tr('Regenerate') : tr('Create plan')}
              </button>
              {variants.length > 0 && (
                <button
                  className="secondary"
                  disabled={create && (duplicate || !name.trim())}
                  onClick={() => {
                    fail('')
                    showReview(true)
                  }}
                >
                  {tr('Back to options')}
                  <ChevronRight />
                </button>
              )}
            </div>
          </>
        )}
        {review && error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
