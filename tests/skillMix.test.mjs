import test from 'node:test'
import assert from 'node:assert/strict'
import { compose, readReport, blendRule } from '../server/skillMix.mjs'
import { extractReference } from '../server/onlineSkills.mjs'

const shared = 'Check React rendering and accessibility against the requested format in the brief.'
const task = { title: 'Optimize React rendering and improve accessibility' }
const matches = Array.from({ length: 16 }, (_, i) => ({
  info: { name: 'guide-' + i, source: 'anthropics/skills' },
  guidance: [
    shared,
    'You are a famous designer.',
    'Introduction',
    ...Array.from(
      { length: 32 },
      (_, j) =>
        'Use the “' + i + '” example to verify React rendering in case ' + j + ' with the requested input.',
    ),
  ].join('\n'),
}))

test('a shared context covers more than ten sources, removes repeated advice and does not leak raw text into metadata', () => {
  const { sources, externalReferences } = compose(task, matches)
  assert.equal(sources.length, 16)
  assert(sources.every((s) => s.excerpts > 0))
  assert.equal(externalReferences.length, 16)
  const text = JSON.stringify(externalReferences)
  assert(text.length <= 12000)
  assert(!text.includes('famous designer') && !text.includes('Introduction'))
  assert.equal(text.split(shared).length, 2)
  assert(!JSON.stringify(sources).includes('rendering'))
  assert.equal(compose(task, [matches[0], matches[0]]).sources.length, 1)
})
test('a nearly full prompt keeps complete useful excerpts and never sacrifices the task or original inputs', () => {
  for (const limit of [2, 87, 182, 255, 350, 550, 1199, 4800]) {
    const { externalReferences, limited } = compose(task, matches, limit)
    assert(JSON.stringify(externalReferences).length <= limit)
    if (limit < 350) assert(limited)
    if (limit > 180) assert(externalReferences.length)
    for (const ref of externalReferences) assert(ref.guidance.endsWith('.'))
  }
})
test('relevant techniques at the end of a long skill beat generic introductions', () => {
  const late = 'Use React rendering metrics to check accessibility changes under load.'
  const raw = [
    '---',
    'name: test-skill',
    'description: test',
    '---',
    ...Array.from(
      { length: 75 },
      (_, i) => 'In this example ' + i + ' the default application settings reflect a typical user scenario.',
    ),
    late,
  ].join('\n')
  const clean = extractReference(raw, 'test-skill')
  const { externalReferences } = compose(task, [{ info: matches[0].info, guidance: clean }])
  assert(externalReferences[0].guidance.startsWith(late))
})
test('the model can select an empty set or arbitrary subset in one turn and non-reporting clients stay compatible', () => {
  assert.match(blendRule, /any number including none/)
  const names = new Set(matches.map((m) => m.info.name))
  const selected = [...names].filter((_, i) => i % 3 !== 0)
  const text = 'Example code\n' + '~~~json\n{"ok":true}\n~~~'
  const read = (value) => readReport(value, '123', names)
  assert.deepEqual(read(text + '\n[[FW-123:' + selected.join(',') + ']]'), { result: text, used: selected })
  assert.deepEqual(read(text + '\n[[FW-123:]]'), { result: text, used: [] })
  assert.deepEqual(read(text), { result: text })
  assert.deepEqual(read(text + '\n[[FW-123:unknown]]'), { result: text })
  assert.deepEqual(read(text + '\n[[FW-123:guide-1,guide-1]]'), { result: text, used: ['guide-1'] })
  assert.equal(read(text + '\n[[FW-456:guide-1]]').result, text + '\n[[FW-456:guide-1]]')
  assert.throws(() => read('[[FW-123:guide-1]]'))
})
