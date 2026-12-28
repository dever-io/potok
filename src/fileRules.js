const skipPart =
  /^(?:node_modules|vendor|dist|target|build|coverage|Pods|DerivedData|out|venv|env|__pycache__|__MACOSX|secrets?|private|credentials?|keys?|.*\.app|__proto__|constructor|prototype)$/i
const skipFile =
  /(?:^|[._-])(?:env|credentials?|secrets?|passwords?|tokens?|id_rsa|id_ed25519|private[_-]?key)(?:[._-]|$)|\.(?:p8|p12|pem|key|pfx|jks|keystore|mobileprovision|sqlitedb|sqlite3?|db|log|dmg|exe|zip|tar|tgz|gz|7z|rar|potok)$/i
export function allowedPath(path) {
  if (!path || path.length > 600 || /[\\:\x00-\x1f\x7f]/.test(path)) return false
  const parts = path.split('/')
  return (
    !parts.some((part) => !part || part.startsWith('.') || skipPart.test(part) || /[. ]$/.test(part)) &&
    !skipFile.test(parts.at(-1))
  )
}

export const sensitive =
  /(?:ptk_[\w-]{12,}|sk-(?:ant-|proj-)?[\w-]{16,}|xai-[\w-]{16,}|gh[pousr]_[\w-]{16,}|github_pat_|-----BEGIN [^\n]*PRIVATE KEY|bearer\s+[\w.-]{8,}|(?:password|passwd|secret|пароль|api[_ -]?key|token|токен)["']?\s*[:=]\s*\S+|:\/\/[^\s/]+:[^\s/]+@)/i
