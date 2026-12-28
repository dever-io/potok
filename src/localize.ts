import type { Language } from './i18n'
import type { Data, Person, Task } from './model'
import demo from './demo.json'
import messages from './system.json'

const english = new Map(Object.entries(messages))
const russian = new Map(Object.entries(messages).map(([ru, en]) => [en, ru]))
const sampleEnglish = new Map(Object.entries(demo).map(([en, ru]) => [ru, en]))
const sampleRussian = new Map(Object.entries(demo))

// Execution stages also travel over the live protocol. Keep those wire values stable.
export function systemMessage(lang: Language, value = '') {
  if (lang === 'ru') return russian.get(value) ?? value
  if (value.startsWith('Тариф ')) return value.slice(6) + ' plan'
  return english.get(value) ?? value
}

export function activity(lang: Language, text: string, task?: Task) {
  const separator = text.indexOf(' · ')
  const event = separator < 0 ? text : text.slice(0, separator)
  let subject = separator < 0 ? '' : text.slice(separator + 3)
  if (task?.demo) subject = (lang === 'ru' ? sampleRussian : sampleEnglish).get(subject) ?? subject
  if (lang === 'ru') return separator < 0 ? text : event + ' · ' + subject
  if (event === 'Выпущен ключ MCP' && subject === 'Управление') subject = 'Management'
  if (event === 'Добавлен план') return 'Tasks added · ' + subject.split(' ')[0]
  const label =
    english.get(event + ' ·')?.slice(0, -2) ??
    systemMessage(lang, event).replace(/^Прогресс (\d+%)$/, 'Progress $1')
  return separator < 0 ? label : label + ' · ' + subject
}

export function sampleText(lang: Language,text:string) {
  return (lang === 'ru' ? sampleRussian : sampleEnglish).get(text) ?? text
}

// Only built-in examples have translations. Never rewrite workspace data on a language change.
export function localizedWorkspace(data: Data, lang: Language): Data {
  const sample = (text: string) => sampleText(lang,text)
  function profile(person: Person) {
    if (
      person.demo ||
      person.defaultName ||
      (person.photo === 32 && person.name === 'Я' && person.defaultName === undefined)
    )
      return { ...person, name: sample(person.name) }
    return person
  }
  return {
    ...data,
    me: profile(data.me),
    teams: data.teams.map((team) => {
      const members = team.members.map(profile)
      if (!team.demo) return { ...team, members }
      // Older workspaces predate the flags on individual demo cards.
      const legacy = !team.demoVersion
      const projects = team.projects.map((project, index) => {
        if (!project.demo && !(legacy && index < 3 && sampleEnglish.has(project.name))) return project
        const tasks = project.tasks.map((task) => {
          if (!task.demo && !(legacy && sampleEnglish.has(task.title))) return task
          return {
            ...task,
            demo: true,
            title: sample(task.title),
            description: sample(task.description),
            result: sample(task.result),
            comments: task.comments.map((c) =>
              c.demo || (legacy && sampleEnglish.has(c.text)) ? { ...c, text: sample(c.text) } : c,
            ),
          }
        })
        return { ...project, originalName: project.name, name: sample(project.name), tasks }
      })
      return { ...team, projects, members }
    }),
  }
}
