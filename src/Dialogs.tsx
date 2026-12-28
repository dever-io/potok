import { InternetInvite, SharedTeams, NewTask } from './SharedBoard'
import { useFolderPicker } from './WorkFolder'
import { ProjectLaunch } from './Launch'
import { activity } from './localize'
import { LanguageSwitch, useI18n } from './i18n'
import Pipeline from './Pipeline'
import { useState } from 'react'
import {
  Users,
  Activity,
  Check,
  ChevronRight,
  Globe2,
  Folder,
  Link2,
  Plus,
  Trash2,
  UserRoundPlus,
} from 'lucide-react'
import { mcp, Avatar, colors, CopyBox, Empty, Modal, useApp, type Project } from './model'
import { ProjectRevision } from './PlanReview'
import { TaskDetail, TaskSearch } from './Tasks'
import { AgentSettings, McpPanel } from './Agents'
import { Experiments, ProjectImport } from './ProjectImport'
import { Results } from './Results'
import { ChatPreview } from './ChatPreview'
import { OnlineSkills } from './OnlineSkills'
import { ChatPlan } from './ChatPlan'
import { Planner } from './Planner'
import { ProjectFiles } from './ProjectFiles'

function Invite() {
  const { tr } = useI18n()
  const { data, project, run, team } = useApp()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal title={tr('Invite member')}>
      <div className="stack">
        {data.canLaunch && team.owner === data.me.id && (
          <>
            <InternetInvite />
            <strong>{tr('Local access')}</strong>
          </>
        )}
        <p>
          {tr(
            'This link opens “{project}”. The new member will have access to all projects in “{team}” and can connect their own agents.',
            { project: project.name, team: team.name },
          )}
        </p>
        {link ? (
          <>
            <CopyBox value={link} label={tr('Copy link')} />
            <p>{tr('This single-use link expires in 24 hours.')}</p>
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
            {tr('Create link')}
          </button>
        )}
        {data.local && (
          <div className="info stack compact">
            <strong>
              {data.shareOrigin ? tr('Available on the local network') : tr('This computer only')}
            </strong>
            {data.lanAddress ? (
              <>
                <p>
                  {data.shareOrigin
                    ? tr('The board and MCP are available here until you disable sharing or restart.') + ' '
                    : tr(
                        'The local link works in another browser profile. To invite teammates, share the board and MCP at',
                      ) +
                      ' ' +
                      data.lanAddress +
                      '. '}
                  {tr('Use a trusted network. Data travels over unencrypted HTTP.')}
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
                  {data.shareOrigin ? tr('Disable network access') : tr('Allow local network access')}
                </button>
              </>
            ) : (
              <p>
                {tr(
                  'Open the link in another browser profile. To share over the network, connect to a local network and run the built app with npm start.',
                )}
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
function ProjectSettings({ editing }: { editing: boolean }) {
  const { tr } = useI18n()
  const { data, open, close, project, team, run, choose, me } = useApp()
  const [name, setName] = useState(editing ? project.name : '')
  const folder = useFolderPicker(undefined, editing)
  const [review, setReview] = useState(!!project.requireReview)
  const colorNames = {
    blue: tr('Blue'),
    purple: tr('Purple'),
    orange: tr('Orange'),
    green: tr('Green'),
    pink: tr('Pink'),
  }
  const [color, pick] = useState<Project['color']>(editing ? project.color : 'blue')
  return (
    <Modal title={editing ? tr('Project settings') : tr('New project')} small>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (folder.busy) return
          if (editing) {
            await run('update_project', {
              name: name === project.name ? (project.originalName ?? name) : name,
              color,
              requireReview: review,
              workfolder: folder.workfolder,
              projectId: project.id,
            })
            close()
          } else
            choose(team.id, (await run('create_project', { name, color, workfolder: folder.workfolder })).id)
        }}
      >
        <label>
          {tr('Name')}
          <input
            value={name}
            autoFocus
            required
            maxLength={90}
            placeholder={tr('Project name')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {folder.field}
        {!editing && data.canLaunch && (
          <button
            className="secondary"
            type="button"
            disabled={folder.busy}
            onClick={() => open('plan', { action: 'new', label: name, selection: folder.selection })}
          >
            {tr('Plan with AI')}
          </button>
        )}
        {editing && (
          <label className="run-option">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
            <span>{tr('Review agent responses on the board')}</span>
          </label>
        )}
        <div className="swatches row">
          {Object.entries(colors).map(([k, v]) => (
            <button
              type="button"
              key={k}
              aria-label={colorNames[k as Project['color']]}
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
            <button
              className="secondary"
              type="button"
              disabled={folder.busy}
              onClick={() => open('import', { selection: folder.selection })}
            >
              {tr('Import')}
            </button>
          )}
          {editing && team.owner === me.id && team.projects.length > 1 && (
            <button
              type="button"
              className="icon red"
              title={tr('Delete project')}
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
          <button className="primary" disabled={!name.trim() || folder.busy}>
            {editing ? tr('Save') : tr('Create project')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
function Settings({ create }: { create: boolean }) {
  const { tr } = useI18n()
  const { data, team, run, choose, close, me, toast, open } = useApp()
  const folder = useFolderPicker()
  const [name, setName] = useState(create ? '' : team.name)
  const [edited, rename] = useState<string>()
  const first = edited ?? (create ? '' : me.name)
  return (
    <Modal title={create ? tr('New team') : tr('Settings')} small>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (folder.busy) return
          if (create) choose((await run('create_team', { name, first, workfolder: folder.workfolder })).id)
          else {
            if (first !== me.name) await run('rename_profile', { name: first })
            if (name !== team.name) await run('rename_team', { name })
            toast(tr('Changes saved'))
            close()
          }
        }}
      >
        {!create && <LanguageSwitch />}
        <label>
          {tr('Team name')}
          <input
            maxLength={90}
            value={name}
            required
            disabled={!create && me.id !== team.owner}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr('My team')}
          />
        </label>
        <label>
          {create ? tr('First project') : tr('Your name')}
          <input
            maxLength={90}
            value={first}
            required
            onChange={(e) => rename(e.target.value)}
            placeholder={create ? tr('Project name') : tr('Your name')}
          />
        </label>
        {create && folder.field}
        {!create && (
          <div className="info stack compact">
            <strong>{tr('Local profile')}</strong>
            <p>
              {tr(
                'You stay signed in on this browser. Project data is stored on the computer running the server.',
              )}
            </p>
            {team.demo && (
              <p>{tr('Orbit Studio is a demo. To start fresh, create a team in the menu above Search.')}</p>
            )}
          </div>
        )}
        {!create && data.canLaunch && (
          <button type="button" className="item" onClick={() => open('online-skills')}>
            <Globe2 size={18} color="var(--blue)" />
            <span className="spacer">{tr('Online skills')}</span>
            <small>{data.onlineSkills ? tr('On') : tr('Off')}</small>
            <ChevronRight size={16} />
          </button>
        )}
        {!create && !data.boardId && (
          <button type="button" className="item" onClick={() => open('mcp')}>
            <img src={mcp} width="18" alt="" />
            <span className="spacer">{tr('MCP server')}</span>
            <ChevronRight size={16} />
          </button>
        )}
        <button className="primary" disabled={folder.busy || !first.trim() || !name.trim()}>
          {create ? tr('Create team') : tr('Save')}
        </button>
      </form>
    </Modal>
  )
}
function NoteDialog() {
  const { tr } = useI18n()
  const { dialog, project, close, run, open } = useApp()
  const item = project.notes.find((i) => i.id === dialog!.id)
  const [text, update] = useState(item?.text || '')
  const pos = item || dialog!.position
  if (!pos) return <Modal title={tr('Note')}>{tr('Note deleted')}</Modal>
  return (
    <Modal title={tr('Note')} small>
      <div className="stack">
        <textarea
          className="yellow"
          rows={7}
          autoFocus
          placeholder={tr('Write a note for the team…')}
          value={text}
          maxLength={800}
          onChange={(e) => update(e.target.value)}
        />
        <div className="row">
          {item && (
            <button
              className="icon red"
              title={tr('Delete note')}
              onClick={() =>
                open('delete', {
                  action: 'delete_note',
                  label: tr('this note'),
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
            {tr('Save')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
export default function Dialogs() {
  const { tr, time, lang } = useI18n()
  const { data, project, team, open, run, close, dialog, choose, me, who, toast } = useApp()
  const { type, id, source, action, label, args } = dialog!
  const agent = team.agents.find((a) => a.id === id)
  switch (type) {
    case 'start-project':
      return <ProjectLaunch key={project.id} />
    case 'files':
      return <ProjectFiles key={project.id} />
    case 'experiments':
      return <Experiments />
    case 'import':
      return <ProjectImport selection={dialog?.selection} />
    case 'results':
      return <Results key={project.id} />
    case 'chat-preview':
      return <ChatPreview />
    case 'online-skills':
      return <OnlineSkills />
    case 'chat-plan':
      return <ChatPlan key={project.id + action} initial={source} sample={action === 'example'} />
    case 'plan':
      return (
        <Planner
          key={project.id + action}
          example={action === 'example'}
          newProject={action === 'new'}
          initialName={label}
          selection={dialog?.selection}
        />
      )
    case 'pipeline':
      return <Pipeline key={project.id} />
    case 'revise':
      return <ProjectRevision key={project.id} />
    case 'new-task':
      return <NewTask />
    case 'task':
      return <TaskDetail key={id} />
    case 'mine':
    case 'search':
      return <TaskSearch mine={type === 'mine'} />
    case 'agent':
      return <AgentSettings key={id || 'new'} agent={agent} />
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
        <Modal title={tr('Team')}>
          <div className="stack">
            {!data.boardId && (
              <button className="primary" onClick={() => open('invite')}>
                <UserRoundPlus />
                {tr('Invite member')}
              </button>
            )}
            {team.members.map((m) => (
              <div key={m.id} className="row">
                <Avatar item={m} size={39} />
                <div className="spacer truncate">
                  <b>
                    {m.name}
                    {me.id === m.id ? ' ' + tr('(you)') : ''}
                  </b>
                  <p>
                    {team.owner === m.id ? tr('Owner') : m.demo ? tr('Demo member') : tr('Member')}{' '}
                    {tr('· Agents')} {team.agents.filter((a) => a.owner === m.id).length}
                  </p>
                </div>
                {me.id === team.owner && me.id !== m.id && (
                  <button
                    className="icon red"
                    title={tr('Remove from team')}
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
        <Modal title={tr('Your teams')} small>
          <div className="stack compact">
            {data.teams.map((t) => (
              <button className="item" key={t.id} onClick={() => choose(t.id)}>
                <span className="truncate spacer">{t.name}</span>
                {t.id === team.id && <Check color="#396aff" size={18} />}
              </button>
            ))}
            <div className="workspace-links">
              <button className="item" onClick={() => open('team')}>
                <Users size={17} /> {tr('Team members')}
              </button>
              <button className="item" onClick={() => open('activity')}>
                <Activity size={17} /> {tr('Activity')}
              </button>
            </div>
            {!data.boardId && (
              <button className="secondary" onClick={() => open('addTeam')}>
                <Plus />
                {tr('Create team')}
              </button>
            )}
            <SharedTeams />
          </div>
        </Modal>
      )
    case 'activity':
      return (
        <Modal title={tr('Team activity')} drawer>
          {team.history.length === 0 && <Empty>{tr('Project changes will appear here')}</Empty>}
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
                  <strong>{who(entry.actor)?.name || tr('Member')}</strong>
                  <small>{time(entry.at)}</small>
                  <p>{activity(lang, entry.text, t)}</p>
                  {p && <small>{p.name}</small>}
                </span>
                {t && <ChevronRight size={16} />}
              </button>
            )
          })}
        </Modal>
      )
    case 'delete': {
      const text =
        action === 'remove_member'
          ? tr('Remove member')
          : action === 'revoke_token'
            ? tr('Revoke key')
            : tr('Delete')
      return (
        <Modal small title={text + '?'}>
          <div className="stack">
            <p>{tr('“') + label + tr('”')}</p>
            {action === 'remove_member' && (
              <p>{tr('The member and their agents will lose access. Unused invitations will be revoked.')}</p>
            )}
            {action === 'delete_project' && (
              <p>
                {tr(
                  'All tasks, notes, run history, copied files and archives for this project will be deleted. This cannot be undone.',
                )}
              </p>
            )}
            <div className="row">
              <div className="spacer" />
              <button className="secondary" onClick={close}>
                {tr('Cancel')}
              </button>
              <button
                className="danger"
                onClick={async () => {
                  if (action) await run(action, args)
                  close()
                  toast(tr('Done'))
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
