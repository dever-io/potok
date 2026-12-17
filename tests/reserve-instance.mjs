// A controllable local day in a disposable process, never exposed in the application.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const Real = Date
let shift = 0
global.Date = class extends Real {
  constructor(...args) {
    super(...(args.length ? args : [Real.now() + shift]))
  }
  static now() {
    return Real.now() + shift
  }
}
const { vault } = await import('../server/webhook.mjs')
const { db } = await import('../server/store.mjs')
const record = join(process.env.POTOK_DATA, 'mock-vault')
if (existsSync(record))
  for (const [key, value] of JSON.parse(readFileSync(record))) await vault('store', key, value)
const { tick } = await import('../server/pipelines.mjs')
process.on('message', async ({ command, days }) => {
  if (command === 'time') {
    shift = days * 86400000
    tick()
  } else if (command === 'keychain') {
    const { db } = await import('../server/store.mjs')
    const entries = []
    for (const f of db.pipelines ?? [])
      for (const item of [f.hook, f.reserve]) if (item) entries.push([item.id, await vault('read', item.id)])
    writeFileSync(record, JSON.stringify(entries), { mode: 0o600 })
  }
  process.send('done')
})
await import('../server/index.mjs')
