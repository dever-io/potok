import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excerpts, eligible, excerptLimit, fileLimit } from '../src/planContext.js'
import { projectCopy } from '../src/archive.js'
import { zipSync } from 'fflate'
import { mockClients } from './clients.mjs'

const folder = await mkdtemp(join(tmpdir(), 'potok-plan-'))
Object.assign(process.env, await mockClients(folder), { POTOK_DATA: folder })
after(() => rm(folder, { recursive: true, force: true }))
const { preparePlan, parsePlan, plan } = await import('../server/planner.mjs')
const { runPreview } = await import('../server/runner.mjs')
const { mutate } = await import('../server/actions.mjs')
const store = await import('../server/store.mjs')
const body = {
  confirmed: true,
  provider: 'ChatGPT',
  mode: 'prompt',
  goal: 'Открыть студию',
  roles: ['ChatGPT'],
  existing: [],
  files: [],
}
const files = [{ path: 'README.md', text: 'Описание проекта' }]

test('planning excerpts prioritize documentation and reject hidden, sensitive and binary content', async () => {
  for (const path of [
    '../main.js',
    'secret.py',
    'src/auth.ts',
    '.env',
    'dist/app.js',
    'src/credentials/README.md',
    'id_rsa',
    'config.ts',
    'foo.min.js',
  ])
    assert.equal(eligible(path), false, path)
  const entry = (path, text) => ({ path, file: new File([text], path) })
  const rows = await excerpts([
    entry('index.js', 'password=private'),
    entry('main.swift', 'binary\0'),
    entry('app.py', 'a'.repeat(270000)),
    entry('README.md', 'Цель' + 'x'.repeat(3000)),
    entry('src/index.js', 'export const a=3'),
    entry('api.ts', 'x'.repeat(2500) + '\nclient_secret: unlisted'),
    entry('index.ts', new Uint8Array([0xff])),
    ...Array.from({ length: 10 }, (_, i) => entry('src/sample' + i + '.js', 'hello')),
  ])
  assert.equal(rows.length, fileLimit)
  assert.equal(rows[0].text.length, excerptLimit)
  assert.equal(rows[0].truncated, true)
  assert.deepEqual(rows.map((x) => x.path).slice(0, 2), ['README.md', 'src/index.js'])
  assert.ok(rows.slice(2).every((r) => r.path.startsWith('src/sample')))
  const empty = await projectCopy([new File([zipSync({ '.env': new Uint8Array([4]) })], 'Пусто.zip')])
  assert.deepEqual(empty.entries, [])
  assert.equal(empty.name, 'Пусто')
})

test('only local, confirmed drafts can send approved content', async () => {
  for (const updates of [
    { confirmed: false },
    { files },
    { mode: 'analyze' },
    { goal: ' ' },
    { goal: 'token=123' },
    { existing: ['пароль: test'] },
    { mode: 'analyze', files: [{ path: '.env', text: 'hi' }] },
    { mode: 'analyze', files: [{ path: 'main.ts', text: 'apiKey=hidden' }] },
    { provider: 'API' },
    { projectId: 'any' },
  ]) {
    assert.throws(() => preparePlan({ ...body, ...updates }))
  }
  await assert.rejects(plan({ device: false, body }, {}), { status: 403 })
  await assert.rejects(
    plan(
      {
        device: true,
        get: (k) => (k === 'origin' ? 'https://bad.test' : 'localhost'),
        protocol: 'http',
        body,
      },
      {},
    ),
    { status: 403 },
  )
  const { prompt } = preparePlan({ ...body, mode: 'analyze', goal: '', files })
  assert.match(prompt, /in English/)
  assert.match(preparePlan(body, 'ru').prompt, /in Russian/)
  const data = JSON.parse(prompt.split('\n').at(-1))
  assert.deepEqual(data.files, files)
  assert.deepEqual(data.roles, ['human', 'ChatGPT'])
  assert.deepEqual(JSON.parse(preparePlan(body).prompt.split('\n').at(-1)).files, [])
})

test('invalid or executable model data cannot be turned into cards', () => {
  const first = { title: 'Проверить', description: 'Результат', depends: [], role: 'Grok' }
  const second = { title: 'Завершить', description: 'Итог', depends: [1], role: 'ChatGPT' }
  const proposal = (changes = {}) =>
    JSON.stringify({
      variants: ['A', 'B'].map((name) => ({ name, tasks: [first, { ...second, ...changes }] })),
    })
  const result = parsePlan('```json\n' + proposal() + '\n```', ['ChatGPT'])
  assert.deepEqual(
    result.variants[1].tasks.map((t) => t.role),
    ['human', 'ChatGPT'],
  )
  for (const bad of [
    'content',
    '{}',
    proposal({ autoRun: true }),
    proposal({ depends: [2] }),
    proposal({ depends: [1, 1] }),
    proposal({ depends: [0] }),
    proposal({ description: 'secret: hidden' }),
  ]) {
    assert.throws(() => parsePlan(bad, []), { status: 422 })
  }
})

test('temporary client slot excludes concurrent requests and leaves no persisted draft', async () => {
  const { prompt } = preparePlan(body)
  const first = runPreview('ChatGPT', prompt, new AbortController())
  await assert.rejects(runPreview('ChatGPT', prompt, new AbortController()), { status: 409 })
  assert.equal(parsePlan(await first, body.roles).variants.length, 2)
  assert.equal(store.db.revision, 0)
  assert.equal((await readFile(join(folder, 'starts'), 'utf8')).trim(), 'Project plan')
})

test('atomic create and append preserve links and layout, reject invalid steps and never execute tasks', () => {
  const { data } = store.newSession(null, undefined, undefined, true)
  const team = data.teams[0],
    teamId = team.id
  const auth = { userId: data.me.id, device: true }
  const step = { title: 'Новая задача', assignee: team.agents[0].id, description: 'Результат', depends: [] }
  const input = {
    teamId,
    name: 'Проверенный план',
    plan: [step, { ...step, title: 'Приёмка', assignee: data.me.id, depends: [1] }],
  }
  const rev = store.db.revision
  for (const last of [
    { depends: [2] },
    { depends: [1, 1] },
    { assignee: '0000000000000000' },
    { autoRun: true },
    { skill: '../../secret' },
  ])
    assert.throws(() => mutate('apply_plan', { ...input, plan: [step, { ...step, ...last }] }, auth))
  assert.throws(() => mutate('apply_plan', input, { ...auth, autoRun: true }))
  assert.throws(() => mutate('apply_plan', input, { ...auth, mcp: true, teamId, agentId: step.assignee }))
  assert.equal(store.db.revision, rev)
  const { id: projectId } = mutate('apply_plan', input, auth)
  const find = () => store.db.teams[0].projects.find((p) => p.id === projectId)
  const [a, b] = find().tasks
  assert.ok(b.x > a.x)
  assert.deepEqual(b.depends, [a.id])
  assert.throws(() => mutate('apply_plan', input, auth))
  assert.throws(() => mutate('apply_plan', { ...input, projectId }, auth))
  mutate('apply_plan', { teamId, projectId, plan: input.plan }, { ...auth, mcp: true, teamId })
  assert.deepEqual(find().tasks.slice(0, 2), [a, b])
  const [, , c, d] = find().tasks
  assert.ok(c.y > a.y)
  assert.deepEqual(d.depends, [c.id])
  assert.ok(find().tasks.every((t) => !t.execution && t.status === 'todo'))
  assert.doesNotMatch(JSON.stringify(store.db), /Открыть студию/)
})

test('specialties are accepted only from the shared role catalog and only when offered', () => {
  const roles = ['ChatGPT/writer', 'ChatGPT/editor', 'Claude']
  const { prompt } = preparePlan({ ...body, roles })
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).roles, ['human', ...roles])
  const option = {
    name: 'copy',
    tasks: [{ title: 'Edit', description: 'Final version', depends: [], role: 'ChatGPT/editor' }],
  }
  const response = JSON.stringify({ variants: [option, option] })
  const suggested = { name: 'Universal', tasks: [{ ...option.tasks[0], role: 'Claude', skill: 'editor' }] }
  const result = JSON.stringify({ variants: [suggested, suggested] })
  assert.equal(parsePlan(result, roles).variants[0].tasks[0].skill, 'editor')
  assert.equal(parsePlan(result, []).variants[0].tasks[0].skill, undefined)
  assert.throws(() => parsePlan(result.replace('"skill":"editor"', '"skill":"untrusted"'), roles))
  assert.equal(parsePlan(response, roles).variants[0].tasks[0].role, 'ChatGPT/editor')
  assert.equal(parsePlan(response, ['ChatGPT/writer']).variants[0].tasks[0].role, 'human')
  assert.throws(() => preparePlan({ ...body, roles: ['ChatGPT/nonexistent'] }))
  assert.throws(() => preparePlan({ ...body, roles: ['ChatGPT'], instructions: 'do not send' }))
})
