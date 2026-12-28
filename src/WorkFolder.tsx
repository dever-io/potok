import { useState } from 'react'
import { FolderOpen, FolderCode, X } from 'lucide-react'
import { useI18n } from './i18n'
import { request, useApp, type FolderSelection } from './model'

export function useFolderPicker(initial?: FolderSelection, editing = false) {
  const { data, project } = useApp()
  const { tr } = useI18n()
  const [saved] = useState(() => (editing ? data.workfolders?.[project.id] : undefined))
  const [choice, choose] = useState<FolderSelection | null | undefined>(initial)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const path = choice === undefined ? saved?.path : choice?.path
  const workfolder =
    choice === undefined ? undefined : { previous: saved?.id, ticket: choice?.ticket ?? null }
  async function browse() {
    wait(true)
    fail('')
    try {
      const item = await request('workfolder', { action: 'choose' })
      if (!item.canceled) choose(item)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const field = data.workfolders && (
    <div className="work-folder stack compact">
      <div className="row">
        <FolderCode size={18} />
        <strong className="spacer">{tr('Local development')}</strong>
        {path && (
          <button
            type="button"
            className="icon"
            title={tr('Disconnect folder')}
            disabled={busy}
            onClick={() => {
              choose(saved ? null : undefined)
              fail('')
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>
      <button type="button" className="secondary" onClick={browse} disabled={busy}>
        <FolderOpen size={16} />
        {busy ? tr('Choosing…') : path ? tr('Change working folder') : tr('Choose working folder')}
      </button>
      {path && <code dir="ltr">{path}</code>}
      <small>
        {path
          ? tr(
              'Use a trusted folder without secrets. Local agents can edit files and run code. Changes stay on disk after stopping or disconnecting.',
            )
          : tr('Optional. Without a folder, agents return text only.')}
      </small>
      {path && <small>{tr('Commands run offline. Prepare dependencies in advance.')}</small>}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
    </div>
  )
  return { field, busy, workfolder, selection: choice ?? undefined, path }
}

export function FolderNotice({ results = false }: { results?: boolean }) {
  const { data, project, toast } = useApp()
  const { tr } = useI18n()
  const current = data.workfolders?.[project.id]
  if (!current) return null
  return (
    <div className="work-folder stack compact">
      <strong className="inline">
        <FolderCode size={17} />
        {tr('Local development')}
      </strong>
      <code dir="ltr">{current.path}</code>
      <small>
        {results
          ? tr('Source files are in this folder. ZIP archives contain responses only.')
          : tr(
              'Agents edit files and run commands one at a time. File contents and output may go to the selected provider. Up to 12 requests per task. Review each task before starting.',
            )}
      </small>
      <button
        type="button"
        className="login"
        onClick={() =>
          request('workfolder', { action: 'show', projectId: project.id }).catch((e) => toast(e.message))
        }
      >
        <FolderOpen size={16} />
        {tr('Show in Finder')}
      </button>
    </div>
  )
}

export function CheckResult({ check }: { check?: { count: number; exit: number } }) {
  const { tr } = useI18n()
  if (!check) return null
  return (
    <small className={check.exit ? 'warning' : 'muted'}>
      {tr('Checks run · {count}. Last exit code · {exit}', check)}
    </small>
  )
}
