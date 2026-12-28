// Public relay, private payload. Each recipient uses an independent X25519 key pair.
// Only the topic digest, guest public key and encrypted frames cross the relay.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  createPrivateKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from 'node:crypto'
import { connect } from 'mqtt'
import { check } from './store.mjs'

const MAX = 24 * 1024
const address =
  process.env.NODE_ENV === 'test' &&
  process.env.POTOK_TEST_CLIENTS &&
  /^\d+$/.test(process.env.POTOK_TEST_MQTT_PORT)
    ? { protocol: 'mqtt', host: '127.0.0.1', port: Number(process.env.POTOK_TEST_MQTT_PORT) }
    : { protocol: 'wss', host: 'broker.emqx.io', port: 8084, path: '/mqtt' }
const keyText = /^[\w-]{43}\.[\w-]{43}$/
const raw = (x) => Buffer.from(x, 'base64url')
export function channel(invitation, onMessage, identity, purpose = 'run') {
  const owner = identity ? identity.owner : !invitation
  const privateKey = identity
    ? createPrivateKey({ format: 'jwk', key: identity.key })
    : generateKeyPairSync('x25519').privateKey
  const publicKey = createPublicKey(privateKey)
  const mine = publicKey.export({ format: 'jwk' }).x
  const code = identity?.code ?? (owner ? randomBytes(32).toString('base64url') + '.' + mine : invitation)
  check(typeof code === 'string' && keyText.test(code), 'Ссылка Flockwork повреждена.')
  const [salt, host] = code.split('.')
  check(
    raw(salt).toString('base64url') === salt && raw(host).toString('base64url') === host,
    'Ссылка Flockwork повреждена.',
  )
  check(!owner || host === mine, 'Ошибка ключа приглашения.')
  const prefix = purpose === 'board' ? 'flockwork/board/v1/' : 'potok/v1/'
  const topic = prefix + createHash('sha256').update(code).digest('hex') + '/'
  const inbox = owner ? 'owner' : 'guest'
  const outbox = owner ? 'guest' : 'owner'
  const parts = new Map()
  const seen = new Set()
  let client,
    subscribed = false,
    closed = false,
    packets = 0
  function derive(guest, direction) {
    const publicKey = createPublicKey({
      format: 'jwk',
      key: { kty: 'OKP', crv: 'X25519', x: owner ? guest : host },
    })
    const shared = diffieHellman({ privateKey, publicKey })
    return hkdfSync('sha256', shared, raw(salt), Buffer.from(topic + direction + '/' + guest), 32)
  }
  function send(data, guest = mine) {
    if (!subscribed || closed) return
    const key = derive(guest, outbox)
    const message = randomBytes(8)
    const payload = Buffer.from(JSON.stringify(data))
    const count = Math.ceil(payload.length / MAX)
    check(count <= 32, 'Слишком большой ответ.')
    for (let i = 0; i < count; i++) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      const frame = Buffer.concat([
        message,
        Buffer.from([i, count]),
        payload.subarray(i * MAX, (i + 1) * MAX),
      ])
      const encrypted = Buffer.concat([cipher.update(frame), cipher.final()])
      client.publish(topic + outbox, Buffer.concat([raw(guest), nonce, cipher.getAuthTag(), encrypted]), {
        qos: 0,
        retain: false,
      })
    }
  }
  function receive(path, buf, packet) {
    if (
      closed ||
      path !== topic + inbox ||
      packet.retain ||
      buf.length > MAX + 70 ||
      buf.length < 71 ||
      ++packets > 250
    )
      return
    const guest = buf.subarray(0, 32).toString('base64url')
    if (!owner && guest !== mine) return
    let data
    try {
      const key = derive(guest, inbox)
      const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(32, 44))
      decipher.setAuthTag(buf.subarray(44, 60))
      const frame = Buffer.concat([decipher.update(buf.subarray(60)), decipher.final()])
      const batch = guest + frame.subarray(0, 8).toString('hex')
      const i = frame[8],
        count = frame[9]
      if (!count || count > 32 || i >= count || seen.has(batch)) return
      if (!parts.has(batch)) {
        if (parts.size >= 8) return
        parts.set(batch, { chunks: new Array(count), received: 0, started: Date.now() })
      }
      const entry = parts.get(batch)
      if (entry.chunks.length !== count || entry.chunks[i]) return
      entry.chunks[i] = frame.subarray(10)
      if (++entry.received !== count) return
      parts.delete(batch)
      seen.add(batch)
      if (seen.size > 2048) seen.delete(seen.values().next().value)
      data = JSON.parse(Buffer.concat(entry.chunks).toString())
    } catch {
      return
    }
    if (data && typeof data.type === 'string') onMessage(data, guest)
  }
  const cleanup = setInterval(() => {
    packets = 0
    for (const [k, v] of parts) if (Date.now() - v.started > 15000) parts.delete(k)
  }, 1000)
  cleanup.unref()
  function close() {
    if (closed) return
    closed = true
    clearInterval(cleanup)
    parts.clear()
    client?.end(true)
  }
  function open() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        close()
        reject(
          Object.assign(new Error('Не удалось подключиться к EMQX. Проверьте сеть и попробуйте ещё раз.'), {
            status: 503,
          }),
        )
      }, 14500)
      client = connect({
        ...address,
        keepalive: 20,
        connectTimeout: 8500,
        reconnectPeriod: 2500,
        clean: true,
        resubscribe: false,
        queueQoSZero: false,
        protocolVersion: 4,
        rejectUnauthorized: true,
      })
      client.on('error', () => {})
      client.on('close', () => {
        subscribed = false
      })
      client.on('connect', () => {
        if (closed) return
        client.subscribe(topic + inbox, { qos: 0 }, (error, granted) => {
          if (error || granted?.[0]?.qos !== 0 || closed) return
          subscribed = true
          clearTimeout(timer)
          resolve()
        })
      })
      client.on('message', receive)
    })
  }
  return {
    open,
    send,
    close,
    code,
    identity: () => ({ owner, code, key: privateKey.export({ format: 'jwk' }) }),
    isOnline: () => subscribed && !closed,
  }
}
