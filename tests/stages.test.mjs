import assert from 'node:assert/strict'
import test from 'node:test'
import { stageLayout, blockLabel } from '../src/layout.js'

const tasks = [
  { id: 'A', depends: [] },
  { id: 'B', depends: ['A'] },
  { id: 'C', depends: ['A'] },
  { id: 'D', depends: ['B', 'C'] },
  { id: 'E', depends: ['B'] },
  { id: 'F', depends: [] },
  { id: 'G', depends: ['A', 'D'] },
]

test('color stages keep parallel branches together and separate only isolated tasks', () => {
  assert.deepEqual(stageLayout(tasks), {
    stages: [
      { rank: 0, items: [0] },
      { rank: 1, items: [1, 2] },
      { rank: 2, items: [3, 4] },
      { rank: 3, items: [6] },
    ],
    independent: [5],
  })
})

test('hidden dependencies and successors still determine stage number and task letters', () => {
  const { stages, independent } = stageLayout(tasks, new Set(['A', 'D', 'F']))
  assert.deepEqual(stages, [
    { rank: 0, items: [0] },
    { rank: 2, items: [3] },
  ])
  assert.deepEqual(independent.map(blockLabel), ['F'])
  assert.deepEqual(stageLayout(tasks, new Set()), { stages: [], independent: [] })
})

test('projects with only independent tasks have no empty stage', () => {
  assert.deepEqual(stageLayout([tasks[0], tasks[5]]), { stages: [], independent: [0, 1] })
})
