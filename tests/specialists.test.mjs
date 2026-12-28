import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { specialties, planningRole, planningRoles, proposedAssignee } from '../src/specialties.js'
import { parseChatPlan, selectedSteps, chatInstructions, maxChatSize } from '../src/chatDraft.js'
import en from '../src/chatExample.json' with { type: 'json' }
import ru from '../src/chatExample.ru.json' with { type: 'json' }

test('role suggestions distinguish profiles without leaking names, instructions or IDs', () => {
  const agents = Object.keys(specialties).map((specialty, i) => ({
    id: String(i),
    name: 'Private',
    instructions: 'secret',
    provider: 'Claude',
    specialty,
  }))
  for (const agent of agents) {
    const role = planningRole(agent)
    assert(planningRoles.includes(role))
    assert.equal(proposedAssignee(agents, role, 'me'), agent.id)
    assert.doesNotMatch(role, /Private|secret|[0-9]/)
    for (const lang of ['ru', 'en']) assert(specialties[agent.specialty][lang][2].length >= 80)
  }
  assert.equal(proposedAssignee(agents, 'human', 'me'), 'me')
  assert.equal(proposedAssignee(agents, 'Grok/tester', 'me'), 'me')
  assert.equal(proposedAssignee([...agents, { id: 'plain', provider: 'Claude' }], 'Claude', 'me'), 'plain')
})

test('chat plan drafts preserve direct inputs, reindex omissions, support both languages and skill example', async () => {
  for (const fixture of [en, ru]) {
    const { plan } = parseChatPlan('```json\n' + JSON.stringify(fixture) + '\n```')
    assert.deepEqual(plan, fixture.plan)
    const selected = selectedSteps(
      plan.map((row, i) => ({ ...row, enabled: i !== 1, assignee: i === 3 ? 'me' : '' })),
    )
    assert.deepEqual(
      selected.map((t) => t.depends),
      [[], [1], [2]],
    )
    assert.equal(selected[2].assignee, 'me')
    assert.equal(selected[0].assignee, null)
    assert(!('specialty' in selected[0]))
  }
  for (const lang of [true, false])
    assert.equal(parseChatPlan(chatInstructions(lang).split('\n').at(-1)).plan.length, 2)
  const skill = await readFile('.agents/skills/flockwork-plan/SKILL.md', 'utf8')
  for (const [, example] of skill.matchAll(/```json\n(.*?)\n```/gs))
    assert.equal(parseChatPlan(example).plan.length, 2)
})

test('untrusted chat input cannot import commands, credentials, profiles, cycles or unbounded tasks', () => {
  for (const patch of [
    { assignee: '0000000000000000' },
    { autoRun: true },
    { specialty: 'superuser' },
    { depends: [0] },
    { depends: [1, 1] },
    { depends: [2] },
    { depends: [1.5] },
    { depends: [-1] },
    { depends: ['1'] },
    { title: ' ' },
    { description: 'token=private' },
    { title: 'a'.repeat(91) },
    { description: 'b'.repeat(1501) },
  ]) {
    assert.throws(() =>
      parseChatPlan(JSON.stringify({ name: 'test', plan: [en.plan[0], { ...en.plan[1], ...patch }] })),
    )
  }
  for (const v of [
    null,
    {},
    [],
    { ...en, name: 'secret: private' },
    { ...en, projectId: 'fake' },
    { ...en, plan: [] },
    { ...en, plan: Array(21).fill(en.plan[0]) },
  ])
    assert.throws(() => parseChatPlan(JSON.stringify(v)))
  assert.throws(() => parseChatPlan(' '.repeat(maxChatSize + 1)))
})
