import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fork } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Aedes } from 'aedes'
import { mockClients } from './clients.mjs'

test('daily backup on two isolated Macs with local clients and local broker', async (t) => {
  const broker = await Aedes.createBroker()
  const tcp = createServer(broker.handle).listen(0, '127.0.0.1')
  await once(tcp, 'listening')
  const frames = []
  broker.on('publish', (p, client) => {
    if (client) frames.push(p.payload)
  })
  const cleanup = []
  t.after(async () => {
    for (const stop of cleanup) await stop()
    tcp.close()
    await broker.close()
  })
  async function instance() {
    const dir = await mkdtemp(join(tmpdir(), 'potok-backup-'))
    const socket = createServer().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const port = socket.address().port
    await new Promise((r) => socket.close(r))
    const env = {
      ...process.env,
      ...(await mockClients(dir)),
      PORT: String(port),
      POTOK_DATA: dir,
      POTOK_TEST_MQTT_PORT: String(tcp.address().port),
    }
    let server,
      cookie = ''
    const launch = async () => {
      server = fork('tests/reserve-instance.mjs', [], {
        env,
        execArgv: [],
        stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
      })
      await once(server.stdout, 'data')
    }
    async function stop() {
      if (server.exitCode === null) {
        server.kill()
        await once(server, 'exit')
      }
    }
    await launch()
    cleanup.push(async () => {
      await stop()
      await rm(dir, { recursive: true, force: true })
    })
    const base = 'http://127.0.0.1:' + port
    async function call(route, args, status = 200) {
      const r = await fetch(base + '/api/' + route, {
        method: args ? 'POST' : 'GET',
        headers: { origin: base, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      })
      if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      const value = await r.json()
      assert.equal(r.status, status, route + ' ' + (value.error || ''))
      return value
    }
    const team = (await call('session', {})).teams[0]
    const teamId = team.id
    const projectId = (await call('create_project', { teamId, name: 'Automated', color: 'purple' })).value.id
    const ctx = { teamId, projectId }
    const pipe = async (action, params, status) =>
      (await call('pipeline/' + action, { ...ctx, ...params }, status)).value
    const flow = async () => (await call('state')).pipelines.find((f) => f.projectId === projectId)
    const until = async (fn) => {
      for (let i = 0; i < 220; i++) {
        const f = await flow()
        if (fn(f)) return f
        await wait(75)
      }
      assert.fail('timeout ' + JSON.stringify(await flow()))
    }
    async function signal(command, days) {
      const done = once(server, 'message')
      server.send({ command, days })
      await done
    }
    const restart = async () => {
      await signal('keychain')
      await stop()
      await launch()
    }
    const task = async (title, depends = []) =>
      (await call('create_task', { ...ctx, title, depends, assignee: team.agents[0].id })).value
    return { call, pipe, flow, until, ctx, task, dir, restart, day: (n) => signal('time', n) }
  }
  const owner = await instance(),
    friend = await instance()
  const first = await owner.task('Quota test')
  await owner.task('Code example', [first.id])
  const { digest } = await owner.pipe('preview')
  await owner.pipe('hook', { hook: { url: 'https://receiver.test/private', token: 'owner-secret-value' } })
  await owner.pipe('schedule', { digest, schedule: { at: '00:00', auto: true }, host: 'receiver.test' })
  await owner.pipe('live-reserve', { digest, days: 7, choices: ['ChatGPT'] }, 400)
  const { url } = await owner.pipe('live-reserve', { digest, days: 7, choices: ['Claude'] })
  const code = url.split('#run=')[1]
  const preview = await friend.pipe('live-preview', { code })
  const { joinId } = preview
  assert.deepEqual(preview.reserve.choices, ['Claude'])
  assert.doesNotMatch(JSON.stringify(preview), /owner-secret-value|receiver\.test/)
  assert.equal((await owner.flow()).reserve.approved, false)
  await friend.pipe('live-start', { joinId }, 400)
  await friend.pipe('live-reserve-approve', { joinId, provider: 'Claude' }, 400)
  await friend.pipe('live-reserve-approve', { joinId, provider: 'ChatGPT', approved: true }, 400)
  await friend.pipe('live-reserve-approve', { joinId, provider: 'Claude', approved: true })
  await owner.until((f) => f.reserve.approved)
  await friend.until((f) => f.reserve.approved)
  assert.equal((await friend.flow()).runs.length, 0)
  for (const mac of [owner, friend]) {
    const disk = await readFile(join(mac.dir, 'workspace.json'), 'utf8')
    assert(!disk.includes(code))
    assert.doesNotMatch(disk, /owner-secret-value|privateKey/)
  }
  await owner.restart()
  await friend.restart()
  for (const n of [1, 2]) {
    await friend.day(n)
    await owner.day(n)
    await owner.day(n)
    const flow = await owner.until((f) => f.runs[0]?.state === 'done' && f.runs.length === n + 1)
    assert.equal(flow.runs[0].mode, 'remote')
    assert.equal(flow.runs[0].reserved, true)
    assert.equal(flow.runs[0].delivery, undefined)
    assert.equal(flow.runs.at(-1).state, 'stopped')
    assert.equal(flow.runs.filter((r) => r.mode === 'daily').length, 1)
    const result = await owner.call('pipeline/run/' + flow.runs[0].id)
    assert.match(result.tasks[1].result, /print\(42\)/)
    await friend.until((f) => f.runs[0]?.sync === 'received')
    assert.equal((await friend.flow()).runs.length, n)
  }
  assert.equal((await readFile(join(owner.dir, 'starts'), 'utf8')).trim(), 'Quota test')
  assert.equal((await readFile(join(friend.dir, 'starts'), 'utf8')).trim().split('\n').length, 4)
  assert(!Buffer.concat(frames).includes('Quota test'))
  await friend.pipe('live-reserve-local', {}, 400)
  await owner.pipe('live-reserve-local')
  assert.equal((await owner.flow()).reserve.using, false)
  assert.equal((await owner.flow()).reserve.approved, true)
  await friend.pipe('live-reserve-revoke')
  await owner.until((f) => !f.reserve)
  await owner.day(3)
  await owner.until((f) => !f.schedule.enabled)
  assert.equal((await friend.flow()).runs.length, 2)
  const stop = async () => owner.pipe('stop', { runId: (await owner.flow()).runs[0].id })
  const rename = async (title, extra = {}) => {
    const p = (await owner.call('state')).teams[0].projects.find((p) => p.id === owner.ctx.projectId)
    const { ticket } = await owner.call('revise', {
      ...owner.ctx,
      confirmed: true,
      provider: 'ChatGPT',
      versions: p.tasks.map((t) => [t.id, t.version]),
      goal: JSON.stringify([{ block: 'A', title, ...extra }]),
    })
    await owner.call('apply-revision', { ...owner.ctx, ticket })
  }
  const pair = async (days = 7) => {
    const { digest } = await owner.pipe('preview')
    await owner.pipe('schedule', { digest, schedule: { at: '00:00', auto: false } })
    const { url } = await owner.pipe('live-reserve', { digest, days, choices: ['Claude'] })
    const { joinId } = await friend.pipe('live-preview', { code: url.split('#run=')[1] })
    await friend.pipe('live-reserve-approve', { joinId, provider: 'Claude', approved: true })
    await owner.until((f) => f.reserve?.approved)
    await friend.until((f) => f.reserve?.approved)
  }
  await t.test('a transient 429 with a valid backup pauses locally', async () => {
    await stop()
    await friend.day(3)
    await rename('fail')
    await pair()
    await friend.day(4)
    await owner.day(4)
    const flow = await owner.until((f) => !f.schedule.enabled && !f.reserve)
    assert.equal(flow.runs[0].mode, 'daily')
    assert.equal(flow.runs[0].state, 'failed')
    await friend.until((f) => !f.reserve)
    assert.equal((await friend.flow()).runs.length, 2)
  })
  await t.test('editing source invalidates a grant before next run', async () => {
    await stop()
    await pair()
    await rename('Quota test')
    await owner.until((f) => !f.reserve)
    await friend.until((f) => !f.reserve)
    await friend.day(5)
    await owner.day(5)
    await owner.until((f) => !f.schedule.enabled)
    assert.equal((await friend.flow()).runs.length, 2)
  })
  await t.test('an expired grant cannot delegate', async () => {
    await pair(1)
    await friend.day(7)
    await owner.day(7)
    await owner.until((f) => !f.schedule.enabled && !f.reserve)
    await friend.until((f) => !f.reserve)
    assert.equal((await friend.flow()).runs.length, 2)
  })
  await t.test('reject secrets and manual steps before an invitation is generated', async () => {
    await stop()
    await rename('Only manual', { assignee: null })
    const manual = await owner.pipe('preview')
    await owner.pipe('schedule', { digest: manual.digest, schedule: { at: '00:00', auto: false } })
    await owner.pipe('live-reserve', { digest: manual.digest, days: 7, choices: ['Claude'] }, 400)
    await rename('Ready', { assignee: 'ChatGPT' })
    await owner.task('authorization: exposed-value')
    const { digest } = await owner.pipe('preview')
    await owner.pipe('schedule', { digest, schedule: { at: '00:00', auto: false } })
    await owner.pipe('live-reserve', { digest, days: 7, choices: ['Claude'] }, 400)
    assert.equal((await owner.flow()).reserve, undefined)
  })
})
