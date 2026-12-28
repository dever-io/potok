import { App } from '@modelcontextprotocol/ext-apps'
import { createRoot } from 'react-dom/client'
import { ChatTasks, type BoardList, type Detail } from './ChatTasks'

const root = createRoot(document.getElementById('app')!)
const app = new App({ name: 'Flockwork', version: '1.0.0' })
let data: BoardList | undefined
let generation = 0
let args: BoardList['filters'] = {}
function unpack(result: { content?: unknown[]; isError?: boolean }) {
  const text = result.content?.find((x: any) => x.type === 'text') as { text?: string } | undefined
  if (result.isError || !text?.text) throw Error()
  return JSON.parse(text.text)
}
function render(failed = false) {
  const host = app.getHostContext()
  const ru = (host?.locale || navigator.language).startsWith('ru')
  document.documentElement.lang = ru ? 'ru' : 'en'
  document.documentElement.dataset.chatTheme = host?.theme || 'light'
  if (!data) {
    root.render(
      <p role="status">
        {failed ? (ru ? 'Не удалось открыть задачи' : 'Could not load tasks') : ru ? 'Загрузка…' : 'Loading…'}
      </p>,
    )
    return
  }
  root.render(
    <ChatTasks
      key={generation}
      data={data}
      ru={ru}
      load={async ({ projectId, id }) => {
        const task = unpack(
          await app.callServerTool({ name: 'get_task', arguments: { projectId, taskId: id } }),
        ) as Detail
        if (!task || typeof task.title !== 'string') throw Error()
        return task
      }}
      reload={async () => {
        const before = generation
        const result = await app.callServerTool({ name: 'list_tasks', arguments: data?.filters || args })
        if (before === generation) update(result, false)
      }}
    />,
  )
}
function update(
  result: { content?: unknown[]; isError?: boolean; _meta?: Record<string, unknown> },
  fresh: boolean,
) {
  const rows = unpack(result)
  if (!Array.isArray(rows)) throw Error()
  const labels = result._meta?.flockwork as Omit<BoardList, 'rows'> | undefined
  data = {
    team: labels?.team || 'Flockwork',
    defaultUser: labels?.defaultUser,
    people: labels?.people || {},
    projects: labels?.projects || {},
    filters: labels?.filters || args,
    rows,
  }
  if (fresh) generation++
  render()
}
app.ontoolinput = ({ arguments: input }) => {
  args = input || {}
  data = undefined
  generation++
  render()
}
app.ontoolresult = (result) => {
  try {
    update(result, true)
  } catch {
    data = undefined
    render(true)
  }
}
app.onhostcontextchanged = () => render()
app
  .connect()
  .then(() => render())
  .catch(() => render(true))
