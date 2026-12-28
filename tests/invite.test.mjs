import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../guest-site/dist/invite.js', import.meta.url), 'utf8')
const code = 'a'.repeat(42) + 'A.' + 'b'.repeat(42) + 'E'
function page(hash, platform = 'MacIntel') {
  const listeners = new Map()
  const on = (type, fn) => listeners.set(type, fn)
  const fire = (key) => listeners.get(key)?.({ preventDefault() {} })
  const nodes = new Map()
  function getElementById(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        textContent: '',
        value: '',
        focus() {},
        setAttribute() {},
        addEventListener: (type, fn) => on(id + ':' + type, fn),
      })
    return nodes.get(id)
  }
  const navigations = []
  const location = {
    origin: 'https://invite.test',
    pathname: '/',
    hash,
    assign: (value) => navigations.push(value),
  }
  const window = {}
  window.top = window.self = window
  const document = { getElementById, hidden: false, documentElement: {}, querySelectorAll: () => [] }
  runInNewContext(source, {
    navigator: { platform, maxTouchPoints: 0 },
    location,
    window,
    document,
    history: {
      replaceState() {
        location.hash = ''
      },
    },
    addEventListener: on,
    setTimeout: (fn) => fn(),
  })
  fire('DOMContentLoaded')
  fire('load')
  return {
    navigations,
    fire,
    location,
    language: getElementById('language'),
    field: getElementById('link'),
    error: getElementById('error'),
  }
}

test('Mac invitation opens a preview with only a validated code, never a launch command', () => {
  const p = page('#run=' + code)
  assert.equal(p.location.hash, '')
  assert.deepEqual(p.navigations, ['potok-workspace://invite/#run=' + code])
  p.fire('local:click')
  assert.equal(p.navigations.at(-1), 'http://127.0.0.1:4317/#run=' + code)
  assert.deepEqual(page('#run=' + code, 'iPhone').navigations, [])
})

test('invalid invitations cannot trigger another protocol, host or operation', () => {
  for (const hash of [
    '#run=' + code + '&start=true',
    '#run=bad',
    '#run=' + code + '%0A',
    '#run=' + code + '/path',
  ]) {
    const p = page(hash)
    assert.equal(p.location.hash, '')
    assert.match(p.error.textContent, /Check the link/)
    p.language.value = 'ru'
    p.fire('language:change')
    assert.match(p.error.textContent, /Проверьте/)
    assert.deepEqual(p.navigations, [])
  }
  const p = page('')
  p.field.value = 'https://example.com/#run=' + code
  p.fire('invite:submit')
  assert.deepEqual(p.navigations, [])
  p.field.value = p.location.origin + '/#run=' + code
  p.fire('invite:submit')
  assert.equal(p.field.value, '')
  assert.deepEqual(p.navigations, ['potok-workspace://invite/#run=' + code])
})
