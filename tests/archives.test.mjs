import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { zipSync, strToU8 } from 'fflate'
import { projectCopy, unpack, pack, allowedPath } from '../src/archive.js'

test('ZIP and folder use the same safe paths and preserve binary contents', async () => {
  const entries = {
    'repo/src/файл.ts': strToU8('export const test = 32'),
    'repo/assets/test.png': new Uint8Array([31, 0, 193]),
  }
  const omitted = [
    '.env',
    '.git/config',
    '__MACOSX/f',
    '../outside',
    'node_modules/index.js',
    'credentials.json',
    'test.pem',
    'src/.env.prod',
    'a\\b',
    '/test',
    'secret.json',
    'prod.key',
  ]
  for (const path of omitted) assert.equal(allowedPath(path), false, path)
  const zip = zipSync({
    ...entries,
    ...Object.fromEntries(omitted.map((path) => ['repo/' + path, strToU8('ignore')])),
  })
  const { entries: rows, skipped } = await projectCopy([new File([zip], 'repo.zip')])
  assert.equal(skipped, omitted.length)
  assert.equal(rows.length, 2)
  const saved = unpack(new Uint8Array(await (await pack(rows)).arrayBuffer()))
  assert.deepEqual(saved.data['src/файл.ts'], entries['repo/src/файл.ts'])
  assert.deepEqual(saved.data['assets/test.png'], entries['repo/assets/test.png'])
  assert.throws(() => unpack(zipSync({ 'A.ts': strToU8('a'), 'a.ts': strToU8('b') })), /совпадающие пути/)
  assert.throws(
    () =>
      unpack(zipSync(Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [i + '.txt', strToU8('t')])))),
    /2 000/,
  )
})

test('uploaded code stays personal, persists, and is removed with the project', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'potok-files-'))
  const address = createServer().listen(0, '127.0.0.1')
  await once(address, 'listening')
  const port = address.address().port
  await new Promise((r) => address.close(r))
  const base = 'http://127.0.0.1:' + port
  let server
  async function start() {
    server = spawn(process.execPath, ['server/index.mjs'], {
      env: { ...process.env, PORT: port, POTOK_DATA: dir },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await once(server.stdout, 'data')
  }
  async function stop() {
    server.kill()
    await once(server, 'exit')
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  await start()
  function session() {
    let cookie = ''
    return async (route, body, origin = base) => {
      const multi = body instanceof FormData
      const r = await fetch(base + '/api/' + route, {
        headers: { cookie, origin, ...(multi ? {} : { 'content-type': 'application/json' }) },
        method: body ? 'POST' : 'GET',
        body: multi ? body : JSON.stringify(body),
      })
      if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      return r
    }
  }
  const owner = session(),
    peer = session()
  const {
    teams: [team],
  } = await (await owner('session', {})).json()
  await peer('session', {})
  const teamId = team.id
  const {
    value: { code },
  } = await (await owner('invite_member', { teamId })).json()
  await peer('session', { name: 'Guest', code })
  const bytes = zipSync({ 'src/x.ts': strToU8('private-source-file') })
  const form = new FormData()
  form.append('project', JSON.stringify({ teamId, name: 'Test Folder', tasks: [{ title: 'Review' }] }))
  form.append('archive', new Blob([bytes]), 'project.zip')
  assert.equal((await owner('project-files', form, 'https://other.test')).status, 403)
  const uploaded = await owner('project-files', form)
  const data = await uploaded.json()
  assert.equal(uploaded.status, 200, data.error)
  const projectId = data.value.id,
    route = 'project-files/' + projectId
  assert.ok(data.data.fileProjects.includes(projectId))
  assert.equal((await owner('project-files', form)).status, 400)
  assert.equal((await readdir(join(dir, 'project-files'))).length, 1)
  const stranger = await (await peer('state')).json()
  assert.ok(stranger.teams.flatMap((g) => g.projects).some((p) => p.id === projectId))
  assert.ok(!stranger.fileProjects.includes(projectId))
  assert.equal((await peer(route)).status, 404)
  assert.doesNotMatch(await readFile(join(dir, 'workspace.json'), 'utf8'), /src\/x\.ts|private-source-file/)
  await stop()
  await start()
  const resp = await owner(route)
  assert.equal(resp.status, 200)
  assert.deepEqual(new Uint8Array(await resp.arrayBuffer()), bytes)
  assert.equal((await owner('delete_project', { teamId, projectId })).status, 200)
  assert.equal((await owner(route)).status, 404)
  assert.deepEqual(await readdir(join(dir, 'project-files')), [])
})
