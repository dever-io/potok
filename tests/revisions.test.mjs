import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mockClients } from './clients.mjs'
import { blockLabel } from '../src/layout.js'

test('text-only project revisions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'flockwork-edit-'))
  Object.assign(process.env, await mockClients(dir), { POTOK_DATA: dir })
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await import('../server/store.mjs')
  const { mutate } = await import('../server/actions.mjs')
  const { revise, applyRevision } = await import('../server/revisions.mjs')
  const {
    me,
    teams: [team],
  } = store.newSession(null, null, null, true).data
  const auth = { userId: me.id, device: true }
  const projectId = mutate('create_project', { teamId: team.id, name: 'Project', color: 'blue' }, auth).id
  const ids = { teamId: team.id, projectId }
  const act = (op, data) => mutate(op, { ...ids, ...data }, auth)
  const first = act('create_task', {
    title: 'Бриф',
    description: 'Аудитория и бюджет',
    assignee: team.agents[0].id,
  })
  const second = act('create_task', { title: 'Итог', depends: [first.id] })
  const current = () => store.db.teams[0].projects.find((p) => p.id === projectId)
  const req = (body) => ({
    ...auth,
    protocol: 'http',
    get: (k) => (k === 'origin' ? 'http://localhost' : 'localhost'),
    body: { ...ids, ...body },
  })
  async function preview(goal, options = {}) {
    const request = req({
      provider: 'ChatGPT',
      confirmed: true,
      goal: typeof goal === 'string' ? goal : JSON.stringify(goal),
      versions: current().tasks.map((t) => [t.id, t.version]),
      ...options,
    })
    let result
    const response = Object.assign(new EventEmitter(), {
      json: (data) => {
        result = data
      },
    })
    await revise(request, response)
    return result
  }
  assert.equal(blockLabel(26), 'AA')
  assert.equal(current().requireReview, false)
  await t.test('no structural action on a single card, no implicit write or launch', async () => {
    for (const change of [
      { title: 'Arbitrary' },
      { depends: [] },
      { assignee: null },
      { description: 'Changed' },
    ])
      assert.throws(() => act('update_task', { taskId: second.id, ...change }))
    act('comment_task', { taskId: first.id, text: 'private comment' })
    act('update_task', { taskId: first.id, status: 'done', result: 'private result' })
    await writeFile(join(dir, 'check-skills'), '')
    const before = structuredClone(current())
    const plan = await preview('В блоке А убери бюджет')
    assert.equal(plan.tasks[0].description, 'Аудитория')
    assert.deepEqual(current(), before)
    const payload = await readFile(join(dir, 'skill-log'), 'utf8')
    assert.doesNotMatch(payload, /private comment|private result/)
    assert(!payload.includes(first.id))
    const extra = await preview(
      [
        { block: 'C', title: 'Вариант', description: 'Текст', after: ['A'] },
        { block: 'B', after: ['A', 'C'] },
      ],
      { ticket: plan.ticket },
    )
    act('comment_task', { taskId: first.id, text: 'new comment' })
    const accept = req({ ticket: extra.ticket })
    assert.throws(() => applyRevision({ ...accept, device: false }), { status: 403 })
    applyRevision(accept)
    const [a, b, c] = current().tasks
    assert.equal(a.id, first.id)
    assert.equal(a.description, 'Аудитория')
    assert.equal(a.result, 'private result')
    assert.equal(a.comments.length, 2)
    assert.equal(a.status, 'done')
    assert.deepEqual(b.depends, [a.id, c.id])
    assert(!current().tasks.some((t) => t.execution))
    assert.throws(() => applyRevision(accept), { status: 409 })
    assert.throws(() => applyRevision(req({ ticket: plan.ticket })), { status: 409 })
  })
  await t.test('invalid links, secrets, unsupported actions and stale snapshots are rejected', async () => {
    const before = structuredClone(current())
    for (const changes of [
      [{ block: 'C', after: ['B'] }],
      [{ block: 'B', after: ['X'] }],
      [{ block: 'A', autoRun: true }],
      [{ block: 'B', assignee: 'unknown' }],
    ])
      await assert.rejects(preview(changes))
    await assert.rejects(preview('password: my-private-password'))
    assert.deepEqual(current(), before)
    const { ticket } = await preview([{ block: 'C', remove: true }])
    act('update_task', { taskId: first.id, result: 'new version' })
    assert.throws(() => applyRevision(req({ ticket })), { status: 409 })
    assert.equal(current().tasks.length, 3)
    const again = await preview([{ block: 'C', remove: true }])
    applyRevision(req({ ticket: again.ticket }))
    assert.equal(current().tasks.length, 2)
    assert.deepEqual(current().tasks[1].depends, [first.id])
  })
})
