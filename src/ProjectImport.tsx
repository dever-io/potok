import { useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  FileText,
  FolderOpen,
  FileArchive,
  Workflow,
  PenLine,
  ScanText,
} from 'lucide-react'
import { Planner } from './Planner'
import { Modal, useApp } from './model'
import { pack, projectCopy } from './archive'
import { fileSize } from './ProjectFiles'
import { scanTasks } from './importTasks'

export function Experiments() {
  const { run, choose } = useApp()
  const [busy, setBusy] = useState(false)
  async function show() {
    setBusy(true)
    try {
      const ids = await run('open_experiments')
      choose(ids.teamId, ids.projectId)
    } catch {
      setBusy(false)
    }
  }
  return (
    <Modal title="Пять экспериментов">
      <div className="stack">
        <div className="flow-feature">
          <div className="flow-glyph">
            <Workflow size={21} />
          </div>
          <div className="stack compact">
            <h3>Схема с готовыми ответами</h3>
            <p>
              Субтитры, расчёт выручки, проверка кода, мелодия и эмблема. Откройте карточку, чтобы посмотреть
              задание и результат.
            </p>
          </div>
        </div>
        <p>Пример откроется в отдельной команде «Примеры». Просмотр не расходует лимит подписки.</p>
        <div className="info">
          <strong>Чтобы повторить запуск</strong>
          <p>
            Нажмите «Пайплайн» → «Подготовить запуск». Проверьте пять заданий для ChatGPT. Последний шаг
            «Приёмка» ждёт вашего ответа.
          </p>
        </div>
        <button className="primary" disabled={busy} onClick={show}>
          <Workflow />
          Открыть схему
        </button>
      </div>
    </Modal>
  )
}

type Scan = Awaited<ReturnType<typeof scanTasks>>
export function ProjectImport() {
  const { open, run, choose, team } = useApp()
  const zip = useRef<HTMLInputElement>(null)
  const [copy, setCopy] = useState<Awaited<ReturnType<typeof projectCopy>>>()
  const [keep, setKeep] = useState(new Set<string>())
  const [planning, setPlanning] = useState<'analyze' | 'prompt'>()
  const kept = useMemo(() => copy?.entries.filter((e) => keep.has(e.path)), [copy, keep])
  const folder = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<Scan>()
  const [name, rename] = useState('')
  const [selected, pick] = useState(new Set<number>())
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function read(input: HTMLInputElement) {
    if (!input.files?.length) {
      if (input === folder.current) setPlanning('prompt')
      return
    }
    const list = Array.from(input.files)
    input.value = ''
    wait(true)
    fail('')
    try {
      const tree = input === files.current ? undefined : await projectCopy(list)
      const result = await scanTasks(tree ? tree.entries.map((e) => e.file) : list)
      setCopy(tree)
      setKeep(new Set(tree?.entries.map((e) => e.path)))
      setPreview(result)
      rename(tree?.name || result.name)
      pick(new Set(result.items.map((_, i) => i)))
    } catch (e) {
      fail(
        e instanceof Error && /[А-Яа-я]/.test(e.message)
          ? e.message
          : 'Не удалось прочитать файлы. Выберите другую папку или ZIP без пароля.',
      )
    } finally {
      wait(false)
    }
  }
  const duplicate = team.projects.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  async function save() {
    if (!preview || (!selected.size && !keep.size) || busy || duplicate) return
    wait(true)
    fail('')
    try {
      const tasks = preview.items
        .filter((_, i) => selected.has(i))
        .map(({ title, description, done }) => ({ title, description, done }))
      const archive = kept?.length ? await pack(kept) : undefined
      const created = await run('import_project', { name, tasks, archive })
      choose(team.id, created.id)
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  if (planning)
    return (
      <Planner
        initial={planning}
        initialName={preview ? name : ''}
        entries={preview ? kept : undefined}
        back={() => setPlanning(undefined)}
      />
    )
  return (
    <Modal title="Импорт проекта">
      <div className="stack project-import">
        {!preview ? (
          <>
            <div className="stack compact">
              <button
                type="button"
                className="flow-row import-choice"
                disabled={busy}
                onClick={() => folder.current?.click()}
              >
                <FolderOpen />
                <span className="spacer">
                  <strong>Выбрать папку</strong>
                  <small>Код, документы и задачи из README и TODO</small>
                </span>
                <ChevronRight />
              </button>
              <button
                type="button"
                className="flow-row import-choice"
                disabled={busy}
                onClick={() => zip.current?.click()}
              >
                <FileArchive />
                <span className="spacer">
                  <strong>Открыть ZIP</strong>
                  <small>Проект из GitHub или с другого компьютера</small>
                </span>
                <ChevronRight />
              </button>
              <input
                type="file"
                ref={zip}
                aria-label="Архив проекта"
                accept=".zip"
                onChange={(e) => read(e.currentTarget)}
              />
              <button
                type="button"
                className="flow-row import-choice"
                disabled={busy}
                onClick={() => files.current?.click()}
              >
                <FileText />
                <span className="spacer">
                  <strong>Выбрать файлы задач</strong>
                  <small>Markdown, TXT, CSV или JSON</small>
                </span>
                <ChevronRight />
              </button>
              <input
                type="file"
                ref={(node) => {
                  folder.current = node
                  node?.setAttribute('webkitdirectory', '')
                }}
                multiple
                aria-label="Папка проекта"
                onChange={(e) => read(e.currentTarget)}
              />
              <input
                type="file"
                ref={files}
                multiple
                aria-label="Файлы задач"
                accept=".md,.mdx,.txt,.markdown,.csv,.json"
                onChange={(e) => read(e.currentTarget)}
              />
            </div>
            {busy && <span role="status">Ищем задачи на этом Mac…</span>}
            <p>
              Поиск задач идёт в браузере. Личная копия файлов останется на этом Mac. Команда увидит выбранные
              задачи. До 2 000 файлов и 50 МБ.
            </p>
            <button className="flow-row" disabled={busy} onClick={() => setPlanning('prompt')}>
              <PenLine />
              <span className="spacer">
                <strong>Начать с идеи</strong>
                <small>Если папка пустая, опишите проект одним запросом</small>
              </span>
              <ChevronRight />
            </button>
            <details>
              <summary>Форматы и примеры</summary>
              <p>
                В Markdown или TXT используйте строки «- [ ] Задача» и «- [x] Готово». В CSV укажите заголовки
                title, description, status. В JSON подойдёт массив строк или объектов с полем title.
              </p>
              <button className="flow-row" disabled={busy} onClick={() => open('experiments')}>
                <Workflow />
                <span className="spacer">
                  <strong>Пять экспериментов</strong>
                  <small>Посмотреть готовый пример без расходов</small>
                </span>
                <ChevronRight />
              </button>
            </details>
          </>
        ) : (
          <>
            <div className="row">
              <span className="spacer">Проверено файлов · {preview.scanned}</span>
              <button
                className="login"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  fail('')
                }}
              >
                Выбрать заново
              </button>
            </div>
            <label>
              Название проекта
              <input value={name} maxLength={90} onChange={(e) => rename(e.target.value)} />
            </label>
            {copy && (
              <details className="import-files">
                <summary>
                  Файлы на Mac · {keep.size} из {copy.entries.length} ·{' '}
                  {fileSize(copy.entries.reduce((n, e) => n + (keep.has(e.path) ? e.file.size : 0), 0))}
                </summary>
                <p>
                  Включите нужные файлы. Скрытые пути, типовые ключи и зависимости пропускаются. Исключено при
                  отборе · {copy.skipped}. Изменения в исходной папке не синхронизируются.
                </p>
                <button
                  type="button"
                  className="login"
                  onClick={() =>
                    setKeep(new Set(keep.size === copy.entries.length ? [] : copy.entries.map((e) => e.path)))
                  }
                >
                  {keep.size === copy.entries.length ? 'Убрать все файлы' : 'Выбрать все файлы'}
                </button>
                <div className="import-list">
                  {copy.entries.map(({ path, file }) => (
                    <label key={path}>
                      <input
                        type="checkbox"
                        checked={keep.has(path)}
                        onChange={(e) => {
                          const next = new Set(keep)
                          if (e.target.checked) next.add(path)
                          else next.delete(path)
                          setKeep(next)
                        }}
                      />
                      <span>{path}</span>
                      <small>{fileSize(file.size)}</small>
                    </label>
                  ))}
                </div>
              </details>
            )}
            {duplicate && <p className="warning">Такой проект уже есть. Укажите другое название.</p>}
            {(preview.blocked > 0 || preview.skipped > 0 || preview.limited) && (
              <p className="warning">
                {preview.blocked > 0 &&
                  'Исключено из задач из-за длины или возможных секретов · ' + preview.blocked + '. '}
                {preview.skipped > 0 &&
                  'Не прочитано файлов из-за размера, лимита или формата · ' + preview.skipped + '. '}
                {preview.limited && 'Показаны первые 100 задач.'}
              </p>
            )}
            {preview.items.length > 0 ? (
              <>
                <div className="stack compact">
                  <div className="row">
                    <strong className="spacer">
                      Выбрано {selected.size} из {preview.items.length}
                    </strong>
                    <button
                      className="login"
                      onClick={() =>
                        pick(
                          new Set(
                            selected.size === preview.items.length ? [] : preview.items.map((_, i) => i),
                          ),
                        )
                      }
                    >
                      {selected.size === preview.items.length ? 'Снять все' : 'Выбрать все'}
                    </button>
                  </div>
                  <div className="import-list">
                    {preview.items.map((item, i) => (
                      <label key={i}>
                        <input
                          type="checkbox"
                          checked={selected.has(i)}
                          onChange={(e) => {
                            const next = new Set(selected)
                            if (e.target.checked) next.add(i)
                            else next.delete(i)
                            pick(next)
                          }}
                        />
                        <span>
                          <strong>{item.title}</strong>
                          {item.description && <span className="import-description">{item.description}</span>}
                          <small>
                            {item.done && (
                              <>
                                <Check size={13} /> Готово ·{' '}
                              </>
                            )}
                            {item.source}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="stack compact">
                <h3>Задачи не найдены</h3>
                <p>
                  {kept?.length
                    ? 'Составьте план с ИИ или сохраните проект без задач.'
                    : 'Опишите цель, чтобы получить два варианта плана.'}
                </p>
                {copy && (
                  <button
                    className="flow-row import-choice"
                    disabled={busy || !kept?.length}
                    onClick={() => setPlanning('analyze')}
                  >
                    <ScanText />
                    <span className="spacer">
                      <strong>Проанализировать проект</strong>
                      <small>
                        {kept?.length ? 'Выберите фрагменты файлов для анализа' : 'Нет файлов для анализа'}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                )}
                <button
                  className="flow-row import-choice"
                  disabled={busy}
                  onClick={() => setPlanning('prompt')}
                >
                  <PenLine />
                  <span className="spacer">
                    <strong>Написать свой промпт</strong>
                    <small>Два варианта плана по вашей цели, без отправки файлов</small>
                  </span>
                  <ChevronRight />
                </button>
              </div>
            )}
            <p>
              Команда «{team.name}» и её агенты увидят название и отмеченные задачи. Проверьте их на секреты.
              Доступ к файлам останется у вас.
            </p>
            <button
              disabled={busy || duplicate || !name.trim() || (!selected.size && !keep.size)}
              className="primary"
              onClick={save}
            >
              {busy ? 'Сохраняем…' : selected.size ? 'Импортировать · ' + selected.size : 'Сохранить проект'}
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
