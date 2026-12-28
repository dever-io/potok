import { z } from 'zod'
import { execute } from './clients.mjs'
import { localCommand } from './localCommands.mjs'
import { privateText } from '../src/planContext.js'
import { promptLimit } from './taskPrompt.mjs'
import { verifyFolder } from './workfolders.mjs'

const operation = z.union([
  z.strictObject({
    action: z.enum(['inspect', 'edit', 'check']),
    script: z.string().trim().min(1).max(90000),
  }),
  z.strictObject({ action: z.enum(['finish', 'blocked']), summary: z.string().trim().min(1).max(10000) }),
])

// Keep all provider CLIs in their existing text-only environment. Only the sandbox
// receives the real working directory. Never interpret Markdown or board input as a command.
export async function develop(provider, prompt, folder, cancel, progress) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(900000)])
  const history = []
  let checked = false
  let checks = 0
  let failed = 0
  const guard = () => {
    if (signal.aborted) throw new Error('Локальная работа остановлена или истекли 15 минут.')
    verifyFolder(folder)
  }
  for (let turn = 1; turn <= 12; turn++) {
    guard()
    const input =
      prompt +
      '\n' +
      JSON.stringify({ title: 'Local development', mode: 'development', turn, remaining: 12 - turn, history })
    if (input.length > promptLimit)
      throw new Error('Слишком большой объём инструкций или заголовков. Сократите их.')
    const raw = await execute(provider, input, signal, progress)
    guard()
    let parsed
    try {
      parsed = operation.parse(
        JSON.parse(
          raw
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/, ''),
        ),
      )
    } catch {
      history.push({ error: 'Invalid action. Return one exact JSON object, no extra fields or commentary.' })
      if (++failed >= 2) throw new Error('Агент не вернул команду в формате локальной разработки.')
      continue
    }
    if (parsed.action === 'blocked')
      throw new Error('Агент не смог закончить работу в папке. Проверьте задачу и зависимости.')
    if (parsed.action === 'finish') {
      if (!checked) {
        history.push({ error: 'Run a relevant successful check after your latest edits before finishing.' })
        continue
      }
      if (privateText(parsed.summary)) throw new Error('Обнаружен возможный секрет. Проверьте рабочую папку.')
      return parsed.summary.replaceAll(folder.path, '.')
    }
    progress(
      parsed.action === 'check'
        ? 'Запускает проверку'
        : parsed.action === 'edit'
          ? 'Изменяет файлы'
          : 'Изучает проект',
    )
    const { exit, output } = await localCommand(folder, parsed.script, signal)
    guard()
    checked = parsed.action === 'check' && exit === 0
    if (parsed.action === 'check') {
      checks++
      progress(exit === 0 ? 'Проверка пройдена' : 'Ошибка проверки', undefined, { count: checks, exit })
    }
    if (privateText(output)) throw new Error('Обнаружен возможный секрет. Проверьте рабочую папку.')
    history.push({ action: parsed.action, script: parsed.script.slice(0, 1600), exit, output })
    while (history.length > 1 && JSON.stringify(history).length > 42000) history.shift()
  }
  throw new Error('Достигнут лимит шагов. Проверьте файлы и уточните задачу.')
}
