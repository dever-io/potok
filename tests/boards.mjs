// Run against a local broker by default. TEST_PUBLIC_LINK=1 uses synthetic data via EMQX.
import { mockClients } from './clients.mjs'
import { Aedes } from 'aedes'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'

const root = await mkdtemp(join(tmpdir(), 'flockwork-boards-'))
const processes = new Set()
const broker = await Aedes.createBroker()
const tcp = createServer(broker.handle).listen(0, '127.0.0.1')
await once(tcp, 'listening')
const publicRelay = process.env.TEST_PUBLIC_LINK === '1'
const packets = []
broker.on('publish', (packet, client) => {
  if (client) packets.push(packet.payload)
})
const errors = []
const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function instance(name) {
  const dir = join(root, name)
  await mkdir(dir)
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const app = process.env.TEST_BUNDLE
  const env = {
    ...process.env,
    ...(await mockClients(dir)),
    PORT: port,
    POTOK_DATA: dir,
    POTOK_TEST_MQTT_PORT: publicRelay ? '' : String(tcp.address().port),
  }
  let server
  async function start() {
    if (server) {
      server.kill()
      await once(server, 'exit')
      processes.delete(server)
    }
    server = spawn(app ? join(app, 'MacOS/node') : process.execPath, ['server/index.mjs'], {
      cwd: app ? join(app, 'Resources') : process.cwd(),
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    processes.add(server)
    await once(server.stdout, 'data')
  }
  await start()
  const page = await browser.newPage({ viewport: { width: 1320, height: 880 } })
  page.setDefaultTimeout(publicRelay ? 30000 : 7000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('flockwork.language', 'ru'))
  await page.goto(origin)
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor()
  async function api(route, body, status = 200) {
    const result = await page.request.fetch(origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      data: body,
      headers: { Origin: origin },
    })
    const data = await result.json()
    assert.equal(result.status(), status, route + ' ' + data.error)
    return data
  }
  await page.locator('.switcher').waitFor()
  return { start, page, click, see, api, origin }
}

try {
  const a = await instance('owner'),
    b = await instance('friend')
  const team = (await a.api('state')).teams[0]
  const teamId = team.id,
    projectId = team.projects[0].id
  const other = (await a.api('create_team', { teamId, name: 'Secret team', first: 'Secret project' })).value
    .id
  await a.api('create_agent', { teamId, name: 'Bot', provider: 'Grok', instructions: 'Private instructions' })
  await a.click('Пригласить участника')
  await a.click('Создать интернет-ссылку')
  await a.see('Скопировать ссылку')
  const link = await a.page.locator('.copybox code').textContent()
  assert.match(link, /^http:\/\/127\.0\.0\.1:4317\/#board=/)
  const code = link.split('=')[1]
  assert.equal((await a.api('state')).shareOrigin, undefined)
  await a.click('Закрыть')
  await b.page.locator('.switcher').click()
  await b.page.getByPlaceholder('Вставьте ссылку на команду').fill(link)
  await b.click('Открыть приглашение')
  await b.see('Команда «Orbit Studio»')
  await b.page.getByRole('textbox').fill('Друг')
  await b.click('Присоединиться')
  await b.see('Новая задача')
  console.log('joined via', publicRelay ? 'EMQX' : 'test broker')
  const id = (await b.api('state')).boards[0].id
  const { data } = await b.api('board/read', { id })
  assert.equal(data.teams.length, 1)
  assert.equal(data.teams[0].id, teamId)
  assert.equal(data.canLaunch, false)
  assert.doesNotMatch(
    JSON.stringify(data),
    /Secret team|Secret project|Private instructions|identity|#board=/,
  )
  const userId = data.me.id
  assert.equal(data.me.name, 'Друг')
  for (const [action, scope] of [
    ['issue_token', teamId],
    ['start_task', teamId],
    ['create_task', other],
  ])
    await b.api('board/edit', { id, action, input: { teamId: scope, projectId } }, 403)
  const c = await instance('another')
  await c.api('board/preview', { code }, 403)
  await b.click('Новая задача')
  await b.page.getByLabel('Название задачи', { exact: true }).fill('Shared example')
  await b.page.getByRole('combobox', { name: 'Исполнитель' }).selectOption(userId)
  await b.click('Создать задачу')
  await a.see('Shared example')
  const card = (await a.api('state')).teams[0].projects[0].tasks.at(-1)
  const target = { teamId, projectId, taskId: card.id }
  await a.api('comment_task', { ...target, text: 'Message from owner' })
  await b.page.getByText('Shared example', { exact: true }).first().click()
  await b.see('Message from owner')
  await b.page.getByPlaceholder('Напишите комментарий').fill('Message from friend')
  await b.click('Отправить')
  await b.see('Message from friend')
  await b.click('Начать работу')
  await b.page.locator('.modal').waitFor({ state: 'hidden' })
  await b.api(
    'board/edit',
    { id, action: 'update_task', input: { ...target, version: 1, status: 'done' } },
    409,
  )
  await b.api('board/edit', {
    id,
    action: 'save_note',
    input: { teamId, projectId, x: 20, y: 30, text: 'Board note' },
  })
  await a.see('Board note')
  const updated = (await a.api('state')).teams[0].projects[0].tasks.at(-1)
  assert.equal(updated.status, 'running')
  assert.equal(updated.comments.length, 2)
  assert.equal(updated.comments.at(-1).actor, userId)
  if (!publicRelay) {
    assert.ok(packets.length)
    assert.doesNotMatch(Buffer.concat(packets).toString(), /Shared example|Message from friend|Orbit Studio/)
  }
  console.log('edits, notifications, permissions and conflict handling passed')
  await b.page.goto(b.origin + '/#board=' + code)
  await b.click('Открыть')
  await b.see('Shared example')
  await b.page.goto(b.origin)
  await b.start()
  await a.start()
  await b.page.reload()
  await b.page.locator('.switcher').click()
  await b.page.locator('.modal').getByText('Orbit Studio', { exact: true }).last().click()
  await b.see('Shared example')
  assert.equal((await b.api('board/read', { id })).data.me.id, userId)
  await b.api('board/edit', { id, action: 'comment_task', input: { ...target, text: 'After restart' } })
  await a.api('remove_member', { teamId, userId })
  await b.api('board/read', { id }, 403)
  await b.page.locator('.intro .warning').waitFor()
  await a.api('board/invite', { teamId, projectId })
  const pending = (await a.api('state')).invitations[0]
  await a.api('board/revoke', { id: pending.id })
  assert.deepEqual((await a.api('state')).invitations, [])
  assert.deepEqual(errors, [])
  console.log('restart, removal and revocation passed')
} finally {
  await browser.close()
  for (const child of processes) child.kill()
  tcp.close()
  await broker.close()
  await rm(root, { recursive: true, force: true })
}
