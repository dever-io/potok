import { useEffect, useState } from 'react'
import { Download, FileArchive, FolderLock } from 'lucide-react'
import { Modal, request, time, useApp } from './model'
import { fileSize } from './ProjectFiles'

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
          fail(failed ? 'Не все архивы сохранены. Проверьте свободное место на Mac.' : '')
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
          <select aria-label="Показать результаты" value={filter} onChange={(e) => select(e.target.value)}>
            <option value="all">Все результаты</option>
            <option value="code">С файлами кода</option>
            <option value="runs">Пайплайны</option>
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
              <strong>{runId ? 'Скачать результат' : f.name}</strong>
              <small>
                {f.task ? 'Задача' : 'Запуск'} · {time(f.at)} · {fileSize(f.size)}
                {f.count > 0 ? ' · Файлов кода ' + f.count : ''}
              </small>
            </span>
            <Download size={17} />
            ZIP
          </a>
        ))}
        {!list.length && !loading && !error && (
          <p className="info">Здесь появятся сохранённые ответы и файлы.</p>
        )}
      </div>
    </div>
  )
}
export function Results() {
  return (
    <Modal title="Результаты проекта">
      <div className="stack">
        <div className="flow-feature">
          <div className="flow-glyph">
            <FolderLock size={20} />
          </div>
          <div className="stack compact">
            <h3>Автоматически на этом Mac</h3>
            <p>
              В ZIP сохраняются полные ответы и отдельные файлы из блоков кода Markdown. Скачайте нужную
              версию до удаления задачи или запуска.
            </p>
          </div>
        </div>
        <Downloads />
        <small>
          Архивы хранятся локально без дополнительного шифрования. Проверьте полученный код перед запуском.
        </small>
      </div>
    </Modal>
  )
}
