import { ClientInfo, useClient } from './Launch'
import { useState } from 'react'
import { ArrowRight, Check, KeyRound, Plus, Trash2, Unplug } from 'lucide-react'
import {
  useApp,
  Avatar,
  Modal,
  CopyBox,
  LastSeen,
  models,
  clients,
  time,
  type Agent,
  type Provider,
} from './model'

const url = location.origin + '/mcp'
export function AgentSettings({ agent }: { agent?: Agent }) {
  const { team, dialog, run, open, close, toast, me, who, data } = useApp()
  const [provider, choose] = useState<Provider>(agent?.provider || 'ChatGPT')
  const [name, rename] = useState(agent?.name || '')
  const [instructions, describe] = useState(agent?.instructions || '')
  const mine = !agent || agent.owner === me.id
  const local = mine && data.canLaunch
  const client = useClient(local ? provider : undefined)
  const mineReady = team.projects.flatMap((p) =>
    p.tasks.filter(
      (t) =>
        t.assignee === agent?.id &&
        t.status === 'todo' &&
        t.depends.every((id) => p.tasks.find((i) => i.id === id)?.status === 'done'),
    ),
  ).length
  const key = team.keys.find((k) => k.agentId === agent?.id)
  async function save(connect: boolean) {
    const props = { name: name.trim() || provider, instructions }
    let id = agent?.id
    if (!id) id = (await run('create_agent', { ...props, provider })).id
    else if (name !== agent?.name || instructions !== agent?.instructions)
      await run('update_agent', { ...props, agentId: id })
    if (connect) open('connect', { id })
    else {
      close()
      toast('Профиль агента сохранён')
    }
  }
  if (dialog!.id && !agent) return <Modal title="Агент">Профиль удалён</Modal>
  return (
    <Modal title={agent ? 'Профиль агента' : 'Добавить агента'}>
      <div className="stack">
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
                  ? 'Личный агент'
                  : agent.demo
                    ? 'Демо-профиль'
                    : agent.configured
                      ? 'Ключ выпущен'
                      : 'Без подключения'}
              </p>
            </div>
            {agent.configured && <Check color="#16af79" />}
          </div>
        )}
        {local && (
          <div className="launch-box">
            <strong>Запуск с доски</strong>
            <ClientInfo provider={provider} client={client} allowRelogin />
            <small>
              Назначьте задачу этому агенту и выберите запуск при сохранении. Настройка MCP для этого не
              нужна.
            </small>
          </div>
        )}
        <label>
          Имя агента
          <input
            placeholder={provider}
            maxLength={90}
            disabled={!mine}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        <label>
          Инструкции
          <textarea
            rows={3}
            disabled={!mine}
            maxLength={12000}
            placeholder="Например, проверяй доступность интерфейса и пиши отчёт на русском"
            value={instructions}
            onChange={(e) => describe(e.target.value)}
          />
        </label>
        {agent?.configured && <LastSeen at={agent.lastSeen} />}
        {mine && agent?.configured && (
          <details>
            <summary>Показать задачи в клиенте · доступно {mineReady}</summary>
            <CopyBox
              value={
                'Используй MCP potok-' +
                agent.id.slice(0, 6) +
                '. Вызови list_tasks с mine=true и ready=true. Покажи названия и предложи выбрать задачу. После моего выбора вызови claim_task, при работе сообщай фактический прогресс через report_progress и передай результат на проверку через submit_result.'
              }
              label="Скопировать запрос для клиента"
            />
          </details>
        )}
        {mine ? (
          <>
            {!local && (
              <div className="info">
                Войдите в {clients[provider]} со своей подпиской. Клиент сам обращается к «Потоку» через MCP.
                Проверьте тариф и источник оплаты в клиенте.
              </div>
            )}
            <div className="row">
              {agent && (
                <button
                  className="icon red"
                  title="Удалить агента"
                  onClick={() =>
                    open('delete', { label: agent.name, action: 'delete_agent', args: { agentId: agent.id } })
                  }
                >
                  <Trash2 />
                </button>
              )}
              {agent && key && (
                <button
                  className="icon"
                  title="Отключить агента"
                  onClick={() =>
                    open('delete', {
                      label: 'ключ агента ' + agent.name,
                      action: 'revoke_token',
                      args: { tokenId: key.id },
                    })
                  }
                >
                  <Unplug />
                </button>
              )}
              <div className="spacer" />
              <button className={local ? 'primary' : 'secondary'} onClick={() => save(false)}>
                Сохранить
              </button>
              <button className={local ? 'secondary' : 'primary'} onClick={() => save(true)}>
                {local ? 'MCP' : agent?.configured ? 'Настроить' : 'Подключить'}
                <ArrowRight />
              </button>
            </div>
          </>
        ) : (
          <p>Параметры подключения доступны владельцу агента.</p>
        )}
      </div>
    </Modal>
  )
}
export function McpPanel({ agent, management = false }: { agent?: Agent; management?: boolean }) {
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
  if (!management && !agent) return <Modal title="Подключение">Профиль удалён</Modal>
  return (
    <Modal title={management ? 'MCP-сервер' : 'Подключение · ' + agent!.name}>
      <div className="stack">
        {management && !token && (
          <>
            <p>
              Для личного помощника выберите профиль агента. Только для полного доступа создайте ключ
              управления.
            </p>
            <button className="secondary" onClick={() => open('agent')}>
              <Plus />
              Добавить агента
            </button>
          </>
        )}
        <div className="info stack compact">
          <strong>
            {management ? 'Управление командой «' + team.name + '»' : 'Доступ агента · ' + clients[provider]}
          </strong>
          <p>
            {management
              ? 'Все проекты, задачи, участники, приглашения, агенты и история. Клиент получит ваши права на изменение и удаление данных команды.'
              : 'Чтение всех проектов команды. Агент может брать назначенные ему задачи, сообщать прогресс, комментировать и сдавать результаты на проверку.'}
          </p>
          <code>{url}</code>
        </div>
        {!token ? (
          <>
            {agent?.configured && (
              <p className="warning">Выпуск нового ключа отключит предыдущее подключение этого агента.</p>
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
                ? 'Выпустить ключ управления'
                : agent?.configured
                  ? 'Заменить ключ'
                  : 'Получить команду подключения'}
            </button>
            {management && !!team.keys.length && (
              <>
                <h4>Мои ключи</h4>
                {team.keys.map((k) => (
                  <div className="row" key={k.id}>
                    <div className="spacer">
                      <b>{team.agents.find((a) => a.id === k.agentId)?.name || 'Управление'}</b>
                      <p>{time(k.created)}</p>
                      <LastSeen at={k.lastSeen} />
                    </div>
                    <button
                      className="icon red"
                      title="Отозвать ключ"
                      onClick={() =>
                        open('delete', { action: 'revoke_token', label: 'ключ MCP', args: { tokenId: k.id } })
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
                Клиент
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
              Выполните команду в терминале на устройстве с {clients[provider]}. Ключ показан один раз и может
              сохраниться в истории терминала. Не отправляйте его в чат.
            </p>
            <CopyBox value={cmd} label="Скопировать команду" />
            <p>
              {provider === 'ChatGPT'
                ? 'Запустите codex в том же терминале. В новых сессиях нужно снова задать переменную ' +
                  env +
                  '. '
                : provider === 'Claude'
                  ? 'Запускайте claude в той же папке. '
                  : ''}
              Войдите через аккаунт подписки. Попросите клиента вызвать list_projects через {server}.
            </p>
            <details>
              <summary>Ручная настройка · Streamable HTTP</summary>
              <CopyBox value={'Authorization: Bearer ' + token} />
            </details>
            {agent && <LastSeen at={agent.lastSeen} />}
          </>
        )}
      </div>
    </Modal>
  )
}
