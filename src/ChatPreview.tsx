import { Modal, useApp, isBlocked } from './model'
import { useI18n } from './i18n'
import { ChatTasks } from './ChatTasks'

export function ChatPreview() {
  const { team, project } = useApp()
  const { lang, tr } = useI18n()
  return (
    <Modal title={tr('Chat preview')}>
      <div className="stack chat-preview">
        <p>
          {tr(
            'Read-only preview of this board. Compatible MCP Apps clients show it when you call list_tasks.',
          )}
        </p>
        <ChatTasks
          ru={lang === 'ru'}
          data={{
            rows: project.tasks.map((t) => ({
              ...t,
              projectId: project.id,
              ready: t.status === 'todo' && t.execution?.state !== 'queued' && !isBlocked(t, project),
            })),
            team: team.name,
            projects: { [project.id]: project.name },
            people: Object.fromEntries([...team.members, ...team.agents].map((p) => [p.id, p.name])),
          }}
          load={async (row) => {
            const t = project.tasks.find((t) => t.id === row.id)!
            return { ...t, inputs: project.tasks.filter((v) => t.depends.includes(v.id)) }
          }}
        />
      </div>
    </Modal>
  )
}
