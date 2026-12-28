import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, access, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { chromium } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mockClients } from './clients.mjs'

const dir = await mkdtemp(join(tmpdir(), 'flockwork-online-'))
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
await new Promise((resolve) => listener.close(resolve))
const base = 'http://127.0.0.1:' + port
const app = process.env.TEST_BUNDLE
const live = process.argv.includes('--live')
const args = live ? [] : ['--import', new URL('./skill-fixture.mjs', import.meta.url).href]
const server = spawn(app ? join(app, 'MacOS/node') : process.execPath, [...args, 'server/index.mjs'], {
  cwd: app ? join(app, 'Resources') : process.cwd(),
  env: { ...process.env, ...(await mockClients(dir)), FLOCKWORK_OFFLINE: '0', PORT: port, POTOK_DATA: dir },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const errors = []
let browser, client
try {
  await once(server.stdout, 'data')
  await writeFile(join(dir, 'check-skills'), '')
  await writeFile(join(dir, 'report-skills'), '')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1340, height: 850 }, locale: 'ru-RU' })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  async function api(route, data, expected = 200) {
    const response = await p.request.fetch(base + '/api/' + route, {
      method: data ? 'POST' : 'GET',
      data,
      headers: { origin: base },
    })
    assert.equal(response.status(), expected, route)
    return response.json()
  }
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const close = () => p.getByTitle('Закрыть', { exact: true }).first().click()
  const shot = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await p.waitForTimeout(250)
    await p.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png') })
  }
  await p.goto(base)
  await click('Settings')
  await p.getByRole('dialog').getByRole('button', { name: 'Русский' }).click()
  await p.getByRole('button', { name: /Навыки из интернета/ }).click()
  const match = async (pattern) => {
    await p.locator('.net-result strong').filter({ hasText: pattern }).waitFor()
    assert.match(
      await p.locator('.net-result a').first().getAttribute('href'),
      /^https:\/\/github.com\/.*\/blob\/HEAD\/.*SKILL\.md$/,
    )
  }
  await match('vercel-react-best-practices')
  await match('postgresql-code-review')
  assert.equal(await p.locator('.net-result strong').count(), 4)
  const combined = await p.locator('#sample-task').inputValue()
  await shot('combined')
  await p.setViewportSize({ width: 375, height: 760 })
  assert(await p.locator('.net-list').evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert(await p.locator('#sample-task').evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  await shot('combined-mobile')
  await p.setViewportSize({ width: 1340, height: 850 })
  await click('React')
  await match('vercel-react-best-practices')
  await shot('online')
  await click('Текст + дизайн')
  await match('frontend-design')
  await p.locator('.net-result strong').filter({ hasText: 'copywriting' }).waitFor()
  assert.equal(await p.locator('.net-result strong').count(), 2)
  await shot('two')
  await click('Лендинг')
  await match('frontend-design')
  assert.equal(await p.locator('.net-result strong').count(), 1)
  await p.setViewportSize({ width: 375, height: 760 })
  assert(await p.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('mobile')
  await p.setViewportSize({ width: 1340, height: 850 })
  const input = p.locator('#sample-task')
  await input.fill('Купить молоко')
  await input.press('Enter')
  await p.getByText(/Подходящего навыка/).waitFor()
  await click('React')
  await match('vercel-react-best-practices')
  await p.getByText(/из кэша/i).waitFor()
  await close()
  const first = await api('state')
  const team = first.teams[0],
    teamId = team.id,
    agentId = team.agents[0].id,
    projectId = team.projects[0].id
  const ids = { teamId, projectId, assignee: agentId }
  const title = 'Оптимизируй рендер React-компонента'
  await api('create_task', { ...ids, title })
  await p.locator('.color-task').getByText(title).click()
  assert.equal(await p.locator('.modalbody select').count(), 0)
  await click('Проверить сейчас')
  await match('vercel-react-best-practices')
  await shot('card')
  await close()
  await assert.rejects(access(join(dir, 'starts')), { code: 'ENOENT' })
  const item = await api('skills/preview', { title })
  assert.equal(item.sources[0].cached, true)
  assert(!item.guidance && !item.externalReferences && !JSON.stringify(item).includes('guidance'))
  assert(item.count >= 2)
  console.log(
    live ? 'Public catalog' : 'Fixture catalog',
    item.count,
    item.sources[0].name,
    item.sources[0].source,
  )
  await api('skills/preview', { title: 12 }, 400)
  await api('skills/settings', { enabled: 1 }, 400)
  const forbidden = await p.request.post(base + '/api/skills/settings', { data: { enabled: false } })
  assert.equal(forbidden.status(), 403)
  async function runTask(title) {
    const { value } = await api('create_task', { ...ids, title, autoRun: true })
    for (let j = 0; j < 120; j++) {
      const job = (await api('state')).teams[0].projects[0].tasks.find((t) => t.id === value.id).execution
      if (job.state === 'success') return job
      assert.notEqual(job.state, 'failed', job.stage)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw Error('Task timed out')
  }
  const job = await runTask(
    'Оптимизируй React, предложи дизайн лендинга, напиши продающий текст и проверь PostgreSQL',
  )
  assert.deepEqual(
    job.online.sources.map((s) => s.name),
    ['vercel-react-best-practices', 'frontend-design', 'copywriting', 'postgresql-code-review'],
  )
  assert.equal(job.online.sources[0].sha256, item.sources[0].sha256)
  assert.deepEqual(job.usedSkills, [
    'vercel-react-best-practices',
    'frontend-design',
    'postgresql-code-review',
  ])
  assert(job.online.sources.every((s) => s.excerpts > 0))
  await p.goto(base + '/#skills-demo')
  assert.equal(await p.getByRole('dialog').getByRole('textbox').count(), 1)
  assert.equal(await p.locator('.plan-deps input').count(), 0)
  await close()
  const { token } = (await api('issue_token', { teamId, agentId })).value
  const second = (await api('create_task', { ...ids, title: combined })).value
  client = new Client({ name: 'skill-test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const claim = await client.callTool({ name: 'claim_task', arguments: { projectId, taskId: second.id } })
  assert(!claim.isError)
  const parsed = JSON.parse(claim.content[0].text)
  assert.equal(parsed.externalReferences[0].name, 'frontend-design')
  assert.equal(parsed.externalReferences.length, 4)
  assert.equal(
    new Set(parsed.externalReferences.flatMap((r) => r.guidance.split('\n'))).size,
    parsed.externalReferences.reduce((n, r) => n + r.guidance.split('\n').length, 0),
  )
  assert(parsed.externalReferences[0].guidance.length >= 160)
  if (!live) {
    const slow = (await api('create_task', { ...ids, title: 'Stripe', autoRun: true })).value
    const state = (await api('state')).teams[0].projects[0].tasks.find((t) => t.id === slow.id).execution
    assert.equal(state.stage, 'Поиск навыков')
    await api('cancel_run', { teamId, projectId, taskId: slow.id, runId: state.id })
    assert.equal((await runTask('Проверка PDF')).online.state, 'offline')
    assert.equal((await runTask('SEO-аудит')).online.state, 'filtered')
  }
  await p.goto(base + '/#online-skills')
  await p.getByRole('switch').click()
  await p.getByText(/Поиск отключён/).waitFor()
  assert.equal((await api('skills/preview', { title })).state, 'disabled')
  await p.reload()
  assert.equal((await api('state')).onlineSkills, false)
  const disabled = await runTask(title)
  assert(!disabled.online)
  const other = await browser.newContext()
  const another = await other.request.post(base + '/api/session', { data: {}, headers: { origin: base } })
  assert.equal((await another.json()).onlineSkills, true)
  await other.close()
  const logs = (await readFile(join(dir, 'skill-log'), 'utf8'))
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(logs.length, live ? 2 : 4)
  assert.equal(logs[0].externalReferences[0].name, item.sources[0].name)
  assert(logs[0].externalReferences[0].guidance.length >= 160)
  assert.equal(logs[0].externalReferences[1].name, 'frontend-design')
  assert(logs[0].skills.some((s) => s.name === 'developer'))
  assert(logs.slice(1).every((record) => !record.externalReferences))
  const workspace = await readFile(join(dir, 'workspace.json'), 'utf8')
  assert(!workspace.includes('[[FW-'))
  assert(!workspace.includes('externalReference') && !workspace.includes('"guidance"'))
  assert.deepEqual(errors, [])
  console.log(
    'Checked live preview, mobile fit, card, MCP, CLI context, per-profile switch and workspace privacy',
  )
} catch (e) {
  const page = browser?.contexts()[0]?.pages()[0]
  if (page)
    console.error(
      (
        await page
          .locator('.modal')
          .first()
          .innerText({ timeout: 500 })
          .catch(() => '')
      ).slice(0, 700),
      errors,
    )
  throw e
} finally {
  await client?.close()
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await rm(dir, { recursive: true, force: true })
}
