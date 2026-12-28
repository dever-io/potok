import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { chromium } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mockClients } from './clients.mjs'
import example from '../src/chatExample.ru.json' with { type: 'json' }

const dir = await mkdtemp(join(tmpdir(), 'flockwork-roles-'))
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
await new Promise((resolve) => listener.close(resolve))
const base = 'http://127.0.0.1:' + port
const app = process.env.TEST_BUNDLE
const processServer = spawn(app ? join(app, 'MacOS/node') : process.execPath, ['server/index.mjs'], {
  cwd: app ? join(app, 'Resources') : process.cwd(),
  env: { ...process.env, ...(await mockClients(dir)), PORT: port, POTOK_DATA: dir },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const clients = [],
  errors = []
let browser
try {
  await once(processServer.stdout, 'data')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'ru-RU' })
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => errors.push(e.message))
  const shot = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await p.waitForTimeout(280)
    await p.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png') })
  }
  const btn = (name) => p.getByRole('button', { name, exact: true }).click()
  const close = () => p.getByTitle('Закрыть', { exact: true }).first().click()
  const api = async (path, data) => {
    const r = await p.request.fetch(base + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      data,
      headers: { origin: base },
    })
    assert.equal(r.status(), 200, path)
    return r.json()
  }
  const team = async () => (await api('state')).teams[0]
  await p.goto(base + '/#specialists')
  await p.getByText('Automatic skills', { exact: true }).waitFor()
  assert.equal(await p.locator('.role-grid').isVisible(), false)
  await p.locator('.library summary').click()
  await p.getByText('Specialist library').waitFor()
  await btn('Analyst')
  assert.match(await p.getByLabel('Instructions', { exact: true }).inputValue(), /calculations/)
  await p.getByTitle('Close', { exact: true }).click()
  await btn('Settings')
  await p.getByRole('dialog').getByRole('button', { name: 'Русский' }).click()
  await close()
  await btn('Связи')
  await p.locator('.react-flow__node').first().waitFor()
  await p.getByText('Тексты для сайта', { exact: true }).first().waitFor()
  const hints = await p
    .locator('.react-flow__node')
    .evaluateAll((nodes) =>
      nodes.map((node) => document.getElementById(node.getAttribute('aria-describedby'))?.textContent),
    )
  assert(hints.length > 2 && hints.every((h) => h?.includes('Нажмите') && !h.includes('delete')))
  const teamId = (await team()).id
  const count = (await team()).projects.length
  const autoAgent = (await team()).agents[0]
  await p.goto(base + '/#skills-demo')
  await p.locator('.block-preview .skill-mini').nth(2).waitFor()
  const autoNodes = p.locator('.block-preview .skill-mini')
  assert.deepEqual(await autoNodes.allTextContents(), ['Тексты', 'Взгляд читателя', 'Редактура'])
  assert.equal(
    await p.locator('.block-preview .color-task .inline').filter({ hasText: autoAgent.name }).count(),
    3,
  )
  await shot('automatic')
  assert.equal(await p.getByRole('dialog').getByRole('textbox').count(), 1)
  assert.equal(await p.getByRole('dialog').locator('select,[type=checkbox]').count(), 0)
  await p.locator('.plan-rows button').nth(1).click()
  await p.locator('.plan-read').getByText('Взгляд читателя').waitFor()
  await close()
  assert.equal((await team()).projects.length, count)
  console.log('Auto-routed 3 steps to one profile, one project input and a read-only step preview')
  const input = p.getByLabel('Инструкции', { exact: true })
  const name = p.getByLabel('Имя агента', { exact: true })
  for (const [idx, role] of ['Автор', 'Читатель', 'Редактор'].entries()) {
    await p.getByTitle('Добавить агента', { exact: true }).click()
    await p.getByText('Автоподбор навыков', { exact: true }).waitFor()
    assert(!(await p.locator('.role-grid').isVisible()))
    if (!idx) await shot('agent')
    await p.locator('.library summary').click()
    assert.equal(await p.locator('.role-grid button').count(), 10)
    if (idx === 1) await p.getByRole('dialog').getByRole('button', { name: 'Claude' }).click()
    await btn(role)
    assert.equal(await name.inputValue(), role)
    assert.ok((await input.inputValue()).length > 80)
    if (!idx) {
      await shot('specialists')
      await input.fill('Только два варианта')
      await btn('Тестировщик')
      assert.equal(await input.inputValue(), 'Только два варианта')
      await btn('Оставить мой текст')
      await btn('Тестировщик')
      await btn('Применить шаблон')
      assert.equal(await name.inputValue(), 'Тестировщик')
      await btn('Вернуть предыдущий текст')
      assert.equal(await input.inputValue(), 'Только два варианта')
    }
    await btn('Сохранить')
    await p.locator('.modal').waitFor({ state: 'hidden' })
  }
  await p.reload()
  await p.locator('nav').getByText('Автор', { exact: true }).click()
  assert.equal(await input.inputValue(), 'Только два варианта')
  assert.equal(await p.locator('.role-grid button[aria-pressed=true]').getAttribute('aria-label'), 'Автор')
  await close()
  const own = Object.fromEntries(
    (await team()).agents.filter((a) => a.specialty).map((a) => [a.specialty, a.id]),
  )
  console.log('Roles and custom edits persisted, EN/RU and canvas hints OK')
  await p.goto(base + '/#specialists')
  await p.setViewportSize({ width: 360, height: 800 })
  await p.locator('.library summary').click()
  await btn('Разработчик')
  assert(await p.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('specialists-mobile')
  await close()
  await p.goto(base + '/#chat-plan')
  await p.locator('.skill-download summary').click()
  const [dl] = await Promise.all([p.waitForEvent('download'), btn('Скачать навык')])
  const zip = unzipSync(await readFile(await dl.path()))
  assert.equal(
    strFromU8(zip['flockwork-plan/SKILL.md']),
    await readFile('.agents/skills/flockwork-plan/SKILL.md', 'utf8'),
  )
  assert(await p.locator('.modalbody').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await p.setViewportSize({ width: 1440, height: 940 })
  const json = p.locator('.json-input')
  await json.fill('{"name":"x","plan":[{"title":"x","description":"y","depends":[1]}]}')
  await btn('Проверить план')
  await p.getByRole('alert').filter({ hasText: 'предыдущих' }).waitFor()
  await json.fill('')
  await btn('Показать пример')
  await btn('Проверить план')
  await p.locator('.plan-review').waitFor()
  assert.equal(await p.locator('.plan-rows button').count(), 4)
  await p.locator('.plan-switch').getByText('Связи').click()
  await p.locator('.plan-map .react-flow__edge').nth(2).waitFor({ state: 'attached' })
  assert(
    await p
      .locator('.plan-map .react-flow__edge-path')
      .evaluateAll((paths) => paths.length === 3 && paths.every((path) => path.getTotalLength() > 0)),
  )
  await shot('plan')
  await btn('К тексту JSON')
  await close()
  assert.equal((await team()).projects.length, count)
  await p.goto(base + '/#import')
  await p.getByLabel('Файлы задач').setInputFiles('src/chatExample.ru.json')
  await json.waitFor()
  await shot('from-chat')
  await btn('Проверить план')
  await btn('Создать задачи · 4')
  await p.locator('nav .current').filter({ hasText: example.name }).waitFor()
  await p.getByRole('dialog', { name: 'Запустить проект?' }).waitFor()
  assert.equal(await p.locator('.launch-tasks summary').count(), 3)
  await shot('start-project')
  await btn('Позже')
  const proj = (await team()).projects.find((x) => x.name === example.name)
  assert.deepEqual(
    proj.tasks.map((t) => t.assignee),
    [own.writer, own.reader, own.editor, (await api('state')).me.id],
  )
  assert.deepEqual(
    proj.tasks.map((t) => t.skill),
    ['writer', 'reader', 'editor', undefined],
  )
  const [a, b, c] = proj.tasks
  assert.deepEqual(
    proj.tasks.map((t) => t.depends),
    [[], [], [a.id, b.id], [c.id]],
  )
  assert(proj.tasks.every((t) => t.status === 'todo' && !t.execution))
  if (process.env.SCREENSHOTS) await p.locator('.toast').waitFor({ state: 'hidden' })
  await shot('board')
  await p.goto(base + '/#chat-preview')
  await p.locator('.ct-list button').first().waitFor()
  await shot('preview')
  await btn('Можно начать')
  assert.equal(await p.locator('.ct-list button').count(), 2)
  await p.locator('.ct-list button').first().click()
  await p.getByText(a.description, { exact: true }).waitFor()
  await close()
  console.log(
    'ZIP, draft rejection, cancellation, file preview, 4 roles, 3 links, ready filter and detail OK',
  )
  async function connect(agentId) {
    const key = (await api('issue_token', { teamId, agentId })).value
    const client = new Client({ name: 'test-ui', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + key.token } },
      }),
    )
    clients.push(client)
    return { client, key }
  }
  const manager = await connect(),
    worker = await connect(own.writer)
  const prompts = await manager.client.listPrompts()
  assert(prompts.prompts.some((p) => p.name === 'flockwork-plan'))
  const prompt = await manager.client.getPrompt({
    name: 'flockwork-plan',
    arguments: { goal: 'Review the release' },
  })
  assert.match(prompt.messages[0].content.text, /Review the release/)
  assert.equal(worker.client.getServerCapabilities()?.prompts, undefined)
  assert(!(await worker.client.listTools()).tools.some((t) => t.name === 'apply_plan'))
  assert(!(await manager.client.listTools()).tools.some((t) => t.name === 'start_project'))
  const list = (await manager.client.listTools()).tools.find((t) => t.name === 'list_tasks')
  const uri = list._meta.ui.resourceUri
  const resource = (await manager.client.readResource({ uri })).contents[0]
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  assert(!resource.text.includes(manager.key.token))
  const initial = await manager.client.callTool({ name: 'list_tasks', arguments: { projectId: proj.id } })
  assert.equal(JSON.parse(initial.content[0].text).length, 4)
  const mine = await worker.client.callTool({ name: 'list_tasks', arguments: { mine: true, ready: true } })
  assert.deepEqual(
    JSON.parse(mine.content[0].text).map((t) => t.id),
    [a.id],
  )
  assert(!JSON.stringify(mine).includes('Только два варианта'))
  // Simulate just the chat host's postMessage transport. All tools run on the real authenticated server.
  const host = await browser.newPage({ viewport: { width: 630, height: 540 } })
  host.setDefaultTimeout(5500)
  host.on('pageerror', (e) => errors.push(e.message))
  const calls = []
  await host.exposeFunction('callTool', async (params) => {
    assert(['get_task', 'list_tasks'].includes(params.name))
    calls.push(params)
    return manager.client.callTool(params)
  })
  await host.route(base + '/test-host', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!DOCTYPE html><iframe title="Chat" sandbox="allow-scripts" style="width:100%;height:510px;border:none"></iframe>',
    }),
  )
  await host.goto(base + '/test-host')
  await host.evaluate(
    ({ html, result, projectId }) => {
      const frame = document.querySelector('iframe')
      window.addEventListener('message', async (e) => {
        if (e.source !== frame.contentWindow) return
        const { id, method, params } = e.data
        const send = (payload) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...payload }, '*')
        if (method === 'ui/initialize')
          send({
            id,
            result: {
              protocolVersion: params.protocolVersion,
              hostInfo: { name: 'test', version: '1' },
              hostCapabilities: { serverTools: {} },
              hostContext: { theme: 'light', locale: 'ru-RU' },
            },
          })
        if (method === 'ui/notifications/initialized') {
          send({ method: 'ui/notifications/tool-input', params: { arguments: { projectId } } })
          send({ method: 'ui/notifications/tool-result', params: result })
        }
        if (method === 'tools/call') send({ id, result: await window.callTool(params) })
      })
      frame.srcdoc = html
    },
    { html: resource.text, result: initial, projectId: proj.id },
  )
  const frame = host.frameLocator('iframe')
  await frame.getByText(a.title, { exact: true }).waitFor()
  if (process.env.SCREENSHOTS) await host.screenshot({ path: join(process.env.SCREENSHOTS, 'mcp.png') })
  await frame.getByText(a.title, { exact: true }).click()
  await frame.getByText(a.description, { exact: true }).waitFor()
  await frame.getByRole('button', { name: 'К списку' }).click()
  await frame.getByRole('button', { name: 'Обновить' }).click()
  await frame.getByRole('button', { name: 'Обновить', disabled: false }).waitFor()
  assert.deepEqual(
    calls.map((c) => c.name),
    ['get_task', 'list_tasks'],
  )
  assert.deepEqual(calls[1].arguments, { projectId: proj.id })
  await assert.rejects(access(join(dir, 'starts')), { code: 'ENOENT' })
  const taken = await worker.client.callTool({
    name: 'claim_task',
    arguments: { projectId: proj.id, taskId: a.id },
  })
  const assignment = JSON.parse(taken.content[0].text)
  assert.deepEqual(
    assignment.skills.map((s) => s.name),
    ['writer'],
  )
  assert(assignment.skills[0].instructions.length > 100)
  assert.equal(assignment.instructions, 'Только два варианта')
  assert.deepEqual(errors, [])
  const resultText = 'Готовый ответ <b>без разметки</b>'
  const mark = await manager.client.callTool({
    name: 'update_task',
    arguments: { projectId: proj.id, taskId: a.id, status: 'done', result: resultText },
  })
  assert(!mark.isError)
  await frame.getByRole('button', { name: 'Обновить' }).click()
  await frame.locator('.ct-state.done').waitFor()
  await frame.getByText(c.title, { exact: true }).click()
  await frame.locator('summary').filter({ hasText: a.title }).click()
  await frame.getByText(resultText, { exact: true }).waitFor()
  assert.equal(await frame.locator('.ct-inputs p b').count(), 0)
  await frame.getByRole('button', { name: 'К списку' }).click()
  await frame.getByRole('button', { name: 'Можно начать', exact: true }).click()
  assert.equal(await frame.locator('.ct-list button').count(), 1)
  assert.deepEqual(errors, [])
  console.log('Real MCP resource, prompt permissions, sandboxed chat handshake, tool calls, no CLI runs OK')
} catch (e) {
  const page = browser?.contexts().at(-1)?.pages().at(-1)
  if (page) {
    console.error('Browser errors', errors)
    for (const frame of page.frames())
      console.error((await frame.locator('body').innerText({ timeout: 1000 })).slice(0, 500))
  }
  throw e
} finally {
  for (const client of clients) await client.close()
  await browser?.close()
  if (processServer.exitCode === null) {
    processServer.kill()
    await once(processServer, 'exit')
  }
  await rm(dir, { recursive: true, force: true })
}
