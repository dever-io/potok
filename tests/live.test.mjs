import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Aedes } from 'aedes'
import { mockClients } from './clients.mjs'

test('temporary execution link', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-links-'))
  const broker = await Aedes.createBroker()
  const net = createServer(broker.handle).listen(0, '127.0.0.1')
  await once(net, 'listening')
  Object.assign(process.env, await mockClients(dir), {
    POTOK_DATA: dir,
    POTOK_TEST_MQTT_PORT: String(net.address().port),
  })
  const { newSession, hash } = await import('../server/store.mjs')
  const { mutate } = await import('../server/actions.mjs')
  const { pipelineAction, runView, pipelineStatus } = await import('../server/pipelines.mjs')
  const { liveAction, initializeLive, invitation } = await import('../server/live.mjs')
  const { channel } = await import('../server/channel.mjs')
  const { initializeRunner } = await import('../server/runner.mjs')
  initializeLive()
  initializeRunner()
  const {
    data: {
      me: { id: userId },
      teams: [team],
    },
  } = newSession(null, null, null, true)
  const teamId = team.id
  const profile = { userId, device: true }
  const projectId = mutate('create_project', { teamId, name: 'Link test', color: 'orange' }, profile).id
  const ctx = { teamId, projectId }
  mutate(
    'create_task',
    { ...ctx, title: 'Run elsewhere', description: 'private-text'.repeat(950), assignee: team.agents[0].id },
    profile,
  )
  const preview = await pipelineAction(userId, 'preview', ctx)
  const call = (action, args) => liveAction(userId, action, { ...ctx, ...args })
  const peers = []
  const until = async (fn) => {
    for (let n = 0; n < 200; n++) {
      if (fn()) return
      await sleep(20)
    }
    assert.fail('No response')
  }
  async function guest(code) {
    const messages = []
    const peer = channel(code, (m) => messages.push(m))
    peers.push(peer)
    await peer.open()
    return {
      send: peer.send,
      wait: async (type) => {
        await until(() => messages.some((m) => m.type === type))
        return messages.find((m) => m.type === type)
      },
      messages,
    }
  }
  const publish = []
  broker.on('publish', (p, client) => {
    if (client) publish.push(p)
  })
  t.after(async () => {
    for (const peer of peers) peer.close()
    net.close()
    await broker.close()
    await rm(dir, { recursive: true, force: true })
  })
  const start = async () => {
    const { id } = await call('live-create', { digest: preview.digest })
    const code = invitation(userId, id).split('#run=')[1]
    assert.equal(invitation('guest', id), undefined)
    assert.doesNotMatch(JSON.stringify(pipelineStatus(userId, teamId)), /#run=/)
    return { id, code }
  }
  await t.test('one claimant, authenticated updates, no remote execution on owner', async () => {
    const { id, code } = await start()
    const a = await guest(code),
      b = await guest(code)
    a.send({ type: 'hello' })
    const { plan } = await a.wait('plan')
    assert.equal(hash(JSON.stringify(plan)), preview.digest)
    assert.equal(runView(userId, id).sync, 'opened')
    const claim = { type: 'claim', digest: preview.digest }
    a.send(claim)
    await a.wait('accepted')
    b.send(claim)
    await b.wait('taken')
    assert.equal(invitation(userId, id), undefined)
    b.send({ type: 'answer', i: 0, result: 'wrong client' })
    a.send({ type: 'state', seq: 1, states: [{ state: 'running', stage: 'Пишет ответ', chars: 32 }] })
    await a.wait('alive')
    const task = runView(userId, id).tasks[0]
    assert.equal(task.execution.chars, 32)
    assert.equal(task.result, '')
    await assert.rejects(
      pipelineAction(userId, 'manual', { ...ctx, runId: id, taskId: task.id, result: 'bad' }),
    )
    await assert.rejects(readFile(join(dir, 'starts')))
    const large = 'готовый ответ'.repeat(5400)
    a.send({ type: 'answer', i: 0, result: large })
    await a.wait('received')
    a.send({ type: 'answer', i: 0, result: 'overwritten' })
    await sleep(100)
    assert.equal(runView(userId, id).tasks[0].result, large)
    a.send({ type: 'receipt' })
    for (const p of publish) {
      assert.ok(!p.retain)
      assert.ok(!p.topic.includes(code.split('.')[0]))
      assert.doesNotMatch(p.payload.toString(), /private-text|готовый ответ|Run elsewhere/)
    }
    const stored = await readFile(join(dir, 'workspace.json'), 'utf8')
    assert.ok(!stored.includes(code.split('.')[0]))
  })
  await t.test('revocation ends exchange and rejects later answers', async () => {
    const { id, code } = await start()
    const a = await guest(code)
    a.send({ type: 'hello' })
    await a.wait('plan')
    a.send({ type: 'claim', digest: preview.digest })
    await a.wait('accepted')
    a.send({ type: 'state', seq: 1, states: [{ state: 'running' }] })
    await a.wait('alive')
    await pipelineAction(userId, 'stop', { ...ctx, runId: id })
    await a.wait('bye')
    a.send({ type: 'answer', i: 0, result: 'late' })
    await sleep(100)
    assert.equal(runView(userId, id).state, 'stopped')
    assert.equal(runView(userId, id).tasks[0].result, '')
  })
  await t.test('unauthenticated ciphertext and key-like outputs cannot enter the run', async () => {
    const { id, code } = await start()
    const a = await guest(code)
    a.send({ type: 'hello' })
    await a.wait('plan')
    const sent = publish.findLast((p) => p.topic.endsWith('/owner'))
    const tampered = Buffer.from(sent.payload)
    tampered[50] ^= 7
    broker.publish({ topic: sent.topic, payload: tampered, retain: false, qos: 0 }, () => {})
    await sleep(100)
    assert.equal(a.messages.length, 1)
    a.send({ type: 'claim', digest: preview.digest })
    await a.wait('accepted')
    a.send({ type: 'answer', i: 0, result: 'sk-' + 'a'.repeat(40) })
    await a.wait('bye')
    assert.equal(runView(userId, id).sync, 'blocked')
    assert.equal(runView(userId, id).tasks[0].result, '')
  })
  await t.test('automatic substitution requires a new preview and a valid local agent', async () => {
    mutate('create_task', { ...ctx, title: 'Should remain manual' }, profile)
    const review = (manualAgentId) => pipelineAction(userId, 'preview', { ...ctx, manualAgentId })
    const manual = await review()
    const manualAgentId = team.agents[1].id
    const automatic = await review(manualAgentId)
    assert.equal(automatic.manualCount, 1)
    assert.equal(automatic.plan.steps[1].agent.provider, 'Claude')
    assert.notEqual(automatic.digest, manual.digest)
    await assert.rejects(call('live-create', { manualAgentId, digest: manual.digest }), /Схема изменилась/)
    await assert.rejects(review('missing'), /агента/)
    assert.equal((await review()).plan.steps[1].agent, null)
  })
})
