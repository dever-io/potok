import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { check } from './store.mjs'

const helper = fileURLToPath(
  new URL(
    import.meta.url.endsWith('/Contents/Resources/server/index.mjs')
      ? '../../MacOS/Vault'
      : existsSync(new URL('../Flockwork.app/Contents/MacOS/Vault', import.meta.url))
        ? '../Flockwork.app/Contents/MacOS/Vault'
        : '../Поток.app/Contents/MacOS/Vault',
    import.meta.url,
  ),
)
const fake = process.env.NODE_ENV === 'test' && process.env.POTOK_TEST_CLIENTS ? new Map() : null

export async function vault(command, key, payload) {
  if (fake) {
    if (command === 'store') fake.set(key, payload)
    if (command === 'remove') fake.delete(key)
    return fake.get(key)
  }
  return new Promise((resolve, reject) => {
    const process = execFile(helper, [command, key], { timeout: 30000, maxBuffer: 16384 }, (error, out) => {
      if (error)
        reject(
          Object.assign(new Error('Нет доступа к Связке ключей macOS. Проверьте приложение Flockwork.'), {
            status: 409,
          }),
        )
      else resolve(out)
    })
    process.stdin.on('error', () => {})
    process.stdin.end(payload)
  })
}

export function endpoint(raw) {
  const url = URL.canParse(raw) && new URL(raw)
  check(
    url &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search &&
      !isIP(url.hostname) &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) &&
      !url.hostname.endsWith('.local'),
    'Нужен публичный HTTPS-адрес без логина, параметров и нестандартного порта.',
  )
  return url
}

export async function postResults(hook, body) {
  const { url, token } = JSON.parse(await vault('read', hook.id))
  const target = endpoint(url)
  check(target.hostname === hook.host && token, 'Проверьте вебхук')
  const bytes = JSON.stringify(body)
  if (fake) {
    check(target.hostname === 'receiver.test', 'В тесте разрешён только приёмник-заглушка')
    fake.set('last-request', { bytes, token })
    return
  }
  // Pin one public address for the request. No redirect or outbound proxy.
  const addresses = await lookup(target.hostname, { all: true, family: 4 })
  check(
    addresses.length && addresses.every(({ address }) => ipaddr.parse(address).range() === 'unicast'),
    'Требуется публичный адрес',
  )
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: 'POST',
        agent: false,
        family: 4,
        autoSelectFamily: false,
        rejectUnauthorized: true,
        signal: AbortSignal.timeout(15000),
        lookup: (_host, _options, cb) => cb(null, addresses[0].address, 4),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
          'Idempotency-Key': body.runId,
          'Content-Length': Buffer.byteLength(bytes),
        },
      },
      (res) => {
        res.destroy()
        if (res.statusCode >= 200 && res.statusCode < 300) resolve()
        else reject(new Error('Webhook rejected'))
      },
    )
    req.on('error', reject)
    req.end(bytes)
  })
}
