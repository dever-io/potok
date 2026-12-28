import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { check } from './store.mjs'

const exec = promisify(execFile)
const names = { ChatGPT: 'codex', Claude: 'claude', Grok: 'grok' }
const login = { ChatGPT: ['login'], Claude: ['auth', 'login', '--claudeai'], Grok: ['login', '--oauth'] }
const home = homedir()
const grokHome = join(home, '.local', 'share', 'potok', 'grok')
const paths = [
  join(home, '.grok', 'bin'),
  join(home, '.local', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
]
const tests = process.env.NODE_ENV === 'test' && process.env.POTOK_TEST_CLIENTS
const signingIn = new Map()
const loginError = new Set()
let updatingGrok = false
function client(provider) {
  check(Object.hasOwn(names, provider), 'Клиент не поддерживается')
  const file = (tests ? [tests] : paths).map((dir) => join(dir, names[provider])).find(existsSync)
  // Do not inherit provider keys, shell overrides or application tokens.
  const env = {
    HOME: home,
    PATH: paths.join(':'),
    LANG: 'en_US.UTF-8',
    USER: process.env.USER,
    TMPDIR: tmpdir(),
    NO_COLOR: '1',
  }
  if (provider === 'Grok') {
    // A separate client profile keeps personal plugins and hooks out of shared tasks.
    env.HOME = grokHome
    env.GROK_HOME = join(grokHome, '.grok')
  }
  return { file, env }
}
const unavailable = { state: 'missing', detail: 'Клиент не установлен на этом Mac' }
const authRequired = { state: 'login', detail: 'Требуется вход через браузер' }
const wrongAccount = {
  state: 'login',
  detail: 'Нужен личный вход по подписке. Запуск с API-ключом отключён.',
}
const ready = (detail) => ({ state: 'ready', detail })
async function grokNeedsUpdate(file, env) {
  const { stdout } = await exec(file, ['--version'], { env, cwd: tmpdir(), timeout: 8000, maxBuffer: 65536 })
  const version = stdout.match(/\b(\d+)\.(\d+)\.(\d+)\b/)
  if (!version) throw new Error('Неизвестная версия Grok')
  const [major, minor, patch] = version.slice(1).map(Number)
  // Older versions are rejected by the service with HTTP 426.
  return major < 1 || (major === 1 && minor === 0 && patch < 13)
}
export async function updateGrok() {
  const { file, env } = client('Grok')
  check(file, unavailable.detail)
  check(!updatingGrok && !signingIn.has('Grok'), 'Дождитесь завершения предыдущего действия.')
  updatingGrok = true
  try {
    if (!(await grokNeedsUpdate(file, env))) return
    // Official updater owns the installed CLI. No model credentials or user-supplied flags.
    const { GROK_HOME, ...installEnv } = env
    installEnv.HOME = home
    await exec(file, ['update', '--stable'], {
      env: installEnv,
      cwd: tmpdir(),
      timeout: 180000,
      maxBuffer: 2 * 1024 * 1024,
    })
    const installed = client('Grok')
    if (await grokNeedsUpdate(installed.file, installed.env)) throw new Error()
  } catch {
    check(false, 'Не удалось обновить Grok CLI. Проверьте сеть и способ установки.', 409)
  } finally {
    updatingGrok = false
  }
}
export async function probe(provider) {
  const { file, env } = client(provider)
  if (!file) return unavailable
  if (signingIn.has(provider)) return { state: 'waiting', detail: 'Завершите вход в браузере' }
  if (provider === 'Grok') {
    if (updatingGrok) return { state: 'waiting', detail: 'Обновляем Grok CLI…' }
    try {
      if (await grokNeedsUpdate(file, env))
        return { state: 'outdated', detail: 'Нужна версия 1.0.13 или новее' }
    } catch {
      return { state: 'error', detail: 'Не удалось проверить версию Grok CLI' }
    }
  }
  if (loginError.has(provider)) return { state: 'login', detail: 'Войдите заново через браузер.' }
  if (provider === 'Grok') {
    return existsSync(join(grokHome, 'connected')) ? ready('Профиль Grok · вход через OAuth') : authRequired
  }
  try {
    const args = provider === 'Claude' ? ['auth', 'status', '--json'] : ['login', 'status']
    const { stdout, stderr } = await exec(file, args, { env, cwd: tmpdir(), timeout: 8000, maxBuffer: 65536 })
    if (provider === 'ChatGPT') {
      return /logged in using chatgpt/i.test(stdout + '\n' + stderr)
        ? ready('Вход через ChatGPT')
        : wrongAccount
    }
    const info = JSON.parse(stdout)
    if (!info.loggedIn) return authRequired
    if (
      info.authMethod !== 'claude.ai' ||
      info.apiProvider !== 'firstParty' ||
      info.apiKeySource ||
      !['max', 'pro', 'team', 'enterprise', 'ultra'].includes(info.subscriptionType?.toLowerCase())
    )
      return wrongAccount
    return ready(
      'Тариф ' + info.subscriptionType[0].toUpperCase() + info.subscriptionType.slice(1).toLowerCase(),
    )
  } catch (error) {
    return error.code === 'ENOENT' ? unavailable : authRequired
  }
}
export function signIn(provider) {
  const { file, env } = client(provider)
  check(file, unavailable.detail)
  check(!signingIn.has(provider), 'Вход уже запущен')
  check(provider !== 'Grok' || !updatingGrok, 'Дождитесь обновления Grok CLI.')
  if (provider === 'Grok') mkdirSync(grokHome, { recursive: true, mode: 0o700 })
  loginError.delete(provider)
  // The original CLI owns the OAuth flow, including opening the user's browser.
  const child = spawn(file, login[provider], { env, cwd: tmpdir(), stdio: 'ignore', timeout: 180000 })
  signingIn.set(provider, child)
  child.on('error', () => loginError.add(provider))
  child.once('close', (code) => {
    signingIn.delete(provider)
    if (code !== 0) loginError.add(provider)
    else if (provider === 'Grok') {
      try {
        writeFileSync(join(grokHome, 'connected'), 'oauth', { mode: 0o600 })
      } catch {
        loginError.add(provider)
      }
    }
  })
}

function argsFor(provider, dir, prompt) {
  if (provider === 'ChatGPT')
    return [
      'exec',
      '--ignore-user-config',
      '--ephemeral',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '--disable',
      'shell_tool',
      '--disable',
      'apps',
      '--disable',
      'plugins',
      '--disable',
      'multi_agent',
      '--disable',
      'in_app_browser',
      '-c',
      'web_search="disabled"',
      '-c',
      'forced_login_method="chatgpt"',
      '--json',
      '-',
    ]
  if (provider === 'Claude')
    return [
      '-p',
      '--restricted',
      '--safe-mode',
      '--strict-mcp-config',
      '--tools',
      '',
      '--no-session-persistence',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
    ]
  const path = join(dir, 'input.txt')
  writeFileSync(path, prompt, { mode: 0o600 })
  return [
    '--prompt-file',
    path,
    '--output-format',
    'streaming-json',
    '--no-memory',
    '--no-subagents',
    '--disable-web-search',
    '--tools',
    'list_dir',
    '--permission-mode',
    'dontAsk',
    '--deny',
    'MCPTool(*)',
    '--max-turns',
    '2',
  ]
}

// An HTTP 429 alone may mean a transient rate limit. Never delegate on that alone.
function exhausted(message) {
  return /(?:you(?:'ve| have)? (?:hit|reached|exceeded) (?:your |the )?(?:usage|weekly|daily|session|plan) limit|(?:usage|weekly|daily|session|plan) limit (?:has been |is )?(?:reached|exceeded|exhausted)|usage_limit_reached|insufficient_quota|quota (?:is )?exhausted|лимит (?:подписки |использования )?исчерпан)/i.test(
    message,
  )
}
function failure(message) {
  if (/426 Upgrade Required|version.{1,40}outdated|please update to version/i.test(message))
    return 'Требуется обновление клиента. Установите стабильную версию и повторите шаг.'
  if (
    exhausted(message) ||
    /rate.?limit|limit reached|quota|usage limit|too many requests|429|exhausted/i.test(message)
  )
    return 'Лимит клиента исчерпан. Проверьте подписку и повторите позже.'
  if (/unauthori[sz]ed|log.?in|sign.?in|authenticat|401|oauth|not logged|expired token/i.test(message))
    return 'Клиенту требуется повторный вход.'
  if (/network|connect|dns|socket|timed? ?out|offline/i.test(message))
    return 'Нет связи с сервисом. Проверьте подключение.'
  if (/unknown option|unexpected argument|unrecognized|invalid value/i.test(message))
    return 'Версия клиента не поддерживает параметры запуска. Обновите клиент.'
  return 'Клиент завершился без результата. Проверьте вход и доступность подписки.'
}

// Only public response text and lifecycle events cross this boundary.
// Ignore thought blocks, tool arguments, raw stderr and provider metadata.
function decoder(provider, progress) {
  let answer = '',
    partial = 0,
    finished = false,
    limit = false,
    problem = ''
  return {
    accept(event) {
      const { type } = event
      if (type === 'error' || type === 'turn.failed' || event.is_error) {
        const detail = String(event.error?.message || event.result || event.message || event.error || '')
        limit = exhausted(detail) || event.error?.code === 'usage_limit_reached'
        problem = failure(detail)
        return
      }
      if (provider === 'ChatGPT') {
        if (type === 'turn.started' || type === 'thread.started') progress('Обрабатывает задачу')
        if (type === 'item.completed' && event.item?.type === 'agent_message') {
          answer = event.item.text || ''
          progress('Формирует ответ', answer.length)
        }
        if (type === 'turn.completed') finished = true
      } else if (provider === 'Claude') {
        if (type === 'system' && event.subtype === 'init') progress('Обрабатывает задачу')
        if (type === 'stream_event' && event.event?.delta?.type === 'text_delta') {
          partial += event.event.delta.text?.length || 0
          progress('Пишет ответ', partial)
        }
        if (type === 'result' && event.subtype === 'success') {
          answer = event.result || ''
          finished = true
        }
      } else {
        if (type === 'text' && typeof event.data === 'string') {
          answer += event.data
          progress('Пишет ответ', answer.length)
        }
        if (type === 'end') finished = !event.stopReason || event.stopReason === 'end_turn'
      }
    },
    result(code, stderr) {
      if (limit || (code !== 0 && !problem && exhausted(stderr)))
        throw Object.assign(new Error(failure('usage limit reached')), { quota: true })
      if (problem) throw new Error(problem)
      if (code !== 0 || !finished || typeof answer !== 'string' || !answer.trim())
        throw new Error(failure(stderr))
      if (answer.length > 120000) throw new Error('Ответ длиннее 120 000 знаков. Уточните объём задания.')
      return answer.trim()
    },
  }
}

function command(file, args, env, dir, input, provider, signal, progress) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: dir, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = '',
      bytes = 0,
      issue,
      force
    function kill(sig) {
      if (!child.pid) return
      try {
        process.kill(-child.pid, sig)
      } catch {
        child.kill(sig)
      }
    }
    function stop(message) {
      if (issue) return
      issue = message
      kill('SIGTERM')
      force = setTimeout(() => kill('SIGKILL'), 1600)
    }
    const abort = () => stop('Остановлено')
    const timeout = setTimeout(() => stop('Клиент не завершил задачу за 15 минут.'), 15 * 60000)
    signal.addEventListener('abort', abort, { once: true })
    child.on('error', () => stop('Не удалось открыть клиент. Проверьте его установку.'))
    child.stdin.on('error', () => {})
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-4096)
    })
    child.stdout.on('data', (d) => {
      bytes += d.length
      if (bytes > 8 * 1024 * 1024) stop('Превышен лимит вывода клиента.')
    })
    const output = decoder(provider, progress)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', (line) => {
      if (issue || !line.trim()) return
      let event
      try {
        event = JSON.parse(line)
      } catch {
        return
      }
      if (event && typeof event === 'object') output.accept(event)
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      clearTimeout(force)
      signal.removeEventListener('abort', abort)
      if (issue) return reject(new Error(issue))
      try {
        resolve(output.result(code, stderr))
      } catch (err) {
        reject(err)
      }
    })
    child.stdin.end(input)
  })
}

export async function execute(provider, prompt, signal, progress) {
  const status = await probe(provider)
  if (signal.aborted) throw new Error('Остановлено')
  if (status.state !== 'ready') throw new Error(status.detail)
  const { file, env } = client(provider)
  const dir = mkdtempSync(join(tmpdir(), 'potok-job-'))
  try {
    const args = argsFor(provider, dir, prompt)
    progress('Клиент запущен')
    return await command(
      file,
      args,
      env,
      dir,
      provider === 'Grok' ? undefined : prompt,
      provider,
      signal,
      progress,
    )
  } catch (err) {
    if (err.message === 'Клиенту требуется повторный вход.') loginError.add(provider)
    throw err
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
