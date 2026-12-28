import { useFolderPicker } from './WorkFolder'
import { useState, useRef } from 'react'
import { Copy, Download, FileJson, ArrowRight, MessageSquareText } from 'lucide-react'
import { strToU8, zipSync } from 'fflate'
import { useI18n } from './i18n'
import { chatAgent } from './taskSkills'
import { copy, Modal, useApp, type Skill } from './model'
import { usePlanSaved, PlanReview, type Variant, type PlannedTask } from './PlanReview'
import { parseChatPlan, selectedSteps, maxChatSize, chatInstructions } from './chatDraft'
import { privateText } from './planContext'
import exampleRu from './chatExample.ru.json'
import example from './chatExample.json'
import skill from '../.agents/skills/flockwork-plan/SKILL.md?raw'
import ui from '../.agents/skills/flockwork-plan/agents/openai.yaml?raw'

function downloadSkill() {
  const bytes = zipSync({
    'flockwork-plan/SKILL.md': strToU8(skill),
    'flockwork-plan/agents/openai.yaml': strToU8(ui),
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
  a.download = 'flockwork-plan.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export function ChatPlan({ initial = '', sample = false }: { initial?: string; sample?: boolean }) {
  const { tr, lang } = useI18n()
  const planSaved = usePlanSaved()
  const { team, me, project, run, toast, readyProviders, dialog } = useApp()
  const examplePlan = lang === 'ru' ? exampleRu : example
  const [text, write] = useState(() => {
    if (!sample) return initial
    let name = examplePlan.name,
      n = 1
    while (team.projects.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      name = examplePlan.name + ' · ' + ++n
    return JSON.stringify({ ...examplePlan, name }, null, 2)
  })
  const folder = useFolderPicker(dialog?.selection)
  const [create, setCreate] = useState(true)
  const [name, rename] = useState<string>()
  const [review, show] = useState(sample)
  const [saving, busy] = useState(false)
  const [error, fail] = useState('')
  const file = useRef<HTMLInputElement>(null)
  function replace(value: string) {
    write(value)
    update([])
    fail('')
  }
  function parse() {
    if (text.length > maxChatSize) return { error: tr('Use a JSON file up to 256 KiB.') }
    try {
      return { value: parseChatPlan(text) }
    } catch (e) {
      const [type, step] = (e as Error).message.split('/')
      return {
        error:
          type === 'depends'
            ? tr('Use unique earlier step numbers at step') + ' ' + step
            : type === 'row'
              ? tr('Invalid fields at step') + ' ' + step
              : type === 'private'
                ? tr('Check for private data or secrets before importing.')
                : tr('Expected a JSON object with a project name and a plan of 1–20 steps. See the example.'),
      }
    }
  }
  const draft = parse()
  const title = name ?? draft.value?.name ?? ''
  const target = create ? title.trim() : project.name
  const duplicate = create && team.projects.some((p) => p.name.toLowerCase() === target.toLowerCase())
  const [variants, update] = useState<Variant[]>(() => (sample ? proposals() : []))
  function proposals() {
    if (!draft.value) return []
    const agents = team.agents.filter((a) => a.owner === me.id)
    const tasks = draft.value.plan.map(
      ({
        specialty,
        ...row
      }: {
        specialty: string | null
        title: string
        description: string
        depends: number[]
      }) => ({
        ...row,
        enabled: true,
        skill: specialty && specialty !== 'human' ? (specialty as Skill) : undefined,
        assignee:
          specialty === 'human' ? me.id : specialty ? chatAgent(agents, specialty, readyProviders) : '',
      }),
    )
    return [{ name: target, tasks }]
  }
  function preview() {
    if (!draft.value) {
      fail(draft.error!)
      return
    }
    if (!variants.length) update(proposals())
    fail('')
    show(true)
  }
  async function save(rows: PlannedTask[]) {
    if (saving) return
    const plan = selectedSteps(rows)
    if (privateText([create ? target : '', ...plan.flatMap((t) => [t.title, t.description])].join('\n'))) {
      fail(tr('Check for private data or secrets before importing.'))
      return
    }
    busy(true)
    fail('')
    try {
      const saved = await run('apply_plan', {
        ...(create ? { name: target, workfolder: folder.workfolder } : { projectId: project.id }),
        plan,
      })
      planSaved(saved, plan)
    } catch (e) {
      fail((e as Error).message)
      busy(false)
    }
  }
  return (
    <Modal title={review ? tr('Review your plan') : tr('Chat plan')}>
      <div className="stack planner">
        {review ? (
          <PlanReview
            fromChat
            variants={variants}
            variant={0}
            update={update}
            target={target}
            saving={saving}
            save={save}
            back={() => {
              show(false)
              fail('')
            }}
          />
        ) : (
          <>
            <div className="chat-prompt">
              <div className="inline">
                <MessageSquareText size={19} />
                <strong>{tr('Plan with dependencies')}</strong>
              </div>
              <p>
                {tr(
                  'Copy a prompt into your chat, then paste the JSON reply here. No key or subscription is required for import.',
                )}
              </p>
              <button
                className="secondary"
                onClick={() =>
                  copy(chatInstructions(lang === 'ru'))
                    .then(() => toast(tr('Copied')))
                    .catch((e) => fail(e.message))
                }
              >
                <Copy />
                {tr('Copy planning prompt')}
              </button>
            </div>
            <div className="stack compact">
              <label>
                {tr('Paste a plan or choose a JSON file')}
                <textarea
                  className="json-input"
                  rows={5}
                  placeholder={'{"name":"…","plan":[…]}'}
                  value={text}
                  onChange={(e) => replace(e.target.value)}
                />
              </label>
              <div className="row">
                <button className="login" onClick={() => file.current?.click()}>
                  <FileJson size={16} />
                  {tr('Choose JSON')}
                </button>
                <input
                  type="file"
                  hidden
                  ref={file}
                  style={{ display: 'none' }}
                  aria-label={tr('Plan JSON')}
                  accept=".json,application/json"
                  onChange={async (e) => {
                    const chosen = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    if (!chosen) return
                    if (chosen.size > maxChatSize) {
                      fail(tr('Use a JSON file up to 256 KiB.'))
                      return
                    }
                    try {
                      replace(await chosen.text())
                    } catch {
                      fail(tr('Use a JSON file up to 256 KiB.'))
                    }
                  }}
                />
                {!text && (
                  <button
                    className="login"
                    onClick={() => replace(JSON.stringify(lang === 'ru' ? exampleRu : example, null, 2))}
                  >
                    {tr('Show an example')}
                  </button>
                )}
              </div>
            </div>
            <div className="fields">
              <label>
                {tr('Where to add tasks')}
                <select
                  value={create ? 'new' : 'current'}
                  onChange={(e) => setCreate(e.target.value === 'new')}
                >
                  <option value="new">{tr('New project')}</option>
                  <option value="current">
                    {tr('Current project ·')} {project.name}
                  </option>
                </select>
              </label>
              {create && (
                <label>
                  {tr('Project name')}
                  <input
                    maxLength={90}
                    placeholder={tr('Name in the file')}
                    value={title}
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
              )}
            </div>
            {create && folder.field}
            {duplicate && (
              <p className="warning">
                {tr('Your team already has a project with this name. Choose another.')}
              </p>
            )}
            <button
              className="primary"
              disabled={folder.busy || !text.trim() || duplicate || (create && !!draft.value && !target)}
              onClick={preview}
            >
              {tr('Review plan')}
              <ArrowRight />
            </button>
            <details className="skill-download">
              <summary>{tr('Use the skill in your own client')}</summary>
              <p>
                {tr(
                  'Extract flockwork-plan into .agents/skills/ in your Codex project or .claude/skills/ in Claude Code. Ask for a draft. A management connection can save an approved plan directly.',
                )}
              </p>
              <button className="secondary" onClick={downloadSkill}>
                <Download />
                {tr('Download skill')}
              </button>
            </details>
          </>
        )}
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
