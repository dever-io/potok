import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { mockClients } from './clients.mjs'

test('personal pipelines', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-scheduled-'))
  Object.assign(process.env, await mockClients(dir), { POTOK_DATA: dir })
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await import('../server/store.mjs')
  const { mutate } = await import('../server/actions.mjs')
  const { initializeRunner } = await import('../server/runner.mjs')
  const { tick, pipelineStatus, pipelineAction, initializePipelines, runView } =
    await import('../server/pipelines.mjs')
  const { endpoint, vault } = await import('../server/webhook.mjs')
  const {
    data: {
      me,
      teams: [team],
    },
  } = store.newSession(null, null, null, true)
  const userId = me.id,
    teamId = team.id,
    auth = { userId, device: true }
  const edit = async (projectId, change) => {
    const { revise, applyRevision } = await import('../server/revisions.mjs')
    const get = () => store.db.teams[0].projects.find((p) => p.id === projectId)
    const req = {
      ...auth,
      protocol: 'http',
      get: (k) => (k === 'origin' ? 'http://localhost' : 'localhost'),
      body: {
        projectId,
        teamId,
        provider: 'ChatGPT',
        confirmed: true,
        goal: JSON.stringify([{ block: 'A', ...change }]),
        versions: get().tasks.map((t) => [t.id, t.version]),
      },
    }
    let ticket
    await revise(req, {
      once() {},
      off() {},
      json(data) {
        ticket = data.ticket
      },
    })
    applyRevision({ ...req, body: { teamId, projectId, ticket } })
    return get().tasks[0]
  }
  const create = (name) => mutate('create_project', { teamId, name, color: 'purple' }, auth).id
  const make = (projectId, title, depends = [], assignee = team.agents[0].id) =>
    mutate('create_task', { teamId, projectId, assignee, title, depends }, auth)
  const action = (projectId, name, args) => pipelineAction(userId, name, { teamId, projectId, ...args })
  const get = (projectId) => pipelineStatus(userId).find((f) => f.projectId === projectId)
  const future = (days) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    d.setHours(10, 30, 0, 0)
    return d
  }
  const until = async (fn) => {
    for (let i = 0; i < 160; i++) {
      if (await fn()) return
      await delay(40)
    }
    assert.fail('timeout')
  }
  initializeRunner()
  initializePipelines()
  await t.test('SRT, CSV, JSON, code and Markdown survive parallel steps and a manual review', async () => {
    const projectId = create('Открытие кофейни')
    const call = (name, args) => action(projectId, name, args)
    const inputs = [
      ['Субтитры', '1\n00:00:00,000 --> 00:00:04,000\nОткрываемся в 8 утра ☕'],
      ['Продажи', 'товар,цена,штук\n"Латте, 300 мл",240,12\nЭспрессо,150,8'],
      ['Итог', '{"checks":20,"revenue":4080,"currency":"RUB"}'],
      ['Код', 'function average(sum, count) {\n  return count ? sum / count : 0\n}'],
      ['План', '## Открытие\n- [x] Зал готов\n- [ ] Проверить кассу'],
    ]
    const ids = inputs.map(([title]) => make(projectId, title, [], null).id)
    const branches = [
      ['Ролик', [0, 4]],
      ['Сверка выручки', [1, 2]],
      ['Проверка расчёта', [2, 3]],
    ]
    const work = branches.map(([title, indexes], i) =>
      make(
        projectId,
        title,
        indexes.map((j) => ids[j]),
        team.agents[i].id,
      ),
    )
    make(
      projectId,
      'Приёмка',
      work.map((item) => item.id),
      null,
    )
    const { digest } = await call('preview')
    const { id: runId } = await call('start', { digest })
    const view = () => runView(userId, runId)
    const answer = (i, result) => call('manual', { runId, taskId: view().tasks.at(i).id, result })
    await assert.rejects(answer(-1, 'Рано'), /предыдущие шаги/)
    for (const [i, [, text]] of inputs.entries()) await answer(i, text)
    // The test Grok profile starts signed out. Only its branch needs a retry.
    const { signIn, probe } = await import('../server/clients.mjs')
    const lastBranch = () => view().tasks.at(-2)
    await until(() => lastBranch().execution.state === 'failed' && view().done === inputs.length + 2)
    assert.match(lastBranch().execution.stage, /вход/)
    signIn('Grok')
    await until(async () => (await probe('Grok')).state === 'ready')
    await call('retry', { runId, taskId: lastBranch().id })
    await until(() => view().done === inputs.length + branches.length)
    assert.equal(view().state, 'manual')
    for (const [i, [title, indexes]] of branches.entries()) {
      const expected = indexes.map((j) => inputs[j][1]).join(' ')
      assert.equal(view().tasks[inputs.length + i].result, 'Готово · ' + title + ' · ' + expected)
    }
    await answer(-1, 'Проверено')
    assert.equal(view().state, 'done')
  })
  await t.test('a plan keeps skill hints per step and recomputes them after a task edit', async () => {
    const assignee = team.agents[0].id
    const plan = ['writer', 'analyst'].map((skill, index) => ({
      title: 'Этап ' + (index + 1),
      assignee,
      skill,
      description: 'Из брифа',
      depends: index ? [1] : [],
    }))
    const projectId = mutate('apply_plan', { teamId, name: 'Auto', plan }, auth).id
    const preview = await action(projectId, 'preview')
    assert.deepEqual(
      preview.plan.steps.map((s) => s.skill),
      ['writer', 'analyst'],
    )
    const { id: runId } = await action(projectId, 'start', { digest: preview.digest })
    const view = () => runView(userId, runId)
    await until(() => view().state === 'done')
    assert.deepEqual(
      view().tasks.map((t) => t.execution.skills),
      [['writer'], ['analyst']],
    )
    const edited = await edit(projectId, { title: 'Перевести текст' })
    assert.equal(edited.skill, undefined)
    assert.equal((await action(projectId, 'preview')).plan.steps[0].skill, undefined)
  })
  await t.test('daily DAG, exactly once, private hook, no replays or edited instructions', async () => {
    const projectId = create('Daily')
    const call = (name, args) => action(projectId, name, args)
    const first = make(projectId, 'Prepare')
    make(projectId, 'Check', [first.id], team.agents[1].id)
    const hook = { url: 'https://receiver.test/private-path', token: 'secret-value-in-vault' }
    for (const raw of [
      'http://receiver.test/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://receiver.test/?key=foo',
      'https://me:pw@host.test',
    ])
      assert.throws(() => endpoint(raw))
    await call('hook', { hook })
    const { digest } = await call('preview')
    const schedule = { at: '09:00', auto: true }
    await call('schedule', { digest, schedule, host: 'receiver.test' })
    tick(future(1))
    tick(future(1))
    assert.equal(get(projectId).runs.length, 1)
    await until(() => get(projectId).runs[0].delivery === 'sent')
    const response = await vault('read', 'last-request')
    const payload = JSON.parse(response.bytes)
    assert.match(payload.steps[1].result, /Готово · Prepare/)
    assert.equal(response.token, hook.token)
    assert.ok(!response.bytes.includes(hook.token))
    await assert.rejects(call('send', { runId: payload.runId, host: 'receiver.test' }), /уже/)
    const publicState = JSON.stringify(store.snapshot(userId))
    assert.ok(!publicState.includes(payload.runId))
    assert.ok(!publicState.includes('Готово · Prepare'))
    assert.ok(!JSON.stringify(pipelineStatus(userId, teamId)).includes('receiver.test'))
    const raw = await readFile(join(dir, 'workspace.json'), 'utf8')
    assert.ok(!raw.includes(hook.token) && !raw.includes('private-path'))
    const shared = await call('export', { digest })
    assert.doesNotMatch(JSON.stringify(shared), /receiver.test|private-path|secret-value|schedule|result/)
    await edit(projectId, { description: 'Edited' })
    tick(future(2))
    assert.equal(get(projectId).schedule.enabled, false)
    assert.equal(get(projectId).runs.length, 1)
    await assert.rejects(call('start', { digest }), /изменилась/)
    await call('unhook')
  })
  await t.test('failed daily run pauses; share the exact version, no partial results', async () => {
    const projectId = create('Clients')
    const call = (name, args) => action(projectId, name, args)
    const first = make(projectId, 'fail')
    const { digest } = await call('preview')
    await call('schedule', { digest, schedule: { at: '08:30', auto: false } })
    tick(future(1))
    await until(() => get(projectId).schedule.enabled === false)
    tick(future(2))
    const { runs } = get(projectId)
    assert.equal(runs.length, 1)
    const runId = runs[0].id
    assert.match(runView(userId, runId).tasks[0].execution.stage, /Лимит/)
    await edit(projectId, { title: 'Changed' })
    const copy = await call('export', { sourceId: runId, digest })
    assert.equal(copy.plan.steps[0].title, 'fail')
    const file = { format: 'potok-results-1', digest, ticket: copy.ticket, results: ['Reply'] }
    await assert.rejects(call('import', { file: { ...file, digest: 'a'.repeat(64) } }), /другой/)
    const { id } = await call('import', { file })
    assert.equal(runView(userId, id).tasks[0].result, 'Reply')
    assert.equal(runView(userId, id).delivery, undefined)
    await assert.rejects(call('import', { file }), /завершена/)
    await call('stop', { runId })
  })
  await t.test('revocation, strict format, expiry, cycle defense, no exported keys', async () => {
    const projectId = create('Private')
    const call = (name, args) => action(projectId, name, args)
    make(projectId, 'One')
    const { digest } = await call('preview')
    const copy = await call('export', { digest })
    const file = { format: 'potok-results-1', digest, ticket: copy.ticket, results: ['Reply'] }
    await call('revoke', { id: get(projectId).grants[0].id })
    await assert.rejects(call('import', { file }), /отозвана/)
    await assert.rejects(call('import', { file: copy }), /использована/)
    copy.ticket = store.secret()
    await assert.rejects(call('import', { file: { ...copy, hook: { url: 'url' } } }), /формат/)
    await assert.rejects(call('import', { file: { ...copy, until: Date.now() - 1 } }), /истёк/)
    copy.plan.steps[0].depends = [0]
    await assert.rejects(call('import', { file: copy }), /цикл/)
    make(projectId, 'ptk_' + store.secret())
    await assert.rejects(call('export', { digest: (await call('preview')).digest }), /секрет/)
    assert.equal(get(projectId).runs.length, 0)
  })
  await t.test('manual input gates clients and guest runs cannot use a local secret', async () => {
    const projectId = create('Test manual')
    const call = (name, args) => action(projectId, name, args)
    const parent = make(projectId, 'Brief', [], null)
    make(projectId, 'Work', [parent.id])
    const { plan } = await call('preview')
    const file = { format: 'potok-run-1', plan, ticket: store.secret(), until: Date.now() + 86400000 }
    await call('preview', { file })
    assert.ok(!get(projectId))
    const { id: runId } = await call('import', { file })
    const r = runView(userId, runId)
    assert.equal(r.state, 'manual')
    assert.equal(r.tasks[1].execution.state, 'queued')
    await call('manual', { runId, taskId: r.tasks[0].id, result: 'Ready' })
    await until(() => runView(userId, runId).state === 'done')
    assert.match((await call('results', { runId })).results[1], /Ready/)
    await call('hook', { hook: { url: 'https://receiver.test/test', token: 'example' } })
    await assert.rejects(call('send', { runId, host: 'receiver.test' }), /недоступна/)
    await call('delete', { runId })
    await assert.rejects(call('import', { file }), /использована/)
  })
})
