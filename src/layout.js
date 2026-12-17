/** @param {{id: string, depends: string[]}[]} tasks */
export function arrange(tasks) {
  const ranks = new Map()
  const byId = new Map(tasks.map((t) => [t.id, t]))
  function level(t) {
    if (!t) return -1
    if (ranks.has(t.id)) return ranks.get(t.id)
    const n = Math.max(0, ...t.depends.map((i) => level(byId.get(i)) + 1))
    ranks.set(t.id, n)
    return n
  }
  const columns = []
  for (const t of tasks) (columns[level(t)] ??= []).push(t)
  const count = Math.max(0, ...columns.map((c) => c.length))
  return columns.flatMap((column, i) =>
    column.map((t, j) => ({ id: t.id, x: i * 386, y: 218 * (j + (count - column.length) / 2) })),
  )
}
