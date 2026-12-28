import specialties from './specialties.json' with { type: 'json' }
export { specialties }
export const specialtyKeys = Object.keys(specialties)
export const planningRoles = ['ChatGPT', 'Claude', 'Grok'].flatMap((provider) => [
  provider,
  ...specialtyKeys.map((key) => provider + '/' + key),
])
export const planningRole = (agent) =>
  agent.specialty ? agent.provider + '/' + agent.specialty : agent.provider
export function proposedAssignee(agents, role, human) {
  if (role === 'human') return human
  return (
    agents.find((a) => planningRole(a) === role)?.id || agents.find((a) => a.provider === role)?.id || human
  )
}
