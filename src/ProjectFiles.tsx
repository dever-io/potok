import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Download, FileCode2, Folder, LockKeyhole } from 'lucide-react'
import { Modal, useApp } from './model'
import { unpack } from './archive'

export function ProjectFiles() {
  const { tr, fileSize } = useI18n()
  const { project } = useApp()
  const url = '/api/project-files/' + project.id
  const [files, setFiles] = useState<Record<string, Uint8Array>>({})
  const [error, fail] = useState('')
  const [active, select] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const r = await fetch(url, { signal: controller.signal })
      if (!r.ok) throw Error()
      const { data } = unpack(new Uint8Array(await r.arrayBuffer()))
      if (!controller.signal.aborted) setFiles(data)
    }
    load().catch(() => {
      if (!controller.signal.aborted) fail(tr('Couldn’t read the project copy.'))
    })
    return () => controller.abort()
  }, [url])
  const paths = Object.keys(files)
  const dirs = new Map<string, string[]>()
  for (const path of paths.filter((p) => p.toLowerCase().includes(query.toLowerCase()))) {
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    if (!dirs.has(dir)) dirs.set(dir, [])
    dirs.get(dir)!.push(path)
  }
  const bytes = files[active]
  let text = ''
  if (bytes) {
    try {
      if (bytes.length > 256 * 1024 || bytes.includes(0)) throw Error()
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) || tr('Empty file')
    } catch {
      text = tr('Download the ZIP to view this file.')
    }
  }
  return (
    <Modal title={tr('Project files')}>
      <div className="stack file-browser">
        <div className="row">
          <strong className="spacer truncate">{project.name}</strong>
          <a href={url} className="secondary" download="project.zip">
            <Download /> {tr('Download ZIP')}
          </a>
        </div>
        <small className="inline">
          <LockKeyhole size={15} /> {tr('Private copy on this Mac · Sync off')}
        </small>
        {error ? (
          <p className="warning">{error}</p>
        ) : !paths.length ? (
          <p>{tr('Reading files…')}</p>
        ) : (
          <>
            <input
              type="search"
              placeholder={tr('Search by file name')}
              aria-label={tr('Search by file name')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="import-list">
              {!dirs.size && <p>{tr('No files found')}</p>}
              {[...dirs].map(([dir, rows]) => (
                <details open={!dir || !!query || dirs.size < 5} key={dir}>
                  <summary>
                    <Folder size={16} /> {dir || tr('Root folder')} · {rows.length}
                  </summary>
                  {rows.map((path) => (
                    <button
                      className={'flow-row' + (path === active ? ' chosen' : '')}
                      key={path}
                      onClick={() => select(path)}
                    >
                      <FileCode2 size={16} />
                      <span className="spacer truncate">{path.slice(dir.length)}</span>
                      <small>{fileSize(files[path].length)}</small>
                    </button>
                  ))}
                </details>
              ))}
            </div>
            {bytes && (
              <div className="stack compact">
                <strong className="truncate">{active}</strong>
                <pre>{text}</pre>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
