import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskSkills, chatAgent } from '../src/taskSkills.js'
import { specialties, specialtyKeys } from '../src/specialties.js'
import { assignment } from '../server/taskSkills.mjs'
import { selectedSteps } from '../src/chatDraft.js'

test('automatic skills follow the requested operation before the subject in English and Russian', () => {
  const cases = {
    writer: [
      'Напиши письмо для новичков',
      'Написать статью про Python',
      'Напиши пост о продажах',
      'Website copy',
      'Draft an invitation',
    ],
    editor: ['Перепиши текст', 'Сократи текст для карточки', 'Edit a newsletter'],
    reader: ['Проверь глазами новичка', 'Identify likely misunderstandings'],
    developer: [
      'Исправь ошибку в коде',
      'Напиши скрипт для анализа данных',
      'Code review',
      'Debug a function',
    ],
    tester: ['Напиши тесты для API', 'Составь план тестирования', 'Write regression tests'],
    planner: ['Составь план создания сайта на React', 'Разбей цель на задачи', 'Plan a launch'],
    analyst: ['Сравни продажи', 'Проанализируй метрики', 'Compare the data'],
    scriptwriter: ['Напиши сценарий для Reels', 'Create a video script'],
    translator: ['Переведи статью', 'Translate the headline'],
    summarizer: ['Краткий пересказ статьи', 'Сводка продаж за месяц', 'Summarize the meeting notes'],
  }
  assert.deepEqual(Object.keys(cases).sort(), [...specialtyKeys].sort())
  for (const [key, titles] of Object.entries(cases)) {
    for (const title of titles) assert.deepEqual(taskSkills({ title }), [key], title)
    const { skills } = assignment({ title: titles[0] }, { provider: 'Claude' })
    assert.deepEqual(
      skills.map((s) => s.name),
      [key],
    )
    assert(skills[0].instructions.length > 120)
  }
})
test('compound and unclear cards, task-local hints, ignored predecessors and paths', () => {
  const examples = [
    [{ title: 'Напиши функцию и тесты' }, ['developer', 'tester']],
    [{ title: 'Напиши текст и переведи его' }, ['writer', 'translator']],
    [{ title: 'Write code + tests and edit the copy' }, ['developer', 'tester', 'editor']],
    [
      {
        title: 'Напиши код, добавь тесты и переведи текст',
        description: 'Сравни метрики. Подготовь сводку и составь план',
      },
      ['developer', 'tester', 'translator', 'analyst', 'summarizer', 'planner'],
    ],
    [{ title: 'Код без тестов и перевода', description: 'Добавь сводку' }, ['developer', 'summarizer']],
    [
      {
        title: 'Этап 1',
        skill: 'writer',
        description: 'Отредактируй текст, переведи и проверь глазами новичка',
      },
      ['writer', 'editor', 'translator', 'reader'],
    ],
    [{ title: 'Напиши функцию', description: 'Добавь тесты для неё' }, ['developer', 'tester']],
    [{ title: 'Напиши код без тестов' }, ['developer']],
    [{ title: 'Шаг 1', description: 'Подготовить сценарий ролика' }, ['scriptwriter']],
    [{ title: 'По брифу', skill: 'analyst' }, ['analyst']],
    [{ title: 'Задача', inputs: [{ result: 'write code' }], skill: '../../Secrets' }, []],
    [{ title: 'Задача', skill: '__proto__' }, []],
    [{ title: 'Задача', skill: 'toString' }, []],
  ]
  for (const [task, expected] of examples)
    assert.deepEqual(
      assignment(task, {}).skills.map((s) => s.name),
      expected,
    )
})
test('custom preferences persist and a static template cannot force unrelated tasks', () => {
  const legacy = { specialty: 'writer', instructions: specialties.writer.ru[2] }
  const custom = { ...legacy, instructions: 'Only metric units.' }
  const task = { title: 'Write tests' }
  assert.equal(assignment(task, legacy).instructions, '')
  assert.equal(assignment(task, custom).instructions, custom.instructions)
  assert.deepEqual(taskSkills({ title: 'По брифу' }, legacy), ['writer'])
  assert.deepEqual(taskSkills(task, legacy), ['tester'])
  assert.equal(legacy.instructions, specialties.writer.ru[2])
})
test('a single ready agent is sufficient for all chat steps and exports only safe hints', () => {
  const agents = [
    { provider: 'ChatGPT', id: 'first' },
    { provider: 'Grok', id: 'second' },
  ]
  for (const skill of specialtyKeys) {
    assert.equal(chatAgent(agents, skill, ['Grok']), 'second')
    assert.equal(chatAgent(agents.slice(0, 1), skill), 'first')
    assert.equal(chatAgent([], skill), '')
    const [step] = selectedSteps([
      { title: 'One', description: 'Info', skill, assignee: 'first', enabled: true, depends: [] },
    ])
    assert.equal(step.skill, skill)
  }
})
