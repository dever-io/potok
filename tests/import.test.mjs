import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanTasks } from '../src/importTasks.js'

function file(path, body) {
  const f = new File([body], path.split('/').at(-1))
  if (path.includes('/')) Object.defineProperty(f, 'webkitRelativePath', { value: path })
  return f
}
test('folder scan limits input, filters secret-like rows, preserves checkboxes', async () => {
  const unread = [
    '.env',
    'node_modules/pkg/index.js',
    '.git/README.md',
    'dist/foo.py',
    'keys/test.go',
    'assets.png',
    'config.json',
    'src/password.js',
  ].map((n) => file('sample/' + n, '// TODO: ignored'))
  let reads = 0
  for (const f of unread)
    f.text = async () => {
      reads++
      return ''
    }
  const result = await scanTasks([
    ...unread,
    file(
      'sample/README.md',
      '- [ ] Test\n- [x] Ready\n```md\n- [ ] skip sample\n```\n- [ ] API_KEY=do-not-send',
    ),
    file('sample/TODO.md', '- Test\n- Finish'),
    file('sample/src/app.ts', '// TODO: Run locally\nconst token="sensitive"\n// FIXME: password=1234567'),
  ])
  assert.equal(result.name, 'sample')
  assert.equal(reads, 0)
  assert.equal(result.scanned, 3)
  assert.equal(result.blocked, 2)
  assert.deepEqual(
    result.items.map((r) => [r.title, r.done]),
    [
      ['Test', false],
      ['Ready', true],
      ['Finish', false],
      ['Run locally', false],
    ],
  )
  assert.equal(result.items.at(-1).source, 'src/app.ts:1')
  assert.doesNotMatch(JSON.stringify(result), /sensitive|password|do-not-send/)
})
test('task lists accept CSV and JSON without executing or copying extra fields', async () => {
  const csv = file('Дела.csv', 'Задача;Описание;Статус\r\n"Проверить; экспорт";"Один\nДва";Готово')
  const json = file(
    'Мой.json',
    JSON.stringify({
      tasks: [
        'Запуск',
        { title: 'Ещё', description: 'Test', autoRun: true, assignee: 'another', token: 'untouched' },
      ],
    }),
  )
  const result = await scanTasks([csv, json])
  assert.equal(result.items.length, 3)
  assert.deepEqual(
    result.items.find((t) => t.done),
    { title: 'Проверить; экспорт', description: 'Один\nДва', done: true, source: 'Дела.csv:2' },
  )
  assert.doesNotMatch(JSON.stringify(result), /untouched|autoRun|assignee/)
  const invalid = await scanTasks([file('bad.json', '[oops')])
  assert.equal(invalid.skipped, 1)
  assert.equal(invalid.items.length, 0)
  const many = await scanTasks([
    file('big.md', Array.from({ length: 104 }, (_, i) => '- [ ] item ' + i).join('\n')),
  ])
  assert.equal(many.items.length, 100)
  assert.equal(many.limited, true)
})
test('imports create a new project atomically, sample opens without queuing jobs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-import-'))
  process.env.POTOK_DATA = dir
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await import('../server/store.mjs')
  const { mutate } = await import('../server/actions.mjs')
  const {
    data: {
      me,
      teams: [team],
    },
  } = store.newSession(null, null, null, true)
  const auth = { userId: me.id, device: true }
  const body = { teamId: team.id, name: 'Project', tasks: [{ title: 'A', done: true }, { title: 'B' }] }
  const run = (op, input, context = auth) => mutate(op, input, context)
  assert.throws(() => run('import_project', { ...body, tasks: [{ title: 'Bad', assignee: me.id }] }))
  assert.throws(() => run('import_project', body, { ...auth, autoRun: true }))
  const item = run('import_project', body)
  assert.throws(() => run('import_project', body), /уже есть/)
  assert.throws(() => run('import_project', body, { ...auth, userId: 'unknown' }))
  const p = store.db.teams[0].projects.find((p) => p.id === item.id)
  assert.deepEqual(
    p.tasks.map((t) => [t.status, t.assignee, t.execution]),
    [
      ['done', null, undefined],
      ['todo', null, undefined],
    ],
  )
  const example = { teamId: team.id }
  assert.throws(() => run('open_experiments', example, { ...auth, device: false }))
  const ids = run('open_experiments', example)
  assert.deepEqual(run('open_experiments', example), ids)
  const g = store.db.teams.find((g) => g.id === ids.teamId)
  assert.deepEqual(g.members, [me.id])
  assert.equal(g.projects[0].tasks.length, 6)
  assert.ok(g.projects[0].tasks.every((t) => t.result && !t.execution))
  const { pipelineAction } = await import('../server/pipelines.mjs')
  const { plan, manualCount } = await pipelineAction(me.id, 'preview', ids)
  assert.equal(manualCount, 1)
  assert.equal(plan.steps.filter((t) => t.agent?.provider === 'ChatGPT').length, 5)
  assert.deepEqual(plan.steps[2].depends, [1])
})
