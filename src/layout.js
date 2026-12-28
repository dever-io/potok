/** @param {{id: string, depends: string[]}[]} tasks */
function levels(tasks) {
  const ranks = new Map()
  const byId = new Map(tasks.map((t) => [t.id, t]))
  function level(t) {
    if (!t) return -1
    if (ranks.has(t.id)) return ranks.get(t.id)
    const n = Math.max(0, ...t.depends.map((i) => level(byId.get(i)) + 1))
    ranks.set(t.id, n)
    return n
  }
  for (const t of tasks) level(t)
  return ranks
}

/** Keep project-wide letters and ranks even when a filter hides a predecessor.
 * @param {{id: string, depends: string[]}[]} tasks
 * @param {Set<string>} [visible]
 */
export function stageLayout(tasks, visible) {
  const ranks = levels(tasks)
  const used = new Set(tasks.flatMap((t) => t.depends))
  const stages = []
  const independent = []
  tasks.forEach((task, index) => {
    if (visible && !visible.has(task.id)) return
    if (!task.depends.length && !used.has(task.id)) independent.push(index)
    else (stages[ranks.get(task.id)] ??= []).push(index)
  })
  return { stages: stages.flatMap((items, rank) => ({ rank, items })), independent }
}

/** @param {{id: string, depends: string[]}[]} tasks */
export function arrange(tasks) {
  const ranks = levels(tasks)
  const columns = []
  for (const t of tasks) (columns[ranks.get(t.id)] ??= []).push(t)
  const count = Math.max(0, ...columns.map((c) => c.length))
  return columns.flatMap((column, i) =>
    column.map((t, j) => ({ id: t.id, x: i * 386, y: 218 * (j + (count - column.length) / 2) })),
  )
}

// Stable across board filters, layout changes and the project prompt.
export function blockLabel(index) {
  let label = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label
  }
  return label
}
