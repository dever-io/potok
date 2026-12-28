import { mockClients } from './clients.mjs'
import { Aedes } from 'aedes'
import { chromium } from 'playwright'
import { fork } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
const broker = await Aedes.createBroker()
const tcp = createServer(broker.handle).listen(0, '127.0.0.1')
await once(tcp, 'listening')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const cleanup = [],
  errors = []
async function instance(width) {
  const dir = await mkdtemp(join(tmpdir(), 'potok-browser-test-'))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((r) => listener.close(r))
  const url = 'http://127.0.0.1:' + port + '/'
  const env = {
    ...process.env,
    ...(await mockClients(dir)),
    PORT: String(port),
    POTOK_DATA: dir,
    POTOK_TEST_MQTT_PORT: String(tcp.address().port),
  }
  const server = fork('tests/reserve-instance.mjs', [], {
    env,
    execArgv: [],
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  })
  await once(server.stdout, 'data')
  cleanup.push(async () => {
    server.kill()
    await once(server, 'exit')
    await rm(dir, { recursive: true, force: true })
  })
  const p = await browser.newPage({ viewport: { width, height: 850 }, acceptDownloads: true })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
  })
  await p.addInitScript(() => localStorage.setItem('flockwork.language', 'ru'))
  await p.goto(url)
  await p.getByRole('button', { name: 'Пайплайн', exact: true }).waitFor()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const shot = async (name) => {
    if (process.env.SCREENSHOTS) await p.waitForTimeout(320)
    if (process.env.SCREENSHOTS) await p.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png') })
  }
  const next = async () => {
    const done = once(server, 'message')
    server.send({ command: 'time', days: 1 })
    await done
  }
  return { p, click, shot, url, next, dir }
}
try {
  const a = await instance(1360),
    b = await instance(420)
  const team = (await (await a.p.request.get(a.url + 'api/state')).json()).teams[0]
  const task = { teamId: team.id, projectId: team.projects[0].id }
  const post = async (path, data) => {
    const r = await a.p.request.post(a.url + 'api/' + path, {
      headers: { origin: a.url.slice(0, -1) },
      data: { ...task, ...data },
    })
    assert.equal(r.status(), 200)
    return (await r.json()).value
  }
  delete task.projectId
  task.projectId = (await post('create_project', { name: 'Reserve workflow', color: 'blue' })).id
  await a.p.evaluate(({ teamId, projectId }) => localStorage.setItem(teamId, projectId), task)
  const first = await post('create_task', { title: 'Quota test', assignee: team.agents[0].id })
  await post('create_task', { title: 'Code example', depends: [first.id], assignee: team.agents[0].id })
  await a.p.reload()
  await a.click('Пайплайн')
  await a.click('Настроить')
  await a.p.getByLabel(/Ежедневно/).fill('00:00')
  await a.click('Включить расписание')
  await a.click('Подключить резерв')
  await a.p.getByRole('checkbox', { name: 'Claude' }).check()
  await a.shot('setup')
  await a.click('Создать приглашение')
  const link = await a.p.locator('.reserve-box code').innerText()
  await b.p.goto(b.url + '#run=' + link.split('#run=')[1])
  await b.p.getByText('Стать резервным исполнителем').waitFor()
  assert(await b.p.getByRole('button', { name: 'Разрешить резерв' }).isDisabled())
  await b.p.getByLabel(/Разрешаю автоматические/).check()
  await b.shot('approve')
  await b.click('Разрешить резерв')
  await a.p.getByText('Подключён', { exact: true }).waitFor()
  await b.p.getByText('Подключён', { exact: true }).waitFor()
  await assert.rejects(readFile(join(b.dir, 'starts')))
  await a.shot('connected')
  await b.next()
  await a.next()
  await a.p
    .getByText(/Готово · 2\/2/)
    .first()
    .waitFor({ timeout: 22000 })
  await a.shot('finished')
  await a.click('Вернуть на мой Mac')
  await a.p.getByText('Подключён', { exact: true }).waitFor()
  await a.p.getByTitle('Закрыть', { exact: true }).click()
  await a.click('Результаты')
  await a.p.getByLabel('Показать результаты').selectOption('code')
  const download = a.p.waitForEvent('download')
  await a.p.getByRole('link', { name: /Файлов кода 1/ }).click()
  const zip = unzipSync(await readFile(await (await download).path()))
  assert.equal(Buffer.from(zip['code/02-01.py']).toString(), 'print(42)\n')
  assert.match(Buffer.from(zip['02-result.txt']).toString(), /python/)
  assert.deepEqual(Object.keys(zip).sort(), [
    '01-result.txt',
    '02-result.txt',
    'code/02-01.py',
    'manifest.json',
  ])
  await a.shot('saved')
  await b.click('Отозвать разрешение')
  await b.p.getByText('Подключён', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log(
    'Passed: schedule, invite, explicit consent, quota handoff, two clients, ZIP contents and revocation',
  )
} finally {
  await browser.close()
  for (const stop of cleanup) await stop()
  tcp.close()
  await broker.close()
}
