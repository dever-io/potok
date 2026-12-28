import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

test('local workspace, collaboration and authenticated MCP', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-'))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const base = 'http://127.0.0.1:' + port
  let server
  async function start() {
    server = spawn(process.execPath, ['server/index.mjs'], {
      env: { ...process.env, FLOCKWORK_OFFLINE: '1', PORT: port, POTOK_HOST: '127.0.0.1', POTOK_DATA: dir },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await once(server.stdout, 'data')
  }
  async function stop() {
    server.kill()
    await once(server, 'exit')
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  await start()
  const session = () => {
    let cookie = ''
    return async (path, body, expected = 200) => {
      const r = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        body: JSON.stringify(body),
        headers: { cookie, 'content-type': 'application/json' },
      })
      if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      const json = await r.json()
      assert.equal(r.status, expected, path + ' ' + (json.error || ''))
      return json
    }
  }
  const owner = session(),
    member = session(),
    stranger = session()
  const initial = await owner('session', {})
  await t.test('English defaults and request-specific error messages', async () => {
    assert.equal(initial.me.name, 'Me')
    assert.equal(initial.teams[0].projects[0].name, 'Website launch')
    for (const [language, message] of [
      ['ru', 'Эта ссылка уже использована или истекла.'],
      ['en', 'This link has already been used or has expired.'],
      ['*', 'This link has already been used or has expired.'],
    ]) {
      const response = await fetch(base + '/api/invite/invalid', { headers: { 'Accept-Language': language } })
      assert.equal(response.status, 404)
      assert.equal((await response.json()).error, message)
    }
  })
  const teamId = (await owner('create_team', { name: 'Studio', first: 'Project' })).value.id
  const projectId = (await owner('state')).teams[1].projects[0].id
  const { code } = (await owner('invite_member', { teamId, projectId })).value
  const account = await member('session', { code, name: 'Lena' })
  await t.test('private sessions and single-use invitations', async () => {
    assert.equal(account.teams[0].id, teamId)
    assert.equal(account.teams.length, 1)
    assert.equal((await owner('state')).teams[1].members.length, 2)
    await stranger('session', { code, name: 'third' }, 400)
    await stranger('session', {})
    await stranger('create_project', { teamId, name: 'Forbidden', color: 'pink' }, 403)
    await member('remove_member', { teamId, userId: initial.me.id }, 403)
    const cross = await fetch(base + '/api/session', {
      method: 'POST',
      headers: { origin: 'http://example.com', 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(cross.status, 403)
  })
  const agent = (
    await member('create_agent', { teamId, name: 'Reviewer', provider: 'Claude', instructions: 'review' })
  ).value
  const a = (await owner('create_task', { teamId, projectId, title: 'Prepare' })).value
  const b = (
    await member('create_task', { teamId, projectId, title: 'Verify', assignee: agent.id, depends: [a.id] })
  ).value
  const common = { projectId, taskId: b.id }
  await t.test('reject cycles, lost updates and foreign agent configuration', async () => {
    await owner('update_task', { teamId, projectId, taskId: a.id, depends: [b.id] }, 400)
    await member('update_task', { teamId, projectId, taskId: a.id, version: 3, status: 'done' }, 409)
    await owner('issue_token', { teamId, agentId: agent.id }, 403)
    await member('update_task', { teamId, ...common, status: 'running' }, 400)
    assert.deepEqual((await owner('state')).teams[1].projects[0].tasks[0].depends, [])
  })
  const k = (await member('issue_token', { teamId, agentId: agent.id })).value
  const manager = (await owner('issue_token', { teamId })).value
  async function connect(token) {
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    t.after(() => client.close())
    const names = (await client.listTools()).tools.map((i) => i.name)
    async function call(name, args = {}, error = false) {
      const r = await client.callTool({ name, arguments: args })
      assert.equal(!!r.isError, error, name + ' · ' + r.content[0].text.slice(0, 100))
      if (!error) return JSON.parse(r.content[0].text)
    }
    return { names, call }
  }
  const runner = await connect(k.token)
  const admin = await connect(manager.token)
  await t.test('MCP permissions, agent queue and human review', async () => {
    assert.ok(!runner.names.includes('update_task'))
    assert.ok(!runner.names.includes('get_pipeline_status'))
    assert.ok(admin.names.includes('get_pipeline_status'))
    assert.deepEqual(await admin.call('get_pipeline_status'), [])
    assert.ok(admin.names.includes('update_task'))
    assert.ok(!admin.names.includes('issue_token'))
    assert.equal((await runner.call('list_projects')).length, 1)
    assert.deepEqual(await runner.call('list_tasks', { mine: true, ready: true }), [])
    await runner.call('claim_task', common, true)
    await runner.call('claim_task', { projectId, taskId: a.id }, true)
    await admin.call('update_task', { projectId, taskId: a.id, status: 'done', result: 'Prepared' })
    assert.equal((await runner.call('list_tasks', { mine: true, ready: true }))[0].id, b.id)
    const claimed = await runner.call('claim_task', common)
    assert.equal(claimed.inputs[0].result, 'Prepared')
    assert.equal(claimed.instructions, 'review')
    await runner.call('claim_task', common, true)
    await runner.call('report_progress', { ...common, progress: 65, message: 'progress' })
    assert.equal((await owner('state')).teams[1].projects[0].tasks[1].progress, 65)
    await runner.call('submit_result', { ...common, result: 'tested' })
    assert.equal((await admin.call('get_task', common)).status, 'done')
    await owner('update_project', { teamId, projectId, name: 'Project', color: 'blue', requireReview: true })
    const c = await admin.call('create_task', {
      projectId,
      title: 'next',
      assignee: agent.id,
      depends: [b.id],
    })
    const ctx = { projectId, taskId: c.id }
    await runner.call('claim_task', ctx)
    await runner.call('submit_result', { ...ctx, result: 'tested again' })
    assert.equal((await admin.call('get_task', ctx)).status, 'review')
    await owner('update_task', { teamId, ...ctx, status: 'done' })
    assert(!admin.names.includes('split_task') && !admin.names.includes('delete_task'))
    await admin.call('update_task', { ...ctx, title: 'forbidden' }, true)
  })
  await t.test(
    'only a management key can apply a reviewed task graph, without launching a client',
    async () => {
      assert.ok(!runner.names.includes('apply_plan'))
      assert.ok(admin.names.includes('apply_plan'))
      assert.ok(!admin.names.includes('plan'))
      const step = {
        title: 'Проверить требования',
        description: 'Проверить',
        assignee: agent.id,
        depends: [],
      }
      const next = { ...step, title: 'Принять', assignee: null, depends: [1] }
      const saved = await admin.call('apply_plan', { name: 'Новый проект', plan: [step, next] })
      const result = await admin.call('get_project', { projectId: saved.id })
      assert.equal(result.tasks.length, 2)
      assert.deepEqual(result.tasks[1].depends, [result.tasks[0].id])
      assert.ok(result.tasks.every((t) => t.status === 'todo' && !t.execution))
    },
  )
  await t.test('tokens are hashed at rest, revocable and isolated', async () => {
    const disk = await readFile(join(dir, 'workspace.json'), 'utf8')
    assert.ok(!disk.includes(k.token) && !disk.includes(manager.token))
    assert.ok(!JSON.stringify(await owner('state')).includes(k.token))
    await member('revoke_token', { teamId, tokenId: k.id })
    await assert.rejects(connect(k.token), { code: 401 })
    await admin.call('remove_member', { userId: account.me.id })
    assert.equal((await member('state')).teams.length, 0)
    assert.equal((await admin.call('get_task', common)).assignee, null)
    await member('create_task', { teamId, projectId, title: 'test' }, 403)
  })
  await t.test('restart keeps board and account', async () => {
    await stop()
    await start()
    assert.equal((await owner('state')).teams[1].projects[0].tasks[1].result, 'tested')
  })
})
