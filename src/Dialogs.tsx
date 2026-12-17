import Pipeline from './Pipeline'
import { useState } from 'react'
import {
  Users,
  Activity,
  Check,
  ChevronRight,
  Folder,
  Link2,
  Plus,
  Trash2,
  UserRoundPlus,
} from 'lucide-react'
import { mcp, Avatar, colors, CopyBox, Empty, Modal, time, useApp, type Project } from './model'
import { TaskEditor, Split, TaskSearch } from './Tasks'
import { AgentSettings, McpPanel } from './Agents'
import { Experiments, ProjectImport } from './ProjectImport'
import { Results } from './Results'
import { Planner } from './Planner'
import { ProjectFiles } from './ProjectFiles'

function Invite() {
  const { data, project, run, team } = useApp()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="Пригласить участника">
      <div className="stack">
        <p>
          Ссылка откроет проект «{project.name}». Новый участник получит доступ ко всем проектам команды «
          {team.name}» и сможет подключить своих агентов.
        </p>
        {link ? (
          <>
            <CopyBox value={link} label="Скопировать ссылку" />
            <p>Ссылка действует 24 часа и рассчитана на одного человека.</p>
          </>
        ) : (
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                setLink(
                  (data.shareOrigin || location.origin) +
                    '/#join=' +
                    (await run('invite_member', { projectId: project.id })).code,
                )
              } finally {
                setBusy(false)
              }
            }}
          >
            <Link2 />
            Создать ссылку
          </button>
        )}
        {data.local && (
          <div className="info stack compact">
            <strong>
              {data.shareOrigin ? 'Открыто в локальной сети' : 'Доступ только на этом компьютере'}
            </strong>
            {data.lanAddress ? (
              <>
                <p>
                  {data.shareOrigin
                    ? 'По этому адресу доступны сайт и MCP до отключения или перезапуска. '
                    : 'Ссылка для этого компьютера работает в другом профиле браузера. Для коллег откройте сайт и MCP по адресу ' +
                      data.lanAddress +
                      '. '}
                  Используйте только доверенную сеть. Данные передаются по HTTP без шифрования.
                </p>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await run('share', { enable: !data.shareOrigin })
                      setLink('')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  {data.shareOrigin ? 'Отключить сетевой доступ' : 'Открыть доступ по локальной сети'}
                </button>
              </>
            ) : (
              <p>
                Откройте ссылку в другом профиле браузера. Для сетевого доступа подключитесь к локальной сети
                и запустите собранный сайт через npm start.
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
function ProjectSettings({ editing }: { editing: boolean }) {
  const { data, open, close, project, team, run, choose, me } = useApp()
  const [name, setName] = useState(editing ? project.name : '')
  const [color, pick] = useState<Project['color']>(editing ? project.color : 'blue')
  return (
    <Modal title={editing ? 'Настройки проекта' : 'Новый проект'} small>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (editing) {
            await run('update_project', { name, color, projectId: project.id })
            close()
          } else choose(team.id, (await run('create_project', { name, color })).id)
        }}
      >
        <label>
          Название
          <input
            value={name}
            autoFocus
            required
            maxLength={90}
            placeholder="Название проекта"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!editing && data.canLaunch && (
          <button
            className="secondary"
            type="button"
            onClick={() => open('plan', { action: 'new', label: name })}
          >
            Составить план с ИИ
          </button>
        )}
        <div className="swatches row">
          {Object.entries(colors).map(([k, v]) => (
            <button
              type="button"
              key={k}
              aria-label={k}
              className={color === k ? 'chosen' : ''}
              style={{ color: v }}
              onClick={() => pick(k as Project['color'])}
            >
              <Folder size={23} fill="currentColor" fillOpacity={0.18} />
            </button>
          ))}
        </div>
        <div className="row">
          {!editing && data.canLaunch && (
            <button className="secondary" type="button" onClick={() => open('import')}>
              Импорт
            </button>
          )}
          {editing && team.owner === me.id && team.projects.length > 1 && (
            <button
              type="button"
              className="icon red"
              title="Удалить проект"
              onClick={() =>
                open('delete', {
                  label: project.name,
                  action: 'delete_project',
                  args: { projectId: project.id },
                })
              }
            >
              <Trash2 />
            </button>
          )}
          <div className="spacer" />
          <button className="primary" disabled={!name.trim()}>
            {editing ? 'Сохранить' : 'Создать проект'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
function Settings({ create }: { create: boolean }) {
  const { team, run, choose, close, me, toast, open } = useApp()
  const [name, setName] = useState(create ? '' : team.name)
  const [first, rename] = useState(create ? '' : me.name)
  return (
    <Modal title={create ? 'Новая команда' : 'Настройки'} small>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (create) choose((await run('create_team', { name, first })).id)
          else {
            if (first !== me.name) await run('rename_profile', { name: first })
            if (name !== team.name) await run('rename_team', { name })
            toast('Изменения сохранены')
            close()
          }
        }}
      >
        <label>
          Название команды
          <input
            maxLength={90}
            value={name}
            required
            disabled={!create && me.id !== team.owner}
            onChange={(e) => setName(e.target.value)}
            placeholder="Моя команда"
          />
        </label>
        <label>
          {create ? 'Первый проект' : 'Ваше имя'}
          <input
            maxLength={90}
            value={first}
            required
            onChange={(e) => rename(e.target.value)}
            placeholder={create ? 'Название проекта' : 'Ваше имя'}
          />
        </label>
        {!create && (
          <div className="info stack compact">
            <strong>Локальный профиль</strong>
            <p>Вход сохраняется в этом браузере. Данные проекта хранятся на компьютере с сервером.</p>
            {team.demo && (
              <p>Orbit Studio — пример. Для работы с чистого листа создайте команду в меню над поиском.</p>
            )}
          </div>
        )}
        {!create && (
          <button type="button" className="item" onClick={() => open('mcp')}>
            <img src={mcp} width="18" alt="" />
            <span className="spacer">MCP-сервер</span>
            <ChevronRight size={16} />
          </button>
        )}
        <button className="primary" disabled={!first.trim() || !name.trim()}>
          {create ? 'Создать команду' : 'Сохранить'}
        </button>
      </form>
    </Modal>
  )
}
function NoteDialog() {
  const { dialog, project, close, run, open } = useApp()
  const item = project.notes.find((i) => i.id === dialog!.id)
  const [text, update] = useState(item?.text || '')
  const pos = item || dialog!.position
  if (!pos) return <Modal title="Заметка">Заметка удалена</Modal>
  return (
    <Modal title="Заметка" small>
      <div className="stack">
        <textarea
          className="yellow"
          rows={7}
          autoFocus
          placeholder="Напишите заметку для команды…"
          value={text}
          maxLength={800}
          onChange={(e) => update(e.target.value)}
        />
        <div className="row">
          {item && (
            <button
              className="icon red"
              title="Удалить заметку"
              onClick={() =>
                open('delete', {
                  action: 'delete_note',
                  label: 'эту заметку',
                  args: { noteId: item.id, projectId: project.id },
                })
              }
            >
              <Trash2 />
            </button>
          )}
          <div className="spacer" />
          <button
            className="primary"
            disabled={!text.trim()}
            onClick={async () => {
              await run('save_note', { noteId: item?.id, x: pos.x, y: pos.y, text, projectId: project.id })
              close()
            }}
          >
            Сохранить
          </button>
        </div>
      </div>
    </Modal>
  )
}
export default function Dialogs() {
  const { data, project, team, open, run, close, dialog, choose, me, who, toast } = useApp()
  const { type, id, source, action, label, args } = dialog!
  const task = project.tasks.find((t) => t.id === id)
  const agent = team.agents.find((a) => a.id === id)
  switch (type) {
    case 'files':
      return <ProjectFiles key={project.id} />
    case 'experiments':
      return <Experiments />
    case 'import':
      return <ProjectImport />
    case 'results':
      return <Results key={project.id} />
    case 'plan':
      return (
        <Planner
          key={project.id + action}
          example={action === 'example'}
          newProject={action === 'new'}
          initialName={label}
        />
      )
    case 'pipeline':
      return <Pipeline key={project.id} />
    case 'new':
    case 'task':
      return <TaskEditor />
    case 'mine':
    case 'search':
      return <TaskSearch mine={type === 'mine'} />
    case 'split':
      return task ? <Split item={task} /> : <Modal title="Этапы">Задача удалена</Modal>
    case 'agent':
      return <AgentSettings agent={agent} />
    case 'mcp':
    case 'connect':
      return <McpPanel agent={agent} management={type === 'mcp'} />
    case 'note':
      return <NoteDialog />
    case 'project':
    case 'addProject':
      return <ProjectSettings editing={type === 'project'} />
    case 'settings':
    case 'addTeam':
      return <Settings create={type === 'addTeam'} />
    case 'invite':
      return <Invite />
    case 'team':
      return (
        <Modal title="Команда">
          <div className="stack">
            <button className="primary" onClick={() => open('invite')}>
              <UserRoundPlus />
              Пригласить участника
            </button>
            {team.members.map((m) => (
              <div key={m.id} className="row">
                <Avatar item={m} size={39} />
                <div className="spacer truncate">
                  <b>
                    {m.name}
                    {me.id === m.id ? ' (вы)' : ''}
                  </b>
                  <p>
                    {team.owner === m.id ? 'Владелец' : m.demo ? 'Демо-участник' : 'Участник'} · Агентов{' '}
                    {team.agents.filter((a) => a.owner === m.id).length}
                  </p>
                </div>
                {me.id === team.owner && me.id !== m.id && (
                  <button
                    className="icon red"
                    title="Исключить из команды"
                    onClick={() =>
                      open('delete', { action: 'remove_member', label: m.name, args: { userId: m.id } })
                    }
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )
    case 'workspace':
      return (
        <Modal title="Ваши команды" small>
          <div className="stack compact">
            {data.teams.map((t) => (
              <button className="item" key={t.id} onClick={() => choose(t.id)}>
                <span className="truncate spacer">{t.name}</span>
                {t.id === team.id && <Check color="#396aff" size={18} />}
              </button>
            ))}
            <div className="workspace-links">
              <button className="item" onClick={() => open('team')}>
                <Users size={17} /> Участники команды
              </button>
              <button className="item" onClick={() => open('activity')}>
                <Activity size={17} /> Активность
              </button>
            </div>
            <button className="secondary" onClick={() => open('addTeam')}>
              <Plus />
              Создать команду
            </button>
          </div>
        </Modal>
      )
    case 'activity':
      return (
        <Modal title="Активность команды" drawer>
          {team.history.length === 0 && <Empty>Здесь появятся изменения в проектах</Empty>}
          {team.history.map((entry) => {
            const p = team.projects.find((p) => p.id === entry.projectId)
            const t = p?.tasks.find((i) => i.id === entry.taskId)
            return (
              <button
                key={entry.id}
                className="item event"
                disabled={!t}
                onClick={() => {
                  if (t && p) {
                    choose(team.id, p.id)
                    open('task', { id: t.id })
                  }
                }}
              >
                <Avatar item={who(entry.actor)} />
                <span className="spacer">
                  <strong>{who(entry.actor)?.name || 'Участник'}</strong>
                  <small>{time(entry.at)}</small>
                  <p>{entry.text}</p>
                  {p && <small>{p.name}</small>}
                </span>
                {t && <ChevronRight size={16} />}
              </button>
            )
          })}
        </Modal>
      )
    case 'delete':
    case 'unlink': {
      const text =
        type === 'unlink'
          ? 'Удалить связь'
          : action === 'remove_member'
            ? 'Исключить участника'
            : action === 'revoke_token'
              ? 'Отозвать ключ'
              : 'Удалить'
      return (
        <Modal small title={text + '?'}>
          <div className="stack">
            <p>
              {type === 'unlink'
                ? project.tasks.find((t) => t.id === source)?.title + ' → ' + task?.title
                : '«' + label + '»'}
            </p>
            {action === 'remove_member' && (
              <p>Участник и его агенты потеряют доступ. Неиспользованные приглашения будут отозваны.</p>
            )}
            {action === 'delete_task' && (
              <p>
                Вместе с задачей удалятся её архивы. Нужные версии можно заранее скачать в разделе
                «Результаты».
              </p>
            )}
            {action === 'delete_project' && (
              <p>
                Удалятся задачи, заметки, история запусков, копия файлов и архивы проекта. Это действие нельзя
                отменить.
              </p>
            )}
            <div className="row">
              <div className="spacer" />
              <button className="secondary" onClick={close}>
                Отмена
              </button>
              <button
                className="danger"
                onClick={async () => {
                  if (type === 'unlink' && task)
                    await run('update_task', {
                      projectId: project.id,
                      taskId: id,
                      version: task.version,
                      depends: task.depends.filter((i) => i !== source),
                    })
                  else if (action) await run(action, args)
                  close()
                  toast('Готово')
                }}
              >
                {text}
              </button>
            </div>
          </div>
        </Modal>
      )
    }
  }
}
