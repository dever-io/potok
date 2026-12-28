import { mockClients } from './clients.mjs'
import { Aedes } from 'aedes'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
const root = await mkdtemp(join(tmpdir(), 'potok-transfer-'))
const processes = []
const broker = await Aedes.createBroker()
const tcp = createServer(broker.handle).listen(0, '127.0.0.1')
await once(tcp, 'listening')
const frames = []
broker.on('publish', (packet, client) => {
  if (client) frames.push(packet.payload)
})
const network = process.env.TEST_PUBLIC_LINK === '1'

const errors = []
const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function instance(name, width) {
  const dir = join(root, name)
  await mkdir(dir)
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const app = name === 'friend' && process.env.TEST_BUNDLE
  const server = spawn(app ? join(app, 'MacOS/node') : process.execPath, ['server/index.mjs'], {
    cwd: app ? join(app, 'Resources') : process.cwd(),
    env: {
      ...process.env,
      ...(await mockClients(dir)),
      PORT: port,
      POTOK_DATA: dir,
      POTOK_TEST_MQTT_PORT: network ? '' : String(tcp.address().port),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  processes.push(server)
  await once(server.stdout, 'data')
  const p = await browser.newPage({ viewport: { width, height: 850 }, acceptDownloads: true })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
  })
  await p.addInitScript(() => localStorage.setItem('flockwork.language', 'ru'))
  await p.goto('http://127.0.0.1:' + port + '/')
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const shot = async (name) => {
    if (process.env.SCREENSHOTS) await p.waitForTimeout(310)
    if (process.env.SCREENSHOTS) await p.screenshot({ path: process.env.SCREENSHOTS + '/' + name + '.png' })
  }
  const load = (file) => p.locator('input[type=file]').setInputFiles(file)
  async function download(button, dest) {
    const [d] = await Promise.all([p.waitForEvent('download'), click(button)])
    const file = join(root, dest + '.potok')
    await d.saveAs(file)
    return file
  }
  return { p, click, shot, load, download, dir }
}
try {
  const a = await instance('owner', 1360)
  await a.click('Пайплайн')
  await a.shot('pipeline')
  await a.click('Настроить')
  await a.click('Войти')
  await a.p.getByLabel(/Ежедневно/).fill('09:00')
  await a.shot('schedule')
  await a.click('Включить расписание')
  await a.p.getByText('Ежедневно в 09:00').waitFor()
  await a.click('Отключить расписание')
  await a.click('Вебхук')
  await a.p.getByLabel('Адрес вебхука').fill('https://receiver.test/private-hook-id')
  await a.p.getByLabel('Bearer-токен сервиса').fill('test-secret-do-not-send')
  await a.click('Сохранить в Связке ключей')
  await a.p.getByText('receiver.test', { exact: true }).waitFor()
  await a.click('Передача')
  await a.shot('sharing')
  await a.p.getByText('Обмен файлами .potok', { exact: true }).click()
  await a.click('Подготовить копию')
  await a.shot('checking')
  const file = await a.download('Скачать копию', 'request')
  const contents = await readFile(file, 'utf8')
  assert.doesNotMatch(
    contents,
    /do-not-send|private-hook|receiver|Let’s highlight|Orlov|Smirnova|Добавим акцент|Орлов|Смирнова|comments|result|schedule|owner/,
  )
  const b = await instance('friend', 390)
  await b.click('Пайплайн')
  await b.click('Передача')
  await b.load(file)
  await b.click('Войти')
  await b.p.getByText('Grok CLI · Профиль Grok · вход через OAuth').waitFor()
  await b.shot('friend')
  await assert.rejects(readFile(join(b.dir, 'starts')))
  await b.click('Запустить копию')
  await b.p.getByLabel('Результат шага').waitFor()
  await b.p.getByText('Нужен ответ · 3/5').waitFor()
  await b.shot('step')
  await b.p.getByLabel('Результат шага').fill('Макеты готовы')
  await b.click('Завершить шаг')
  await b.p.getByLabel('Результат шага').fill('Страница готова')
  await b.click('Завершить шаг')
  const answer = await b.download('Скачать результат', 'answer')
  assert.match(await readFile(answer, 'utf8'), /Страница готова/)
  await assert.rejects(readFile(join(a.dir, 'starts')))
  await a.load(answer)
  await a.click('Принять результат')
  await a.p.getByText('Готово · 5/5').waitFor()
  await a.p.waitForTimeout(350)
  await a.shot('returned')
  await a.click('Отправить в вебхук')
  await a.click('Подтвердить отправку')
  await a.p.getByText('Доставлено в вебхук').waitFor()
  await a.p.reload()
  await a.click('Пайплайн')
  await a.click('История')
  await a.p
    .getByText(/Ответ друга · /)
    .first()
    .waitFor()
  for (const { dir } of [a, b])
    assert.doesNotMatch(await readFile(join(dir, 'workspace.json'), 'utf8'), /do-not-send|private-hook-id/)
  await a.click('Передача')
  await a.click('Подготовить ссылку')
  await a.click('Создать ссылку')
  const code = a.p.locator('.live-box code')
  const link = await code.innerText({ timeout: 22000 })
  const guestPage = 'https://potok-invite.classicwand64.chatgpt.site/'
  assert.ok(link.startsWith(guestPage + '#run='))
  if (!network) await a.shot('online-owner')
  await a.click('На всю схему')
  const dest = new URL(b.p.url())
  // Do not launch the developer's real Mac app from an automated test.
  await b.p.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Linux' }))
  if (!network)
    await b.p.route(guestPage + '**', (route) => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html'
      assert.match(file, /^[a-z0-9.-]+$/i)
      return route.fulfill({ path: join('guest-site/dist', file) })
    })
  await b.p.route('http://127.0.0.1:4317/', (route) =>
    route.fulfill({ status: 302, headers: { location: dest.href } }),
  )
  async function openGuest(url) {
    await b.p.goto(url)
    await b.p.getByRole('button', { name: 'Приложение уже открыто' }).waitFor()
    assert.equal(b.p.url(), guestPage)
    assert.doesNotMatch(
      await b.p.locator('body').innerText(),
      /Website launch|Project brief|Запуск сайта|Бриф проекта|private-hook|receiver|do-not-send/,
    )
    await b.shot('invite-handoff')
    await b.click('Приложение уже открыто')
    await b.p.getByText('Вас пригласили запустить пайплайн').waitFor({ timeout: 32000 })
  }
  const count = (await readFile(join(b.dir, 'starts'), 'utf8')).length
  await openGuest(link)
  assert.equal(new URL(b.p.url()).hash, '')
  assert.equal((await readFile(join(b.dir, 'starts'), 'utf8')).length, count)
  await a.p.getByText('Друг открыл схему').waitFor()
  await b.shot('online-review')
  await b.click('Запустить')
  await b.p.getByLabel('Результат шага').waitFor({ timeout: 26000 })
  await a.p.locator('.live-status').getByText('3/5').waitFor({ timeout: 24000 })
  await a.shot('online-map')
  await b.p.getByLabel('Результат шага').fill('Тестовый ответ с другого Mac')
  await b.click('Завершить шаг')
  await b.p.getByLabel('Результат шага').fill('Ответ без файла')
  await b.click('Завершить шаг')
  await b.p.locator('.live-box').getByText('Ответы доставлены', { exact: true }).waitFor({ timeout: 26000 })
  await a.p.getByText('Ответы получены', { exact: true }).waitFor({ timeout: 15000 })
  await a.p.locator('.live-status').click()
  await a.p.getByText('Ответ без файла', { exact: true }).waitFor()
  await a.p.getByRole('button', { name: 'Отправить в вебхук' }).waitFor()
  assert.equal(await b.p.getByRole('button', { name: 'Отправить в вебхук' }).count(), 0)
  await assert.rejects(readFile(join(a.dir, 'starts')))
  for (const { dir } of [a, b]) {
    const storage = await readFile(join(dir, 'workspace.json'), 'utf8')
    assert.ok(!storage.includes(link.split('#run=')[1].split('.')[0]))
    assert.doesNotMatch(storage, /do-not-send|private-hook-id/)
  }
  if (!network) {
    assert.ok(frames.length >= 10)
    for (const buf of frames)
      assert.doesNotMatch(
        buf.toString(),
        /Тестовый ответ|Website launch|Project brief|Запуск сайта|Бриф проекта|Ответ без файла|private-hook|receiver|do-not-send/,
      )
  }
  await a.shot('online-result')
  console.log('Link, explicit claim, progress on original board and automatic results: passed')
  const original = JSON.parse(await readFile(join(a.dir, 'workspace.json'), 'utf8')).teams[0].projects[0]
  const before = await readFile(join(b.dir, 'starts'), 'utf8')
  await a.click('Передача')
  await a.click('Подготовить ссылку')
  await a.p.getByLabel(/Шаги без агента/).selectOption({ label: 'Передать агенту · ChatGPT' })
  await a.p.getByText(/Все шаги запустятся автоматически/).waitFor()
  await a.shot('auto-guest')
  await a.click('Создать ссылку')
  const auto = await code.innerText({ timeout: 22000 })
  assert.notEqual(auto, link)
  await a.click('На всю схему')
  await openGuest(auto)
  await b.p.getByText(/Все шаги выполнятся автоматически/).waitFor()
  assert.equal(await readFile(join(b.dir, 'starts'), 'utf8'), before)
  await b.click('Запустить')
  await a.p.locator('.live-status').getByText('5/5').waitFor({ timeout: 32000 })
  await b.p.locator('.live-box').getByText('Ответы доставлены', { exact: true }).waitFor({ timeout: 26000 })
  const names = (await readFile(join(b.dir, 'starts'), 'utf8')).slice(before.length).trim().split('\n')
  assert.equal(names.length, 5)
  assert.equal(names.at(-1), 'Build the website')
  const stored = JSON.parse(await readFile(join(a.dir, 'workspace.json'), 'utf8'))
  assert.deepEqual(stored.teams[0].projects[0], original)
  assert.deepEqual([...new Set(stored.pipelines[0].runs[0].agents.map((a) => a.provider))].sort(), [
    'ChatGPT',
    'Claude',
    'Grok',
  ])
  assert.match(stored.pipelines[0].runs[0].tasks[4].result, /Design mockups/)
  assert.ok(!stored.pipelines[0].runs[0].delivery)
  await assert.rejects(readFile(join(a.dir, 'starts')))
  console.log(
    'Guest site hands off to local preview. Full 5-step flow, all 3 clients, original unchanged: passed',
  )
  assert.deepEqual(errors, [])
  console.log('Independent boards, copy, review, local execution, manual steps and confirmed return: passed')
} finally {
  await browser.close()
  for (const server of processes)
    if (server.exitCode === null) {
      server.kill()
      await once(server, 'exit')
    }
  tcp.close()
  await broker.close()
  await rm(root, { recursive: true, force: true })
}
