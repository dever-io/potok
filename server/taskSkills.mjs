import { readFileSync } from 'node:fs'
import { specialtyKeys } from '../src/specialties.js'
import { taskSkills, profileInstructions } from '../src/taskSkills.js'

// The catalog is part of the application. A card cannot supply a file path, a URL or a skill body.
const sources = new Map(
  specialtyKeys.map((key) => [key, new URL('./skills/' + key + '/SKILL.md', import.meta.url)]),
)
function readSkill(key) {
  const file = sources.get(key)
  if (!file) throw new Error('Unknown task skill')
  const text = readFileSync(file, 'utf8')
  const parts = /^---\nname: ([a-z-]+)\n[^\n]+\n---\n([\s\S]+)$/.exec(text)
  if (parts?.[1] !== key || !parts[2].trim() || text.length > 6000) throw new Error('Invalid task skill')
  return { name: key, instructions: parts[2].trim() }
}
export function assignment(task, agent) {
  const keys = taskSkills(task, agent)
  return { instructions: profileInstructions(agent, keys), skills: keys.map(readSkill) }
}
