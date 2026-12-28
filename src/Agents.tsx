import { useI18n } from './i18n'
import { ClientInfo, useClient } from './Launch'
import { useState } from 'react'
import { specialties } from './specialties'
import {
  BookOpenText,
  Sparkles,
  Languages,
  ListCollapse,
  PenLine,
  Clapperboard,
  CodeXml,
  ChartNoAxesCombined,
  ListChecks,
  NotebookPen,
  Network,
  Undo2,
  ArrowRight,
  Check,
  KeyRound,
  Plus,
  Trash2,
  Unplug,
} from 'lucide-react'
import { useApp, Avatar, Modal, CopyBox, LastSeen, models, clients, type Agent, type Provider } from './model'

type Role = keyof typeof specialties
const icons = {
  writer: PenLine,
  reader: BookOpenText,
  editor: NotebookPen,
  analyst: ChartNoAxesCombined,
  scriptwriter: Clapperboard,
  developer: CodeXml,
  tester: ListChecks,
  planner: Network,
  translator: Languages,
  summarizer: ListCollapse,
}
const url = location.origin + '/mcp'
export function AgentSettings({ agent }: { agent?: Agent }) {
  const { tr, lang } = useI18n()
  const { team, dialog, run, open, close, toast, me, who, data } = useApp()
  const [provider, choose] = useState<Provider>(agent?.provider || 'ChatGPT')
  const [name, rename] = useState(agent?.name || '')
  const [instructions, describe] = useState(agent?.instructions || '')
  const [role, setRole] = useState<Role | null>(agent?.specialty || null)
  const [preview, setPreview] = useState<Role | null>(null)
  const [previous, remember] = useState<{ name: string; instructions: string; role: Role | null }>()
  const [saving, setSaving] = useState(false)
  function applyRole(next: Role) {
    remember({ name, instructions, role })
    if (!name.trim() || (role && [specialties[role].en[0], specialties[role].ru[0]].includes(name)))
      rename(specialties[next][lang][0])
    describe(specialties[next][lang][2])
    setRole(next)
    setPreview(null)
  }
  const mine = !agent || agent.owner === me.id
  const local = mine && data.canLaunch
  const client = useClient(local ? provider : undefined)
  const mineReady = team.projects.flatMap((p) =>
    p.tasks.filter(
      (t) =>
        t.assignee === agent?.id &&
        t.status === 'todo' &&
        t.execution?.state !== 'queued' &&
        t.depends.every((id) => p.tasks.find((i) => i.id === id)?.status === 'done'),
    ),
  ).length
  const key = team.keys.find((k) => k.agentId === agent?.id)
  async function save(connect: boolean) {
    if (saving || preview) return
    setSaving(true)
    try {
      const props = { name: name.trim() || provider, instructions, specialty: role }
      let id = agent?.id
      if (!id) id = (await run('create_agent', { ...props, provider })).id
      else if (
        name !== agent?.name ||
        instructions !== agent?.instructions ||
        role !== (agent?.specialty ?? null)
      )
        await run('update_agent', { ...props, agentId: id })
      if (connect) open('connect', { id })
      else {
        close()
        toast(tr('Agent profile saved'))
      }
    } catch {
      // run() shows the server error. Keep the draft open for correction.
    } finally {
      setSaving(false)
    }
  }
  if (dialog!.id && !agent) return <Modal title={tr('Agent')}>{tr('Profile deleted')}</Modal>
  return (
    <Modal title={agent ? tr('Agent profile') : tr('Add agent')}>
      <div className={mine ? 'specialist-editor' : 'stack'}>
        <div className="stack specialist-fields">
          {!agent ? (
            <div className="providers">
              {(Object.keys(models) as Provider[]).map((p) => (
                <button key={p} className={provider === p ? 'chosen' : ''} onClick={() => choose(p)}>
                  <Avatar item={{ provider: p } as Agent} size={32} />
                  {p}
                </button>
              ))}
            </div>
          ) : (
            <div className="row">
              <Avatar item={agent} size={42} />
              <div className="spacer">
                <h3>{clients[provider]}</h3>
                <p>
                  {who(agent.owner)?.name} ·{' '}
                  {local
                    ? tr('Personal agent')
                    : agent.demo
                      ? tr('Demo profile')
                      : agent.configured
                        ? tr('Key issued')
                        : tr('Disconnected')}
                </p>
              </div>
              {agent.configured && <Check color="#16af79" />}
            </div>
          )}
          {mine && (
            <div className="auto-skill-info">
              <Sparkles size={19} />
              <div>
                <strong>{tr('Automatic skills')}</strong>
                <p>
                  {data.onlineSkills
                    ? tr('This agent automatically looks for online skills when a task starts.')
                    : tr('This agent picks built-in skills for each task.')}
                </p>
              </div>
            </div>
          )}
          {local && !preview && (
            <div className="launch-box">
              <strong>{tr('Run from the board')}</strong>
              <ClientInfo provider={provider} client={client} allowRelogin />
              <small>
                {tr(
                  'Assign a task to this agent and choose to run it when you save. No MCP setup is required.',
                )}
              </small>
            </div>
          )}
          <label>
            {tr('Agent name')}
            <input
              aria-label={tr('Agent name')}
              placeholder={provider}
              maxLength={90}
              disabled={!mine}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <label>
            {tr('Instructions')}
            <textarea
              aria-label={tr('Instructions')}
              rows={3}
              disabled={!mine}
              maxLength={12000}
              placeholder={tr('Optional. Add preferences for all tasks.')}
              value={instructions}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          {mine && (
            <details
              className="library flow-more"
              onToggle={(e) => {
                if (!e.currentTarget.open) setPreview(null)
              }}
            >
              <summary>
                {tr('Optional instruction templates')}
                {role ? ' · ' + specialties[role][lang][0] : ''}
              </summary>
              <div className="row">
                <h3 className="spacer">{tr('Specialist library')}</h3>
                {role && (
                  <button
                    className="login"
                    onClick={() => {
                      setRole(null)
                      setPreview(null)
                    }}
                  >
                    {tr('Clear role')}
                  </button>
                )}
              </div>
              <p>
                {tr('A template is a fallback for unclear tasks. Your own instructions apply to every task.')}
              </p>
              <div className="role-grid">
                {(Object.keys(specialties) as Role[]).map((key, i) => {
                  const [label, detail] = specialties[key][lang]
                  const Icon = icons[key]
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-label={label}
                      aria-pressed={key === (preview || role)}
                      onClick={() => {
                        if (key === role) {
                          setPreview(null)
                          return
                        }
                        if (
                          instructions.trim() &&
                          (!role ||
                            ![specialties[role].ru[2], specialties[role].en[2]].includes(instructions))
                        )
                          setPreview(key)
                        else applyRole(key)
                      }}
                    >
                      <span className={'role-icon tint' + i}>
                        <Icon size={18} />
                      </span>
                      <span>
                        <strong>{label}</strong>
                        <small>{detail}</small>
                      </span>
                      {key === (preview || role) && <Check size={15} />}
                    </button>
                  )
                })}
              </div>
              <small>{tr('Text tasks only. A role does not grant tool or file access.')}</small>
            </details>
          )}
          {preview && (
            <div className="role-preview stack compact" role="status">
              <strong>{specialties[preview][lang][0]}</strong>
              <p>{specialties[preview][lang][2]}</p>
              <small>
                {tr('This will replace the instructions. Your edits will be kept until you save.')}
              </small>
              <div className="row">
                <button className="primary" onClick={() => applyRole(preview)}>
                  {tr('Use template')}
                </button>
                <button className="login" onClick={() => setPreview(null)}>
                  {tr('Keep my text')}
                </button>
              </div>
            </div>
          )}
          {previous && !preview && (
            <button
              className="login"
              onClick={() => {
                rename(previous.name)
                describe(previous.instructions)
                setRole(previous.role)
                remember(undefined)
              }}
            >
              <Undo2 size={14} />
              {tr('Undo replacement')}
            </button>
          )}
          {agent?.configured && <LastSeen at={agent.lastSeen} />}
          {mine && agent?.configured && (
            <details>
              <summary>
                {tr('Show tasks in the client · ready')} {mineReady}
              </summary>
              <CopyBox
                value={
                  tr('Use MCP potok-') +
                  agent.id.slice(0, 6) +
                  tr(
                    '. Call list_tasks with mine=true and ready=true. Show the titles and ask me to pick a task. Once I choose, call claim_task, report actual progress via report_progress and submit the result via submit_result.',
                  )
                }
                label={tr('Copy prompt for client')}
              />
            </details>
          )}
          {mine ? (
            <>
              {!local && (
                <div className="info">
                  {tr(
                    'Sign in to {client} with your subscription. The client connects to Flockwork via MCP. Check your plan and billing settings in the client.',
                    { client: clients[provider] },
                  )}
                </div>
              )}
              <div className="row">
                {agent && (
                  <button
                    className="icon red"
                    title={tr('Delete agent')}
                    onClick={() =>
                      open('delete', {
                        label: agent.name,
                        action: 'delete_agent',
                        args: { agentId: agent.id },
                      })
                    }
                  >
                    <Trash2 />
                  </button>
                )}
                {agent && key && (
                  <button
                    className="icon"
                    title={tr('Disconnect agent')}
                    onClick={() =>
                      open('delete', {
                        label: tr('agent key') + ' ' + agent.name,
                        action: 'revoke_token',
                        args: { tokenId: key.id },
                      })
                    }
                  >
                    <Unplug />
                  </button>
                )}
                <div className="spacer" />
                <button
                  className={local ? 'primary' : 'secondary'}
                  disabled={saving || !!preview}
                  onClick={() => save(false)}
                >
                  {tr('Save')}
                </button>
                <button
                  className={local ? 'secondary' : 'primary'}
                  disabled={saving || !!preview}
                  onClick={() => save(true)}
                >
                  {local ? 'MCP' : agent?.configured ? tr('Configure') : tr('Connect')}
                  <ArrowRight />
                </button>
              </div>
            </>
          ) : (
            <p>{tr('Only the agent owner can change connection settings.')}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
export function McpPanel({ agent, management = false }: { agent?: Agent; management?: boolean }) {
  const { tr, time } = useI18n()
  const { open, team, run } = useApp()
  const [token, show] = useState('')
  const [busy, setBusy] = useState(false)
  const [provider, choose] = useState<Provider>(agent?.provider || 'ChatGPT')
  const server = 'potok-' + (agent?.id.slice(0, 6) || 'team-' + team.id.slice(0, 6))
  const env = 'POTOK_' + (agent?.id || team.id).slice(0, 8).toUpperCase()
  const cmd =
    provider === 'ChatGPT'
      ? 'export ' +
        env +
        "='" +
        token +
        "'\ncodex mcp add " +
        server +
        " --url '" +
        url +
        "' --bearer-token-env-var " +
        env
      : (provider === 'Grok' ? 'grok' : 'claude') +
        ' mcp add --transport http ' +
        server +
        " '" +
        url +
        "' --header 'Authorization: Bearer " +
        token +
        "'"
  if (!management && !agent) return <Modal title={tr('Connection')}>{tr('Profile deleted')}</Modal>
  return (
    <Modal title={management ? tr('MCP server') : tr('Connect ·') + ' ' + agent!.name}>
      <div className="stack">
        {management && !token && (
          <>
            <p>
              {tr(
                'For a personal assistant, select an agent profile. Create a management key only if you need full access.',
              )}
            </p>
            <button className="secondary" onClick={() => open('agent')}>
              <Plus />
              {tr('Add agent')}
            </button>
          </>
        )}
        {management && !token && (
          <div className="row">
            <button className="secondary" onClick={() => open('chat-plan')}>
              {tr('Chat plan')}
            </button>
            <button className="secondary" onClick={() => open('chat-preview')}>
              {tr('View tasks in chat')}
            </button>
          </div>
        )}
        <div className="info stack compact">
          <strong>
            {management
              ? tr('Manage team “{name}”', { name: team.name })
              : tr('Agent access ·') + ' ' + clients[provider]}
          </strong>
          <p>
            {management
              ? tr(
                  'All projects, tasks, members, invitations, agents and activity. The client will have your permissions to edit and delete team data.',
                )
              : tr(
                  'Read access to all team projects. The agent can claim assigned tasks, report progress, comment and submit results.',
                )}
          </p>
          <code>{url}</code>
        </div>
        {!token ? (
          <>
            {agent?.configured && (
              <p className="warning">
                {tr('Issuing a new key will disconnect this agent’s previous connection.')}
              </p>
            )}
            <button
              className="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  show((await run('issue_token', { agentId: agent?.id })).token)
                } finally {
                  setBusy(false)
                }
              }}
            >
              <KeyRound />
              {management
                ? tr('Create management key')
                : agent?.configured
                  ? tr('Replace key')
                  : tr('Get connection command')}
            </button>
            {management && !!team.keys.length && (
              <>
                <h4>{tr('My keys')}</h4>
                {team.keys.map((k) => (
                  <div className="row" key={k.id}>
                    <div className="spacer">
                      <b>{team.agents.find((a) => a.id === k.agentId)?.name || tr('Management')}</b>
                      <p>{time(k.created)}</p>
                      <LastSeen at={k.lastSeen} />
                    </div>
                    <button
                      className="icon red"
                      title={tr('Revoke key')}
                      onClick={() =>
                        open('delete', {
                          action: 'revoke_token',
                          label: tr('MCP key'),
                          args: { tokenId: k.id },
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            {management && (
              <label>
                {tr('Client')}
                <select value={provider} onChange={(e) => choose(e.target.value as Provider)}>
                  {(Object.keys(models) as Provider[]).map((p) => (
                    <option key={p} value={p}>
                      {clients[p]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p>
              {tr(
                'Run this command in a terminal on the device running {client}. This key is shown only once and may be saved in your terminal history. Keep it out of chats.',
                { client: clients[provider] },
              )}
            </p>
            <CopyBox value={cmd} label={tr('Copy command')} />
            <p>
              {provider === 'ChatGPT'
                ? tr('Start codex in the same terminal. In new sessions, set this variable again') +
                  ' ' +
                  env +
                  '. '
                : provider === 'Claude'
                  ? tr('Start claude in the same folder.') + ' '
                  : ''}
              {tr('Sign in with your subscription account. Ask the client to call list_projects via')}{' '}
              {server}.
            </p>
            <details>
              <summary>{tr('Manual setup · Streamable HTTP')}</summary>
              <CopyBox value={'Authorization: Bearer ' + token} />
            </details>
            {agent && <LastSeen at={agent.lastSeen} />}
          </>
        )}
      </div>
    </Modal>
  )
}
