import { mockClients } from './clients.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, unlink } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'node:net'
test('on-device job execution', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-runner-'))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const base = 'http://127.0.0.1:' + port
  const env = { ...process.env, ...(await mockClients(dir)), PORT: port, POTOK_DATA: dir }
  let child
  async function start() {
    child = spawn(process.execPath, ['server/index.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    await once(child.stdout, 'data')
  }
  t.after(async () => {
    child.kill()
    await once(child, 'exit')
    await rm(dir, { recursive: true, force: true })
  })
  await start()
  function browser() {
    let cookie = ''
    return async (path, body, status = 200) => {
      const r = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      const res = await r.json()
      assert.equal(r.status, status, path + ' · ' + (res.error || ''))
      return res
    }
  }
  const owner = browser(),
    guest = browser()
  const initial = await owner('session', {})
  const g = initial.teams[0],
    projectId = g.projects[0].id
  const ids = { teamId: g.id, projectId }
  const [codex, claude, grok] = g.agents.map((a) => a.id)
  const create = async (title, assignee, depends = [], autoRun = true) =>
    (await owner('create_task', { ...ids, assignee, title, depends, autoRun })).value
  const get = async (id) => (await owner('state')).teams[0].projects[0].tasks.find((t) => t.id === id)
  async function wait(id, state) {
    for (let i = 0; i < 150; i++) {
      const item = await get(id)
      if (item.execution?.state === state) return item
      await sleep(35)
    }
    assert.fail('timeout waiting for ' + state + ' · ' + JSON.stringify((await get(id)).execution))
  }
  await t.test('no automatic spending on existing or third-party assignments', async () => {
    assert.ok(initial.canLaunch)
    const { code } = (await owner('invite_member', ids)).value
    const user = await guest('session', { name: 'Other', code })
    assert.ok(!user.canLaunch)
    await guest('client/Claude', undefined, 403)
    for (const action of [
      'live-preview',
      'live-create',
      'live-start',
      'preview',
      'import',
      'export',
      'hook',
      'results',
      'send',
      'schedule',
    ])
      await guest('pipeline/' + action, ids, 403)
    await guest('pipeline/run/123', undefined, 403)
    await guest('create_task', { ...ids, assignee: claude, title: 'No consent', autoRun: true }, 403)
    const item = (await guest('create_task', { ...ids, assignee: claude, title: 'Assignment' })).value
    await guest('start_task', { ...ids, taskId: item.id, version: 1 }, 403)
    assert.ok(!(await get(item.id)).execution)
    const profile = await guest('create_agent', { teamId: g.id, name: 'visitor', provider: 'Grok' })
    await owner('create_task', { ...ids, title: 'not mine', assignee: profile.value.id, autoRun: true }, 403)
  })
  await t.test('project start queues only the confirmed versions, atomically and once', async () => {
    const a = await create('batch first', codex, [], false)
    const b = await create('batch second', claude, [a.id], false)
    const manual = await create('manual', initial.me.id, [], false)
    const other = await create('unrelated', codex, [], false)
    const outsider = (await owner('state')).teams[0].agents.find((agent) => agent.owner !== initial.me.id)
    const foreign = await create('foreign', outsider.id, [], false)
    const batch = (...items) => ({ ...ids, tasks: items.map(({ id, version }) => ({ id, version })) })
    await guest('start_project', batch(a, b), 403)
    await owner('start_project', batch(a, foreign), 403)
    await owner('start_project', batch(a, manual), 403)
    await owner('start_project', batch(a, a), 409)
    await owner('start_project', batch(a, { ...b, version: 42 }), 409)
    assert(!(await get(a.id)).execution)
    const res = await owner('start_project', batch(a, b))
    assert.equal(res.value.count, 2)
    assert.equal((await get(b.id)).execution.state, 'queued')
    await owner('start_project', batch(a, b), 409)
    const done = await wait(b.id, 'success')
    assert(done.result.includes((await get(a.id)).result))
    await owner('start_project', batch(done), 409)
    for (const t of [manual, foreign, other]) assert(!(await get(t.id)).execution)
  })
  await t.test(
    'large prerequisite results fit in one request without changing the source cards',
    async () => {
      const lengths = [27026, 13258, 71171, 59886, 18525, 23164]
      const deps = []
      async function add(result) {
        const input = await create('source ' + deps.length, initial.me.id, [], false)
        await owner('update_task', { ...ids, taskId: input.id, result, status: 'done' })
        deps.push(input.id)
      }
      for (const length of lengths) await add('я'.repeat(length))
      const run = async () => wait((await create('Large input check', codex, deps)).id, 'success')
      const first = await run()
      const full = JSON.parse(first.result)
      assert(full.length > 213030 && full.length <= 256000)
      assert(!first.execution.shortenedInputs)
      assert.deepEqual(
        full.inputs.map((i) => i.length),
        lengths,
      )
      const large = 'begin' + '😀"\n\\'.repeat(22000) + 'final'
      await add(large)
      await add('short')
      const next = await run()
      const { inputs, length } = JSON.parse(next.result)
      assert(length <= 256000 && length > 250000)
      assert.equal(inputs.length, deps.length)
      assert.equal(next.execution.shortenedInputs, inputs.filter((i) => i.partial).length)
      assert(inputs.every((i) => i.valid))
      assert(inputs.at(-2).partial)
      assert.equal(inputs.at(-2).first, 'begin')
      assert.equal(inputs.at(-2).last, 'final')
      assert.equal(inputs.at(-1).first, 'short')
      assert.equal((await get(deps.at(-2))).result, large)
    },
  )
  await t.test('auth probe and official login flow, all three client event formats', async () => {
    await writeFile(join(dir, 'obsolete'), '')
    assert.equal((await owner('client/Grok')).state, 'outdated')
    await guest('client/Grok/update', { confirm: true }, 403)
    await owner('client/Grok/update', {}, 400)
    assert.equal((await owner('client/Grok')).state, 'outdated')
    await owner('client/Grok/update', { confirm: true })
    assert.equal((await owner('client/Grok')).state, 'login')
    await owner('client/Grok/login', {})
    const grokTask = await create('Third', grok, [], false)
    for (let i = 0; i < 100 && (await owner('client/Grok')).state === 'waiting'; i++) await sleep(50)
    assert.equal((await owner('client/Grok')).state, 'ready')
    await owner('start_task', { ...ids, taskId: grokTask.id, version: 1 })
    const [a, b] = await Promise.all([create('One', codex), create('Two', claude)])
    const replies = await Promise.all([a, b, grokTask].map((v) => wait(v.id, 'success')))
    for (const item of replies) {
      assert.equal(item.status, 'done')
      assert.equal(item.progress, 100)
      assert.equal(item.result, 'Готово · ' + item.title + ' ·')
    }
  })
  await t.test(
    'one profile receives only the skills needed on each call, no additional requests',
    async () => {
      const log = join(dir, 'skill-log')
      await writeFile(join(dir, 'check-skills'), '')
      const cases = [
        ['Проверь формулировку глазами новичка', ['reader']],
        ['Напиши функцию и тесты', ['developer', 'tester']],
        [
          'Напиши код, добавь тесты, переведи текст и составь сводку',
          ['developer', 'tester', 'translator', 'summarizer'],
        ],
        ['Переведи описание товара', ['translator']],
        ['Задание 4', []],
      ]
      for (const [title, expected] of cases) {
        const t = await create(title, codex)
        assert.deepEqual((await wait(t.id, 'success')).execution.skills, expected)
      }
      await unlink(join(dir, 'check-skills'))
      const prompts = (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.equal(prompts.length, cases.length)
      for (const [index, record] of prompts.entries()) {
        assert.equal(record.title, cases[index][0])
        assert.deepEqual(
          record.skills.map((s) => s.name),
          cases[index][1],
        )
        for (const skill of record.skills) {
          const source = await readFile(join('server/skills', skill.name, 'SKILL.md'), 'utf8')
          assert.equal(skill.instructions, source.split('\n---\n')[1].trim())
          assert(!(await readFile(join(dir, 'workspace.json'), 'utf8')).includes(skill.instructions))
        }
      }
    },
  )
  await t.test('queue, duplicate protection, cancellation and approval before dependencies', async () => {
    const auto = await create('source', codex)
    const child = await create('destination', claude, [auto.id])
    assert.equal((await wait(child.id, 'success')).status, 'done')
    await owner('update_project', { ...ids, name: 'Team', color: 'blue', requireReview: true })
    const a = await create('long', codex)
    const running = await wait(a.id, 'running')
    const b = await create('next', codex)
    const c = await create('last', claude, [b.id])
    await sleep(220)
    assert.equal((await get(b.id)).execution.state, 'queued')
    await owner('start_task', { ...ids, taskId: b.id, version: b.version }, 409)
    await guest('update_task', { ...ids, taskId: c.id, title: 'edited' }, 400)
    await owner('cancel_run', { ...ids, taskId: a.id, runId: running.execution.id })
    const before = await wait(b.id, 'success')
    assert.equal(before.status, 'review')
    assert.equal((await get(c.id)).execution.state, 'queued')
    await owner('update_task', { ...ids, taskId: b.id, version: before.version, status: 'done' })
    const after = await wait(c.id, 'success')
    assert.ok(after.result.includes(before.result))
    assert.equal((await get(a.id)).execution.state, 'stopped')
  })
  await t.test('API key sign-ins fail closed, errors are sanitized and retry works', async () => {
    await writeFile(join(dir, 'api'), '')
    const a = await create('API denied', claude)
    const failed = await wait(a.id, 'failed')
    assert.match(failed.execution.stage, /API/)
    assert(!failed.execution.quota)
    assert.ok(!(await readFile(join(dir, 'starts'), 'utf8')).includes('API denied'))
    await unlink(join(dir, 'api'))
    await owner('start_task', { ...ids, taskId: a.id, version: failed.version })
    await wait(a.id, 'success')
    const b = await create('fail', codex)
    const transient = await wait(b.id, 'failed')
    assert.match(transient.execution.stage, /Лимит/)
    assert(!transient.execution.quota)
    assert.ok(!(await readFile(join(dir, 'workspace.json'), 'utf8')).includes('HIDDEN-TEST-CONTENT'))
  })
  await t.test('restart does not replay an interrupted job', async () => {
    const a = await create('long', claude)
    await wait(a.id, 'running')
    await sleep(250)
    child.kill('SIGKILL')
    await once(child, 'exit')
    await start()
    assert.match((await wait(a.id, 'failed')).execution.stage, /перезапущен/)
  })
})
