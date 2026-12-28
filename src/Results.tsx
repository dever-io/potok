import { FolderNotice } from './WorkFolder'
import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Download, FileArchive, FolderLock } from 'lucide-react'
import { Modal, request, useApp } from './model'

type Entry = {
  id: string
  name: string
  task: boolean
  at: number
  size: number
  file: string
  count: number
}
export function Downloads({ runId }: { runId?: string }) {
  const { tr, time, fileSize } = useI18n()
  const { project, data } = useApp()
  const [files, set] = useState<Entry[]>([])
  const [loading, pending] = useState(true)
  const [error, fail] = useState('')
  const [filter, select] = useState('all')
  const route = 'results/' + project.id
  useEffect(() => {
    let current = true
    request(route)
      .then(({ items, failed }) => {
        if (current) {
          set(items)
          fail(failed ? tr('Some archives weren’t saved. Check the available space on your Mac.') : '')
        }
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
      .finally(() => {
        if (current) pending(false)
      })
    return () => {
      current = false
    }
  }, [route, data.revision])
  const list = files.filter((item) =>
    runId ? item.id === runId : filter === 'code' ? item.count > 0 : filter === 'runs' ? !item.task : true,
  )
  if (runId && !error && !list.length) return null
  return (
    <div className="stack compact">
      {!runId && (
        <div className="fields archive-select">
          <strong className="spacer truncate">{project.name}</strong>
          <select aria-label={tr('Show results')} value={filter} onChange={(e) => select(e.target.value)}>
            <option value="all">{tr('All results')}</option>
            <option value="code">{tr('With code files')}</option>
            <option value="runs">{tr('Pipelines')}</option>
          </select>
        </div>
      )}
      {error && <p className="warning">{error}</p>}
      <div className="artifacts">
        {list.map((f) => (
          <a
            className="flow-row"
            key={f.id + f.file}
            download
            href={'/api/' + route + '/' + f.id + '/' + f.file}
          >
            <FileArchive size={19} />
            <span className="spacer truncate">
              <strong>{runId ? tr('Download result') : f.name}</strong>
              <small>
                {f.task ? tr('Task') : tr('Run')} · {time(f.at)} · {fileSize(f.size)}
                {f.count > 0 ? ' ' + tr('· Code files') + ' ' + f.count : ''}
              </small>
            </span>
            <Download size={17} />
            ZIP
          </a>
        ))}
        {!list.length && !loading && !error && (
          <p className="info">{tr('Saved responses and files will appear here.')}</p>
        )}
      </div>
    </div>
  )
}
export function Results() {
  const { tr } = useI18n()
  return (
    <Modal title={tr('Project results')}>
      <div className="stack">
        <div className="flow-feature">
          <div className="flow-glyph">
            <FolderLock size={20} />
          </div>
          <div className="stack compact">
            <h3>{tr('Saved automatically on this Mac')}</h3>
            <p>
              {tr(
                'ZIP archives contain full responses and separate files from Markdown code blocks. Download the version you need before deleting a task or run.',
              )}
            </p>
          </div>
        </div>
        <FolderNotice results />
        <Downloads />
        <small>
          {tr(
            'Archives are stored locally without additional encryption. Review downloaded code before running it.',
          )}
        </small>
      </div>
    </Modal>
  )
}
