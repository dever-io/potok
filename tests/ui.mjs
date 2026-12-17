import { unzipSync, zipSync, strToU8 } from 'fflate'
import { mockClients } from './clients.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
const dir = await mkdtemp(join(tmpdir(), 'potok-browser-'))
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
await new Promise((resolve) => listener.close(resolve))
const url = 'http://127.0.0.1:' + port + '/'
const app = process.env.TEST_BUNDLE
const server = spawn(app ? join(app, 'MacOS/node') : process.execPath, ['server/index.mjs'], {
  cwd: app ? join(app, 'Resources') : process.cwd(),
  env: { ...process.env, ...(await mockClients(dir)), PORT: port, POTOK_DATA: dir },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await once(server.stdout, 'data')
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const p = await b.newPage({ viewport: { width: 1366, height: 768 } })
    const q = await b.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    for (const page of [p, q]) {
      page.setDefaultTimeout(6000)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
      })
    }
    const button = (name, page = p) => page.getByRole('button', { name, exact: true }).first().click()
    const shot = (name, page = p) =>
      process.env.SCREENSHOTS
        ? page.screenshot({ path: process.env.SCREENSHOTS + '/' + name + '.png' })
        : Promise.resolve()
    const title = (s, page = p) => page.getByTitle(s, { exact: true }).first().click()
    const see = (s, page = p) => page.getByText(s, { exact: true }).first().waitFor()
    const pause = (ms) => p.waitForTimeout(ms)
    await p.goto(url)
    await see('Тексты для сайта')
    await pause(300)
    await shot('laptop')
    const center = async (l) => {
      const box = await l.boundingBox()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }
    const node = p.locator('.react-flow__node').filter({ hasText: 'Анализ конкурентов' })
    const origin = await center(node)
    await p.mouse.move(...origin)
    await p.mouse.down()
    await p.mouse.move(origin[0] + 109, origin[1] + 31, { steps: 10 })
    await p.mouse.up()
    await pause(150)
    assert.ok((await center(node))[0] > origin[0] + 85)
    await title('Упорядочить схему')
    await pause(200)
    assert.ok(Math.abs((await center(node))[0] - origin[0]) < 3)
    await p.getByText('Тексты для сайта', { exact: true }).click()
    await pause(300)
    await shot('drawer')
    await p.getByPlaceholder('Напишите комментарий').fill('Проверка комментариев')
    await title('Отправить')
    await see('Проверка комментариев')
    await title('Закрыть')
    await button('Новая задача')
    await p.getByPlaceholder('Что нужно сделать?').fill('Браузерный тест')
    await p.getByLabel('Исполнитель', { exact: true }).selectOption({ label: 'Claude · Я' })
    await see('Claude Code · Тариф Max')
    await shot('create')
    await button('Создать и запустить')
    const started = p.locator('.react-flow__node').filter({ hasText: 'Браузерный тест' })
    await started.getByText('В работе').waitFor()
    await started.getByText(/Пишет ответ/).waitFor()
    await shot('active')
    await started.click()
    await button('Принять')
    await started.getByText('Готово').waitFor()
    await button('Orbit Studio')
    await button('Создать команду')
    await p.getByPlaceholder('Моя команда').fill('Проверка')
    await p.getByPlaceholder('Название проекта').fill('Интеграция')
    await button('Создать команду')
    await see('Интеграция')
    await button('Новая задача')
    await p.getByPlaceholder('Что нужно сделать?').fill('Проверить итог')
    await p.getByLabel('Исполнитель', { exact: true }).selectOption({ index: 1 })
    await button('Создать задачу')
    await see('Проверить итог')
    await p.getByText('Проверить итог').first().click()
    await button('Разделить')
    await p.getByPlaceholder('Этап 1').fill('Ветка А')
    await p.getByPlaceholder('Этап 2').fill('Ветка Б')
    await button('Создать этапы')
    await see('Ветка А')
    await pause(150)
    const branchA = p.locator('.react-flow__node').filter({ hasText: 'Ветка А' })
    const branchB = p.locator('.react-flow__node').filter({ hasText: 'Ветка Б' })
    await p.mouse.move(...(await center(branchA.locator('.react-flow__handle-right'))))
    await p.mouse.down()
    await p.mouse.move(...(await center(branchB.locator('.react-flow__handle-left'))), { steps: 15 })
    await p.mouse.up()
    await p.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 3)
    await p.getByText('Ветка Б', { exact: true }).first().click()
    await title('Убрать зависимость')
    await button('Сохранить')
    await p.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 2)
    await title('Пригласить участника')
    await button('Создать ссылку')
    await see('Скопировать ссылку')
    const link = await p.locator('.copybox code').textContent()
    await title('Закрыть')
    await q.goto(link)
    await q.getByRole('textbox').fill('Антон')
    await button('Присоединиться', q)
    await see('Ветка Б', q)
    await pause(300)
    await shot('joined', q)
    await title('Открыть меню', q)
    await title('Добавить агента', q)
    await button('Grok', q)
    await q.getByPlaceholder('Grok').fill('Рецензент')
    await button('Подключить', q)
    await button('Получить команду подключения', q)
    await see('Скопировать команду', q)
    assert.match(await q.locator('.copybox code').first().textContent(), /^grok mcp add/)
    await title('Закрыть', q)
    await see('Рецензент')
    await p.getByText('Ветка Б').first().click()
    await p.getByLabel('Исполнитель', { exact: true }).selectOption({ index: 3 })
    await button('Сохранить')
    await q.locator('.identity').getByText('Рецензент').waitFor()
    await q.getByText('Ветка Б').first().click()
    await q.getByPlaceholder('Напишите комментарий').fill('Обновление из другой сессии')
    await title('Отправить', q)
    await see('Обновление из другой сессии', q)
    await title('Закрыть', q)
    await p.getByText('Ветка Б').first().click()
    await see('Обновление из другой сессии')
    await title('Закрыть')
    await title('Добавить заметку')
    await p.locator('textarea').fill('Нет дедлайна')
    await button('Сохранить')
    await see('Нет дедлайна', q)
    await button('Список')
    await button('Фильтр')
    await p.locator('.popup select').first().selectOption('done')
    await button('Готово')
    await see('По фильтру задач нет')
    await button('Сбросить фильтр')
    await see('Ветка Б')
    await button('Схема')
    await pause(400)
    await shot('end')
    await p.reload()
    await see('Нет дедлайна')
    await q.context().clearCookies()
    await q.goto(url)
    await see('Тексты для сайта', q)
    await pause(300)
    await shot('mobile', q)
    const folder = join(dir, 'Лунный проект')
    await mkdir(folder)
    await writeFile(
      join(folder, 'README.md'),
      '- [ ] Сверить смету\n- [x] Первый макет\n- [ ] Пароль=do-not-share',
    )
    await writeFile(join(folder, 'app.ts'), '// TODO: Скрытая задача\nconst secret = "private-contents"')
    await writeFile(join(folder, '.env'), 'DO_NOT_SEND=123')
    const imports = []
    p.on('request', (req) => {
      if (req.url().endsWith('/api/import_project')) imports.push(req.url())
      if (req.url().endsWith('/api/project-files') && req.method() === 'POST') imports.push(req.url())
    })
    await p.goto(url + '#import')
    await p.getByText('Выбрать папку', { exact: true }).waitFor()
    await pause(250)
    await shot('import')
    await p.getByLabel('Папка проекта').setInputFiles(folder)
    await see('Выбрано 3 из 3')
    await p.getByRole('checkbox', { name: /Скрытая задача/ }).uncheck()
    await shot('import-preview')
    assert.equal(imports.length, 0)
    await button('Импортировать · 2')
    await p.locator('.react-flow__node').getByText('Сверить смету', { exact: true }).waitFor()
    assert.equal(imports.length, 1)
    const state = await (await p.context().request.get(url + 'api/state')).json()
    const added = state.teams.flatMap((t) => t.projects).find((item) => item.name === 'Лунный проект')
    assert.deepEqual(
      added.tasks.map((t) => [t.title, t.status]),
      [
        ['Сверить смету', 'todo'],
        ['Первый макет', 'done'],
      ],
    )
    assert.doesNotMatch(JSON.stringify(state), /private-contents|Скрытая|do-not-share|app\.ts|README/)
    await p.reload()
    await button('Файлы проекта')
    await p.locator('.file-browser').getByText('app.ts', { exact: true }).click()
    await p.locator('pre').filter({ hasText: 'private-contents' }).waitFor()
    await pause(300)
    await shot('source-view')
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.getByText('Скачать ZIP', { exact: true }).click(),
    ])
    const archive = unzipSync(await readFile(await download.path()))
    assert.deepEqual(Object.keys(archive).sort(), ['README.md', 'app.ts'])
    assert.deepEqual(Buffer.from(archive['app.ts']), await readFile(join(folder, 'app.ts')))
    await title('Закрыть')
    await button('Импорт проекта')
    await p.getByLabel('Архив проекта').setInputFiles({
      name: 'Планета.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipSync({ 'project/src/demo.ts': strToU8('export const N=1') })),
    })
    await button('Сохранить проект')
    await p.locator('nav .current').filter({ hasText: 'Планета' }).waitFor()
    await button('Файлы проекта')
    await see('demo.ts')
    await title('Закрыть')
    await button('Импорт проекта')
    await p.getByLabel('Файлы задач').setInputFiles({
      name: 'Tasks.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('title,status\nПрочесть отчёт,todo'),
    })
    await button('Импортировать · 1')
    await p.locator('.react-flow__node').getByText('Прочесть отчёт').waitFor()
    assert.equal(await p.getByRole('button', { name: 'Файлы проекта' }).count(), 0)
    await p.goto(url + '#experiments')
    await button('Открыть схему')
    await see('Выручка · CSV → JSON')
    await pause(340)
    await shot('example')
    await p.getByText('Выручка · CSV → JSON', { exact: true }).first().click()
    assert.match(await p.getByPlaceholder('Итог работы или ссылка на материалы').inputValue(), /4080/)
    await title('Закрыть')
    await button('Пайплайн')
    await button('Подготовить запуск')
    await button('Запустить сейчас')
    await p.getByLabel('Результат шага').fill('Принято')
    await button('Завершить шаг')
    await see('Готово · 6/6')
    await q.goto(url + '#import')
    await q.getByText('Выбрать папку', { exact: true }).waitFor()
    await pause(240)
    await shot('import-mobile', q)
    assert.equal(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual(errors, [])
    console.log('Two independent browsers: passed')
  } finally {
    await b.close()
  }
} finally {
  server.kill()
  await once(server, 'exit')
  await rm(dir, { recursive: true, force: true })
}
