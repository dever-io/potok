import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { strFromU8, unzipSync } from 'fflate'

test('local archives', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-results-'))
  process.env.POTOK_DATA = dir
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await import('../server/store.mjs')
  const { packResults, results, initializeResults } = await import('../server/results.mjs')
  const { mutate } = await import('../server/actions.mjs')
  await t.test('keep full text and use only generated filenames for code', () => {
    const ticks = String.fromCharCode(96).repeat(3)
    const text = [
      'Файл ../../weird.py',
      ticks + 'python',
      'print(42)',
      ticks,
      '~~~../other',
      'data',
      '~~~~',
      ticks + 'js',
      'unfinished',
    ].join('\r\n')
    const { bytes, count } = packResults({
      name: '../a',
      mode: 'task',
      rows: [{ title: '../a', result: text, status: 'done' }],
    })
    const files = unzipSync(bytes)
    assert.equal(count, 2)
    assert.deepEqual(Object.keys(files).sort(), [
      '01-result.txt',
      'code/01-01.py',
      'code/01-02.txt',
      'manifest.json',
    ])
    assert.equal(strFromU8(files['01-result.txt']), text)
    assert.equal(strFromU8(files['code/01-01.py']), 'print(42)\r\n')
    assert.equal(strFromU8(files['code/01-02.txt']), 'data\r\n')
    const long = '~'.repeat(119998) + '\nx'
    assert.equal(packResults({ rows: [{ result: long }] }).count, 0)
  })
  await t.test(
    'archive revised answers once, enforce local ownership and clean up after deletion',
    async () => {
      const {
        data: {
          me,
          teams: [team],
        },
      } = store.newSession(null, null, null, true)
      const ctx = { teamId: team.id, projectId: team.projects[0].id }
      const auth = { userId: me.id, device: true }
      initializeResults()
      const { id } = mutate('create_task', { ...ctx, title: 'Versions' }, auth)
      const query = (opts = {}) => {
        let answer
        results(
          { ...auth, params: { projectId: ctx.projectId }, ...opts },
          {
            json({ items }) {
              answer = items.filter((i) => i.id === id)
            },
          },
        )
        return answer
      }
      assert.equal(query().length, 0)
      const update = (result) => mutate('update_task', { ...ctx, taskId: id, result }, auth)
      update('first')
      update('second')
      update('second')
      assert.equal(query().length, 2)
      assert.throws(() => query({ device: false }), /локально/)
      assert.throws(() => query({ userId: 'not-in-team' }), /доступ/)
      assert.equal(query({ userId: team.members[1].id }).length, 0)
      const path = join(dir, 'results', 'board', ctx.projectId, id, query()[0].file)
      assert.ok((await readFile(path)).length > 0)
      mutate('delete_task', { ...ctx, taskId: id }, auth)
      assert.equal(query().length, 0)
      await assert.rejects(readFile(path), { code: 'ENOENT' })
    },
  )
})
