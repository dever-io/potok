import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, FileText, LoaderCircle, PenLine, ScanText, Sparkles } from 'lucide-react'
import { ClientInfo, useClient } from './Launch'
import { Modal, models, request, useApp, type Provider } from './model'
import { PlanReview, type PlannedTask, type Variant } from './PlanReview'
import { pack, unpack } from './archive'
import examplePlan from './planExample.json'
import { excerpts, privateText } from './planContext'

type Mode = 'analyze' | 'prompt'
type Entry = { path: string; file: File }
type Props = {
  initial?: Mode
  entries?: Entry[]
  initialName?: string
  back?: () => void
  newProject?: boolean
  example?: boolean
}
type Proposal = {
  name: string
  tasks: { title: string; description: string; depends: number[]; role: string }[]
}

function Progress({ cancel, provider }: { cancel: () => void; provider: Provider }) {
  const [seconds, set] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => set((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="stack plan-progress" role="status">
      <LoaderCircle className="spin" size={24} />
      <h3>
        {provider} составляет два варианта · {seconds} с
      </h3>
      <p>Когда план будет готов, вы сможете изменить задачи и связи.</p>
      <button type="button" className="secondary" onClick={cancel}>
        Остановить
      </button>
    </div>
  )
}
export function Planner({
  initial = 'prompt',
  entries,
  initialName = '',
  back,
  newProject = false,
  example = false,
}: Props) {
  const { project, team, me, choose, run, data, toast, open } = useApp()
  const agents = team.agents.filter((a) => a.owner === me.id)
  const [create, setCreate] = useState(newProject || !!back || example)
  const [name, rename] = useState(() => {
    if (!example) return initialName
    const base = 'Вечер наблюдений за Луной'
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
  const roles = Array.from(new Set(agents.map((a) => a.provider)))
  const existing = project.tasks
    .slice(0, 30)
    .map((t) => t.title)
    .filter((t) => !privateText(t))
  const files = analyze
    ? (parts || []).filter((f) => !excluded.has(f.path)).map(({ path, text }) => ({ path, text }))
    : []
  const duplicate = create && team.projects.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  const ready =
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
        enabled: true,
        assignee: offer ? agents.find((a) => a.provider === role)?.id || me.id : '',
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
          ? 'Запрос остановлен. Уже отправленная часть может расходовать лимит.'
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
      const numbers = new Map<number, number>()
      const plan = rows.flatMap((r, i) => {
        if (!r.enabled) return []
        numbers.set(i + 1, numbers.size + 1)
        return [
          {
            title: r.title.trim(),
            description: r.description.trim(),
            assignee: r.assignee || null,
            depends: r.depends.filter((d) => numbers.has(d)).map((d) => numbers.get(d)!),
          },
        ]
      })
      const archive = entries?.length ? await pack(entries) : undefined
      const saved = await run('apply_plan', {
        ...(create ? { name } : { projectId: project.id }),
        plan,
        archive,
      })
      choose(team.id, saved.id)
      toast('Добавлено задач · ' + plan.length)
    } catch (e) {
      fail((e as Error).message)
      busy(false)
    }
  }
  const target = create ? name : project.name
  return (
    <Modal title={review ? (sample ? 'Пример плана · Вечер наблюдений' : 'Проверьте план') : 'План с ИИ'}>
      <div className="stack planner">
        {working ? (
          <Progress provider={provider} cancel={() => call.current?.abort()} />
        ) : review ? (
          <PlanReview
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
            {back ? (
              <button className="login plan-back" onClick={back}>
                <ArrowLeft size={15} />К импорту
              </button>
            ) : (
              <label>
                Куда добавить задачи
                <select
                  value={create ? 'new' : 'current'}
                  onChange={(e) => {
                    setCreate(e.target.value === 'new')
                    changeMode('prompt')
                    setVariants([])
                  }}
                >
                  <option value="current">Текущий проект · {project.name}</option>
                  <option value="new">Новый проект</option>
                </select>
              </label>
            )}
            {create && (
              <label>
                Название проекта
                <input
                  value={name}
                  maxLength={90}
                  placeholder="Мой проект"
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
            )}
            {duplicate && <p className="warning">Такое название уже есть в команде. Укажите другое.</p>}
            {canAnalyze && (
              <div className="plan-tabs">
                <button type="button" aria-pressed={analyze} onClick={() => changeMode('analyze')}>
                  <ScanText size={16} />
                  По файлам
                </button>
                <button type="button" aria-pressed={!analyze} onClick={() => changeMode('prompt')}>
                  <PenLine size={16} />
                  Свой запрос
                </button>
              </div>
            )}
            <label>
              {analyze ? 'Цель анализа (необязательно)' : 'Что нужно сделать?'}
              <textarea
                autoFocus={!analyze}
                rows={analyze ? 2 : 4}
                maxLength={3500}
                placeholder={
                  analyze
                    ? 'Например, что осталось до первой версии?'
                    : 'Например, запустить сайт кофейни за неделю. Нужны меню, форма заказа и проверка на телефоне.'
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
                Посмотреть пример без расхода подписки
                <ChevronRight size={14} />
              </button>
            )}
            {privateText(goal) && (
              <p className="warning">В запросе возможен секрет. Уберите его перед отправкой.</p>
            )}
            {analyze &&
              (!parts ? (
                <p>Готовим фрагменты на Mac…</p>
              ) : !parts.length ? (
                <div className="info stack compact">
                  <p>
                    Подходящих фрагментов нет. Файлы могут быть двоичными, большими или содержать секреты.
                  </p>
                  <button className="secondary" onClick={() => changeMode('prompt')}>
                    Описать цель
                  </button>
                </div>
              ) : (
                <div className="stack compact">
                  <strong>
                    Фрагменты для {provider} · {files.length} из {parts.length}
                  </strong>
                  <div className="plan-excerpts">
                    {parts.map((f) => (
                      <div className="plan-source" key={f.path}>
                        <label className="run-option">
                          <input
                            type="checkbox"
                            aria-label={'Отправить ' + f.path}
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
                              {f.text.length} зн.{f.truncated ? ' · начало' : ''}
                            </small>
                          </summary>
                          <pre>{f.text}</pre>
                        </details>
                      </div>
                    ))}
                  </div>
                  <small>
                    Откройте строки и проверьте текст на секреты. Агент получит пути и текст только отмеченных
                    фрагментов.
                  </small>
                </div>
              ))}
            {!create && existing.length > 0 && (
              <div className="stack compact">
                <label className="run-option">
                  <input type="checkbox" checked={include} onChange={(e) => useExisting(e.target.checked)} />
                  Учесть названия задач на доске · {existing.length}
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
                Агент для планирования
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
                Предложить исполнителей
              </label>
              <small>
                {offer
                  ? roles.length
                    ? 'Для распределения передадим типы ваших агентов · ' + roles.join(', ')
                    : 'В команде нет ваших агентов. Задачи будут предложены вам.'
                  : 'Карточки будут без исполнителей.'}
              </small>
            </div>
            <div className="stack compact plan-actions">
              {error && (
                <p className="warning" role="alert">
                  {error}
                </p>
              )}
              <p>
                {analyze ? 'Отмеченные фрагменты' : 'Без файлов'} · 1 запрос по подписке {provider} · 2
                варианта
              </p>
              {variants.length > 0 && <small>Новый ответ заменит оба черновика и ваши правки.</small>}
              <button className="primary" disabled={!ready} onClick={generate}>
                <Sparkles />
                {variants.length ? 'Составить заново' : 'Составить план'}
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
                  Вернуться к вариантам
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
