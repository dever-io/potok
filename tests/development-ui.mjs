import { chromium } from 'playwright'
import { mockClients } from './clients.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'board-test-'))
const folder = await realpath(await mkdtemp(join(tmpdir(), 'Проект локально-')))
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
await new Promise((done) => listener.close(done))
const url = 'http://127.0.0.1:' + port + '/'
const server = spawn(process.execPath, ['server/index.mjs'], {
  env: {
    ...process.env,
    ...(await mockClients(dir)),
    PORT: port,
    POTOK_DATA: dir,
    FLOCKWORK_TEST_FOLDER: folder,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await once(server.stdout, 'data')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(15000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const btn = (name) => p.getByRole('button', { name, exact: true }).click()
  const shot = async (name) => {
    if (process.env.SCREENSHOTS)
      await p.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png'), animations: 'disabled' })
  }
  await p.addInitScript(() => localStorage.setItem('flockwork.language', 'ru'))
  await p.goto(url)
  await p.getByTitle('Создать проект', { exact: true }).click()
  await p.getByPlaceholder('Название проекта').fill('Локальный код')
  await btn('Выбрать рабочую папку')
  await p.getByText(folder, { exact: true }).waitFor()
  await shot('create')
  await btn('Составить план с ИИ')
  await p.getByText(folder, { exact: true }).waitFor()
  await p.getByLabel('Что нужно сделать?').fill('Написать функцию сложения и проверить ответ.')
  const planning = p.waitForRequest((r) => r.url() === url + 'api/plan')
  await btn('Составить план')
  const body = (await planning).postDataJSON()
  assert.equal(body.development, true)
  assert(!JSON.stringify(body).includes(folder))
  await btn('Создать задачи · 3')
  await p.getByRole('dialog', { name: 'Запустить проект?' }).waitFor()
  await p.getByText(folder, { exact: true }).waitFor()
  await shot('start')
  await btn('Запустить задачи · 1')
  await p.locator('[data-block="A"]').getByText('Готово').waitFor()
  assert.match(await readFile(join(folder, 'sum.cjs'), 'utf8'), /module.exports/)
  await p.reload()
  await p.locator('header .title').click()
  await p.getByText(folder, { exact: true }).waitFor()
  await p.setViewportSize({ width: 375, height: 812 })
  assert.equal(await p.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await shot('settings')
  await p.getByTitle('Отключить папку').click()
  await btn('Сохранить')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  const state = await (await p.request.get(url + 'api/state')).json()
  assert.deepEqual(state.workfolders, {})
  assert.match(await readFile(join(folder, 'sum.cjs'), 'utf8'), /module.exports/)
  assert.deepEqual(errors, [])
  console.log('Folder selection, AI plan, local command, persisted settings, mobile layout and detach passed')
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  for (const path of [dir, folder]) await rm(path, { force: true, recursive: true })
}
