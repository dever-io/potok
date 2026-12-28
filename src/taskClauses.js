// Shared by the local skill preview and online discovery. Only inspect the current card.
export function taskClauses(value = '') {
  const result = []
  for (const sentence of (value || '').replace(/https?:\/\/\S+/gi, ' ').split(/[;\r\n!?]+|\.(?=\s|$)/)) {
    let excluded = false
    for (const part of sentence.split(
      /\s+(?:и|затем|потом|также|плюс|далее|а также|and|then|also|plus)\s+|[,•]|\s*\+\s*/i,
    )) {
      const clause = part.trim().replace(/^(?:[-*–—]\s+|\d+[.)]\s*)/, '')
      if (!clause) continue
      const stop = clause.search(/(?:^|\s)(?:без|не|исключи|without|do not|don't|no|exclude|skip)\s/i)
      if (stop >= 0) {
        if (stop > 0 && !excluded) result.push(clause.slice(0, stop).trim())
        excluded = true
        continue
      }
      if (
        excluded &&
        !/^(?:но |but |созда|напиш|сдела|переве|прове|добав|разработ|оптимиз|предлож|write |build |add |create |check |translate |test |design )/i.test(
          clause,
        )
      )
        continue
      excluded = false
      result.push(clause)
    }
  }
  return result
}
