import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createServer } from 'node:net'
import { verifyFolder } from './workfolders.mjs'

// Deny by default. Parameterize paths instead of interpolating them into the policy.
// A test server and its client share one temporary IPv4 loopback port.
function policy(port, parents) {
  return String.raw`(version 1)
(deny default)
(allow process-fork process-exec sysctl-read)
(allow file-read*
  (literal "/") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")
  (literal "/private/var/select/sh") (literal "/private/etc/localtime")
  (subpath "/System") (subpath "/bin") (subpath "/usr/bin") (subpath "/usr/lib") (subpath "/usr/share")
  (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/opt") (subpath "/opt/homebrew/bin")
  (subpath "/opt/homebrew/lib") (subpath "/opt/homebrew/share")
  (subpath "/Library/Frameworks/Python.framework") (subpath "/Library/Developer/CommandLineTools")
  (literal (param "NODE")))
(allow file-read-metadata (literal "/Library") (literal "/Library/Developer"))
(allow file-read-metadata ${parents.map((_, i) => '(literal (param "DIR' + i + '"))').join(' ')} (literal "/usr") (literal "/opt") (literal "/opt/homebrew") (literal "/Users"))
(allow file-read* file-write* (subpath (param "ROOT")) (subpath (param "SCRATCH")))
(allow file-write* (literal "/dev/null"))
(deny file-write-unlink (literal (param "ROOT")))
(deny file-read* file-write* (regex #"/(\.git|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.gnupg|\.codex|\.claude|\.grok|credentials|secrets)(/|\.|$)" #"/[^/]*\.(pem|key|p12|p8)$"))
(allow network-bind network-inbound (local ip "localhost:${port}"))
(allow network-outbound (remote ip "localhost:${port}"))`
}

async function freePort() {
  const listener = createServer()
  return new Promise((resolve, reject) => {
    listener.on('error', reject)
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address()
      listener.close(() => resolve(port))
    })
  })
}

export async function localCommand(folder, script, signal, timeout = 90000) {
  const port = await freePort()
  const root = verifyFolder(folder)
  if (signal.aborted) throw new Error('Остановлено')
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'flockwork-run-')))
  const paths = new Set()
  for (const path of [root, temp, realpathSync(process.execPath)]) {
    for (let parent = dirname(path); parent !== '/'; parent = dirname(parent)) paths.add(parent)
  }
  const parents = [...paths]
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(
        '/usr/bin/sandbox-exec',
        [
          '-D',
          'ROOT=' + root,
          '-D',
          'SCRATCH=' + temp,
          '-D',
          'NODE=' + realpathSync(process.execPath),
          ...parents.flatMap((path, i) => ['-D', 'DIR' + i + '=' + path]),
          '-p',
          policy(port, parents),
          '/bin/sh',
          '-es',
        ],
        {
          cwd: root,
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: {
            PATH: '/opt/homebrew/bin:/usr/bin:/bin',
            HOME: temp,
            TMPDIR: temp,
            LANG: 'en_US.UTF-8',
            OPENSSL_CONF: '/dev/null',
            PORT: String(port),
            HOST: '127.0.0.1',
            CI: '1',
            npm_config_offline: 'true',
            NODE_BINARY: process.execPath,
          },
        },
      )
      let output = '',
        reason = '',
        bytes = 0
      function kill() {
        if (child.pid)
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {}
      }
      const abort = () => {
        reason = 'Остановлено'
        kill()
      }
      signal.addEventListener('abort', abort, { once: true })
      const timer = setTimeout(() => {
        reason = 'Command timed out'
        kill()
      }, timeout)
      function collect(data) {
        bytes += Buffer.byteLength(data)
        output = (output + data).slice(-14000)
        if (bytes > 2 * 1024 * 1024) {
          reason = 'Output limit exceeded'
          kill()
        }
      }
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', collect)
      child.stdin.on('error', () => {})
      child.on('error', () => {
        reason = 'Could not start macOS sandbox'
      })
      child.on('exit', kill)
      child.on('close', (code) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        if (signal.aborted) return reject(new Error('Остановлено'))
        resolve({
          exit: reason ? 1 : (code ?? 1),
          output: (reason + '\n' + output).trim().replaceAll(root, '.').replaceAll(temp, '$TMPDIR'),
        })
      })
      child.stdin.end(script + '\n')
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
