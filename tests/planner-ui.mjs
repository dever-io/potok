import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkPlanner(page, dir, url, shot) {
  const folder = join(dir, 'Чистый проект')
  await mkdir(folder)
  await writeFile(join(folder, 'README.md'), 'Демонстрационный пример без готовых задач.')
  await writeFile(join(folder, 'app.js'), 'const skipThisFile = 1')
  await writeFile(join(folder, 'server.ts'), 'const token = "unlisted"')
  await writeFile(join(folder, '.env'), 'omit')
  const requests = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/plan')) requests.push(r.postDataJSON())
  })
  const btn = (name) => page.getByRole('button', { name, exact: true }).click()
  const state = async () => await (await page.request.get(url + 'api/state')).json()
  const project = async () => (await state()).teams[0].projects.find((p) => p.name === 'Чистый проект')
  const before = (await state()).teams[0].projects.length
  await page.goto(url + '#plan-demo')
  await page.getByText('Пример плана · Вечер наблюдений').waitFor()
  assert.equal(await page.locator('.plan-rows button').count(), 4)
  await page.locator('.plan-tabs button').last().click()
  assert.equal(await page.locator('.plan-rows button').count(), 7)
  await page.waitForTimeout(230)
  await shot('planner-example', page)
  await btn('К запросу')
  assert.match(await page.getByLabel('Что нужно сделать?').inputValue(), /телескоп/)
  await btn('Вернуться к вариантам')
  assert.equal(await page.locator('.plan-rows button').count(), 7)
  await page.getByTitle('Закрыть', { exact: true }).click()
  assert.equal((await state()).teams[0].projects.length, before)
  await page.goto(url + '#import')
  await page.getByLabel('Папка проекта').setInputFiles(folder)
  await page.getByText('Задачи не найдены').waitFor()
  await shot('planner-choices', page)
  await page.getByText('Написать свой промпт').click()
  await page.getByLabel('Что нужно сделать?').fill('Цель для черновика')
  await btn('К импорту')
  await page.getByText('Проанализировать проект').click()
  await page.getByLabel('Отправить app.js').uncheck()
  assert.equal(await page.locator('.plan-source').count(), 2)
  await page.locator('.plan-source summary').first().click()
  await page.getByText('Демонстрационный пример без готовых задач.').waitFor()
  await page.getByLabel('Отправить README.md').uncheck()
  assert(await page.getByRole('button', { name: 'Составить план' }).isDisabled())
  await page.getByLabel('Отправить README.md').check()
  assert.equal(requests.length, 0)
  await btn('Составить план')
  await page.getByText('Проверьте план').waitFor()
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].files, [
    { path: 'README.md', text: 'Демонстрационный пример без готовых задач.' },
  ])
  assert.equal(requests[0].mode, 'analyze')
  assert.equal(await project(), undefined)
  await page.locator('.block-preview [data-block="B"]').click()
  const change = async (changes) => {
    const input = page.getByRole('dialog').getByRole('textbox')
    assert.equal(await input.count(), 1)
    await input.fill(JSON.stringify(changes))
    await btn('Показать изменения')
    await page.waitForFunction(() => document.querySelector('.revision textarea')?.value === '')
  }
  assert.equal(await page.locator('.plan-read strong').innerText(), 'B · Создать страницу')
  await change([{ block: 'B', title: 'Редакция черновика' }])
  const tabs = page.locator('.plan-review .plan-tabs button')
  await tabs.last().click()
  await page.locator('.block-preview .color-task').nth(4).waitFor()
  await page.waitForTimeout(240)
  await shot('planner-review', page)
  await tabs.first().click()
  assert.equal(
    await page
      .locator('.plan-rows')
      .getByText(/Редакция черновика/)
      .count(),
    1,
  )
  await tabs.last().click()
  await change([
    { block: 'A', title: 'Согласовать запуск', description: 'Критерии проверены', assignee: 'Claude' },
    { block: 'B', remove: true },
    { block: 'F', title: 'Записать итоги', description: 'Итоги', after: ['E'] },
  ])
  await btn('Создать задачи · 5')
  await page.locator('nav .current').filter({ hasText: 'Чистый проект' }).waitFor()
  await page.getByRole('dialog', { name: 'Запустить проект?' }).waitFor()
  await btn('Позже')
  const saved = await project()
  const [a, , , d, e] = saved.tasks
  assert.equal(saved.tasks.length, 5)
  assert.equal(a.title, 'Согласовать запуск')
  assert.equal(a.description, 'Критерии проверены')
  assert.equal(a.assignee, (await state()).teams[0].agents.find((t) => t.provider === 'Claude').id)
  assert.deepEqual(d.depends, [a.id])
  assert.deepEqual(e.depends, [d.id])
  assert(saved.tasks.every((t) => t.status === 'todo' && !t.execution))
  assert((await state()).fileProjects.includes(saved.id))
  assert.doesNotMatch(
    JSON.stringify(await state()),
    /Редакция черновика|skipThisFile|Демонстрационный пример|unlisted/,
  )
  await btn('План с ИИ')
  await btn('По файлам')
  await page.getByLabel('Отправить README.md').waitFor()
  await btn('Свой запрос')
  await page.getByLabel('Что нужно сделать?').fill('Собрать команду')
  await page.getByLabel('Предложить исполнителей').uncheck()
  await page.getByLabel('Агент для планирования').selectOption('Claude')
  await btn('Составить план')
  await page.getByText('Проверьте план').waitFor()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], {
    provider: 'Claude',
    mode: 'prompt',
    confirmed: true,
    goal: 'Собрать команду',
    files: [],
    roles: [],
    existing: [],
  })
  await btn('К запросу')
  await btn('Вернуться к вариантам')
  await btn('Создать задачи · 3')
  await page.locator('.modal').waitFor({ state: 'hidden' })
  const after = await project()
  assert.deepEqual(after.tasks.slice(0, 5), saved.tasks)
  assert.equal(after.tasks.length, 8)
  assert(after.tasks.slice(-3).every((t) => !t.assignee && !t.execution))
  assert.equal(requests.length, 2)
  await page.setViewportSize({ width: 360, height: 812 })
  await page.goto(url + '#plan')
  await page.getByLabel('Куда добавить задачи').selectOption('new')
  await page.getByPlaceholder('Мой проект').fill('Проект с нуля')
  await page.getByLabel('Что нужно сделать?').fill('Сделать фестиваль')
  await page.getByLabel('Агент для планирования').selectOption('Grok')
  await btn('Войти')
  await btn('Составить план')
  await page.getByText('Проверьте план').waitFor()
  await page.waitForTimeout(250)
  await shot('planner-mobile', page)
  assert.equal(await page.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await btn('Создать задачи · 3')
  await page.locator('nav .current').filter({ hasText: 'Проект с нуля' }).waitFor({ state: 'attached' })
  await page.getByRole('dialog', { name: 'Запустить проект?' }).waitFor()
  assert.equal(await page.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await page.waitForTimeout(250)
  await shot('start-mobile', page)
  await btn('Позже')
  await btn('Запустить проект')
  await btn('Запустить задачи · 1')
  await page.locator('[data-block="A"]').getByText('Готово').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Запустить проект', exact: true }).count(), 0)
  assert.equal(requests.length, 3)
  assert.equal(requests[2].provider, 'Grok')
  assert.equal((await state()).teams[0].projects.find((p) => p.name === 'Проект с нуля').tasks.length, 3)
}
