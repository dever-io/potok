// One private channel per invitation. Only the first joining device can use it again.
// The host owns all revisions. The other Mac stores its key, never a writable replica.
import { gzipSync, gunzipSync } from 'node:zlib'
import { channel } from './channel.mjs'
import { check, commit, db, hash, id, log, secret, snapshot } from './store.mjs'
import { mutate } from './actions.mjs'

const expired = 'Эта ссылка уже использована или истекла.'
const unavailable =
  'Нет ответа от владельца. Проверьте ссылку и подключение. Flockwork должен быть открыт на обоих Mac.'
const denied = 'Нет доступа к команде'
const oversized = 'Слишком много данных для передачи доски. Создайте отдельную команду для этого проекта.'
const linkPrefix = 'http://127.0.0.1:4317/#board='
const allowed = new Set([
  'rename_profile',
  'create_project',
  'update_project',
  'create_task',
  'update_task',
  'comment_task',
  'save_note',
  'delete_note',
  'move_nodes',
  'arrange_tasks',
])
const hosts = new Map()
const clients = new Map()
const entries = () => db.boardHosts || []
const connections = () => db.boardClients || []
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value)
const teamOf = (entry) => db.teams.find((g) => g.id === entry.teamId)
const live = (entry) =>
  entry && (entry.member ? teamOf(entry)?.members.includes(entry.member) : entry.until > Date.now())

export function boardMenu(userId) {
  return {
    invitations: entries()
      .filter((e) => e.owner === userId && !e.member && live(e))
      .map((e) => ({
        id: e.id,
        teamId: e.teamId,
        projectId: e.projectId,
        until: e.until,
        link: linkPrefix + e.identity.code,
      })),
    boards: connections()
      .filter((e) => e.userId === userId && e.joined)
      .map(({ id, name }) => ({ id, name })),
  }
}

// Only share board content. Never forward the device API, session cookies, MCP,
// agent instructions, local paths, pipeline settings or unrelated teams.
function pack(team) {
  const shared = {
    ...team,
    keys: [],
    agents: team.agents.map((a) => ({ ...a, instructions: '' })),
    projects: team.projects.map((p) => ({
      ...p,
      tasks: p.tasks.map(({ execution, ...t }) => {
        if (!execution) return t
        const { folderId, online, ...status } = execution
        return { ...t, execution: status }
      }),
    })),
  }
  const json = Buffer.from(JSON.stringify(shared))
  check(json.length <= 16 * 1024 * 1024, oversized)
  const result = gzipSync(json, { level: 3 }).toString('base64')
  check(result.length <= 740 * 1024, oversized)
  return result
}

function claim(entry, guest, name) {
  check(typeof name === 'string' && name.trim() && name.length <= 60, 'Укажите ваше имя')
  return commit((s) => {
    const e = s.boardHosts.find((v) => v.id === entry.id)
    const group = s.teams.find((g) => g.id === e.teamId)
    check(!e.member && e.until > Date.now() && group, expired)
    e.guest = guest
    e.member = id()
    s.users.push({ id: e.member, name: name.trim() })
    group.members.push(e.member)
    log(group, e.member, 'Вступление в команду')
    return e
  })
}

function serve(key, identity) {
  // A fresh epoch on restart invalidates old writes, including packets replayed by the relay.
  const epoch = secret()
  let sequence = 0,
    previous,
    cached
  function handle(m, guest) {
    let entry = entries().find((e) => e.id === key)
    check(live(entry) && (!entry.guest || entry.guest === guest), expired, 403)
    const team = teamOf(entry)
    if (m.type === 'preview') return { name: team.name, joined: !!entry.member }
    if (!entry.member && m.type === 'join') entry = claim(entry, guest, m.name)
    check(entry.member && entry.guest === guest, denied, 403)
    let value
    if (m.type === 'edit') {
      check(allowed.has(m.action) && m.input?.teamId === entry.teamId, denied, 403)
      check(m.epoch === epoch, 'Обновите доску и повторите изменение.', 409)
      if (m.seq === sequence && previous?.rid === m.rid) {
        if (previous.error) throw previous.error
        value = previous.value
      } else {
        check(m.seq === sequence + 1, 'Обновите доску и повторите изменение.', 409)
        sequence++
        previous = { rid: m.rid }
        try {
          const result = mutate(m.action, m.input, { userId: entry.member, device: false })
          value = previous.value = result?.id ? { id: result.id } : undefined
        } catch (error) {
          previous.error = error
          throw error
        }
      }
    } else check(m.type === 'read' || m.type === 'join', denied)
    const revision = db.revision
    const info = { epoch, sequence, revision, member: entry.member, projectId: entry.projectId, value }
    if (m.type === 'read' && m.revision === revision) return info
    if (cached?.revision !== revision) {
      const shared = snapshot(entry.member).teams.find((g) => g.id === entry.teamId)
      cached = { revision, board: pack(shared) }
    }
    return { ...info, board: cached.board }
  }
  const peer = channel(
    null,
    (m, guest) => {
      if (!validId(m.rid)) return
      const reply = { type: 'board-reply', rid: m.rid }
      try {
        peer.send({ ...reply, ...handle(m, guest) }, guest)
      } catch (error) {
        peer.send(
          {
            ...reply,
            error: error.status ? error.message : 'Внутренняя ошибка сервера',
            status: error.status || 500,
            epoch,
            sequence,
          },
          guest,
        )
      }
    },
    identity,
    'board',
  )
  return peer
}

function restore() {
  for (const [key, peer] of hosts) {
    if (live(entries().find((e) => e.id === key))) continue
    peer.close()
    hosts.delete(key)
  }
  for (const e of entries()) {
    if (!live(e) || hosts.has(e.id)) continue
    const peer = serve(e.id, e.identity)
    hosts.set(e.id, peer)
    peer.open().catch(() => hosts.delete(e.id))
  }
  for (const [key, client] of clients) {
    if (Date.now() - client.last < 90000) continue
    client.peer.close()
    clients.delete(key)
  }
}

export function initializeBoards() {
  restore()
  setInterval(restore, 20000).unref()
}

async function invite(userId, { teamId, projectId }) {
  const verify = () => {
    const team = db.teams.find((t) => t.id === teamId && t.owner === userId)
    check(
      team?.projects.some((p) => p.id === projectId),
      denied,
      403,
    )
    check(
      !entries().some((e) => !e.member && e.projectId === projectId && live(e)),
      'Приглашение уже создано.',
    )
  }
  verify()
  pack(snapshot(userId).teams.find((t) => t.id === teamId))
  const key = id()
  const peer = serve(key)
  try {
    await peer.open()
    verify()
    commit((s) => {
      s.boardHosts = entries()
        .filter(live)
        .concat({
          id: key,
          teamId,
          projectId,
          owner: userId,
          until: Date.now() + 86400000,
          identity: peer.identity(),
        })
    })
    hosts.set(key, peer)
  } catch (e) {
    peer.close()
    hosts.delete(key)
    throw e
  }
}

function connect(userId, code, saved) {
  const key = hash(userId + '/' + code)
  if (clients.has(key)) return clients.get(key)
  const pending = new Map()
  const peer = channel(
    code,
    (m) => {
      if (m.type === 'board-reply') pending.get(m.rid)?.(m)
    },
    saved?.identity,
    'board',
  )
  const client = { peer, last: Date.now(), sequence: 0 }
  let opened
  client.ask = async (body) => {
    client.last = Date.now()
    opened ??= peer.open().catch((error) => {
      clients.delete(key)
      throw error
    })
    await opened
    const rid = id()
    return new Promise((resolve, reject) => {
      const send = () => {
        try {
          peer.send({ ...body, rid })
        } catch {
          finish()
          reject(Object.assign(new Error('Ссылка Flockwork повреждена.'), { status: 400 }))
        }
      }
      function finish() {
        clearTimeout(timer)
        clearInterval(retry)
        pending.delete(rid)
      }
      const timer = setTimeout(() => {
        finish()
        reject(Object.assign(new Error(unavailable), { status: 504 }))
      }, 11000)
      const retry = setInterval(send, 2200)
      pending.set(rid, (m) => {
        finish()
        if (m.error) {
          if (m.epoch === client.epoch) client.sequence = Math.max(client.sequence, m.sequence)
          reject(
            Object.assign(new Error(String(m.error).slice(0, 400)), {
              status: [400, 403, 404, 409].includes(m.status) ? m.status : 502,
            }),
          )
        } else resolve(m)
      })
      send()
    })
  }
  clients.set(key, client)
  return client
}

function unpack(m, boardId) {
  let team
  try {
    team = JSON.parse(gunzipSync(Buffer.from(m.board, 'base64'), { maxOutputLength: 16 * 1024 * 1024 }))
  } catch {
    check(false, 'Ссылка Flockwork повреждена.')
  }
  const me = team?.members?.find((p) => p.id === m.member)
  check(
    me &&
      validId(me.id) &&
      validId(team.id) &&
      typeof team.name === 'string' &&
      Array.isArray(team.projects) &&
      team.projects.length &&
      team.projects.every((p) => validId(p.id)) &&
      Number.isSafeInteger(m.revision),
    'Ссылка Flockwork повреждена.',
  )
  return {
    boardId,
    me,
    teams: [team],
    revision: m.revision,
    pipelines: [],
    fileProjects: [],
    local: false,
    canLaunch: false,
    onlineSkills: false,
    offlineOnly: false,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}

export async function boardAction(userId, action, body) {
  if (action === 'invite') return invite(userId, body)
  if (action === 'revoke') {
    commit((s) => {
      const entry = s.boardHosts?.find((e) => e.id === body.id && e.owner === userId && !e.member)
      check(entry, expired)
      s.boardHosts = s.boardHosts.filter((e) => e !== entry)
    })
    hosts.get(body.id)?.close()
    hosts.delete(body.id)
    return
  }
  if (action === 'forget') {
    const entry = connections().find((e) => e.userId === userId && e.id === body.id)
    check(entry, denied, 403)
    const key = hash(userId + '/' + entry.identity.code)
    commit((s) => {
      s.boardClients = s.boardClients.filter((e) => e.id !== entry.id)
    })
    clients.get(key)?.peer.close()
    clients.delete(key)
    return
  }
  const opening = action === 'join' || action === 'preview'
  check(opening || action === 'read' || action === 'edit', 'Неизвестное действие')
  let saved = connections().find(
    (e) => e.userId === userId && (opening ? e.identity.code === body.code : e.id === body.id),
  )
  check(opening || saved?.joined, denied, 403)
  const code = saved?.identity.code || body.code
  check(
    typeof code === 'string' && code.length === 87 && !entries().some((e) => e.identity.code === code),
    'Откройте эту ссылку на Mac друга.',
  )
  if (action === 'join' && !saved) {
    check(typeof body.name === 'string' && body.name.trim() && body.name.length <= 60, 'Укажите ваше имя')
  }
  const client = connect(userId, code, saved)
  if (action === 'preview') {
    const info = await client.ask({ type: 'preview' })
    check(typeof info.name === 'string', expired)
    return { name: info.name.slice(0, 90), joined: info.joined === true }
  }
  if (action === 'join' && !saved) {
    // Save before sending the claim so a lost acknowledgement can be retried after restart.
    saved = { id: id(), userId, identity: client.peer.identity() }
    commit((s) => (s.boardClients ??= []).push(saved))
  }
  let reply
  if (action === 'edit') {
    check(!client.writing && client.epoch, 'Обновите доску и повторите изменение.', 409)
    client.writing = true
    try {
      reply = await client.ask({
        type: 'edit',
        action: body.action,
        input: body.input,
        epoch: client.epoch,
        seq: client.sequence + 1,
      })
    } finally {
      client.writing = false
    }
  } else reply = await client.ask({ type: action, name: body.name, revision: body.revision })
  if (client.epoch !== reply.epoch) client.sequence = 0
  client.epoch = reply.epoch
  client.sequence = Math.max(client.sequence, reply.sequence)
  if (!reply.board) return {}
  check(
    connections().some((e) => e.userId === userId && e.id === saved.id),
    denied,
    403,
  )
  const data = unpack(reply, saved.id)
  if (saved.name !== data.teams[0].name || !saved.joined) {
    commit((s) => {
      const row = s.boardClients.find((e) => e.id === saved.id)
      check(row, denied)
      row.joined = true
      row.name = data.teams[0].name.slice(0, 90)
    })
  }
  return { data, value: reply.value, projectId: validId(reply.projectId) ? reply.projectId : undefined }
}
