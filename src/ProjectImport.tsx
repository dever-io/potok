import { useFolderPicker } from './WorkFolder'
import type { FolderSelection } from './model'
import { useI18n } from './i18n'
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
import { ArchiveError, pack, projectCopy } from './archive'
import { hasChatPlan } from './chatDraft'
import { scanTasks } from './importTasks'

export function Experiments() {
  const { tr } = useI18n()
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
    <Modal title={tr('Five experiments')}>
      <div className="stack">
        <div className="flow-feature">
          <div className="flow-glyph">
            <Workflow size={21} />
          </div>
          <div className="stack compact">
            <h3>{tr('Workflow with saved responses')}</h3>
            <p>
              {tr(
                'Subtitles, revenue, code review, a melody and a logo. Open a card to see the task and its result.',
              )}
            </p>
          </div>
        </div>
        <p>
          {tr(
            'This sample opens in a separate team called Examples. Viewing it won’t count toward your subscription limit.',
          )}
        </p>
        <div className="info">
          <strong>{tr('To run it again')}</strong>
          <p>
            {tr(
              'Choose Pipeline → Prepare run. Review the five ChatGPT tasks. The final review step needs your input.',
            )}
          </p>
        </div>
        <button className="primary" disabled={busy} onClick={show}>
          <Workflow />
          {tr('Open workflow')}
        </button>
      </div>
    </Modal>
  )
}

type Scan = Awaited<ReturnType<typeof scanTasks>>
export function ProjectImport({ selection }: { selection?: FolderSelection }) {
  const local = useFolderPicker(selection)
  const { tr, fileSize, system } = useI18n()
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
      if (
        input === files.current &&
        list.length === 1 &&
        /\.json$/i.test(list[0].name) &&
        list[0].size <= 512 * 1024
      ) {
        const text = await list[0].text()
        if (hasChatPlan(text)) {
          open('chat-plan', { source: text, selection: local.selection })
          return
        }
      }
      const tree = input === files.current ? undefined : await projectCopy(list)
      const result = await scanTasks(tree ? tree.entries.map((e) => e.file) : list)
      setCopy(tree)
      setKeep(new Set(tree?.entries.map((e) => e.path)))
      setPreview(result)
      rename(tree?.name || result.name)
      pick(new Set(result.items.map((_, i) => i)))
    } catch (e) {
      fail(
        e instanceof ArchiveError
          ? system(e.message)
          : tr('Couldn’t read the files. Choose a different folder or an unprotected ZIP.'),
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
      const created = await run('import_project', { name, tasks, archive, workfolder: local.workfolder })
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
        selection={local.selection}
        initialName={preview ? name : ''}
        entries={preview ? kept : undefined}
        back={() => setPlanning(undefined)}
      />
    )
  return (
    <Modal title={tr('Import project')}>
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
                  <strong>{tr('Choose folder')}</strong>
                  <small>{tr('Code, documents and tasks from README and TODO files')}</small>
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
                  <strong>{tr('Open ZIP')}</strong>
                  <small>{tr('Project from GitHub or another computer')}</small>
                </span>
                <ChevronRight />
              </button>
              <input
                type="file"
                ref={zip}
                aria-label={tr('Project archive')}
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
                  <strong>{tr('Choose task files')}</strong>
                  <small>{tr('Markdown, TXT, CSV or JSON')}</small>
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
                aria-label={tr('Project folder')}
                onChange={(e) => read(e.currentTarget)}
              />
              <input
                type="file"
                ref={files}
                multiple
                aria-label={tr('Task files')}
                accept=".md,.mdx,.txt,.markdown,.csv,.json"
                onChange={(e) => read(e.currentTarget)}
              />
            </div>
            {busy && <span role="status">{tr('Looking for tasks on this Mac…')}</span>}
            <p>
              {tr(
                'Your browser scans for tasks. A private copy of the files stays on this Mac. Your team sees the tasks you select. Up to 2,000 files and 50 MB.',
              )}
            </p>
            <button className="flow-row" disabled={busy} onClick={() => setPlanning('prompt')}>
              <PenLine />
              <span className="spacer">
                <strong>{tr('Start with an idea')}</strong>
                <small>{tr('If your folder is empty, describe the project in a prompt')}</small>
              </span>
              <ChevronRight />
            </button>
            <button className="flow-row" disabled={busy} onClick={() => open('chat-plan')}>
              <Workflow />
              <span className="spacer">
                <strong>{tr('Chat plan')}</strong>
                <small>{tr('Bring in a plan with dependencies')}</small>
              </span>
              <ChevronRight />
            </button>
            <details>
              <summary>{tr('Formats and examples')}</summary>
              <p>
                {tr(
                  'In Markdown or TXT, use lines like “- [ ] Task” and “- [x] Done”. For CSV, use the headers title, description, status. For JSON, use an array of strings or objects with a title field.',
                )}
              </p>
              <button className="flow-row" disabled={busy} onClick={() => open('experiments')}>
                <Workflow />
                <span className="spacer">
                  <strong>{tr('Five experiments')}</strong>
                  <small>{tr('View a sample without using your subscription')}</small>
                </span>
                <ChevronRight />
              </button>
            </details>
          </>
        ) : (
          <>
            <div className="row">
              <span className="spacer">
                {tr('Files checked ·')} {preview.scanned}
              </span>
              <button
                className="login"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  fail('')
                }}
              >
                {tr('Choose again')}
              </button>
            </div>
            <label>
              {tr('Project name')}
              <input value={name} maxLength={90} onChange={(e) => rename(e.target.value)} />
            </label>
            {local.field}
            {local.path && copy && (
              <small>
                {tr('Import keeps a snapshot. Extract the code into the working folder yourself if needed.')}
              </small>
            )}
            {copy && (
              <details className="import-files">
                <summary>
                  {tr('Files on Mac ·')} {keep.size} {tr('of')} {copy.entries.length} ·{' '}
                  {fileSize(copy.entries.reduce((n, e) => n + (keep.has(e.path) ? e.file.size : 0), 0))}
                </summary>
                <p>
                  {tr(
                    'Select files to include. Hidden paths, common keys and dependencies are skipped. Files excluded · {count}. Changes to the original folder won’t sync.',
                    { count: copy.skipped },
                  )}
                </p>
                <button
                  type="button"
                  className="login"
                  onClick={() =>
                    setKeep(new Set(keep.size === copy.entries.length ? [] : copy.entries.map((e) => e.path)))
                  }
                >
                  {keep.size === copy.entries.length ? tr('Deselect all files') : tr('Select all files')}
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
            {duplicate && (
              <p className="warning">{tr('A project with this name already exists. Choose another name.')}</p>
            )}
            {(preview.blocked > 0 || preview.skipped > 0 || preview.limited) && (
              <p className="warning">
                {preview.blocked > 0 &&
                  tr('Tasks skipped due to length or possible secrets ·') + ' ' + preview.blocked + '. '}
                {preview.skipped > 0 &&
                  tr('Files skipped due to size, limits or format ·') + ' ' + preview.skipped + '. '}
                {preview.limited && tr('Showing the first 100 tasks.')}
              </p>
            )}
            {preview.items.length > 0 ? (
              <>
                <div className="stack compact">
                  <div className="row">
                    <strong className="spacer">
                      {tr('Selected')} {selected.size} {tr('of')} {preview.items.length}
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
                      {selected.size === preview.items.length ? tr('Deselect all') : tr('Select all')}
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
                                <Check size={13} /> {tr('Done ·')}{' '}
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
                <h3>{tr('No tasks found')}</h3>
                <p>
                  {kept?.length
                    ? tr('Plan with AI or save the project without tasks.')
                    : tr('Describe your goal to get two planning options.')}
                </p>
                {copy && (
                  <button
                    className="flow-row import-choice"
                    disabled={busy || !kept?.length}
                    onClick={() => setPlanning('analyze')}
                  >
                    <ScanText />
                    <span className="spacer">
                      <strong>{tr('Analyze project')}</strong>
                      <small>
                        {kept?.length ? tr('Select file excerpts to analyze') : tr('No files to analyze')}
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
                    <strong>{tr('Write your own prompt')}</strong>
                    <small>{tr('Two plans based on your goal, without sending files')}</small>
                  </span>
                  <ChevronRight />
                </button>
              </div>
            )}
            <p>
              {tr(
                'Team “{team}” and its agents will see the name and selected tasks. Check for secrets. Only you can access the files.',
                { team: team.name },
              )}
            </p>
            <button
              disabled={local.busy || busy || duplicate || !name.trim() || (!selected.size && !keep.size)}
              className="primary"
              onClick={save}
            >
              {busy
                ? tr('Saving…')
                : selected.size
                  ? tr('Import ·') + ' ' + selected.size
                  : tr('Save project')}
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
