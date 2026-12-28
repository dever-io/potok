import { mockClients } from './clients.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, rename, symlink, realpath, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'node:net'

test('Mac shared working directory', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dev-board-'))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'Проект с пробелами-')))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((done) => listener.close(done))
  const base = 'http://127.0.0.1:' + port
  const env = {
    ...process.env,
    ...(await mockClients(dir)),
    PORT: port,
    POTOK_DATA: dir,
    FLOCKWORK_TEST_FOLDER: root,
  }
  let child
  async function start() {
    child = spawn(process.execPath, ['server/index.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    await once(child.stdout, 'data')
  }
  async function stop() {
    if (child?.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
  }
  t.after(async () => {
    await stop()
    for (const item of [dir, root, root + '-moved']) await rm(item, { recursive: true, force: true })
  })
  await start()
  function browser() {
    let cookie = ''
    return async (path, body, status = 200, origin = base) => {
      const res = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      const data = await res.json()
      assert.equal(res.status, status, path + ' ' + (data.error || ''))
      return data
    }
  }
  const owner = browser(),
    guest = browser()
  const group = (await owner('session', {})).teams[0]
  const teamId = group.id
  const choose = () => owner('workfolder', { action: 'choose' })
  const { ticket, path } = await choose()
  assert.equal(path, root)
  const project = { teamId, name: 'Demo dev', color: 'blue' }
  await owner('workfolder', { action: 'choose' }, 403, 'https://invalid.example')
  await owner('create_project', { ...project, workfolder: { ticket: '/tmp' } }, 403)
  const { code } = (await owner('invite_member', { teamId })).value
  await guest('session', { code, name: 'Guest' })
  await guest('workfolder', { action: 'choose' }, 403)
  await guest('create_project', { ...project, workfolder: { ticket } }, 403)
  const created = await owner('create_project', { ...project, workfolder: { ticket } })
  const projectId = created.value.id
  const folderId = created.data.workfolders[projectId].id
  const ids = { teamId, projectId }
  await owner('create_project', { ...project, workfolder: { ticket } }, 403)
  assert(!JSON.stringify(await guest('state')).includes(root))
  const guestId = (await guest('state')).me.id
  await owner('remove_member', { teamId, userId: guestId })
  assert.equal((await owner('state')).workfolders[projectId].path, root)
  await stop()
  await start()
  const state = () => owner('state')
  assert.equal((await state()).workfolders[projectId].path, root)
  const [codex, claude, grok] = group.agents.map((a) => a.id)
  const add = async (title, assignee, depends = []) =>
    (await owner('create_task', { ...ids, title, assignee, depends })).value
  const first = await add('write', codex)
  const second = await add('test', claude)
  const tasks = [first, second].map(({ id, version }) => ({ id, version }))
  const task = async (id) =>
    (await state()).teams[0].projects.find((p) => p.id === projectId).tasks.find((t) => t.id === id)
  async function until(get) {
    for (let i = 0; i < 300; i++) {
      const res = await get()
      if (res) return res
      await sleep(100)
    }
    assert.fail('timed out')
  }
  const done = (id) =>
    until(async () => {
      const job = (await task(id)).execution
      return ['failed', 'success'].includes(job?.state) && job
    })
  const detach = { ...project, projectId, workfolder: { previous: folderId, ticket: null } }
  await t.test('confirmed independent agents edit and test in sequence', async () => {
    await owner('start_project', { ...ids, tasks }, 409)
    await owner('start_project', { ...ids, tasks, folderId })
    await owner('update_project', detach, 409)
    for (const card of [first, second]) {
      const job = await done(card.id)
      assert.equal(job.state, 'success', JSON.stringify(job))
      assert.equal(job.verification.exit, 0)
    }
    assert.match(await readFile(join(root, 'sum.test.cjs'), 'utf8'), /sum.cjs/)
    assert.equal(
      await readFile(join(dir, 'turns'), 'utf8'),
      'codex:1\ncodex:2\ncodex:3\nclaude:1\nclaude:2\nclaude:3\n',
    )
    assert(!JSON.stringify((await state()).teams).includes(root))
  })
  await t.test('only confirmed local pipelines can use the folder', async () => {
    const { digest } = (await owner('pipeline/preview', ids)).value
    await owner('pipeline/start', { ...ids, digest }, 409)
    const { id } = (await owner('pipeline/start', { ...ids, digest, folderId })).value
    const jobs = await until(async () => {
      const { tasks } = await owner('pipeline/run/' + id)
      return tasks.every((t) => t.execution?.state === 'success') && tasks
    })
    assert(jobs.every((t) => t.execution.verification.exit === 0))
  })
  await t.test('failed test holds dependents and preserves exit code', async () => {
    await owner('client/Grok/login', {})
    await until(async () => (await owner('client/Grok')).state === 'ready')
    const bad = await add('failure', grok)
    const next = await add('held', codex, [bad.id])
    await owner('start_project', {
      ...ids,
      tasks: [bad, next].map(({ id, version }) => ({ id, version })),
      folderId,
    })
    const job = await done(bad.id)
    assert.equal(job.state, 'failed')
    assert.equal(job.verification.exit, 9)
    const queued = (await task(next.id)).execution
    assert.equal(queued.state, 'queued')
    await owner('cancel_run', { ...ids, taskId: next.id, runId: queued.id })
  })
  await t.test('stop interrupts shell and a moved folder cannot be silently replaced', async () => {
    const slow = await add('slow', claude)
    const launch = { ...ids, folderId, taskId: slow.id, version: slow.version }
    await owner('start_task', launch)
    const job = await until(async () => {
      const j = (await task(slow.id)).execution
      return j?.stage === 'Изменяет файлы' && j
    })
    await sleep(200)
    await owner('cancel_run', { ...ids, taskId: slow.id, runId: job.id })
    assert.equal((await task(slow.id)).execution.state, 'stopped')
    await rename(root, root + '-moved')
    await symlink(dir, root)
    await owner('start_task', { ...launch, version: (await task(slow.id)).version }, 409)
    await owner('update_project', detach)
    await owner('start_task', { ...launch, version: (await task(slow.id)).version }, 409)
    await rm(root)
    await rename(root + '-moved', root)
    const fresh = await choose()
    await owner('update_project', { ...project, projectId, workfolder: { ticket: fresh.ticket } })
    await owner('delete_project', ids)
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'workspace.json'), 'utf8')).workfolders, [])
    assert.match(await readFile(join(root, 'sum.cjs'), 'utf8'), /module.exports/)
  })
})

test('macOS command limits and temporary HTTP server', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'fw-check-')))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'fw-safe-')))
  t.after(async () => {
    for (const item of [dir, root]) await rm(item, { recursive: true, force: true })
  })
  process.env.POTOK_DATA = dir
  const { localCommand } = await import('../server/localCommands.mjs')
  const st = await stat(root, { bigint: true })
  const run = (script, ms = 5000) =>
    localCommand({ path: root, identity: st.dev + '-' + st.ino }, script, new AbortController().signal, ms)
  await writeFile(join(dir, 'outside'), 'original')
  await symlink(dir, join(root, 'link'))
  await writeFile(join(root, '.env'), 'private')
  for (const script of [
    'cat .env',
    'cat link/outside',
    'echo no > link/outside',
    'echo no > ../blocked-fw-test',
    'node -e "fetch(\'http://127.0.0.1:1\')"',
  ]) {
    assert.notEqual((await run(script)).exit, 0, script)
  }
  assert.equal(await readFile(join(dir, 'outside'), 'utf8'), 'original')
  assert.match((await run('sleep 10', 200)).output, /timed out/)
  const isolated = await run(
    `node -e 'require("net").connect(4317,"127.0.0.1").on("error",e=>console.log(e.code))'`,
  )
  assert.match(isolated.output, /EPERM|EACCES/)
  const npm = await run(
    `echo '{"scripts":{"test":"node --test sample.cjs"}}' > package.json
echo "require('node:assert/strict').equal(6*7,42)" > sample.cjs
npm test`,
    15000,
  )
  assert.equal(npm.exit, 0, npm.output)
  const server = await run(
    `node -e 'const s=require("http").createServer((q,r)=>r.end("ok")).listen(+process.env.PORT,"127.0.0.1",async()=>{console.log(await(await fetch("http://127.0.0.1:"+process.env.PORT)).text());s.close()})'`,
  )
  assert.deepEqual(server, { exit: 0, output: 'ok' })
})
